// Visual effects: CPU-simulated particle pools (additive + alpha), expanding
// shockwave rings, pooled flash lights, camera shake, lightning bolts.
import * as THREE from 'three';

const POOL = 4500;

function makePool(ctx, additive) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(POOL * 3);
  const col = new Float32Array(POOL * 3);
  const attr = new Float32Array(POOL * 2); // size, alpha
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAttr', new THREE.BufferAttribute(attr, 2).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: `
      attribute vec3 aColor; attribute vec2 aAttr;
      varying vec3 vColor; varying float vAlpha;
      void main() {
        vColor = aColor; vAlpha = aAttr.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aAttr.x * (240.0 / max(0.1, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vColor; varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.12, d) * vAlpha;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vColor, a);
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  ctx.scene.add(points);
  return {
    geo, points,
    data: new Array(POOL).fill(null), // {vel, life, maxLife, size0, size1, grav, drag, col0, col1, alpha}
    cursor: 0,
    pos, col, attr,
  };
}

export function initEffects(ctx) {
  const fx = {
    add: makePool(ctx, true),
    alpha: makePool(ctx, false),
    rings: [],
    bolts: [],
    flashes: [],
    trauma: 0,
    emitters: [], // {ttl, rate, acc, emit(fx)}
  };
  // pooled point lights for explosion flashes
  for (let i = 0; i < 4; i++) {
    const l = new THREE.PointLight(0xffffff, 0, 60, 1.8);
    ctx.scene.add(l);
    fx.flashes.push({ light: l, ttl: 0, max: 1, intensity: 0 });
  }
  ctx.fx = fx;
}

const _c0 = new THREE.Color(), _c1 = new THREE.Color();

// spawn a batch of particles
export function burst(ctx, o) {
  const pool = o.additive === false ? ctx.fx.alpha : ctx.fx.add;
  const n = o.count | 0;
  const spread = o.spread ?? 1;
  const dir = o.dir || null;
  for (let i = 0; i < n; i++) {
    const idx = pool.cursor;
    pool.cursor = (pool.cursor + 1) % POOL;
    let vx = (Math.random() - 0.5), vy = (Math.random() - 0.5), vz = (Math.random() - 0.5);
    const len = Math.hypot(vx, vy, vz) || 1;
    const sp = (o.speed ?? 5) * (0.35 + Math.random() * 0.65);
    vx = (vx / len) * sp * spread; vy = (vy / len) * sp * spread; vz = (vz / len) * sp * spread;
    if (dir) { vx += dir.x; vy += dir.y; vz += dir.z; }
    if (o.up) vy += o.up * (0.5 + Math.random() * 0.5);
    const life = (o.life ?? 0.8) * (0.6 + Math.random() * 0.7);
    const colors = o.colors || ['#ffffff'];
    _c0.set(colors[(Math.random() * colors.length) | 0]);
    _c1.set(o.endColor || colors[(Math.random() * colors.length) | 0]);
    pool.data[idx] = {
      x: o.pos.x + (Math.random() - 0.5) * (o.jitter ?? 0.1),
      y: o.pos.y + (Math.random() - 0.5) * (o.jitter ?? 0.1),
      z: o.pos.z + (Math.random() - 0.5) * (o.jitter ?? 0.1),
      vx, vy, vz,
      life, maxLife: life,
      size0: o.size ?? 0.5, size1: o.sizeEnd ?? (o.size ?? 0.5) * 0.4,
      grav: o.gravity ?? -4, drag: o.drag ?? 0.5,
      r0: _c0.r, g0: _c0.g, b0: _c0.b, r1: _c1.r, g1: _c1.g, b1: _c1.b,
      alpha: o.alpha ?? 1,
    };
  }
}

export function ring(ctx, pos, opts = {}) {
  const geo = new THREE.RingGeometry(0.55, 1, 48);
  const mat = new THREE.MeshBasicMaterial({
    color: opts.color || 0xffffff, transparent: true, opacity: 0.55,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.rotation.x = -Math.PI / 2;
  m.position.copy(pos);
  m.position.y += 0.04;
  ctx.scene.add(m);
  ctx.fx.rings.push({ mesh: m, t: 0, dur: opts.dur ?? 0.55, maxR: opts.radius ?? 6 });
}

export function flash(ctx, pos, intensity = 200, color = 0xffe9c4, dur = 0.35) {
  const f = ctx.fx.flashes.find((f) => f.ttl <= 0) || ctx.fx.flashes[0];
  f.light.position.copy(pos);
  f.light.position.y += 0.6;
  f.light.color.set(color);
  f.intensity = intensity;
  f.ttl = dur;
  f.max = dur;
}

export function shake(ctx, amount) {
  ctx.fx.trauma = Math.min(1.2, ctx.fx.trauma + amount);
}

export function lightningBolt(ctx, target) {
  const pts = [];
  let p = new THREE.Vector3(target.x + (Math.random() - 0.5) * 3, target.y + 22, target.z + (Math.random() - 0.5) * 3);
  const end = new THREE.Vector3(target.x, target.y, target.z);
  const segs = 9;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const q = p.clone().lerp(end, t);
    if (i > 0 && i < segs) {
      q.x += (Math.random() - 0.5) * 1.4 * (1 - t);
      q.z += (Math.random() - 0.5) * 1.4 * (1 - t);
    }
    pts.push(q);
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color: 0xeef3ff, transparent: true, opacity: 1 });
  const line = new THREE.Line(geo, mat);
  ctx.scene.add(line);
  ctx.fx.bolts.push({ line, ttl: 0.22, max: 0.22 });
}

// continuous emitter helper (rocket trails, tornado column, ...)
export function addEmitter(ctx, ttl, rate, emit) {
  ctx.fx.emitters.push({ ttl, rate, acc: 0, emit });
}

function updatePool(pool, dt) {
  const { data, pos, col, attr } = pool;
  let any = false;
  for (let i = 0; i < POOL; i++) {
    const p = data[i];
    if (!p) { attr[i * 2 + 1] = 0; continue; }
    p.life -= dt;
    if (p.life <= 0) { data[i] = null; attr[i * 2 + 1] = 0; continue; }
    any = true;
    const dr = Math.max(0, 1 - p.drag * dt);
    p.vx *= dr; p.vz *= dr; p.vy = p.vy * dr + p.grav * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    const t = 1 - p.life / p.maxLife;
    pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
    col[i * 3] = p.r0 + (p.r1 - p.r0) * t;
    col[i * 3 + 1] = p.g0 + (p.g1 - p.g0) * t;
    col[i * 3 + 2] = p.b0 + (p.b1 - p.b0) * t;
    attr[i * 2] = p.size0 + (p.size1 - p.size0) * t;
    attr[i * 2 + 1] = p.alpha * Math.min(1, p.life / (p.maxLife * 0.35));
  }
  pool.geo.attributes.position.needsUpdate = true;
  pool.geo.attributes.aColor.needsUpdate = true;
  pool.geo.attributes.aAttr.needsUpdate = true;
  pool.points.visible = any;
}

export function updateEffects(ctx, dt) {
  const fx = ctx.fx;
  updatePool(fx.add, dt);
  updatePool(fx.alpha, dt);

  for (let i = fx.emitters.length - 1; i >= 0; i--) {
    const e = fx.emitters[i];
    e.ttl -= dt;
    if (e.ttl <= 0) { fx.emitters.splice(i, 1); continue; }
    e.acc += dt * e.rate;
    while (e.acc >= 1) { e.acc -= 1; e.emit(ctx); }
  }

  for (let i = fx.rings.length - 1; i >= 0; i--) {
    const r = fx.rings[i];
    r.t += dt;
    const k = r.t / r.dur;
    if (k >= 1) {
      ctx.scene.remove(r.mesh);
      r.mesh.geometry.dispose(); r.mesh.material.dispose();
      fx.rings.splice(i, 1);
      continue;
    }
    const s = 0.2 + k * r.maxR;
    r.mesh.scale.setScalar(s);
    r.mesh.material.opacity = 0.5 * (1 - k);
  }

  for (let i = fx.bolts.length - 1; i >= 0; i--) {
    const b = fx.bolts[i];
    b.ttl -= dt;
    if (b.ttl <= 0) {
      ctx.scene.remove(b.line);
      b.line.geometry.dispose(); b.line.material.dispose();
      fx.bolts.splice(i, 1);
      continue;
    }
    b.line.material.opacity = b.ttl / b.max;
  }

  for (const f of fx.flashes) {
    if (f.ttl > 0) {
      f.ttl -= dt;
      f.light.intensity = Math.max(0, f.intensity * (f.ttl / f.max));
    } else f.light.intensity = 0;
  }

  // camera shake (applied additively after controls update)
  fx.trauma = Math.max(0, fx.trauma - dt * 1.1);
  if (fx.trauma > 0.001) {
    const s = fx.trauma * fx.trauma;
    const t = performance.now() * 0.03;
    ctx.camera.position.x += Math.sin(t * 1.1) * 0.25 * s;
    ctx.camera.position.y += Math.sin(t * 1.7 + 2) * 0.22 * s;
    ctx.camera.position.z += Math.sin(t * 1.3 + 4) * 0.25 * s;
  }
}

// ---------- common composed effects ----------
export function explosionFX(ctx, pos, power) {
  // power 0..1-ish (nuke ~1)
  const p = Math.min(1, power);
  burst(ctx, {
    pos, count: 30 + p * 120, speed: 6 + p * 18, life: 0.5 + p * 0.5,
    size: 0.5 + p * 1.6, sizeEnd: 0.1, gravity: 2, drag: 2.2,
    colors: ['#fff3c4', '#ffc25e', '#ff8a3d', '#ff5f2e'], endColor: '#7a2d12',
  });
  burst(ctx, {
    pos, count: 18 + p * 70, speed: 2.5 + p * 7, life: 1.2 + p * 2.2,
    size: 1.2 + p * 2.6, sizeEnd: 3.2 + p * 5, gravity: 1.2, drag: 1.6,
    colors: ['#5d5a55', '#7b776f', '#96918a'], endColor: '#b8b3aa',
    additive: false, alpha: 0.42, up: 2 + p * 3,
  });
  burst(ctx, {
    pos, count: 20 + p * 60, speed: 12 + p * 26, life: 0.35 + p * 0.4,
    size: 0.16, sizeEnd: 0.03, gravity: -9, drag: 0.4,
    colors: ['#fff8e0', '#ffd27a'], endColor: '#ff6a2a',
  });
  ring(ctx, pos, { radius: 4 + p * 16, dur: 0.4 + p * 0.5, color: 0xfff1d0 });
  flash(ctx, pos, 90 + p * 380, 0xffd9a0, 0.22 + p * 0.3);
  shake(ctx, 0.18 + p * 0.75);
}

export function dustPuff(ctx, pos, n = 8, col = '#b9b4ab') {
  burst(ctx, {
    pos, count: n, speed: 1.6, life: 0.7, size: 0.5, sizeEnd: 1.3,
    gravity: -0.4, drag: 2, colors: [col], endColor: '#cfcac2',
    additive: false, alpha: 0.3, up: 1,
  });
}
