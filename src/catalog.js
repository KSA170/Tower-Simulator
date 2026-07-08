// Block shape catalog, pastel palette, and the little 2.5D SVG icons for the palette tiles.

export const PASTELS = [
  '#f5b8c4', // pink
  '#f9d3a7', // peach
  '#f9eeab', // butter
  '#bfe6b8', // mint
  '#a9d8ee', // sky
  '#c7bfee', // lavender
  '#f2c3e0', // rose
  '#b4e6d8', // seafoam
];

// size semantics: box [w,h,d] · cyl [radius, height] · ball [radius]
// wedge [w,h,d] (right-triangle prism) · pyramid [half-base, height]
export const BLOCK_TYPES = [
  { id: 'cube-s',  name: 'Cube S',   kind: 'box',     size: [0.35, 0.35, 0.35] },
  { id: 'cube-m',  name: 'Cube M',   kind: 'box',     size: [0.55, 0.55, 0.55] },
  { id: 'cube-l',  name: 'Cube L',   kind: 'box',     size: [0.85, 0.85, 0.85] },
  { id: 'plank',   name: 'Plank',    kind: 'box',     size: [1.6, 0.22, 0.5] },
  { id: 'column',  name: 'Column',   kind: 'box',     size: [0.32, 1.4, 0.32] },
  { id: 'slab',    name: 'Slab',     kind: 'box',     size: [1.0, 0.18, 1.0] },
  { id: 'brickb',  name: 'Brick',    kind: 'box',     size: [0.7, 0.34, 0.34] },
  { id: 'cyl',     name: 'Cylinder', kind: 'cyl',     size: [0.27, 0.9] },
  { id: 'disc',    name: 'Disc',     kind: 'cyl',     size: [0.5, 0.18] },
  { id: 'ball',    name: 'Ball',     kind: 'ball',    size: [0.32] },
  { id: 'wedge',   name: 'Wedge',    kind: 'wedge',   size: [0.7, 0.42, 0.6] },
  { id: 'pyramid', name: 'Pyramid',  kind: 'pyramid', size: [0.48, 0.55] },
];

export function blockVolume(t) {
  const s = t.size;
  switch (t.kind) {
    case 'box': return s[0] * s[1] * s[2];
    case 'cyl': return Math.PI * s[0] * s[0] * s[1];
    case 'ball': return (4 / 3) * Math.PI * s[0] ** 3;
    case 'wedge': return 0.5 * s[0] * s[1] * s[2];
    case 'pyramid': return (2 * s[0] * s[0] * s[1]) / 3; // square base with corners on radius
    default: return 0.1;
  }
}

// density slider mapping (log scale) + friendly material names
export const DENSITY_MIN = 100, DENSITY_MAX = 8000;
export function sliderToDensity(v01) {
  return Math.round(DENSITY_MIN * Math.pow(DENSITY_MAX / DENSITY_MIN, v01));
}
export function densityName(d) {
  if (d < 160) return 'Foam';
  if (d < 350) return 'Balsa';
  if (d < 900) return 'Wood';
  if (d < 1600) return 'Plastic';
  if (d < 2200) return 'Brick';
  if (d < 3500) return 'Stone';
  if (d < 6000) return 'Iron';
  return 'Lead';
}

// ---------- tiny isometric-ish SVG icons ----------
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * f)));
  const g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * f)));
  const b = Math.min(255, Math.max(0, Math.round((n & 255) * f)));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export function blockIconSVG(type, color) {
  const top = shade(color, 1.12), side = shade(color, 0.82), front = color;
  const stroke = shade(color, 0.55);
  const s = type.size;
  let w, h, d;
  if (type.kind === 'box' || type.kind === 'wedge') { [w, h, d] = s; }
  else if (type.kind === 'cyl') { w = d = s[0] * 2; h = s[1]; }
  else if (type.kind === 'ball') { w = h = d = s[0] * 2; }
  else { w = d = s[0] * 2; h = s[1]; }
  const m = Math.max(w, h, d);
  const W = (w / m) * 26, H = (h / m) * 26, D = (d / m) * 16;
  const cx = 32, base = 50;
  const sw = 2;
  const common = `stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"`;

  if (type.kind === 'ball') {
    const r = W / 2 + 6;
    return `<svg viewBox="0 0 64 64"><circle cx="32" cy="34" r="${r}" fill="${front}" ${common}/><ellipse cx="${32 - r * 0.3}" cy="${34 - r * 0.35}" rx="${r * 0.28}" ry="${r * 0.18}" fill="${top}" stroke="none"/></svg>`;
  }
  if (type.kind === 'cyl') {
    const rx = W / 2 + 3, ry = Math.max(4, rx * 0.38), hh = H + 8;
    const yTop = base - hh, yBot = base;
    return `<svg viewBox="0 0 64 64"><path d="M${cx - rx},${yTop} v${hh} a${rx},${ry} 0 0 0 ${rx * 2},0 v-${hh}" fill="${front}" ${common}/><ellipse cx="${cx}" cy="${yTop}" rx="${rx}" ry="${ry}" fill="${top}" ${common}/></svg>`;
  }
  if (type.kind === 'pyramid') {
    const hw = W / 2 + 4, hh = H + 10;
    return `<svg viewBox="0 0 64 64"><path d="M${cx},${base - hh} L${cx + hw},${base - 4} L${cx},${base + 2} Z" fill="${side}" ${common}/><path d="M${cx},${base - hh} L${cx - hw},${base - 4} L${cx},${base + 2} Z" fill="${front}" ${common}/></svg>`;
  }
  if (type.kind === 'wedge') {
    const hw = W / 2 + 4, hh = H + 6, dd = D * 0.6;
    return `<svg viewBox="0 0 64 64">
      <path d="M${cx - hw},${base} L${cx + hw},${base} L${cx + hw},${base - hh} Z" fill="${front}" ${common}/>
      <path d="M${cx + hw},${base - hh} L${cx + hw + dd},${base - hh - dd * 0.5 + dd * 0.5} L${cx - hw + dd},${base - dd * 0.5} L${cx - hw},${base} Z" fill="${top}" ${common}/>
    </svg>`;
  }
  // box
  const hw = W / 2, hh = H, dd = D * 0.55;
  const x0 = cx - hw, x1 = cx + hw, y1 = base, y0 = base - hh;
  return `<svg viewBox="0 0 64 64">
    <path d="M${x0},${y0} L${x1},${y0} L${x1},${y1} L${x0},${y1} Z" fill="${front}" ${common}/>
    <path d="M${x0},${y0} L${x0 + dd},${y0 - dd * 0.55} L${x1 + dd},${y0 - dd * 0.55} L${x1},${y0} Z" fill="${top}" ${common}/>
    <path d="M${x1},${y0} L${x1 + dd},${y0 - dd * 0.55} L${x1 + dd},${y1 - dd * 0.55} L${x1},${y1} Z" fill="${side}" ${common}/>
  </svg>`;
}
