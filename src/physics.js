// Rapier physics wrapper: entity registry, fixed-step loop, contact events,
// explosions, and world-level force actors (wind, quake, gravity effects...).
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { thud } from './audio.js';
import { dustPuff } from './effects.js';

export const GRAVITY = -9.81;

export async function initPhysics(ctx) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
  world.timestep = 1 / 60;
  const eventQueue = new RAPIER.EventQueue(true);
  Object.assign(ctx, {
    RAPIER, world, eventQueue,
    entities: new Map(),   // collider handle -> entity
    blocks: [],            // placed blocks (entities)
    projectiles: [],       // everything thrown/dropped (entities)
    actors: [],            // {update(dt) -> false when done, dispose?()}
    removeQueue: new Set(),
    accumulator: 0,
    gravityEffect: null,   // {ttl, restore}
  });
}

// entity: { body, mesh, kind, halfY, volume, colliders:[...], onCollision?, onContactForce?, data }
export function registerEntity(ctx, ent) {
  for (const c of ent.colliders) ctx.entities.set(c.handle, ent);
  if (ent.kind === 'block') ctx.blocks.push(ent);
  else if (ent.kind === 'proj') ctx.projectiles.push(ent);
  ctx.scene.add(ent.mesh);
  return ent;
}

export function removeEntity(ctx, ent) {
  ctx.removeQueue.add(ent);
}

function reallyRemove(ctx, ent) {
  if (ent.dead) return;
  ent.dead = true;
  for (const c of ent.colliders) ctx.entities.delete(c.handle);
  ctx.world.removeRigidBody(ent.body);
  ctx.scene.remove(ent.mesh);
  ent.mesh.traverse((o) => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
  });
  const bi = ctx.blocks.indexOf(ent);
  if (bi >= 0) ctx.blocks.splice(bi, 1);
  const pi = ctx.projectiles.indexOf(ent);
  if (pi >= 0) ctx.projectiles.splice(pi, 1);
}

export function forEachDynamic(ctx, fn) {
  for (const e of ctx.blocks) if (!e.dead) fn(e);
  for (const e of ctx.projectiles) if (!e.dead) fn(e);
}

export function wakeAll(ctx) {
  forEachDynamic(ctx, (e) => e.body.wakeUp());
}

const _v = new THREE.Vector3();

// radial blast: impulse ∝ yield * area / d², like a pressure wave.
export function applyExplosion(ctx, pos, yieldPower) {
  forEachDynamic(ctx, (e) => {
    const t = e.body.translation();
    _v.set(t.x - pos.x, t.y - pos.y, t.z - pos.z);
    const d2 = Math.max(0.35, _v.lengthSq());
    const area = Math.pow(Math.max(0.001, e.volume), 2 / 3);
    let J = (yieldPower * area) / d2;
    J = Math.min(J, yieldPower * area * 2.5);
    if (J < 0.5) return;
    _v.normalize();
    // bias a bit upward so debris arcs — looks & feels like a real blast wave
    e.body.applyImpulse({ x: _v.x * J, y: (_v.y + 0.35) * J, z: _v.z * J }, true);
    e.body.applyTorqueImpulse({
      x: (Math.random() - 0.5) * J * 0.25,
      y: (Math.random() - 0.5) * J * 0.25,
      z: (Math.random() - 0.5) * J * 0.25,
    }, true);
    // sympathetic detonation: nearby explosives caught in a blast go off too
    if (e.data?.detonate && !e.data.exploded && !e.data.chainArmed && J > 60 && d2 < 30) {
      e.data.chainArmed = true;
      ctx.actors.push({
        t: 0.12 + Math.random() * 0.2,
        update(h) {
          this.t -= h;
          if (this.t <= 0) { if (!e.dead && !e.data.exploded) e.data.detonate(); return false; }
          return true;
        },
      });
    }
  });
}

// temporary gravity change (moon / flip / zero-g)
export function setGravityEffect(ctx, gy, ttl) {
  ctx.world.gravity.y = gy;
  ctx.gravityEffect = { ttl };
  wakeAll(ctx);
}

export function addActor(ctx, actor) {
  ctx.actors.push(actor);
}

export function stepPhysics(ctx, dt) {
  ctx.accumulator = Math.min(ctx.accumulator + dt, 4 / 60);
  const h = 1 / 60;
  while (ctx.accumulator >= h) {
    ctx.accumulator -= h;

    // actors (forces, fuses, vehicles...)
    for (let i = ctx.actors.length - 1; i >= 0; i--) {
      const a = ctx.actors[i];
      if (a.update(h) === false) {
        a.dispose?.();
        ctx.actors.splice(i, 1);
      }
    }

    // gravity effect timer
    if (ctx.gravityEffect) {
      ctx.gravityEffect.ttl -= h;
      if (ctx.gravityEffect.ttl <= 0) {
        ctx.world.gravity.y = GRAVITY;
        ctx.gravityEffect = null;
        wakeAll(ctx);
      }
    }

    ctx.world.step(ctx.eventQueue);

    ctx.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const e1 = ctx.entities.get(h1);
      const e2 = ctx.entities.get(h2);
      if (e1?.onCollision) e1.onCollision(e2 || null);
      if (e2?.onCollision) e2.onCollision(e1 || null);
    });

    ctx.eventQueue.drainContactForceEvents((ev) => {
      const mag = ev.maxForceMagnitude();
      const e1 = ctx.entities.get(ev.collider1());
      const e2 = ctx.entities.get(ev.collider2());
      if (e1?.onContactForce) e1.onContactForce(mag, e2 || null);
      if (e2?.onContactForce) e2.onContactForce(mag, e1 || null);
      // impact audio + dust for meaningful hits
      if (mag > 900) {
        const ent = e1 || e2;
        if (ent) {
          const intensity = Math.min(1, (mag - 900) / 26000);
          thud(intensity);
          if (mag > 6000) {
            const t = ent.body.translation();
            dustPuff(ctx, _v.set(t.x, t.y, t.z), Math.min(14, 3 + mag / 8000));
          }
        }
      }
    });
  }

  // cull fallen-off-the-world entities & flush removals
  forEachDynamic(ctx, (e) => {
    const t = e.body.translation();
    if (t.y < -12 || Math.abs(t.x) > 110 || Math.abs(t.z) > 110) ctx.removeQueue.add(e);
  });
  if (ctx.removeQueue.size) {
    for (const e of ctx.removeQueue) reallyRemove(ctx, e);
    ctx.removeQueue.clear();
  }
}

export function syncMeshes(ctx) {
  forEachDynamic(ctx, (e) => {
    const t = e.body.translation();
    const r = e.body.rotation();
    e.mesh.position.set(t.x, t.y, t.z);
    e.mesh.quaternion.set(r.x, r.y, r.z, r.w);
  });
}
