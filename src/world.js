// three.js scene setup + the physical environment (ground, adjustable platform).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const BG = 0xf4f1ea;
export const PLATFORM_TOP = 1.2;

export function initScene(ctx) {
  const canvas = document.getElementById('scene-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 38, 95);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 300);
  camera.position.set(9.5, 7, 9.5);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const hemi = new THREE.HemisphereLight(0xfff8ee, 0xd8d2c6, 0.5);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1dd, 2.7);
  sun.position.set(12, 19, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -16;
  sun.shadow.camera.right = 16;
  sun.shadow.camera.top = 16;
  sun.shadow.camera.bottom = -16;
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 60;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 2.2, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.52;
  controls.minDistance = 3;
  controls.maxDistance = 45;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  Object.assign(ctx, { canvas, renderer, scene, camera, controls, sun });
}

function platformTopTexture(size) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#a3a4a8';
  g.fillRect(0, 0, 512, 512);
  // faint 0.5 m grid
  const cells = Math.max(2, Math.round(size / 0.5));
  const step = 512 / cells;
  g.strokeStyle = 'rgba(255,255,255,0.13)';
  g.lineWidth = 2;
  for (let i = 0; i <= cells; i++) {
    g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, 512); g.stroke();
    g.beginPath(); g.moveTo(0, i * step); g.lineTo(512, i * step); g.stroke();
  }
  g.strokeStyle = 'rgba(0,0,0,0.10)';
  g.lineWidth = 6;
  g.strokeRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildEnvironment(ctx) {
  const { scene, RAPIER, world } = ctx;

  // ---- ground (off-white floor the tower debris lands on) ----
  const groundMat = new THREE.MeshStandardMaterial({ color: 0xe9e5dc, roughness: 0.96, metalness: 0 });
  const ground = new THREE.Mesh(new THREE.BoxGeometry(240, 0.5, 240), groundMat);
  ground.position.y = -0.25;
  ground.receiveShadow = true;
  scene.add(ground);
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.25, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(120, 0.25, 120).setFriction(0.8).setRestitution(0.05), groundBody);
  ctx.groundMesh = ground;

  // subtle contact ring under the platform
  const discGeo = new THREE.CircleGeometry(1, 64);
  const disc = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color: 0xded9cf, transparent: true, opacity: 0.55 }));
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.012;
  scene.add(disc);
  ctx.platformShadowDisc = disc;

  // ---- platform pedestal (kinematic so earthquakes can shake it) ----
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, PLATFORM_TOP / 2, 0)
  );
  ctx.platform = { body, collider: null, mesh: null, size: 0, topY: PLATFORM_TOP, home: { x: 0, y: PLATFORM_TOP / 2, z: 0 } };
  setPlatformSize(ctx, ctx.config.platformSize);
}

export function setPlatformSize(ctx, size) {
  const { scene, RAPIER, world, platform } = ctx;
  if (platform.size === size) return;
  platform.size = size;

  if (platform.collider) world.removeCollider(platform.collider, false);
  platform.collider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(size / 2, PLATFORM_TOP / 2, size / 2).setFriction(0.85).setRestitution(0.02),
    platform.body
  );

  if (platform.mesh) {
    scene.remove(platform.mesh);
    platform.mesh.geometry.dispose();
    for (const m of platform.mesh.material) { m.map?.dispose(); m.dispose(); }
  }
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x898a8f, roughness: 0.9, metalness: 0.02 });
  const topMat = new THREE.MeshStandardMaterial({ map: platformTopTexture(size), roughness: 0.85, metalness: 0.02 });
  const botMat = new THREE.MeshStandardMaterial({ color: 0x76777c, roughness: 0.95 });
  const geo = new THREE.BoxGeometry(size, PLATFORM_TOP, size);
  const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, botMat, sideMat, sideMat]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.set(0, PLATFORM_TOP / 2, 0);
  scene.add(mesh);
  platform.mesh = mesh;

  ctx.platformShadowDisc.scale.setScalar(size * 0.85);
}
