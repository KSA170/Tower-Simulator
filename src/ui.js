// DOM panels: block palette, sliders, arsenal grid, top-bar buttons, tool state.
import { BLOCK_TYPES, PASTELS, blockIconSVG, sliderToDensity, densityName, blockVolume } from './catalog.js';
import { setPlatformSize, PLATFORM_TOP } from './world.js';
import { removeEntity } from './physics.js';

const CATS = [
  ['throw', 'Throw'],
  ['drop', 'Drop from above'],
  ['boom', 'Explosives'],
  ['force', 'Forces of nature'],
];

export function initUI(ctx) {
  const $ = (id) => document.getElementById(id);

  // ---------- block palette ----------
  const grid = $('block-grid');
  BLOCK_TYPES.forEach((type, i) => {
    const tile = document.createElement('div');
    tile.className = 'block-tile';
    const color = PASTELS[i % PASTELS.length];
    tile.innerHTML = `${blockIconSVG(type, color)}<div class="bt-name">${type.name}</div>`;
    tile.title = `${type.name} — drag onto the platform`;
    tile.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      disarm();
      ctx.startBlockDrag(type, e);
    });
    grid.appendChild(tile);
  });

  // ---------- weight slider ----------
  const wSlider = $('weight-slider');
  const wLabel = $('weight-label');
  const setFill = (el) => {
    const p = ((el.value - el.min) / (el.max - el.min)) * 100;
    el.style.setProperty('--fill', `${p}%`);
  };
  const updateWeight = () => {
    const d = sliderToDensity(wSlider.value / 100);
    ctx.config.density = d;
    const sample = blockVolume(BLOCK_TYPES[1]) * d; // Cube M reference
    wLabel.textContent = `${densityName(d)} · ${d} kg/m³ (cube ≈ ${sample < 10 ? sample.toFixed(1) : Math.round(sample)} kg)`;
    setFill(wSlider);
  };
  wSlider.addEventListener('input', updateWeight);
  updateWeight();

  $('btn-apply-weight').addEventListener('click', () => {
    for (const b of ctx.blocks) {
      b.colliders[0].setDensity(ctx.config.density);
      b.body.wakeUp();
    }
  });

  // ---------- colour swatches ----------
  const sw = $('swatches');
  const mkSwatch = (label, value, title) => {
    const el = document.createElement('div');
    el.className = 'swatch';
    if (value === 'auto') el.textContent = '🎲';
    else el.style.background = value;
    el.title = title;
    el.addEventListener('click', () => {
      ctx.config.colorMode = value;
      sw.querySelectorAll('.swatch').forEach((s) => s.classList.remove('sel'));
      el.classList.add('sel');
    });
    sw.appendChild(el);
    return el;
  };
  mkSwatch('auto', 'auto', 'cycle through all pastels').classList.add('sel');
  for (const c of PASTELS) mkSwatch(c, c, c);

  // ---------- platform slider ----------
  const pSlider = $('platform-slider');
  const pLabel = $('platform-label');
  const updatePlatform = () => {
    const s = parseFloat(pSlider.value);
    pLabel.textContent = `${s.toFixed(1)} m`;
    ctx.config.platformSize = s;
    setPlatformSize(ctx, s);
    setFill(pSlider);
  };
  pSlider.addEventListener('input', updatePlatform);
  setFill(pSlider);
  pLabel.textContent = `${parseFloat(pSlider.value).toFixed(1)} m`;

  // ---------- arsenal ----------
  const scroll = $('arsenal-scroll');
  const itemEls = new Map();
  for (const [cat, label] of CATS) {
    const h = document.createElement('div');
    h.className = 'ars-cat';
    h.textContent = label;
    scroll.appendChild(h);
    const g = document.createElement('div');
    g.className = 'ars-grid';
    for (const item of ctx.arsenal.filter((it) => it.cat === cat)) {
      const el = document.createElement('div');
      el.className = 'ars-item';
      el.innerHTML = `<div class="ai-icon">${item.icon}</div><div class="ai-name">${item.name}</div>`;
      el.title = item.tip + (item.hold === 'stream' ? ' — hold to fire' : ' — hold to charge');
      el.addEventListener('click', () => (ctx.tool === item ? disarm() : arm(item)));
      g.appendChild(el);
      itemEls.set(item.id, el);
    }
    scroll.appendChild(g);
  }

  const chip = $('tool-chip');
  const hintline = $('hintline');
  const arm = (item) => {
    ctx.tool = item;
    itemEls.forEach((el) => el.classList.remove('sel'));
    itemEls.get(item.id).classList.add('sel');
    ctx.canvas.classList.add('armed');
    ctx.controls.mouseButtons.LEFT = null;
    $('tc-label').textContent = `${item.icon} ${item.name}`;
    $('tc-hint').textContent = item.hold === 'stream' ? 'hold to fire' : 'click scene · hold to charge';
    chip.classList.add('on');
    hintline.style.display = 'none';
  };
  const disarm = () => {
    ctx.tool = null;
    ctx.charging = null;
    ctx.stream = null;
    itemEls.forEach((el) => el.classList.remove('sel'));
    ctx.canvas.classList.remove('armed');
    ctx.controls.mouseButtons.LEFT = ctx.THREE_MOUSE_ROTATE;
    chip.classList.remove('on');
    hintline.style.display = '';
  };
  ctx.disarm = disarm;
  $('tc-close').addEventListener('click', disarm);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') disarm();
  });

  // ---------- top bar ----------
  $('btn-undo').addEventListener('click', () => {
    while (ctx.undoStack.length) {
      const e = ctx.undoStack.pop();
      if (!e.dead) { removeEntity(ctx, e); break; }
    }
  });
  $('btn-clear-blocks').addEventListener('click', () => {
    for (const b of [...ctx.blocks]) removeEntity(ctx, b);
  });
  $('btn-clear-stuff').addEventListener('click', () => {
    for (const p of [...ctx.projectiles]) removeEntity(ctx, p);
  });
  const muteBtn = $('btn-mute');
  muteBtn.addEventListener('click', () => {
    const m = !ctx.audio.isMuted();
    ctx.audio.setMuted(m);
    muteBtn.textContent = m ? '🔇' : '🔊';
  });
  const help = $('help-card');
  $('btn-help').addEventListener('click', () => help.classList.toggle('hidden'));
  $('btn-start').addEventListener('click', () => {
    help.classList.add('hidden');
    ctx.audio.unlockAudio();
  });

  // ---------- stats ----------
  const statBlocks = $('stat-blocks');
  const statHeight = $('stat-height');
  setInterval(() => {
    statBlocks.textContent = `${ctx.blocks.length} block${ctx.blocks.length === 1 ? '' : 's'}`;
    let top = 0;
    const half = ctx.platform.size / 2 + 1;
    for (const b of ctx.blocks) {
      const t = b.body.translation();
      if (Math.abs(t.x) < half && Math.abs(t.z) < half && t.y > PLATFORM_TOP - 0.3) {
        top = Math.max(top, t.y + b.halfY - PLATFORM_TOP);
      }
    }
    statHeight.textContent = `${top.toFixed(1)} m`;
  }, 250);
}
