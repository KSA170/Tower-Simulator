// The arsenal: 39 objects & forces. Projectiles launch from the camera toward
// the clicked point; droppers spawn above it; forces act on the whole scene.
// Masses/speeds stay close to their real-world counterparts so impact scales
// honestly: a tennis ball taps, a boulder demolishes.
import * as THREE from 'three';
import { registerEntity, removeEntity, applyExplosion, setGravityEffect, addActor, forEachDynamic, wakeAll } from './physics.js';
import { burst, ring, flash, shake, lightningBolt, addEmitter, explosionFX } from './effects.js';

const geoCache = new Map();
const matCache = new Map();

function geo(key, make) {
  if (!geoCache.has(key)) {
    const g = make();
    g.userData.shared = true;
    geoCache.set(key, g);
  }
  return geoCache.get(key);
}
function mat(key, opts) {
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial(opts));
  return matCache.get(key);
}

const _up = new THREE.Vector3(0, 1, 0);
function quatFromDir(dir) {
  return new THREE.Quaternion().setFromUnitVectors(_up, dir.clone().normalize());
}

// ---------- generic projectile spawner ----------
function spawnProj(ctx, o) {
  const { RAPIER, world } = ctx;
  if (ctx.projectiles.length > 230) removeEntity(ctx, ctx.projectiles[0]);
  const bd = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(o.pos.x, o.pos.y, o.pos.z)
    .setCcdEnabled(!!o.ccd)
    .setGravityScale(o.gravityScale ?? 1)
    .setLinearDamping(o.linDamp ?? 0)
    .setAngularDamping(o.angDamp ?? 0.05);
  if (o.quat) bd.setRotation({ x: o.quat.x, y: o.quat.y, z: o.quat.z, w: o.quat.w });
  const body = world.createRigidBody(bd);
  if (o.vel) body.setLinvel({ x: o.vel.x, y: o.vel.y, z: o.vel.z }, true);
  body.setAngvel({
    x: (Math.random() - 0.5) * (o.spin ?? 3),
    y: (Math.random() - 0.5) * (o.spin ?? 3),
    z: (Math.random() - 0.5) * (o.spin ?? 3),
  }, true);

  const cd = o.colliderDesc
    .setMass(o.mass)
    .setFriction(o.friction ?? 0.6)
    .setRestitution(o.restitution ?? 0.25);
  if (o.contactForce) {
    cd.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS | (o.collisionEvents ? RAPIER.ActiveEvents.COLLISION_EVENTS : 0));
    cd.setContactForceEventThreshold(o.contactForce);
  } else if (o.collisionEvents) {
    cd.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  }
  const col = world.createCollider(cd, body);

  o.mesh.position.copy(o.pos);
  if (o.quat) o.mesh.quaternion.copy(o.quat);

  const ent = registerEntity(ctx, {
    body, mesh: o.mesh, kind: 'proj', colliders: [col],
    volume: o.volume ?? 0.01, halfY: o.halfY ?? 0.1, data: o.data || {},
  });
  if (o.onCollision) ent.onCollision = o.onCollision.bind(null, ent);
  if (o.onContactForce) ent.onContactForce = o.onContactForce.bind(null, ent);
  if (o.ttl) {
    addActor(ctx, { t: o.ttl, update(h) { this.t -= h; if (this.t <= 0 && !ent.dead) removeEntity(ctx, ent); return this.t > 0; } });
  }
  return ent;
}

function launchOrigin(ctx) {
  const dir = new THREE.Vector3();
  ctx.camera.getWorldDirection(dir);
  const right = new THREE.Vector3().crossVectors(dir, _up).normalize();
  return ctx.camera.position.clone().addScaledVector(dir, 1.1).addScaledVector(right, 0.3).add(new THREE.Vector3(0, -0.35, 0));
}

function throwAt(ctx, target, speed) {
  const origin = launchOrigin(ctx);
  const dir = target.clone().sub(origin).normalize();
  return { origin, vel: dir.multiplyScalar(speed) };
}

function sphereMesh(r, color, opts = {}) {
  const m = new THREE.Mesh(
    geo(`sph${r.toFixed(3)}`, () => new THREE.SphereGeometry(r, 20, 14)),
    mat(`${color}|${opts.rough ?? 0.6}|${opts.metal ?? 0}`, { color, roughness: opts.rough ?? 0.6, metalness: opts.metal ?? 0 })
  );
  m.castShadow = true;
  return m;
}
function boxMesh(w, h, d, color, opts = {}) {
  const m = new THREE.Mesh(
    geo(`box${w}x${h}x${d}`, () => new THREE.BoxGeometry(w, h, d)),
    mat(`${color}|${opts.rough ?? 0.6}|${opts.metal ?? 0}`, { color, roughness: opts.rough ?? 0.6, metalness: opts.metal ?? 0 })
  );
  m.castShadow = true;
  return m;
}

// simple throwable ball factory
function ballItem(def) {
  return {
    ...def, cat: 'throw', hold: 'power',
    fire(ctx, target, charge) {
      const speed = def.speed * (0.55 + 0.45 * (1 + charge * def.chargeBoost));
      const { origin, vel } = throwAt(ctx, target, speed);
      const mesh = def.mesh ? def.mesh() : sphereMesh(def.r, def.color, def.matOpts);
      spawnProj(ctx, {
        pos: origin, vel, mesh, mass: def.m,
        colliderDesc: def.collider ? def.collider(ctx) : ctx.RAPIER.ColliderDesc.ball(def.r),
        restitution: def.rest ?? 0.4, friction: def.fric ?? 0.5,
        ccd: speed > 35, volume: def.vol ?? (4 / 3) * Math.PI * def.r ** 3,
        linDamp: def.linDamp ?? 0, gravityScale: def.grav ?? 1,
        contactForce: def.m > 4 ? 3000 : 0,
        onContactForce: def.onContactForce,
        spin: def.spin,
      });
      ctx.audio.whoosh(0.28, 0.08 + charge * 0.1);
    },
  };
}

function detonate(ctx, ent, yieldPower, fxPower, boomSize) {
  if (ent.data.exploded) return;
  ent.data.exploded = true;
  const t = ent.body.translation();
  const pos = new THREE.Vector3(t.x, t.y, t.z);
  removeEntity(ctx, ent);
  applyExplosion(ctx, pos, yieldPower);
  explosionFX(ctx, pos, fxPower);
  ctx.audio.boom(boomSize);
}

// ---------- droppers ----------
function dropItem(def) {
  return {
    ...def, cat: 'drop', hold: 'power',
    fire(ctx, target, charge) {
      const h = 8 + charge * 9;
      const pos = target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, h, (Math.random() - 0.5) * 0.4));
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(
        (Math.random() - 0.5) * 0.3, Math.random() * Math.PI, (Math.random() - 0.5) * 0.3));
      spawnProj(ctx, {
        pos, quat, vel: new THREE.Vector3(0, -3, 0), mesh: def.mesh(),
        mass: def.m, colliderDesc: def.collider(ctx),
        restitution: 0.05, friction: 0.8, ccd: true,
        volume: def.vol, contactForce: 4000, spin: 0.4,
        onContactForce: def.onContactForce,
      });
      ctx.audio.whoosh(0.5, 0.12);
    },
  };
}

function anvilMesh() {
  const g = new THREE.Group();
  const dark = mat('anvil', { color: 0x4a4d52, roughness: 0.45, metalness: 0.75 });
  const top = new THREE.Mesh(geo('anvT', () => new THREE.BoxGeometry(0.62, 0.16, 0.22)), dark);
  top.position.y = 0.1;
  const waist = new THREE.Mesh(geo('anvW', () => new THREE.BoxGeometry(0.24, 0.14, 0.16)), dark);
  waist.position.y = -0.03;
  const base = new THREE.Mesh(geo('anvB', () => new THREE.BoxGeometry(0.4, 0.1, 0.26)), dark);
  base.position.y = -0.13;
  const horn = new THREE.Mesh(geo('anvH', () => new THREE.ConeGeometry(0.075, 0.28, 10)), dark);
  horn.rotation.z = Math.PI / 2;
  horn.position.set(0.42, 0.1, 0);
  g.add(top, waist, base, horn);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function pianoMesh() {
  const g = new THREE.Group();
  const bodyM = mat('pianoB', { color: 0x2c2320, roughness: 0.35, metalness: 0.1 });
  const body = new THREE.Mesh(geo('pianoBody', () => new THREE.BoxGeometry(0.95, 0.62, 0.42)), bodyM);
  const keys = new THREE.Mesh(geo('pianoKeys', () => new THREE.BoxGeometry(0.9, 0.06, 0.12)), mat('pianoK', { color: 0xf6f2e8, roughness: 0.5 }));
  keys.position.set(0, -0.12, 0.26);
  g.add(body, keys);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function safeMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(geo('safeB', () => new THREE.BoxGeometry(0.5, 0.55, 0.5)), mat('safeM', { color: 0x5b6570, roughness: 0.4, metalness: 0.6 }));
  const dial = new THREE.Mesh(geo('safeD', () => new THREE.CylinderGeometry(0.07, 0.07, 0.04, 16)), mat('safeDm', { color: 0xc9ccd1, roughness: 0.3, metalness: 0.8 }));
  dial.rotation.x = Math.PI / 2;
  dial.position.set(0, 0.05, 0.27);
  g.add(body, dial);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function rocketMesh(scale = 1, bodyColor = 0xf3f1ec) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(geo(`rkB${scale}`, () => new THREE.CylinderGeometry(0.07 * scale, 0.07 * scale, 0.42 * scale, 14)), mat(`rkBm${bodyColor}`, { color: bodyColor, roughness: 0.35, metalness: 0.2 }));
  const nose = new THREE.Mesh(geo(`rkN${scale}`, () => new THREE.ConeGeometry(0.07 * scale, 0.16 * scale, 14)), mat('rkNm', { color: 0xe0604f, roughness: 0.4 }));
  nose.position.y = 0.29 * scale;
  g.add(body, nose);
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(geo(`rkF${scale}`, () => new THREE.BoxGeometry(0.02 * scale, 0.12 * scale, 0.09 * scale)), mat('rkNm', { color: 0xe0604f, roughness: 0.4 }));
    const a = (i / 3) * Math.PI * 2;
    fin.position.set(Math.cos(a) * 0.08 * scale, -0.18 * scale, Math.sin(a) * 0.08 * scale);
    fin.rotation.y = -a;
    g.add(fin);
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function carMesh() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(geo('carB', () => new THREE.BoxGeometry(1.8, 0.42, 0.85)), mat('carBm', { color: 0xf0958a, roughness: 0.35, metalness: 0.25 }));
  const cab = new THREE.Mesh(geo('carC', () => new THREE.BoxGeometry(0.9, 0.34, 0.78)), mat('carCm', { color: 0xd9ecf4, roughness: 0.15, metalness: 0.4 }));
  cab.position.set(-0.1, 0.36, 0);
  g.add(body, cab);
  const wg = geo('carW', () => new THREE.CylinderGeometry(0.17, 0.17, 0.12, 14));
  const wm = mat('carWm', { color: 0x2f2f33, roughness: 0.8 });
  for (const [x, z] of [[0.6, 0.44], [0.6, -0.44], [-0.6, 0.44], [-0.6, -0.44]]) {
    const w = new THREE.Mesh(wg, wm);
    w.rotation.x = Math.PI / 2;
    w.position.set(x, -0.2, z);
    g.add(w);
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
}

// =====================================================================
// THE ITEMS
// =====================================================================
export const ITEMS = [
  // ---------------- THROW ----------------
  ballItem({ id: 'tennis', name: 'Tennis Ball', icon: '🎾', tip: '58 g — a friendly tap', r: 0.055, m: 0.058, speed: 34, chargeBoost: 1.2, color: 0xd4e157, rest: 0.72 }),
  ballItem({ id: 'golf', name: 'Golf Ball', icon: '⛳', tip: '46 g, fast', r: 0.045, m: 0.046, speed: 62, chargeBoost: 1.1, color: 0xf5f5f0, rest: 0.7 }),
  ballItem({ id: 'baseball', name: 'Baseball', icon: '⚾', tip: '145 g fastball', r: 0.062, m: 0.145, speed: 40, chargeBoost: 1.1, color: 0xf2ede4, rest: 0.5 }),
  ballItem({ id: 'soccer', name: 'Football', icon: '⚽', tip: '430 g volley', r: 0.11, m: 0.43, speed: 26, chargeBoost: 1.2, color: 0xfafafa, rest: 0.65 }),
  ballItem({ id: 'basket', name: 'Basketball', icon: '🏀', tip: '620 g, bouncy', r: 0.12, m: 0.62, speed: 19, chargeBoost: 1.2, color: 0xe08040, rest: 0.78 }),
  ballItem({ id: 'beach', name: 'Beach Ball', icon: '🏖️', tip: 'big, light, harmless', r: 0.34, m: 0.15, speed: 13, chargeBoost: 1, color: 0xf5b8c4, rest: 0.72, linDamp: 1.1, matOpts: { rough: 0.4 } }),
  ballItem({ id: 'bouncy', name: 'Bouncy Ball', icon: '🔴', tip: 'super-ball, 92% bounce', r: 0.09, m: 0.15, speed: 30, chargeBoost: 1.3, color: 0xe0489a, rest: 0.92 }),
  ballItem({
    id: 'snow', name: 'Snowball', icon: '❄️', tip: 'poofs on impact', r: 0.11, m: 0.3, speed: 24, chargeBoost: 1.1, color: 0xffffff, rest: 0.1,
    matOpts: { rough: 0.95 },
  }),
  ballItem({ id: 'brick', name: 'Brick', icon: '🧱', tip: '2.5 kg of clay', r: 0.12, m: 2.5, speed: 20, chargeBoost: 1.1, color: 0xc06a4f, rest: 0.05, spin: 5, vol: 0.0016, mesh: () => boxMesh(0.24, 0.11, 0.11, 0xc06a4f, { rough: 0.9 }), collider: (ctx) => ctx.RAPIER.ColliderDesc.cuboid(0.12, 0.055, 0.055) }),
  ballItem({ id: 'rock', name: 'Rock', icon: '🪨', tip: '12 kg lump', r: 0.16, m: 12, speed: 17, chargeBoost: 1.1, color: 0x8d8a83, rest: 0.05, mesh: () => new THREE.Mesh(geo('rock', () => new THREE.DodecahedronGeometry(0.18, 0)), mat('rockM', { color: 0x8d8a83, roughness: 0.95 })), vol: 0.02 }),
  ballItem({ id: 'bowling', name: 'Bowling Ball', icon: '🎳', tip: '7.2 kg — a proper hit', r: 0.109, m: 7.26, speed: 18, chargeBoost: 1.3, color: 0x33335c, rest: 0.15, matOpts: { rough: 0.2, metal: 0.1 } }),
  ballItem({ id: 'cannon', name: 'Cannonball', icon: '⚫', tip: '14 kg at musket speed', r: 0.14, m: 14, speed: 48, chargeBoost: 1.1, color: 0x2e2e32, rest: 0.1, matOpts: { rough: 0.35, metal: 0.6 } }),
  ballItem({
    id: 'melon', name: 'Watermelon', icon: '🍉', tip: '8 kg, splatters', r: 0.19, m: 8, speed: 16, chargeBoost: 1.2, color: 0x3f9e4d, rest: 0.05,
    matOpts: { rough: 0.5 }, vol: 0.028,
  }),
  ballItem({
    id: 'arrow', name: 'Arrow', icon: '🏹', tip: '50 g at 75 m/s', r: 0.03, m: 0.05, speed: 75, chargeBoost: 0.8, color: 0x8a6b45, rest: 0.1, spin: 0,
    mesh: () => {
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(geo('arS', () => new THREE.CylinderGeometry(0.013, 0.013, 0.7, 8)), mat('arSm', { color: 0xa9885d, roughness: 0.7 }));
      const tip = new THREE.Mesh(geo('arT', () => new THREE.ConeGeometry(0.028, 0.09, 8)), mat('arTm', { color: 0x66686e, roughness: 0.3, metalness: 0.7 }));
      tip.position.y = 0.38;
      g.add(shaft, tip);
      g.traverse((o) => (o.castShadow = true));
      return g;
    },
    collider: (ctx) => ctx.RAPIER.ColliderDesc.cuboid(0.02, 0.36, 0.02),
  }),
  ballItem({
    id: 'chicken', name: 'Rubber Chicken', icon: '🐔', tip: '1 kg. Why not.', r: 0.15, m: 1, speed: 22, chargeBoost: 1.2, color: 0xf7d84b, rest: 0.6, spin: 9,
    mesh: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(geo('chB', () => new THREE.SphereGeometry(0.14, 14, 10)), mat('chBm', { color: 0xf7d84b, roughness: 0.6 }));
      body.scale.set(1, 0.85, 1.25);
      const head = new THREE.Mesh(geo('chH', () => new THREE.SphereGeometry(0.07, 12, 8)), mat('chBm', { color: 0xf7d84b, roughness: 0.6 }));
      head.position.set(0, 0.16, 0.12);
      const beak = new THREE.Mesh(geo('chK', () => new THREE.ConeGeometry(0.03, 0.07, 8)), mat('chKm', { color: 0xe2703a, roughness: 0.6 }));
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.16, 0.21);
      g.add(body, head, beak);
      g.traverse((o) => (o.castShadow = true));
      return g;
    },
  }),
  ballItem({
    id: 'feather', name: 'Feather', icon: '🪶', tip: '5 g of pure menace', r: 0.09, m: 0.005, speed: 7, chargeBoost: 0.5, color: 0xfdfbf5, rest: 0.1,
    linDamp: 3, grav: 0.12, spin: 2,
    mesh: () => {
      const m = new THREE.Mesh(geo('fea', () => new THREE.BoxGeometry(0.2, 0.006, 0.055)), mat('feaM', { color: 0xfdfbf5, roughness: 0.9 }));
      m.castShadow = true;
      return m;
    },
    collider: (ctx) => ctx.RAPIER.ColliderDesc.cuboid(0.1, 0.004, 0.028),
  }),
  ballItem({ id: 'boulder', name: 'Boulder', icon: '🗿', tip: '950 kg. Goodbye tower.', r: 0.45, m: 950, speed: 13, chargeBoost: 0.9, color: 0x7e7a72, rest: 0.02, mesh: () => new THREE.Mesh(geo('bldr', () => new THREE.DodecahedronGeometry(0.5, 1)), mat('bldrM', { color: 0x7e7a72, roughness: 0.95 })), vol: 0.45, spin: 1 }),
  {
    id: 'car', name: 'Car', icon: '🚗', cat: 'throw', hold: 'power', tip: '1.3 tonnes, airborne',
    fire(ctx, target, charge) {
      const { origin, vel } = throwAt(ctx, target, 16 + charge * 16);
      const dir = vel.clone().normalize();
      const yaw = Math.atan2(dir.x, dir.z) + Math.PI / 2;
      spawnProj(ctx, {
        pos: origin, vel, mesh: carMesh(), mass: 1300,
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
        colliderDesc: ctx.RAPIER.ColliderDesc.cuboid(0.9, 0.32, 0.43),
        restitution: 0.1, ccd: true, volume: 0.9, contactForce: 8000, spin: 0.5,
      });
      ctx.audio.whoosh(0.6, 0.25);
    },
  },
  {
    id: 'minigun', name: 'Minigun', icon: '🔫', cat: 'throw', hold: 'stream', tip: 'hold to spray',
    streamInterval: 0.07,
    fire(ctx, target) {
      const { origin, vel } = throwAt(ctx, target, 150);
      vel.x += (Math.random() - 0.5) * 4; vel.y += (Math.random() - 0.5) * 4; vel.z += (Math.random() - 0.5) * 4;
      spawnProj(ctx, {
        pos: origin, vel, mesh: sphereMesh(0.035, 0xd9b45a, { rough: 0.3, metal: 0.8 }),
        mass: 0.05, colliderDesc: ctx.RAPIER.ColliderDesc.ball(0.035),
        restitution: 0.3, ccd: true, volume: 0.0002, ttl: 6,
        data: { tag: 'bullet' },
      });
      burst(ctx, { pos: origin, count: 3, speed: 2, life: 0.15, size: 0.25, colors: ['#ffdf8a'], gravity: 0, jitter: 0.05 });
      ctx.audio.pew();
    },
  },

  // ---------------- DROP ----------------
  dropItem({
    id: 'anvil', name: 'Anvil', icon: '🛠️', tip: '60 kg from the sky', m: 60, vol: 0.02,
    mesh: anvilMesh, collider: (ctx) => ctx.RAPIER.ColliderDesc.cuboid(0.31, 0.13, 0.13),
  }),
  dropItem({
    id: 'piano', name: 'Piano', icon: '🎹', tip: '320 kg, fortissimo', m: 320, vol: 0.25,
    mesh: pianoMesh, collider: (ctx) => ctx.RAPIER.ColliderDesc.cuboid(0.475, 0.31, 0.21),
  }),
  dropItem({
    id: 'safe', name: 'Safe', icon: '🔐', tip: 'half a tonne of steel', m: 500, vol: 0.14,
    mesh: safeMesh, collider: (ctx) => ctx.RAPIER.ColliderDesc.cuboid(0.25, 0.275, 0.25),
  }),
  {
    id: 'hail', name: 'Hailstorm', icon: '🧊', cat: 'drop', hold: 'amount', tip: 'hold for a bigger storm',
    fire(ctx, target, charge) {
      const n = Math.round(24 + charge * 90);
      let i = 0;
      addActor(ctx, {
        acc: 0,
        update(h) {
          this.acc += h * (n / 2.2);
          while (this.acc >= 1 && i < n) {
            this.acc -= 1; i++;
            const r = 0.028 + Math.random() * 0.03;
            spawnProj(ctx, {
              pos: target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, 12 + Math.random() * 3, (Math.random() - 0.5) * 6)),
              vel: new THREE.Vector3((Math.random() - 0.5) * 2, -24, (Math.random() - 0.5) * 2),
              mesh: sphereMesh(r, 0xe8f4fa, { rough: 0.15 }),
              mass: 917 * (4 / 3) * Math.PI * r ** 3,
              colliderDesc: ctx.RAPIER.ColliderDesc.ball(r),
              restitution: 0.45, ccd: true, volume: 0.0004, ttl: 7 + Math.random() * 3,
            });
          }
          return i < n;
        },
      });
      ctx.audio.whoosh(1.2, 0.15);
    },
  },
  {
    id: 'meteor', name: 'Meteor', icon: '☄️', cat: 'drop', hold: 'power', tip: 'explodes on impact',
    fire(ctx, target, charge) {
      fireMeteor(ctx, target, 0.32, 420, 34 + charge * 26, 480 * (1 + charge * 1.3), 0.45 + charge * 0.3);
    },
  },
  {
    id: 'shower', name: 'Meteor Shower', icon: '🌠', cat: 'drop', hold: 'amount', tip: 'hold for armageddon',
    fire(ctx, target, charge) {
      const n = Math.round(4 + charge * 9);
      let i = 0;
      addActor(ctx, {
        acc: 0.8,
        update(h) {
          this.acc += h * (n / 2.6);
          while (this.acc >= 1 && i < n) {
            this.acc -= 1; i++;
            const off = new THREE.Vector3((Math.random() - 0.5) * 7, 0, (Math.random() - 0.5) * 7);
            fireMeteor(ctx, target.clone().add(off), 0.16, 60, 38, 200, 0.3);
          }
          return i < n;
        },
      });
    },
  },

  // ---------------- EXPLOSIVE ----------------
  {
    id: 'firework', name: 'Firework', icon: '🎆', cat: 'boom', hold: 'power', tip: 'a pastel bang',
    fire(ctx, target, charge) {
      const origin = launchOrigin(ctx);
      const ent = spawnProj(ctx, {
        pos: origin, vel: new THREE.Vector3(0, 2, 0), mesh: rocketMesh(0.7, 0xf2c3e0),
        mass: 0.5, colliderDesc: ctx.RAPIER.ColliderDesc.cuboid(0.05, 0.2, 0.05),
        gravityScale: 0, collisionEvents: true, volume: 0.002,
        data: { explosive: true },
      });
      homingActor(ctx, ent, target, 26, 2.2, () => {
        detonate(ctx, ent, 140 * (1 + charge), 0.22, 0.25);
        const t = ent.mesh.position;
        burst(ctx, {
          pos: t, count: 130, speed: 9, life: 1.1, size: 0.28, sizeEnd: 0.06,
          gravity: -3, drag: 1.2,
          colors: ['#f5b8c4', '#f9eeab', '#a9d8ee', '#c7bfee', '#bfe6b8'],
        });
      }, 0.5);
      ent.data.detonate = () => detonate(ctx, ent, 140, 0.22, 0.25);
      ctx.audio.whoosh(0.7, 0.18);
    },
  },
  {
    id: 'grenade', name: 'Grenade', icon: '💣', cat: 'boom', hold: 'power', tip: '2.3 s fuse',
    fire(ctx, target, charge) {
      const origin = launchOrigin(ctx);
      const delta = target.clone().sub(origin);
      const T = Math.min(1.6, Math.max(0.6, delta.length() / 15));
      const vel = delta.divideScalar(T);
      vel.y += 4.905 * T;
      const ent = spawnProj(ctx, {
        pos: origin, vel, mesh: sphereMesh(0.075, 0x3e4a3e, { rough: 0.35, metal: 0.4 }),
        mass: 0.4, colliderDesc: ctx.RAPIER.ColliderDesc.ball(0.075),
        restitution: 0.45, volume: 0.0018, data: { explosive: true },
      });
      const yieldP = 480 * (1 + charge);
      ent.data.detonate = () => detonate(ctx, ent, yieldP, 0.35, 0.4);
      addActor(ctx, {
        t: 2.3,
        update(h) {
          this.t -= h;
          if (ent.dead) return false;
          if (this.t <= 0) { ent.data.detonate(); return false; }
          return true;
        },
      });
      ctx.audio.popSound();
    },
  },
  {
    id: 'tnt', name: 'TNT', icon: '🧨', cat: 'boom', hold: 'power', tip: 'short fuse, big bang',
    fire(ctx, target, charge) {
      const { origin, vel } = throwAt(ctx, target, 15 + charge * 10);
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const stick = new THREE.Mesh(geo('tntS', () => new THREE.CylinderGeometry(0.045, 0.045, 0.26, 10)), mat('tntM', { color: 0xc23b2e, roughness: 0.6 }));
        stick.position.x = (i - 1) * 0.085;
        g.add(stick);
      }
      const band = new THREE.Mesh(geo('tntB', () => new THREE.BoxGeometry(0.28, 0.06, 0.11)), mat('tntBm', { color: 0x3a3a3e, roughness: 0.7 }));
      g.add(band);
      g.traverse((o) => (o.castShadow = true));
      const ent = spawnProj(ctx, {
        pos: origin, vel, mesh: g, mass: 1.2,
        colliderDesc: ctx.RAPIER.ColliderDesc.cuboid(0.14, 0.13, 0.06),
        restitution: 0.2, volume: 0.005, data: { explosive: true },
      });
      const yieldP = 1500 * (1 + charge * 0.8);
      ent.data.detonate = () => detonate(ctx, ent, yieldP, 0.6, 0.6);
      addActor(ctx, {
        t: 1.7,
        update(h) {
          this.t -= h;
          if (ent.dead) return false;
          if (this.t <= 0) { ent.data.detonate(); return false; }
          const p = ent.mesh.position;
          burst(ctx, { pos: { x: p.x, y: p.y + 0.16, z: p.z }, count: 2, speed: 0.8, life: 0.25, size: 0.14, colors: ['#ffd27a', '#fff3c4'], gravity: 1, jitter: 0.02 });
          return true;
        },
      });
      ctx.audio.whoosh(0.3, 0.1);
    },
  },
  {
    id: 'rocket', name: 'Rocket', icon: '🚀', cat: 'boom', hold: 'power', tip: 'guided, armour-piercing',
    fire(ctx, target, charge) {
      const origin = launchOrigin(ctx);
      const ent = spawnProj(ctx, {
        pos: origin, vel: new THREE.Vector3(0, 0, 0), mesh: rocketMesh(1.15),
        mass: 12, colliderDesc: ctx.RAPIER.ColliderDesc.cuboid(0.09, 0.3, 0.09),
        gravityScale: 0, collisionEvents: true, ccd: true, volume: 0.008,
        data: { explosive: true },
      });
      const yieldP = 1050 * (1 + charge * 1.4);
      ent.data.detonate = () => detonate(ctx, ent, yieldP, 0.55 + charge * 0.25, 0.55);
      homingActor(ctx, ent, target, 42, 6, () => ent.data.detonate(), 0.35, true);
      ent.onCollision = () => ent.data.detonate();
      ctx.audio.whoosh(0.9, 0.3);
    },
  },
  {
    id: 'barrel', name: 'Explosive Barrel', icon: '🛢️', cat: 'boom', hold: 'power', tip: 'toss it, then shoot it',
    fire(ctx, target, charge) {
      const { origin, vel } = throwAt(ctx, target, 8 + charge * 6);
      const g = new THREE.Group();
      const body = new THREE.Mesh(geo('brlB', () => new THREE.CylinderGeometry(0.22, 0.22, 0.6, 18)), mat('brlM', { color: 0xc2402e, roughness: 0.45, metalness: 0.3 }));
      const stripe = new THREE.Mesh(geo('brlS', () => new THREE.CylinderGeometry(0.225, 0.225, 0.1, 18)), mat('brlSm', { color: 0xf5e9c8, roughness: 0.5 }));
      g.add(body, stripe);
      g.traverse((o) => (o.castShadow = true));
      const ent = spawnProj(ctx, {
        pos: origin, vel, mesh: g, mass: 40,
        colliderDesc: ctx.RAPIER.ColliderDesc.cylinder(0.3, 0.22),
        restitution: 0.15, volume: 0.09, spin: 1,
        contactForce: 34000, collisionEvents: true,
        data: { explosive: true },
      });
      ent.data.detonate = () => detonate(ctx, ent, 900, 0.5, 0.5);
      ent.onContactForce = (mag) => { if (mag > 34000) ent.data.detonate(); };
      ent.onCollision = (other) => { if (other?.data?.tag === 'bullet') ent.data.detonate(); };
      ctx.audio.whoosh(0.4, 0.12);
    },
  },
  {
    id: 'nuke', name: 'Nuke', icon: '☢️', cat: 'boom', hold: 'power', tip: 'the big one',
    fire(ctx, target, charge) {
      const pos = target.clone().add(new THREE.Vector3(0, 17, 0));
      const g = new THREE.Group();
      const body = new THREE.Mesh(geo('nkB', () => new THREE.CapsuleGeometry(0.3, 0.7, 6, 16)), mat('nkM', { color: 0x6d7a3a, roughness: 0.5, metalness: 0.3 }));
      const finM = mat('nkF', { color: 0x50592a, roughness: 0.6 });
      for (let i = 0; i < 4; i++) {
        const fin = new THREE.Mesh(geo('nkFg', () => new THREE.BoxGeometry(0.04, 0.35, 0.22)), finM);
        const a = (i / 4) * Math.PI * 2;
        fin.position.set(Math.cos(a) * 0.22, -0.55, Math.sin(a) * 0.22);
        fin.rotation.y = -a;
        g.add(fin);
      }
      g.add(body);
      g.traverse((o) => (o.castShadow = true));
      const ent = spawnProj(ctx, {
        pos, quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
        vel: new THREE.Vector3(0, -6, 0), mesh: g, mass: 4000,
        colliderDesc: ctx.RAPIER.ColliderDesc.cylinder(0.65, 0.3),
        gravityScale: 0.55, collisionEvents: true, ccd: true, volume: 0.3,
      });
      const yieldP = 24000 * (1 + charge * 0.6);
      ent.onCollision = () => {
        if (ent.data.exploded) return;
        const t = ent.body.translation();
        const p = new THREE.Vector3(t.x, t.y, t.z);
        detonate(ctx, ent, yieldP, 1, 1);
        // whiteout + mushroom column
        const wo = document.getElementById('whiteout');
        wo.style.transition = 'none'; wo.style.opacity = '0.95';
        requestAnimationFrame(() => requestAnimationFrame(() => {
          wo.style.transition = 'opacity 2.4s ease-out'; wo.style.opacity = '0';
        }));
        ctx.audio.rumble(4);
        addEmitter(ctx, 2.8, 90, (c) => {
          const h = Math.random();
          burst(c, {
            pos: { x: p.x + (Math.random() - 0.5) * 0.8, y: p.y + h * 9, z: p.z + (Math.random() - 0.5) * 0.8 },
            count: 2, speed: h > 0.75 ? 3.5 : 0.7, life: 2.6, size: 1.6 + h * 2.4, sizeEnd: 4.5,
            gravity: 1.6, drag: 1.4, additive: false, alpha: 0.5,
            colors: h < 0.25 ? ['#ff9a4d', '#ffce7a'] : ['#8c8880', '#a8a49b'], endColor: '#c9c4ba', up: 2,
          });
        });
      };
      ctx.audio.whoosh(1.4, 0.2);
    },
  },

  // ---------------- FORCES ----------------
  {
    id: 'wind', name: 'Wind Gust', icon: '💨', cat: 'force', hold: 'power', tip: 'blows from your viewpoint',
    fire(ctx, target, charge) {
      const dir = new THREE.Vector3();
      ctx.camera.getWorldDirection(dir);
      dir.y = 0; dir.normalize();
      const S = 140 + charge * 820;
      const ttl = 2 + charge * 2.5;
      let t = 0;
      addActor(ctx, {
        update(h) {
          t += h;
          if (t > ttl) return false;
          const gust = 0.55 + 0.45 * Math.sin(t * 6.3) + 0.25 * Math.sin(t * 13.7);
          const envl = Math.min(1, t * 3) * Math.min(1, (ttl - t) * 1.5);
          forEachDynamic(ctx, (e) => {
            const area = Math.pow(Math.max(0.0005, e.volume), 2 / 3);
            const F = S * area * gust * envl;
            e.body.applyImpulse({ x: dir.x * F * h, y: F * h * 0.06, z: dir.z * F * h }, true);
          });
          return true;
        },
      });
      // streaking wind particles
      const side = new THREE.Vector3().crossVectors(dir, _up);
      addEmitter(ctx, ttl, 70, (c) => {
        const p = target.clone()
          .addScaledVector(dir, -9)
          .addScaledVector(side, (Math.random() - 0.5) * 10);
        p.y = 0.4 + Math.random() * 5;
        burst(c, {
          pos: p, count: 1, speed: 0.5, life: 0.9, size: 0.34, sizeEnd: 0.1,
          dir: { x: dir.x * (14 + charge * 10), y: 0, z: dir.z * (14 + charge * 10) },
          gravity: 0, drag: 0.1, colors: ['#ffffff'], additive: false, alpha: 0.35,
        });
      });
      ctx.audio.whoosh(1.1, 0.22 + charge * 0.15);
    },
  },
  {
    id: 'tornado', name: 'Tornado', icon: '🌪️', cat: 'force', hold: 'power', tip: 'wandering vortex',
    fire(ctx, target, charge) {
      const center = target.clone();
      const R = 3.4;
      const S = 500 + charge * 700;
      const ttl = 6 + charge * 4;
      let t = 0;
      const wander = Math.random() * Math.PI * 2;
      addActor(ctx, {
        update(h) {
          t += h;
          if (t > ttl) return false;
          center.x += Math.cos(wander + t * 0.7) * 0.8 * h;
          center.z += Math.sin(wander + t * 0.9) * 0.8 * h;
          forEachDynamic(ctx, (e) => {
            const bt = e.body.translation();
            const dx = bt.x - center.x, dz = bt.z - center.z;
            const r = Math.hypot(dx, dz);
            if (r > R || bt.y > 12) return;
            const area = Math.pow(Math.max(0.0005, e.volume), 2 / 3);
            const k = (1 - r / R);
            const tx = -dz / (r + 0.3), tz = dx / (r + 0.3);
            const m = e.body.mass();
            const lift = Math.min(S * area * k * 1.15, m * 9.81 * 1.5);
            e.body.applyImpulse({
              x: (tx * S * area * k - dx / (r + 0.3) * S * area * k * 0.45) * h,
              y: lift * h,
              z: (tz * S * area * k - dz / (r + 0.3) * S * area * k * 0.45) * h,
            }, true);
          });
          return true;
        },
      });
      addEmitter(ctx, ttl, 110, (c) => {
        const a = Math.random() * Math.PI * 2;
        const hgt = Math.random() * 7;
        const rr = 0.4 + (hgt / 7) * 2.4;
        burst(c, {
          pos: { x: center.x + Math.cos(a) * rr, y: hgt, z: center.z + Math.sin(a) * rr },
          count: 1, speed: 0.4, life: 0.75, size: 0.55, sizeEnd: 0.9,
          dir: { x: -Math.sin(a) * (6 + hgt), y: 1.5, z: Math.cos(a) * (6 + hgt) },
          gravity: 0, drag: 0.4, colors: ['#b6b1a6', '#c9c4b9'], additive: false, alpha: 0.3,
        });
      });
      ctx.audio.whoosh(1.6, 0.3);
      shake(ctx, 0.15);
    },
  },
  {
    id: 'quake', name: 'Earthquake', icon: '🫨', cat: 'force', hold: 'power', tip: 'shakes the platform',
    fire(ctx, target, charge) {
      const ttl = 3.5 + charge * 2.5;
      const amp = 0.02 + charge * 0.065;
      let t = 0;
      const home = ctx.platform.home;
      addActor(ctx, {
        update(h) {
          t += h;
          if (t > ttl) {
            ctx.platform.body.setNextKinematicTranslation(home);
            return false;
          }
          const envl = Math.min(1, t * 4) * Math.min(1, (ttl - t) * 2);
          const w = 2 * Math.PI * 3.6;
          ctx.platform.body.setNextKinematicTranslation({
            x: home.x + Math.sin(t * w) * amp * envl,
            y: home.y + Math.abs(Math.sin(t * w * 0.5)) * amp * 0.25 * envl,
            z: home.z + Math.sin(t * w * 1.31 + 1.7) * amp * envl,
          });
          wakeAll(ctx);
          shake(ctx, 0.05);
          return true;
        },
        dispose() { ctx.platform.body.setNextKinematicTranslation(home); },
      });
      ctx.audio.rumble(ttl);
    },
  },
  {
    id: 'shockwave', name: 'Shockwave', icon: '💥', cat: 'force', hold: 'power', tip: 'pure blast, no fire',
    fire(ctx, target, charge) {
      applyExplosion(ctx, target, 550 * (1 + charge * 1.5));
      ring(ctx, target, { radius: 7 + charge * 8, dur: 0.5, color: 0xffffff });
      burst(ctx, {
        pos: target, count: 40, speed: 8, life: 0.6, size: 0.5, sizeEnd: 1.2,
        gravity: -1, drag: 2, colors: ['#d8d3c8'], additive: false, alpha: 0.35, up: 3,
      });
      flash(ctx, target, 120, 0xffffff, 0.2);
      shake(ctx, 0.3 + charge * 0.3);
      ctx.audio.boom(0.3 + charge * 0.25);
    },
  },
  {
    id: 'zeus', name: 'Lightning', icon: '⚡', cat: 'force', hold: 'amount', tip: 'hold for a storm',
    fire(ctx, target, charge) {
      const n = 1 + Math.round(charge * 4);
      let i = 0, acc = 1;
      addActor(ctx, {
        update(h) {
          acc += h * 6;
          if (acc >= 1 && i < n) {
            acc = 0; i++;
            const p = i === 1 ? target.clone() : target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 5, 0, (Math.random() - 0.5) * 5));
            lightningBolt(ctx, p);
            flash(ctx, p, 400, 0xdde8ff, 0.18);
            applyExplosion(ctx, p, 260);
            burst(ctx, { pos: p, count: 26, speed: 9, life: 0.4, size: 0.2, sizeEnd: 0.04, gravity: -6, colors: ['#eef3ff', '#bcd2ff'] });
            ring(ctx, p, { radius: 3, dur: 0.35, color: 0xcdd9ff });
            ctx.audio.crack();
            shake(ctx, 0.22);
          }
          return i < n;
        },
      });
    },
  },
  {
    id: 'blackhole', name: 'Black Hole', icon: '🕳️', cat: 'force', hold: 'power', tip: 'pulls everything in',
    fire(ctx, target, charge) {
      const center = target.clone().add(new THREE.Vector3(0, 2.4, 0));
      const ttl = 4 + charge * 4;
      const mu = 130 + charge * 120;
      let t = 0;
      const orb = new THREE.Mesh(
        geo('bh', () => new THREE.SphereGeometry(0.32, 24, 18)),
        new THREE.MeshBasicMaterial({ color: 0x0a0a12 })
      );
      orb.position.copy(center);
      ctx.scene.add(orb);
      addActor(ctx, {
        update(h) {
          t += h;
          if (t > ttl) return false;
          orb.scale.setScalar(1 + 0.12 * Math.sin(t * 9));
          forEachDynamic(ctx, (e) => {
            const bt = e.body.translation();
            const dx = center.x - bt.x, dy = center.y - bt.y, dz = center.z - bt.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > 220) return;
            const d = Math.sqrt(d2);
            const a = Math.min(85, mu / Math.max(0.35, d2));
            const m = e.body.mass();
            e.body.applyImpulse({ x: (dx / d) * a * m * h, y: (dy / d) * a * m * h, z: (dz / d) * a * m * h }, true);
          });
          return true;
        },
        dispose() {
          ctx.scene.remove(orb);
          orb.material.dispose();
          flash(ctx, center, 220, 0xc9b8ff, 0.3);
          ring(ctx, center, { radius: 5, dur: 0.4, color: 0xc9b8ff });
          applyExplosion(ctx, center, 180);
          ctx.audio.boom(0.25);
        },
      });
      addEmitter(ctx, ttl, 60, (c) => {
        const a = Math.random() * Math.PI * 2;
        const rr = 1.6 + Math.random() * 2.4;
        const p = { x: center.x + Math.cos(a) * rr, y: center.y + (Math.random() - 0.5) * 2.2, z: center.z + Math.sin(a) * rr };
        burst(c, {
          pos: p, count: 1, speed: 0.2, life: 0.55, size: 0.22, sizeEnd: 0.04,
          dir: { x: (center.x - p.x) * 3.2 - Math.sin(a) * 3, y: (center.y - p.y) * 3.2, z: (center.z - p.z) * 3.2 + Math.cos(a) * 3 },
          gravity: 0, drag: 0, colors: ['#9a86e8', '#6a5acd', '#3d3660'],
        });
      });
      ctx.audio.whoosh(1.5, 0.2);
    },
  },
  {
    id: 'gravflip', name: 'Gravity Flip', icon: '🙃', cat: 'force', hold: 'power', tip: 'up is the new down',
    fire(ctx, target, charge) {
      setGravityEffect(ctx, 9.81, 1.1 + charge * 2.2);
      ctx.audio.whoosh(1, 0.25);
      shake(ctx, 0.15);
    },
  },
  {
    id: 'moon', name: 'Moon Gravity', icon: '🌙', cat: 'force', hold: 'power', tip: 'g/6 for a while',
    fire(ctx, target, charge) {
      setGravityEffect(ctx, -1.62, 5 + charge * 6);
      wakeAll(ctx);
      ctx.audio.whoosh(0.8, 0.15);
    },
  },
];

// meteor helper (single + shower)
function fireMeteor(ctx, target, r, m, speed, yieldP, fxP) {
  const from = target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 14, 16 + Math.random() * 4, (Math.random() - 0.5) * 14));
  const dir = target.clone().sub(from).normalize();
  const ent = spawnProj(ctx, {
    pos: from, vel: dir.multiplyScalar(speed),
    mesh: new THREE.Mesh(geo(`met${r}`, () => new THREE.DodecahedronGeometry(r, 0)), mat('metM', { color: 0x6b5648, roughness: 0.9 })),
    mass: m, colliderDesc: ctx.RAPIER.ColliderDesc.ball(r * 0.9),
    ccd: true, collisionEvents: true, volume: r * r * r * 4, spin: 6,
  });
  ent.data.explosive = true;
  ent.data.detonate = () => detonate(ctx, ent, yieldP, fxP, Math.min(0.6, fxP));
  ent.onCollision = () => ent.data.detonate();
  addActor(ctx, {
    update() {
      if (ent.dead) return false;
      const t = ent.body.translation();
      burst(ctx, {
        pos: t, count: 3, speed: 1.2, life: 0.4, size: r * 2.4, sizeEnd: r,
        gravity: 2, drag: 1, colors: ['#ffb45e', '#ff7a3d', '#ffd98a'], endColor: '#7a2d12', jitter: r * 0.7,
      });
      return true;
    },
  });
}

// guided flight for rockets/fireworks: accelerate toward target, orient along velocity
function homingActor(ctx, ent, target, maxSpeed, ttl, onArrive, arriveDist, trail) {
  let t = 0, speed = 6;
  addActor(ctx, {
    update(h) {
      if (ent.dead || ent.data.exploded) return false;
      t += h;
      const bt = ent.body.translation();
      const d = new THREE.Vector3(target.x - bt.x, target.y - bt.y, target.z - bt.z);
      const dist = d.length();
      if (dist < arriveDist || t > ttl) { onArrive(); return false; }
      speed = Math.min(maxSpeed, speed + 55 * h);
      d.normalize().multiplyScalar(speed);
      ent.body.setLinvel({ x: d.x, y: d.y, z: d.z }, true);
      const q = quatFromDir(d);
      ent.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      if (trail) {
        burst(ctx, {
          pos: bt, count: 2, speed: 1, life: 0.5, size: 0.3, sizeEnd: 0.7,
          gravity: 0.5, drag: 1, colors: ['#c9c4ba', '#a8a49b'], additive: false, alpha: 0.4, jitter: 0.05,
        });
        burst(ctx, { pos: bt, count: 1, speed: 0.6, life: 0.16, size: 0.32, colors: ['#ffce7a', '#ff9a4d'], gravity: 0, jitter: 0.04 });
      } else {
        burst(ctx, { pos: bt, count: 1, speed: 0.5, life: 0.35, size: 0.18, sizeEnd: 0.03, colors: ['#fff3c4', '#f5b8c4'], gravity: -1, jitter: 0.03 });
      }
      return true;
    },
  });
}

// snowball/watermelon splatter via per-frame speed watch (cheap + reliable)
function fragileWatcher(ctx) {
  addActor(ctx, {
    update() {
      for (const e of ctx.projectiles) {
        if (e.dead || !e.data?.fragile) continue;
        const v = e.body.linvel();
        const sp = Math.hypot(v.x, v.y, v.z);
        if (e.data.armed && sp < e.data.lastSpeed * 0.55 && e.data.lastSpeed > 6) {
          const t = e.body.translation();
          burst(ctx, {
            pos: t, count: 40, speed: 4.5, life: 0.8, size: 0.22, sizeEnd: 0.08,
            gravity: -6, drag: 1, colors: e.data.splatColors, additive: false, alpha: 0.9,
          });
          ctx.audio.thud(0.5);
          removeEntity(ctx, e);
          continue;
        }
        if (sp > 6) e.data.armed = true;
        e.data.lastSpeed = sp;
      }
      return true;
    },
  });
}

export function initArsenal(ctx) {
  ctx.arsenal = ITEMS;
  fragileWatcher(ctx);

  // piano plays a chord when it lands hard
  for (const item of ITEMS) {
    if (item.id === 'piano') {
      const orig = item.fire.bind(item);
      item.fire = (c, target, charge) => {
        orig(c, target, charge);
        const e = c.projectiles[c.projectiles.length - 1];
        if (e) {
          e.onContactForce = (mag) => {
            if (mag > 20000 && !e.data.chord) {
              e.data.chord = true;
              c.audio.pianoChord();
            }
          };
        }
      };
    }
  }

  // mark fragile items by wrapping their fire()
  for (const item of ITEMS) {
    if (item.id === 'snow' || item.id === 'melon') {
      const orig = item.fire.bind(item);
      item.fire = (c, target, charge) => {
        orig(c, target, charge);
        const e = c.projectiles[c.projectiles.length - 1];
        if (e) {
          e.data.fragile = true;
          e.data.lastSpeed = 0;
          e.data.splatColors = item.id === 'snow'
            ? ['#ffffff', '#eef4f8']
            : ['#e2504a', '#c02f35', '#7fb069'];
        }
      };
    }
  }

  // aiming
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  ctx.aimPoint = (clientX, clientY) => {
    const rect = ctx.canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, ctx.camera);
    const targets = [ctx.groundMesh, ctx.platform.mesh];
    for (const b of ctx.blocks) targets.push(b.mesh);
    for (const p of ctx.projectiles) targets.push(p.mesh);
    const hits = ray.intersectObjects(targets, true);
    if (hits[0]) return hits[0].point.clone();
    return ray.ray.origin.clone().addScaledVector(ray.ray.direction, 26);
  };
}
