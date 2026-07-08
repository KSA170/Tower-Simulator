// Tower Simulator — entry point. Wires scene, physics, blocks, arsenal, UI.
import * as THREE from 'three';
import { initScene, buildEnvironment } from './world.js';
import { initPhysics, stepPhysics, syncMeshes } from './physics.js';
import { initEffects, updateEffects } from './effects.js';
import { initBlockPlacement, spawnBlock } from './blocks.js';
import { PASTELS } from './catalog.js';
import { initArsenal } from './arsenal.js';
import { initUI } from './ui.js';
import * as audio from './audio.js';

const CHARGE_TIME = 1.4; // seconds of holding for full power

async function boot() {
  const ctx = {
    config: { density: 600, platformSize: 6, colorMode: 'auto', colorIndex: 0 },
    tool: null,
    charging: null,
    stream: null,
    pointer: { x: 0, y: 0 },
    audio,
    THREE_MOUSE_ROTATE: THREE.MOUSE.ROTATE,
  };

  initScene(ctx);
  await initPhysics(ctx);
  buildEnvironment(ctx);
  initEffects(ctx);
  initBlockPlacement(ctx);
  initArsenal(ctx);
  initUI(ctx);

  // ---------- firing input ----------
  const chargeWrap = document.getElementById('charge-wrap');
  const chargeFill = document.getElementById('charge-fill');

  ctx.canvas.addEventListener('pointerdown', (e) => {
    audio.unlockAudio();
    if (e.button !== 0 || !ctx.tool) return;
    ctx.pointer.x = e.clientX; ctx.pointer.y = e.clientY;
    if (ctx.tool.hold === 'stream') {
      ctx.stream = { item: ctx.tool, acc: 1 };
    } else {
      ctx.charging = { t0: performance.now() };
      chargeWrap.classList.add('on');
    }
  });
  window.addEventListener('pointermove', (e) => {
    ctx.pointer.x = e.clientX; ctx.pointer.y = e.clientY;
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button !== 0) return;
    if (ctx.stream) { ctx.stream = null; return; }
    if (ctx.charging && ctx.tool) {
      const charge = Math.min(1, (performance.now() - ctx.charging.t0) / (CHARGE_TIME * 1000));
      const target = ctx.aimPoint(e.clientX, e.clientY);
      ctx.tool.fire(ctx, target, charge);
    }
    ctx.charging = null;
    chargeWrap.classList.remove('on');
  });
  window.addEventListener('blur', () => {
    ctx.stream = null;
    ctx.charging = null;
    chargeWrap.classList.remove('on');
  });

  // ---------- main loop ----------
  const clock = new THREE.Clock();
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, clock.getDelta());

    if (ctx.stream) {
      ctx.stream.acc += dt / (ctx.stream.item.streamInterval ?? 0.08);
      while (ctx.stream.acc >= 1) {
        ctx.stream.acc -= 1;
        ctx.stream.item.fire(ctx, ctx.aimPoint(ctx.pointer.x, ctx.pointer.y), 0);
      }
    }
    if (ctx.charging) {
      const c = Math.min(1, (performance.now() - ctx.charging.t0) / (CHARGE_TIME * 1000));
      chargeFill.style.width = `${c * 100}%`;
    }

    stepPhysics(ctx, dt);
    syncMeshes(ctx);
    ctx.controls.update();
    updateEffects(ctx, dt);
    ctx.renderer.render(ctx.scene, ctx.camera);
  }
  frame();

  // a small starter stack so the first thing you see already invites a knock-down
  starterTower(ctx);

  window.__ctx = ctx; // handy for debugging / automated tests
  window.__step = (seconds) => { // deterministic stepping for headless tests
    const n = Math.round(seconds * 60);
    for (let i = 0; i < n; i++) stepPhysics(ctx, 1 / 60);
    syncMeshes(ctx);
  };
}

function starterTower(ctx) {
  const cube = ctx.BLOCK_TYPES.find((t) => t.id === 'cube-m');
  const plank = ctx.BLOCK_TYPES.find((t) => t.id === 'plank');
  const q = new THREE.Quaternion();
  let c = 0;
  const color = () => PASTELS[c++ % PASTELS.length];
  for (let level = 0; level < 4; level++) {
    const base = 1.2 + level * 0.775 + 0.002;
    spawnBlock(ctx, cube, new THREE.Vector3(-0.45, base + 0.278, 0), q, color(), ctx.config.density);
    spawnBlock(ctx, cube, new THREE.Vector3(0.45, base + 0.278, 0), q, color(), ctx.config.density);
    spawnBlock(ctx, plank, new THREE.Vector3(0, base + 0.555 + 0.112, 0), q, color(), ctx.config.density);
  }
  ctx.undoStack.length = 0; // the starter stack shouldn't eat the user's undos
}

boot().catch((err) => {
  console.error(err);
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-family:system-ui;color:#a33;background:#f4f1ea;z-index:99;padding:40px;text-align:center';
  el.textContent = 'Failed to start the simulator: ' + err.message;
  document.body.appendChild(el);
});
