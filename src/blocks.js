// Block spawning + drag-and-drop placement with a validity ghost.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BLOCK_TYPES, PASTELS, blockVolume } from './catalog.js';
import { registerEntity } from './physics.js';

const geoCache = new Map();
const matCache = new Map();

function wedgeGeometry(w, h, d) {
  const hw = w / 2, hd = d / 2, hh = h / 2;
  // right-triangle prism, centered on its bounding box
  const v0 = [-hw, -hh, hd], v1 = [hw, -hh, hd], v2 = [-hw, hh, hd];
  const v3 = [-hw, -hh, -hd], v4 = [hw, -hh, -hd], v5 = [-hw, hh, -hd];
  const tris = [
    v0, v1, v2,        // front
    v3, v5, v4,        // back
    v0, v3, v4, v0, v4, v1, // bottom
    v0, v2, v5, v0, v5, v3, // vertical side
    v2, v1, v4, v2, v4, v5, // slope
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  geo.computeVertexNormals();
  return geo;
}

export function blockGeometry(type) {
  if (geoCache.has(type.id)) return geoCache.get(type.id);
  const s = type.size;
  let geo;
  switch (type.kind) {
    case 'box': {
      const r = Math.min(0.035, Math.min(s[0], s[1], s[2]) * 0.16);
      geo = new RoundedBoxGeometry(s[0], s[1], s[2], 2, r);
      break;
    }
    case 'cyl': geo = new THREE.CylinderGeometry(s[0], s[0], s[1], 28); break;
    case 'ball': geo = new THREE.SphereGeometry(s[0], 24, 18); break;
    case 'wedge': geo = wedgeGeometry(s[0], s[1], s[2]); break;
    case 'pyramid': {
      geo = new THREE.ConeGeometry(s[0], s[1], 4, 1);
      geo.rotateY(Math.PI / 4);
      break;
    }
  }
  geo.userData.shared = true;
  geoCache.set(type.id, geo);
  return geo;
}

export function blockHalfY(type) {
  return (type.kind === 'cyl' || type.kind === 'pyramid') ? type.size[1] / 2
    : type.kind === 'ball' ? type.size[0]
    : type.size[1] / 2;
}

function boundingRadius(type) {
  const s = type.size;
  if (type.kind === 'ball') return s[0];
  if (type.kind === 'cyl' || type.kind === 'pyramid') return Math.hypot(s[0], s[1] / 2);
  return 0.5 * Math.hypot(s[0], s[1], s[2]);
}

export function blockMaterial(color) {
  if (matCache.has(color)) return matCache.get(color);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.0 });
  matCache.set(color, m);
  return m;
}

function colliderDescFor(ctx, type) {
  const { RAPIER } = ctx;
  const s = type.size;
  switch (type.kind) {
    case 'box': return RAPIER.ColliderDesc.cuboid(s[0] / 2, s[1] / 2, s[2] / 2);
    case 'cyl': return RAPIER.ColliderDesc.cylinder(s[1] / 2, s[0]);
    case 'ball': return RAPIER.ColliderDesc.ball(s[0]);
    default: {
      const pts = blockGeometry(type).attributes.position.array;
      return RAPIER.ColliderDesc.convexHull(new Float32Array(pts))
        ?? RAPIER.ColliderDesc.cuboid(s[0] / 2, (s[1] ?? s[0]) / 2, (s[2] ?? s[0]) / 2);
    }
  }
}

export function spawnBlock(ctx, type, pos, quat, color, density) {
  const { RAPIER, world } = ctx;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
  );
  const cd = colliderDescFor(ctx, type)
    .setDensity(density)
    .setFriction(0.75)
    .setRestitution(0.03)
    .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
    .setContactForceEventThreshold(900);
  const col = world.createCollider(cd, body);

  const mesh = new THREE.Mesh(blockGeometry(type), blockMaterial(color));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.copy(pos);
  mesh.quaternion.copy(quat);

  const ent = registerEntity(ctx, {
    body, mesh, kind: 'block', colliders: [col],
    volume: blockVolume(type), halfY: blockHalfY(type), type,
  });
  ctx.undoStack.push(ent);
  return ent;
}

// ---------------- drag & drop placement ----------------
export function initBlockPlacement(ctx) {
  ctx.undoStack = [];
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let drag = null;

  const queryShapeFor = (type) => {
    const { RAPIER } = ctx;
    const s = type.size;
    if (type.kind === 'ball') return new RAPIER.Ball(s[0] * 0.98);
    if (type.kind === 'cyl') return new RAPIER.Cylinder(s[1] / 2 * 0.98, s[0] * 0.98);
    if (type.kind === 'box') return new RAPIER.Cuboid(s[0] / 2 * 0.98, s[1] / 2 * 0.98, s[2] / 2 * 0.98);
    if (type.kind === 'wedge') return new RAPIER.Cuboid(s[0] / 2 * 0.85, s[1] / 2 * 0.85, s[2] / 2 * 0.85);
    // pyramid: shrunk box approximation is fine for the ghost check
    return new RAPIER.Cuboid(s[0] * 0.6, s[1] / 2 * 0.85, s[0] * 0.6);
  };

  const poseIsFree = (type, pos, quat) => {
    let hit = false;
    ctx.world.intersectionsWithShape(
      { x: pos.x, y: pos.y, z: pos.z },
      { x: quat.x, y: quat.y, z: quat.z, w: quat.w },
      drag.queryShape,
      () => { hit = true; return false; }
    );
    return !hit;
  };

  const raycastScene = (e) => {
    const rect = ctx.canvas.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, ctx.camera);
    const targets = [ctx.groundMesh, ctx.platform.mesh];
    for (const b of ctx.blocks) targets.push(b.mesh);
    for (const p of ctx.projectiles) targets.push(p.mesh);
    const hits = ray.intersectObjects(targets, true);
    return hits[0] || null;
  };
  ctx.raycastScene = raycastScene; // arsenal reuses this for aiming

  const updateGhost = (e) => {
    const hit = raycastScene(e);
    if (!hit) { drag.ghost.visible = false; return; }
    const n = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
      : new THREE.Vector3(0, 1, 0);
    const p = hit.point.clone();
    if (n.y > 0.55) p.y += drag.halfY + 0.012;
    else p.addScaledVector(n, drag.boundR + 0.012);
    drag.ghost.position.copy(p);
    drag.ghost.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), drag.yaw);
    drag.ghost.visible = true;
    drag.valid = poseIsFree(drag.type, p, drag.ghost.quaternion);
    drag.ghost.material.emissive.set(drag.valid ? 0x2a8f3c : 0xb03030);
    drag.ghost.material.emissiveIntensity = 0.45;
  };

  const endDrag = (place, e) => {
    if (!drag) return;
    if (place && e && drag.ghost.visible) {
      updateGhost(e);
      const pos = drag.ghost.position.clone();
      const quat = drag.ghost.quaternion.clone();
      let ok = drag.valid;
      // if overlapping, try nudging upward to find a free pose
      for (let i = 0; !ok && i < 24; i++) {
        pos.y += 0.03;
        ok = poseIsFree(drag.type, pos, quat);
      }
      if (ok && ctx.blocks.length < 300) {
        const color = ctx.config.colorMode === 'auto'
          ? PASTELS[ctx.config.colorIndex++ % PASTELS.length]
          : ctx.config.colorMode;
        spawnBlock(ctx, drag.type, pos, quat, color, ctx.config.density);
        ctx.audio.popSound();
      }
    }
    ctx.scene.remove(drag.ghost);
    drag.ghost.material.dispose();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    ctx.canvas.classList.remove('dragging');
    ctx.controls.enableZoom = true;
    drag = null;
  };

  const onMove = (e) => { if (drag) updateGhost(e); };
  const onUp = (e) => endDrag(true, e);

  ctx.startBlockDrag = (type, e) => {
    if (drag) endDrag(false);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, transparent: true, opacity: 0.6,
      emissive: 0x2a8f3c, emissiveIntensity: 0.45, roughness: 0.7,
    });
    const ghost = new THREE.Mesh(blockGeometry(type), mat);
    ghost.visible = false;
    ctx.scene.add(ghost);
    drag = {
      type, ghost, yaw: 0, valid: false,
      halfY: blockHalfY(type), boundR: boundingRadius(type),
      queryShape: queryShapeFor(type),
    };
    ctx.canvas.classList.add('dragging');
    ctx.controls.enableZoom = false;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    updateGhost(e);
  };

  window.addEventListener('wheel', (e) => {
    if (!drag) return;
    e.preventDefault();
    drag.yaw += Math.sign(e.deltaY) * (Math.PI / 12);
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (drag && (e.key === 'r' || e.key === 'R')) drag.yaw += Math.PI / 4;
    if (drag && e.key === 'Escape') endDrag(false);
  });

  // expose for palette wiring
  ctx.BLOCK_TYPES = BLOCK_TYPES;
}
