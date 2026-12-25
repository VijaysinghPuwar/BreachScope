// Textures drawn for the few bodies without a usable photo map: Europa, Titan, Phobos and
// Deimos, and Saturn's rings, whose gaps are placed at their measured radii. Everything else
// uses real pictures (see pictures.ts). Drawn with Canvas 2D ImageData loops, seeded so every
// run produces the same pixels. Planet maps are equirectangular and sample 3D noise on the
// unit sphere, so there is no seam at longitude +-180 and no pinching at the poles.

import { random } from './random';

export type DrawnSkin = 'europa' | 'titan' | 'phobos' | 'deimos';

export const RING_INNER_KM = 74_658;
export const RING_OUTER_KM = 136_775;

const DEG = Math.PI / 180;

type RGB = readonly [number, number, number];

// ---------------------------------------------------------------------------------------------
// Seeded randomness and noise

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 3D value noise with a seeded permutation table. Output is in [0, 1]. */
class Noise3 {
  private readonly p = new Uint8Array(512);
  /** Lattice values pre-permuted (h[i] = values[p[i]]) to save one lookup per corner. */
  private readonly h = new Float32Array(512);

  constructor(seed: number) {
    const rand = random(seed);
    const perm = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perm[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = perm[i]!;
      perm[i] = perm[j]!;
      perm[j] = t;
    }
    const v = new Float32Array(256);
    for (let i = 0; i < 256; i++) v[i] = rand();
    for (let i = 0; i < 512; i++) {
      this.p[i] = perm[i & 255]!;
      this.h[i] = v[this.p[i]!]!;
    }
  }

  at(x: number, y: number, z: number): number {
    // Inputs stay far above -4096, so `| 0` acts as floor after the shift.
    x += 4096;
    y += 4096;
    z += 4096;
    const fx = x | 0;
    const fy = y | 0;
    const fz = z | 0;
    const X = fx & 255;
    const Y = fy & 255;
    const Z = fz & 255;
    const u = x - fx;
    const w = y - fy;
    const t = z - fz;
    // Quintic fade keeps the first and second derivatives continuous across cells.
    const su = u * u * u * (u * (u * 6 - 15) + 10);
    const sw = w * w * w * (w * (w * 6 - 15) + 10);
    const st = t * t * t * (t * (t * 6 - 15) + 10);
    const p = this.p;
    const h = this.h;
    // Indices stay below 512: p values are at most 255 and so are X, Y and Z.
    const A = p[X]! + Y;
    const B = p[X + 1]! + Y;
    const AA = p[A]! + Z;
    const AB = p[A + 1]! + Z;
    const BA = p[B]! + Z;
    const BB = p[B + 1]! + Z;
    const a0 = h[AA]!;
    const a1 = h[AA + 1]!;
    const b0 = h[BA]!;
    const b1 = h[BA + 1]!;
    const c0 = h[AB]!;
    const c1 = h[AB + 1]!;
    const d0 = h[BB]!;
    const d1 = h[BB + 1]!;
    const x00 = a0 + (b0 - a0) * su;
    const x10 = c0 + (d0 - c0) * su;
    const x01 = a1 + (b1 - a1) * su;
    const x11 = c1 + (d1 - c1) * su;
    const y0 = x00 + (x10 - x00) * sw;
    const y1 = x01 + (x11 - x01) * sw;
    return y0 + (y1 - y0) * st;
  }

  /** Fractal sum of octaves, normalised to [0, 1]. Mean 0.5, typical spread about +-0.13. */
  fbm(x: number, y: number, z: number, octaves: number): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let f = 1;
    for (let i = 0; i < octaves; i++) {
      // Offsetting each octave avoids lattice points lining up at the origin.
      sum += amp * this.at(x * f + i * 17.31, y * f + i * 5.17, z * f + i * 11.73);
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  }
}

// ---------------------------------------------------------------------------------------------
// Small math and colour helpers

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function smooth(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

interface Out {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Unit-sphere position plus lat/lon in degrees for the current pixel. */
interface P {
  x: number;
  y: number;
  z: number;
  lat: number;
  lon: number;
}

function setC(o: Out, c: RGB, k = 1): void {
  o.r = c[0] * k;
  o.g = c[1] * k;
  o.b = c[2] * k;
}

function mixC(o: Out, c: RGB, t: number): void {
  if (t <= 0) return;
  const k = t > 1 ? 1 : t;
  o.r += (c[0] - o.r) * k;
  o.g += (c[1] - o.g) * k;
  o.b += (c[2] - o.b) * k;
}

// ---------------------------------------------------------------------------------------------
// Canvas and sphere grid

/** A DOM canvas on the page, or an OffscreenCanvas inside the texture worker. */
export type TextureCanvas = HTMLCanvasElement | OffscreenCanvas;
type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(w: number, h: number): { canvas: TextureCanvas; ctx: Context2D | null } {
  const canvas: TextureCanvas =
    typeof document === 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  let ctx: Context2D | null = null;
  try {
    ctx = canvas.getContext('2d') as Context2D | null;
  } catch {
    ctx = null;
  }
  return { canvas, ctx };
}

interface Grid {
  w: number;
  h: number;
  latS: Float64Array;
  latC: Float64Array;
  lonS: Float64Array;
  lonC: Float64Array;
  lonDeg: Float64Array;
}

function makeGrid(w: number, h: number): Grid {
  const latS = new Float64Array(h);
  const latC = new Float64Array(h);
  const lonS = new Float64Array(w);
  const lonC = new Float64Array(w);
  const lonDeg = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const lat = Math.PI / 2 - ((y + 0.5) / h) * Math.PI;
    latS[y] = Math.sin(lat);
    latC[y] = Math.cos(lat);
  }
  for (let x = 0; x < w; x++) {
    const lon = ((x + 0.5) / w) * Math.PI * 2 - Math.PI;
    lonS[x] = Math.sin(lon);
    lonC[x] = Math.cos(lon);
    lonDeg[x] = lon / DEG;
  }
  return { w, h, latS, latC, lonS, lonC, lonDeg };
}

interface Ctx {
  data: Uint8ClampedArray;
  g: Grid;
  n: Noise3;
  rand: () => number;
}

type Shade = (o: Out, p: P, i: number) => void;

function paint(c: Ctx, fn: Shade): void {
  const { data, g } = c;
  const { w, h } = g;
  const o: Out = { r: 0, g: 0, b: 0, a: 255 };
  const p: P = { x: 0, y: 0, z: 0, lat: 0, lon: 0 };
  for (let y = 0; y < h; y++) {
    const sl = g.latS[y]!;
    const cl = g.latC[y]!;
    p.y = sl;
    p.lat = 90 - ((y + 0.5) / h) * 180;
    for (let x = 0; x < w; x++) {
      p.x = cl * g.lonC[x]!;
      p.z = cl * g.lonS[x]!;
      p.lon = g.lonDeg[x]!;
      o.a = 255;
      const i = y * w + x;
      fn(o, p, i);
      const k = i * 4;
      data[k] = o.r;
      data[k + 1] = o.g;
      data[k + 2] = o.b;
      data[k + 3] = o.a;
    }
  }
}

/**
 * Visit every pixel inside a spherical cap. `s` is angular distance divided by the radius,
 * so 0 at the centre and 1 at the edge. Handles longitude wrap and caps over a pole.
 */
function forCap(
  g: Grid,
  latRad: number,
  lonRad: number,
  radius: number,
  fn: (idx: number, s: number) => void,
): void {
  const { w, h } = g;
  const cl0 = Math.cos(latRad);
  const cx = cl0 * Math.cos(lonRad);
  const cy = Math.sin(latRad);
  const cz = cl0 * Math.sin(lonRad);
  const cosR = Math.cos(radius);
  const top = latRad + radius;
  const bottom = latRad - radius;
  const y0 = Math.max(0, Math.floor(((Math.PI / 2 - top) / Math.PI) * h) - 1);
  const y1 = Math.min(h - 1, Math.ceil(((Math.PI / 2 - bottom) / Math.PI) * h) + 1);
  // Widest longitude half-span of the cap; covers every row of it.
  const overPole = top > Math.PI / 2 || bottom < -Math.PI / 2;
  const sinRatio = Math.sin(radius) / Math.max(1e-6, cl0);
  const full = overPole || sinRatio >= 1;
  const half = full ? w : (Math.asin(sinRatio) / (Math.PI * 2)) * w + 2;
  const xc = ((lonRad + Math.PI) / (Math.PI * 2)) * w;
  const xa = full || half * 2 >= w ? 0 : Math.floor(xc - half);
  const xb = full || half * 2 >= w ? w - 1 : Math.ceil(xc + half);
  for (let y = y0; y <= y1; y++) {
    const cl = g.latC[y]!;
    const sl = g.latS[y]! * cy;
    for (let xx = xa; xx <= xb; xx++) {
      const x = ((xx % w) + w) % w;
      const d = cl * (g.lonC[x]! * cx + g.lonS[x]! * cz) + sl;
      if (d < cosR) continue;
      fn(y * w + x, Math.acos(d > 1 ? 1 : d) / radius);
    }
  }
}

/** Random point on the sphere, uniform by area. Returns [latRad, lonRad]. */
function randomPoint(rand: () => number, maxLatDeg = 90): [number, number] {
  const lim = Math.sin(maxLatDeg * DEG);
  return [Math.asin((rand() * 2 - 1) * lim), rand() * Math.PI * 2 - Math.PI];
}

// ---------------------------------------------------------------------------------------------
// Craters: a height field, then a fixed-direction hillshade multiplied into the albedo

interface CraterOpts {
  count: number;
  /** Angular radius range in radians. Sizes follow a steep power law (many small, few big). */
  rMin: number;
  rMax: number;
  relief: number;
  /** Share of craters that get a bright, fresh interior. */
  fresh?: number;
  bright?: number;
  /** Per-pixel multiplier on relief, e.g. smoother maria. */
  strength?: Float32Array;
  /** Named craters: [lat deg, lon deg, radius rad]. */
  extra?: readonly (readonly [number, number, number])[];
}

function craters(c: Ctx, opts: CraterOpts): void {
  const { g, rand } = c;
  const { w, h } = g;
  const H = new Float32Array(w * h);
  const A = new Float32Array(w * h);
  const pxPerRad = h / Math.PI;
  const fresh = opts.fresh ?? 0;
  const bright = opts.bright ?? 0;

  const one = (lat: number, lon: number, r: number, isFresh: boolean): void => {
    const rPx = r * pxPerRad;
    // Big craters are shallower relative to their size.
    const depth = (rPx * 0.26) / (1 + rPx / 16);
    const rim = depth * 0.2;
    forCap(g, lat, lon, r * 1.5, (idx, s15) => {
      const s = s15 * 1.5;
      let v: number;
      if (s < 1) v = depth * (s * s - 1) + rim * s * s * s * s;
      else {
        const t = 1 - (s - 1) / 0.5;
        v = rim * t * t;
      }
      H[idx] = H[idx]! + v;
      if (isFresh && s < 1.15) A[idx] = A[idx]! + bright * (1 - s / 1.15);
    });
  };

  for (const e of opts.extra ?? []) one(e[0] * DEG, e[1] * DEG, e[2], false);
  const ratio = opts.rMax / opts.rMin;
  for (let i = 0; i < opts.count; i++) {
    const r = opts.rMin * Math.pow(ratio, Math.pow(rand(), 4.5));
    const [lat, lon] = randomPoint(rand);
    one(lat, lon, r, rand() < fresh && r < opts.rMin * 6);
  }

  const { data } = c;
  const k = opts.relief;
  const st = opts.strength;
  for (let y = 0; y < h; y++) {
    const cl = Math.max(0.15, g.latC[y]!);
    const yu = y > 0 ? y - 1 : 0;
    const yd = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const xl = x > 0 ? x - 1 : w - 1;
      const xr = x < w - 1 ? x + 1 : 0;
      // Slopes in true surface units: an x step is shorter by cos(lat) on the sphere.
      const dx = (H[y * w + xr]! - H[y * w + xl]!) / (2 * cl);
      const dy = (H[yd * w + x]! - H[yu * w + x]!) / 2;
      // Light from the upper left (north-west).
      let shade = (dx + dy) * 0.7 * k * (st ? st[i]! : 1);
      shade = shade < -0.45 ? -0.45 : shade > 0.45 ? 0.45 : shade;
      const m = (1 + shade) * (1 + A[i]!);
      const q = i * 4;
      data[q] = data[q]! * m;
      data[q + 1] = data[q + 1]! * m;
      data[q + 2] = data[q + 2]! * m;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Skins

const SOFT_SKINS: ReadonlySet<DrawnSkin> = new Set<DrawnSkin>(['titan']);

const SKINS: Record<DrawnSkin, (c: Ctx) => void> = {
  europa(c) {
    const n = c.n;
    paint(c, (o, p) => {
      const a = n.fbm(p.x * 3, p.y * 3, p.z * 3, 3);
      setC(o, [224, 216, 202], 1 + (a - 0.5) * 0.12);
      mixC(o, [180, 152, 124], smooth(0.52, 0.7, a) * 0.6);
      // Lineae: thin isolines of several noise layers form a web of crossing cracks.
      let line = 0;
      const layers = [
        [4, 0.55, 0.007],
        [7, 0.45, 0.007],
        [13, 0.3, 0.008],
      ] as const;
      for (let k = 0; k < layers.length; k++) {
        const L = layers[k]!;
        const f = L[0];
        const v = n.at(p.x * f + k * 13.7, p.y * f + 3.1, p.z * f - k * 7.9);
        const t = smooth(L[2], 0, Math.abs(v - 0.5)) * L[1];
        if (t > line) line = t;
      }
      mixC(o, [140, 100, 72], line);
    });
  },

  titan(c) {
    const n = c.n;
    paint(c, (o, p) => {
      const v = n.fbm(p.x * 2, p.y * 6, p.z * 2, 3);
      setC(o, [194, 144, 86], 1 + (v - 0.5) * 0.06);
      mixC(o, [158, 114, 74], smooth(50, 80, p.lat) * 0.5);
      mixC(o, [204, 156, 98], smooth(-30, -70, p.lat) * 0.3);
    });
  },

  phobos(c) {
    const n = c.n;
    paint(c, (o, p) => {
      const a = n.fbm(p.x * 3, p.y * 3, p.z * 3, 4);
      setC(o, [100, 94, 88], 1 + (a - 0.5) * 0.4);
    });
    craters(c, {
      count: 900,
      rMin: 0.01,
      rMax: 0.2,
      relief: 0.38,
      extra: [[-1, -49, 0.38]],
    });
  },

  deimos(c) {
    const n = c.n;
    paint(c, (o, p) => {
      const a = n.fbm(p.x * 2, p.y * 2, p.z * 2, 3);
      setC(o, [120, 112, 102], 1 + (a - 0.5) * 0.25);
    });
    craters(c, { count: 350, rMin: 0.01, rMax: 0.12, relief: 0.22 });
  },
};

/** Equirectangular: x=0 is longitude -180, x=width is +180; y=0 is latitude +90. */
export function planetTexture(skin: DrawnSkin, width = 512): TextureCanvas {
  const w = Math.max(16, Math.round(width));
  const h = Math.max(8, Math.round(w / 2));
  const { canvas, ctx } = makeCanvas(w, h);
  if (!ctx) return canvas;
  // Soft, nearly featureless skins are shaded at half size and upscaled by the canvas.
  // The result looks the same and costs a quarter of the pixel work.
  const half = SOFT_SKINS.has(skin);
  const sw = half ? Math.max(16, w >> 1) : w;
  const sh = half ? Math.max(8, h >> 1) : h;
  const tmp = half ? makeCanvas(sw, sh) : null;
  const target = tmp ? tmp.ctx : ctx;
  if (!target) return canvas;
  const img = target.createImageData(sw, sh);
  const seed = hashString(skin);
  const c: Ctx = {
    data: img.data,
    g: makeGrid(sw, sh),
    n: new Noise3(seed),
    rand: random(seed ^ 0x9e3779b9),
  };
  SKINS[skin](c);
  target.putImageData(img, 0, 0);
  if (tmp) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tmp.canvas, 0, 0, w, h);
  }
  return canvas;
}

// ---------------------------------------------------------------------------------------------
// Saturn rings

/** Opacity and colour for one radius. Writes into `o` (o.a in 0..1). */
function ringAt(o: Out, r: number, n: Noise3): void {
  const fine = n.at(r / 180, 0.5, 0.5);
  const mid = n.at(r / 700, 3.5, 1.5);
  let a: number;
  let col: RGB;
  if (r < 92_000) {
    // C ring: faint, with a few brighter plateaus in its outer half.
    a = 0.1 + 0.08 * mid + (r > 84_000 ? 0.08 * smooth(0.55, 0.7, fine) : 0);
    col = [150, 138, 122];
  } else if (r < 117_580) {
    // B ring: densest. Inner B ramps up over its first 7,000 km.
    a = 0.55 + 0.35 * smooth(92_000, 99_000, r) + 0.08 * (mid - 0.5);
    col = [212, 192, 158];
  } else if (r < 122_170) {
    // Cassini Division: nearly empty, one faint ringlet band.
    a = 0.04 + 0.05 * smooth(600, 0, Math.abs(r - 120_000));
    col = [140, 130, 118];
  } else {
    a = 0.62 - 0.12 * smooth(122_170, 136_775, r) + 0.06 * (mid - 0.5);
    col = [196, 182, 156];
    if (Math.abs(r - 133_590) < 162) a = 0;
    if (Math.abs(r - 136_505) < 21) a *= 0.15;
  }
  if (a > 0) a *= 0.85 + 0.3 * fine;
  const k = 0.92 + 0.16 * mid;
  o.r = col[0] * k;
  o.g = col[1] * k;
  o.b = col[2] * k;
  o.a = clamp01(a);
}

/** 1024 x 1 RGBA strip, left = inner radius 74,658 km, right = outer radius 136,775 km. */
export function saturnRingTexture(): TextureCanvas {
  const w = 1024;
  const { canvas, ctx } = makeCanvas(w, 1);
  if (!ctx) return canvas;
  const img = ctx.createImageData(w, 1);
  const data = img.data;
  const n = new Noise3(hashString('saturn-rings'));
  const o: Out = { r: 0, g: 0, b: 0, a: 0 };
  const span = RING_OUTER_KM - RING_INNER_KM;
  const SS = 4;
  for (let x = 0; x < w; x++) {
    // Supersample so the Encke Gap and sharp ring edges are antialiased.
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let s = 0; s < SS; s++) {
      const km = RING_INNER_KM + ((x + (s + 0.5) / SS) / w) * span;
      ringAt(o, km, n);
      r += o.r * o.a;
      g += o.g * o.a;
      b += o.b * o.a;
      a += o.a;
    }
    const q = x * 4;
    // Un-premultiply the averaged colour so faint pixels keep their hue.
    const inv = a > 0 ? 1 / a : 0;
    data[q] = r * inv;
    data[q + 1] = g * inv;
    data[q + 2] = b * inv;
    data[q + 3] = (a / SS) * 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
