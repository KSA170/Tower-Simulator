# 🏗️ Tower Simulator

A 3D block-tower physics sandbox: build a tower out of pastel blocks on a grey
platform, then knock it down with an arsenal of 39 objects and forces —
from a tennis ball to a nuke.

**Play it:** open `dist/index.html` in any modern browser. Everything
(rendering, physics, sounds) is bundled into that one file — no server needed.

## Features

- **Real physics** — [Rapier](https://rapier.rs) rigid-body engine (WASM).
  Blocks placed half off an edge tip over; tall skinny towers wobble and
  collapse; heavy blocks resist a breeze but not a wrecking boulder.
- **12 block shapes** — cubes, planks, columns, slabs, cylinders, discs,
  balls, wedges, pyramids — in 8 pastel colours, placed by drag-and-drop
  (scroll or <kbd>R</kbd> rotates while dragging).
- **Adjustable weight** — a density slider from Foam (100 kg/m³) to Lead
  (8000 kg/m³) for new blocks, with one-click apply to existing ones.
- **Adjustable platform** — 2 m to 12 m square, resizable live.
- **39-item arsenal**, all with real-world-ish masses and speeds:
  - *Throw:* tennis/golf/base/foot/basket/beach/bouncy balls, snowball,
    brick, rock, bowling ball, cannonball, watermelon, arrow, rubber
    chicken, feather, boulder, car, minigun
  - *Drop:* anvil, piano, safe, hailstorm, meteor, meteor shower
  - *Explosives:* firework, grenade, TNT, rocket, explosive barrel, nuke
  - *Forces:* wind gust, tornado, earthquake, shockwave, lightning,
    black hole, gravity flip, moon gravity
- **Click to use, hold to charge** — holding the mouse button increases
  power (or amount, for storms); the minigun fires while held.
- Explosions apply a real 1/r² blast impulse, chain-detonate nearby
  explosives, and come with fireballs, smoke, shockwave rings, camera
  shake and procedurally synthesized sound.

## Development

```bash
npm install
node build.mjs   # bundles src/ into dist/index.html (standalone)
```

Source layout:

| file | role |
| --- | --- |
| `src/world.js` | three.js scene, lighting, ground + resizable platform |
| `src/physics.js` | Rapier world, entity registry, explosions, force actors |
| `src/blocks.js` | block geometry/colliders, drag-and-drop placement ghost |
| `src/arsenal.js` | all 39 weapons/forces |
| `src/effects.js` | particle pools, rings, flashes, lightning, camera shake |
| `src/audio.js` | procedural WebAudio sound effects |
| `src/ui.js` | panels, sliders, tool state |
| `src/main.js` | bootstrapping and the main loop |
