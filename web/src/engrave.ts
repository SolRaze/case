// engraving drawn by the part itself: load.ts says how hard each spot works, the lines, rings or cells follow from that, and imported art sits over them.
// Everything is one height field on the part's own surface, pressed in along its normals, so a closed part stays closed. Pure maths; engrave.worker.ts runs it
import { cellsOf, loadsOf, netOf, type Mark, type Solid, type Vec } from './load.ts';

export const LOOKS = ['flow', 'ripple', 'bone', 'weave', 'cracks', 'contour', 'scales', 'dots', 'none'] as const;
export type Look = (typeof LOOKS)[number];
export const LINES = ['fine', 'regular', 'bold', 'heavy'] as const;
export type Line = (typeof LINES)[number];
/** imported art: alpha over a square of side px, 1 where it cuts; laid over the part at p facing n, size mm across, turn degrees */
export type Art = { px: number; ink: Uint8Array; p: Vec; n: Vec; size: number; turn: number };
export type Recipe = { marks: Mark[]; look: Look; line: Line; /** share of the deepest the line weight cuts */ depth: number; /** hardest working share of the surface left plain */ bare: number; drop?: boolean; /** the art it was cut with, if any */ art?: KeptArt };
/** art as a saved recipe holds it: its name, and its ink one bit a pixel, set where it cuts, as base64 so it goes through JSON */
export type KeptArt = Omit<Art, 'ink'> & { name: string; ink: string };
export function keepArt({ ink, ...a }: Art & { name: string }): KeptArt {
  const bits = new Uint8Array(Math.ceil(ink.length / 8));
  ink.forEach((v, i) => v > 127 && (bits[i >> 3] |= 1 << (i & 7)));
  return { ...structuredClone(a), ink: btoa(String.fromCharCode(...bits)) };
}
export function artOf({ ink, ...a }: KeptArt): Art & { name: string } {
  const bits = Uint8Array.from(atob(ink), (c) => c.charCodeAt(0));
  return { ...structuredClone(a), ink: Uint8Array.from({ length: a.px * a.px }, (_, i) => (bits[i >> 3] >> (i & 7)) & 1 ? 255 : 0) };
}

/** mm by line weight: the line at its thinnest and widest, the wall left between two, the cut's depth, a bone cell across, the longest edge of the surface it is drawn on. Each is sized so that its thinnest line and wall still print on the machines that weight is for */
const WEIGHT: Record<Line, { thin: number; wide: number; land: number; deep: number; cell: number; skin: number }> = {
  fine: { thin: 0.5, wide: 0.9, land: 0.7, deep: 0.6, cell: 2.9, skin: 0.4 },
  regular: { thin: 0.7, wide: 1.3, land: 0.95, deep: 0.8, cell: 3.8, skin: 0.5 },
  bold: { thin: 1.0, wide: 1.9, land: 1.3, deep: 1.1, cell: 5.2, skin: 0.65 },
  heavy: { thin: 1.5, wide: 2.8, land: 1.8, deep: 1.4, cell: 7.2, skin: 0.95 },
};
const WALL = 0.38; // the most of a wall's thickness a cut may take
const ROUND = 1.6; // mm
const MARGIN = 0.6; // mm of plain surface along an edge the engraving may not cross

// ---- the surface ----
const key = (a: number, b: number) => (a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a);
/** numbers by edge: a flat table, many times quicker than a Map at a million edges */
class Edges {
  k: Float64Array;
  v: Int32Array;
  n = 0;
  constructor(room: number) {
    const size = 2 ** Math.ceil(Math.log2(Math.max(64, room * 1.6)));
    (this.k = new Float64Array(size).fill(-1)), (this.v = new Int32Array(size));
  }
  private at(k: number) {
    const m = this.k.length - 1;
    const hi = Math.floor(k / 67108864);
    let i = Math.imul(hi, 0x9e3779b1) + Math.imul(k - hi * 67108864, 0x85ebca6b);
    i = Math.imul(i ^ (i >>> 16), 0xc2b2ae35);
    for (i = (i ^ (i >>> 13)) & m; this.k[i] !== -1 && this.k[i] !== k; i = (i + 1) & m);
    return i;
  }
  get(k: number) {
    const i = this.at(k);
    return this.k[i] === -1 ? undefined : this.v[i];
  }
  set(k: number, v: number) {
    const i = this.at(k);
    if (this.k[i] === -1) (this.k[i] = k), this.n++;
    this.v[i] = v;
  }
}
const COARSE = 2.5; // mm, the longest edge where nothing is cut
/** welded, then every edge longer than most mm halved until none is; fine says which of the faces, at COARSE, are cut and get the short edges */
function evened({ pos, idx }: Solid, most: number, fine: (s: Solid) => Uint8Array): Solid {
  const seen = new Map<string, number>(), P: number[] = [], at = new Int32Array(pos.length / 3);
  for (let i = 0; i < at.length; i++) {
    const k = `${Math.round(pos[i * 3] * 2e3)},${Math.round(pos[i * 3 + 1] * 2e3)},${Math.round(pos[i * 3 + 2] * 2e3)}`;
    let j = seen.get(k);
    if (j === undefined) seen.set(k, (j = P.length / 3)), P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    at[i] = j;
  }
  let T: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = at[idx[t]], b = at[idx[t + 1]], c = at[idx[t + 2]];
    if (a !== b && b !== c && c !== a) T.push(a, b, c);
  }
  const len = (a: number, b: number) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
  let tag: number[] = new Array(T.length / 3).fill(0);
  let longest = 0;
  for (let t = 0; t < T.length; t += 3) for (let i = 0; i < 3; i++) longest = Math.max(longest, len(T[t + i], T[t + ((i + 1) % 3)]));
  // the longest edges first, each round's slivers turned into even faces before the next
  const sizes = [COARSE, most];
  for (let k = 0, max = Math.max(longest / 2, COARSE); k < 2; ) {
    const last = max === sizes[k];
    for (let again = last ? 4 : 1; again; again--) {
    const cut = new Edges(T.length), N: number[] = [], tags: number[] = [];
    // an edge between a cut face and a plain one is halved from both
    if (k) for (let t = 0; t < T.length; t += 3) if (tag[t / 3]) for (let i = 0; i < 3; i++) half(T[t + i], T[t + ((i + 1) % 3)]);
    function half(a: number, b: number) {
      if (len(a, b) <= max || cut.get(key(a, b)) !== undefined) return;
      cut.set(key(a, b), P.length / 3);
      P.push((P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2);
    }
    const mid = (a: number, b: number) => {
      if (!k) half(a, b);
      return cut.get(key(a, b)) ?? -1;
    };
    for (let t = 0; t < T.length; t += 3) {
      const v = [T[t], T[t + 1], T[t + 2]], m = [mid(v[0], v[1]), mid(v[1], v[2]), mid(v[2], v[0])], n = m.filter((x) => x >= 0).length;
      if (!n) N.push(...v);
      else if (n === 3) N.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2]);
      else if (n === 1) {
        const i = m.findIndex((x) => x >= 0), a = v[i], b = v[(i + 1) % 3], c = v[(i + 2) % 3];
        N.push(a, m[i], c, m[i], b, c);
      } else {
        // the uncut edge is a-b, c the corner both cut edges meet at; the four-sided rest splits on its shorter diagonal
        const i = m.findIndex((x) => x < 0), a = v[i], b = v[(i + 1) % 3], c = v[(i + 2) % 3], bc = m[(i + 1) % 3], ca = m[(i + 2) % 3];
        N.push(ca, bc, c);
        if (len(a, bc) < len(b, ca)) N.push(a, b, bc, a, bc, ca);
        else N.push(a, b, ca, b, bc, ca);
      }
      while (tags.length < N.length / 3) tags.push(tag[t / 3]);
    }
    T = N, tag = tags;
    flip(P, T, tag);
    if (!cut.n) break;
    }
    if (!last) max = Math.max(max / 2, sizes[k]);
    else {
      for (let i = 0; i < 4; i++) relax(P, T), flip(P, T, tag);
      if (!k++) tag = Array.from(fine({ pos: Float32Array.from(P), idx: Uint32Array.from(T) })), (max = Math.max(COARSE / 2, most));
    }
  }
  return { pos: Float32Array.from(P), idx: Uint32Array.from(T) };
}
/** every vertex on level ground to the middle of its neighbours, so faces left long and thin by the file even out; edges and curves stay */
function relax(P: number[], T: number[]) {
  const N = P.length / 3, n = new Float32Array(P.length), f = new Float32Array(T.length), sum = new Float64Array(P.length), num = new Uint16Array(N), hold = new Uint8Array(N);
  const normal = (a: number, b: number, c: number, out: Float32Array, o: number) => {
    const x = P[b] - P[a], y = P[b + 1] - P[a + 1], z = P[b + 2] - P[a + 2], u = P[c] - P[a], v = P[c + 1] - P[a + 1], w = P[c + 2] - P[a + 2];
    const X = y * w - z * v, Y = z * u - x * w, Z = x * v - y * u, l = Math.hypot(X, Y, Z) || 1;
    (out[o] = X / l), (out[o + 1] = Y / l), (out[o + 2] = Z / l);
    return l;
  };
  for (let t = 0; t < T.length; t += 3) {
    const l = normal(T[t] * 3, T[t + 1] * 3, T[t + 2] * 3, f, t);
    for (let i = 0; i < 3; i++) {
      const v = T[t + i] * 3, w = T[t + ((i + 1) % 3)] * 3;
      num[v / 3]++;
      for (let a = 0; a < 3; a++) (n[v + a] += f[t + a] * l), (sum[v + a] += P[w + a]);
    }
  }
  for (let v = 0; v < n.length; v += 3) {
    const l = Math.hypot(n[v], n[v + 1], n[v + 2]) || 1;
    (n[v] /= l), (n[v + 1] /= l), (n[v + 2] /= l);
  }
  for (let e = 0; e < T.length; e++) {
    const v = T[e] * 3, t = e - (e % 3);
    if (n[v] * f[t] + n[v + 1] * f[t + 1] + n[v + 2] * f[t + 2] < LEVEL) hold[v / 3] = 1;
  }
  const was = Float64Array.from(P);
  for (let v = 0; v < N; v++) {
    if (hold[v] || !num[v]) continue;
    const i = v * 3, d = [0, 1, 2].map((a) => (sum[i + a] / num[v] - P[i + a]) * 0.6), m = d[0] * n[i] + d[1] * n[i + 1] + d[2] * n[i + 2];
    for (let a = 0; a < 3; a++) P[i + a] += d[a] - m * n[i + a];
  }
  // a move that would fold a face over is taken back
  const g = new Float32Array(3);
  for (let again = 0; again < 4; again++) {
    let bad = 0;
    for (let t = 0; t < T.length; t += 3) {
      const l = normal(T[t] * 3, T[t + 1] * 3, T[t + 2] * 3, g, 0);
      if (l > 1e-5 && g[0] * f[t] + g[1] * f[t + 1] + g[2] * f[t + 2] > 0.995) continue;
      for (let i = 0; i < 3; i++) for (let a = 0, v = T[t + i] * 3; a < 3; a++) if (P[v + a] !== was[v + a]) (P[v + a] = was[v + a]), bad++;
    }
    if (!bad) break;
  }
}
const LEVEL = 0.9994; // cosine of 2 degrees: faces this near one plane may be redrawn
/** the shared edge of two level faces turned to their other diagonal where that makes both less of a sliver; the shape stays */
function flip(P: number[], T: number[], tag: number[]) {
  const n = (a: number, b: number, c: number) => {
    const x = P[b * 3] - P[a * 3], y = P[b * 3 + 1] - P[a * 3 + 1], z = P[b * 3 + 2] - P[a * 3 + 2], u = P[c * 3] - P[a * 3], v = P[c * 3 + 1] - P[a * 3 + 1], w = P[c * 3 + 2] - P[a * 3 + 2];
    const r = [y * w - z * v, z * u - x * w, x * v - y * u], l = Math.hypot(r[0], r[1], r[2]);
    return [r[0] / l, r[1] / l, r[2] / l, l];
  };
  // the angle a b is seen under from c, as its cosine
  const see = (a: number, b: number, c: number) => {
    const x = P[a * 3] - P[c * 3], y = P[a * 3 + 1] - P[c * 3 + 1], z = P[a * 3 + 2] - P[c * 3 + 2], u = P[b * 3] - P[c * 3], v = P[b * 3 + 1] - P[c * 3 + 1], w = P[b * 3 + 2] - P[c * 3 + 2];
    return Math.atan2(Math.sqrt((y * w - z * v) ** 2 + (z * u - x * w) ** 2 + (x * v - y * u) ** 2), x * u + y * v + z * w);
  };
  for (let pass = 0; pass < 6; pass++) {
    const open = new Edges(T.length), used = new Uint8Array(T.length / 3);
    const pairs = new Int32Array(T.length);
    let np = 0;
    for (let e = 0; e < T.length; e++) {
      const k = key(T[e], T[e % 3 === 2 ? e - 2 : e + 1]), o = open.get(k);
      if (o === undefined) open.set(k, e);
      else (pairs[np++] = o), (pairs[np++] = e);
    }
    let turned = 0;
    for (let p = 0; p < np; p += 2) {
      const e = pairs[p], o = pairs[p + 1];
      const f = (e / 3) | 0, g = (o / 3) | 0;
      if (used[f] || used[g] || tag[f] !== tag[g]) continue;
      const a = T[e], b = T[e % 3 === 2 ? e - 2 : e + 1], c = T[f * 3 + ((e + 2) % 3)], d = T[g * 3 + ((o + 2) % 3)];
      // the angle test turns nearly every pair away, so it runs before the lookup in a table of every edge
      if (c === d || see(a, b, c) + see(a, b, d) <= Math.PI + 1e-3 || open.get(key(c, d)) !== undefined) continue;
      const m = n(a, b, c), q = n(b, a, d), r = n(c, d, b), s = n(d, c, a);
      const level = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2] > LEVEL;
      if (!(r[3] > 1e-9 && s[3] > 1e-9) || (m[3] > 1e-6 && q[3] > 1e-6 && !level(m, q)) || !level(r, s) || !level(r, m[3] > q[3] ? m : q)) continue;
      (T[f * 3] = c), (T[f * 3 + 1] = d), (T[f * 3 + 2] = b), (T[g * 3] = d), (T[g * 3 + 1] = c), (T[g * 3 + 2] = a);
      used[f] = used[g] = 1;
      open.set(key(c, d), 0);
      turned++;
    }
    if (turned < T.length / 3000) break;
  }
}

function normalsOf({ pos, idx }: Solid) {
  const v = new Float32Array(pos.length), f = new Float32Array(idx.length), area = new Float32Array(idx.length / 3);
  for (let t = 0; t < idx.length; t += 3) {
    const q = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const e = [0, 1, 2].map((i) => [0, 1, 2].map((a) => pos[q[(i + 1) % 3] + a] - pos[q[i] + a]));
    const n = [0, 1, 2].map((a) => e[0][(a + 1) % 3] * e[1][(a + 2) % 3] - e[0][(a + 2) % 3] * e[1][(a + 1) % 3]), l = Math.hypot(n[0], n[1], n[2]);
    area[t / 3] = l / 2;
    if (!l) continue;
    const L = e.map((x) => Math.hypot(x[0], x[1], x[2]));
    for (let i = 0; i < 3; i++) {
      const b = e[(i + 2) % 3], w = Math.acos(Math.min(1, Math.max(-1, -(e[i][0] * b[0] + e[i][1] * b[1] + e[i][2] * b[2]) / (L[i] * L[(i + 2) % 3]))));
      for (let a = 0; a < 3; a++) v[q[i] + a] += (n[a] / l) * w;
    }
    for (let a = 0; a < 3; a++) f[t + a] = n[a] / l;
  }
  for (let i = 0; i < v.length; i += 3) {
    const l = Math.hypot(v[i], v[i + 1], v[i + 2]) || 1;
    v[i] /= l, v[i + 1] /= l, v[i + 2] /= l;
  }
  return { v, f, area };
}

/** distance from a point along a direction to the first face, Infinity past far; a grid over the faces, walked cell by cell */
function caster({ pos, idx }: Solid) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) (lo[i % 3] = Math.min(lo[i % 3], pos[i] - 0.01)), (hi[i % 3] = Math.max(hi[i % 3], pos[i] + 0.01));
  const s = Math.max(0.5, Math.cbrt((hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]) / 60000));
  const n = lo.map((l, a) => Math.max(1, Math.ceil((hi[a] - l) / s)));
  const box = (t: number, f: (c: number) => void) => {
    const r = [0, 1, 2].map((a) => {
      const q = [pos[idx[t] * 3 + a], pos[idx[t + 1] * 3 + a], pos[idx[t + 2] * 3 + a]];
      return [Math.floor((Math.min(...q) - lo[a]) / s), Math.min(n[a] - 1, Math.floor((Math.max(...q) - lo[a]) / s))];
    });
    for (let z = r[2][0]; z <= r[2][1]; z++) for (let y = r[1][0]; y <= r[1][1]; y++) for (let x = r[0][0]; x <= r[0][1]; x++) f(x + n[0] * (y + n[1] * z));
  };
  const first = new Int32Array(n[0] * n[1] * n[2] + 1);
  for (let t = 0; t < idx.length; t += 3) box(t, (c) => first[c + 1]++);
  for (let i = 1; i < first.length; i++) first[i] += first[i - 1];
  const put = first.slice(), list = new Int32Array(first[first.length - 1]);
  for (let t = 0; t < idx.length; t += 3) box(t, (c) => (list[put[c]++] = t));
  return (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) => {
    const o = [ox, oy, oz], d = [dx, dy, dz], c = [0, 0, 0], step = [0, 0, 0], next = [0, 0, 0], each = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      c[a] = Math.floor((o[a] - lo[a]) / s);
      if (c[a] < 0 || c[a] >= n[a]) return Infinity;
      step[a] = Math.sign(d[a]);
      each[a] = d[a] ? s / Math.abs(d[a]) : Infinity;
      next[a] = d[a] ? (lo[a] + (c[a] + (d[a] > 0 ? 1 : 0)) * s - o[a]) / d[a] : Infinity;
    }
    for (;;) {
      const q = c[0] + n[0] * (c[1] + n[1] * c[2]), end = Math.min(next[0], next[1], next[2]);
      let best = Infinity;
      for (let i = first[q]; i < first[q + 1]; i++) {
        const t = list[i], A = idx[t] * 3, B = idx[t + 1] * 3, C = idx[t + 2] * 3;
        const ax = pos[B] - pos[A], ay = pos[B + 1] - pos[A + 1], az = pos[B + 2] - pos[A + 2], bx = pos[C] - pos[A], by = pos[C + 1] - pos[A + 1], bz = pos[C + 2] - pos[A + 2];
        const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx, det = ax * px + ay * py + az * pz;
        if (Math.abs(det) < 1e-12) continue;
        const tx = ox - pos[A], ty = oy - pos[A + 1], tz = oz - pos[A + 2], u = (tx * px + ty * py + tz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = ty * az - tz * ay, qy = tz * ax - tx * az, qz = tx * ay - ty * ax, v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const h = (bx * qx + by * qy + bz * qz) / det;
        if (h > 0 && h < best) best = h;
      }
      if (best <= end + 1e-6) return best;
      const a = next[0] <= next[1] && next[0] <= next[2] ? 0 : next[1] <= next[2] ? 1 : 2;
      c[a] += step[a];
      if (c[a] < 0 || c[a] >= n[a]) return Infinity;
      next[a] += each[a];
    }
  };
}

/** a field on the vertices averaged with its neighbours, mm wide */
function soften(s: Skin, d: Float32Array, mm: number) {
  for (let k = Math.round((mm / s.most) ** 2); k > 0; k--) {
    const e = new Float32Array(d.length), n = new Uint8Array(d.length);
    for (let i = 0; i < s.idx.length; i++) (e[s.idx[i]] += d[s.idx[i % 3 === 2 ? i - 2 : i + 1]]), n[s.idx[i]]++;
    d = e.map((v, i) => (v + 2 * d[i]) / (n[i] + 2));
  }
  return d;
}
type Skin = ReturnType<typeof skinOf>;
/** the evened surface and everything about it that no setting changes */
export function skinOf(part: Solid, line: Line, drop: boolean) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < part.pos.length; i++) (lo[i % 3] = Math.min(lo[i % 3], part.pos[i])), (hi[i % 3] = Math.max(hi[i % 3], part.pos[i]));
  const cast = caster(part);
  let most = WEIGHT[line].skin;
  /** the part's outside: a face whose way out is clear. Bores, openings and a case's pocket stay smooth */
  const outside = (q: Solid) => {
    const { f: n } = normalsOf(q);
    return Uint8Array.from({ length: q.idx.length / 3 }, (_, f) => {
      const c = [0, 1, 2].map((a) => (q.pos[q.idx[f * 3] * 3 + a] + q.pos[q.idx[f * 3 + 1] * 3 + a] + q.pos[q.idx[f * 3 + 2] * 3 + a]) / 3 + n[f * 3 + a] * 0.02);
      return +(!(drop && n[f * 3 + 2] > 0.35) && cast(c[0], c[1], c[2], n[f * 3], n[f * 3 + 1], n[f * 3 + 2]) === Infinity);
    });
  };
  let s = evened(part, most, outside);
  // a big part gets a coarser skin, or it would not fit a phone's memory
  while (s.idx.length > 1.5e6) s = evened(part, (most *= 1.4), outside);
  const { pos, idx } = s, N = pos.length / 3, F = idx.length / 3;
  const { v: nv, f: nf, area } = normalsOf(s);
  // the face across each edge
  const across = new Int32Array(idx.length).fill(-1), open = new Edges(idx.length);
  for (let e = 0; e < idx.length; e++) {
    const k = key(idx[e], idx[e % 3 === 2 ? e - 2 : e + 1]), o = open.get(k);
    if (o === undefined) open.set(k, e);
    else (across[e] = o), (across[o] = e);
  }
  // the faces around each vertex
  const first = new Int32Array(N + 1);
  for (const v of idx) first[v + 1]++;
  for (let i = 0; i < N; i++) first[i + 1] += first[i];
  const put = first.slice(), around = new Int32Array(idx.length);
  for (let e = 0; e < idx.length; e++) around[put[idx[e]]++] = (e / 3) | 0;
  const out = outside(s), thick = new Float32Array(N).fill(Infinity);
  for (let f = 0; f < F; f++) {
    const c = [0, 1, 2].map((a) => (pos[idx[f * 3] * 3 + a] + pos[idx[f * 3 + 1] * 3 + a] + pos[idx[f * 3 + 2] * 3 + a]) / 3);
    const n = [nf[f * 3], nf[f * 3 + 1], nf[f * 3 + 2]];
    const t = cast(c[0] - n[0] * 0.02, c[1] - n[1] * 0.02, c[2] - n[2] * 0.02, -n[0], -n[1], -n[2]);
    for (let i = 0; i < 3; i++) thick[idx[f * 3 + i]] = Math.min(thick[idx[f * 3 + i]], t);
  }
  /** along a sharp edge, or one rounded tighter than ROUND: the cuts keep to either side of it */
  const sharp = new Uint8Array(N);
  for (let e = 0; e < idx.length; e++) {
    const a = idx[e] * 3, b = idx[e % 3 === 2 ? e - 2 : e + 1] * 3, L = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    if (Math.hypot(nv[a] - nv[b], nv[a + 1] - nv[b + 1], nv[a + 2] - nv[b + 2]) > Math.max(L, most / 2) / ROUND) sharp[nearer(a / 3, b / 3)] = 1;
  }
  function nearer(a: number, b: number) {
    const spread = (v: number) => {
      let low = 1;
      for (let i = first[v]; i < first[v + 1]; i++) low = Math.min(low, nv[v * 3] * nf[around[i] * 3] + nv[v * 3 + 1] * nf[around[i] * 3 + 1] + nv[v * 3 + 2] * nf[around[i] * 3 + 2]);
      return low;
    };
    return spread(a) < spread(b) ? a : b;
  }
  return { pos, idx, N, F, nv, nf, area, across, first, around, out, thick, sharp, lo, hi, most };
}

/** distance over the surface from the vertices where seed is set, a front marched across the faces; past far it stays far */
function march(s: Skin, seed: (v: number) => boolean, far: number) {
  const { pos, idx, N, first, around } = s, d = new Float64Array(N).fill(far), done = new Uint8Array(N);
  const heap: [number, number][] = [];
  const add = (v: number, x: number) => {
    d[v] = x;
    let i = heap.push([x, v]) - 1;
    while (i && heap[(i - 1) >> 1][0] > heap[i][0]) [heap[i], heap[(i - 1) >> 1]] = [heap[(i - 1) >> 1], heap[i]], (i = (i - 1) >> 1);
  };
  const take = () => {
    const top = heap[0], end = heap.pop()!;
    if (heap.length) {
      heap[0] = end;
      for (let i = 0; ; ) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[i][0] <= heap[c][0]) break;
        [heap[i], heap[c]] = [heap[c], heap[i]], (i = c);
      }
    }
    return top;
  };
  const dist = (a: number, b: number) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  for (let v = 0; v < N; v++) if (seed(v)) add(v, 0);
  while (heap.length) {
    const [x, v] = take();
    if (done[v] || x > d[v]) continue;
    done[v] = 1;
    for (let i = first[v]; i < first[v + 1]; i++) {
      const f = around[i] * 3;
      for (let k = 0; k < 3; k++) {
        const c = idx[f + k];
        if (c === v || done[c]) continue;
        const w = idx[f + ((k + 1) % 3)] === v ? idx[f + ((k + 2) % 3)] : idx[f + ((k + 1) % 3)];
        let t = x + dist(v, c);
        if (done[w]) {
          // the front as a straight line through the two settled corners: the source sits where their distances say, flattened into the face
          const L = dist(v, w), a = d[v], b = d[w], p = dist(v, c), q = dist(w, c);
          const sx = (a * a - b * b + L * L) / (2 * L), sy = a * a - sx * sx, cx = (p * p - q * q + L * L) / (2 * L), cy = Math.sqrt(Math.max(0, p * p - cx * cx));
          if (sy >= 0 && L > 0) {
            const y = Math.sqrt(sy), m = sx + ((cx - sx) * y) / (y + cy || 1);
            if (m >= 0 && m <= L) t = Math.min(t, Math.hypot(cx - sx, cy + y));
            else t = Math.min(t, b + q);
          } else {
            // a straight front, the source far off
            const g = (b - a) / L;
            const m = cx - (cy * g) / Math.sqrt(1 - g * g);
            if (m >= 0 && m <= L) t = Math.min(t, a + g * cx + Math.sqrt(1 - g * g) * cy);
          }
        }
        if (t < d[c] - 1e-9) add(c, t);
      }
    }
  }
  return Float32Array.from(d);
}

/** points on the surface with their normals, found by place */
function finder(size: number) {
  const g = new Map<number, number[]>(), P: number[] = [];
  const k = (x: number, y: number, z: number) => (x + 4096) * 2 ** 26 + (y + 4096) * 2 ** 13 + z + 4096;
  return {
    P,
    add(x: number, y: number, z: number, nx: number, ny: number, nz: number, w = 0, id = 0, t = 0) {
      const i = P.push(x, y, z, nx, ny, nz, w, id, t) / 9 - 1, c = k(Math.floor(x / size), Math.floor(y / size), Math.floor(z / size));
      const l = g.get(c);
      l ? l.push(i) : g.set(c, [i]);
      return i;
    },
    /** every point in the cells within r of a place; f true stops */
    near(x: number, y: number, z: number, r: number, f: (i: number) => boolean | void) {
      const a = [x, y, z].map((v) => Math.floor((v - r) / size)), b = [x, y, z].map((v) => Math.floor((v + r) / size));
      for (let X = a[0]; X <= b[0]; X++) for (let Y = a[1]; Y <= b[1]; Y++) for (let Z = a[2]; Z <= b[2]; Z++) {
        const l = g.get(k(X, Y, Z));
        if (l) for (const i of l) if (f(i)) return true;
      }
      return false;
    },
  };
}

// ---- the load on it ----
export type Solved = ReturnType<typeof solveLoad>;
export type Loaded = ReturnType<typeof loadMap>;
const CELLS = 11000; // about a second a push on a laptop
export function solveLoad(part: Solid, marks: Mark[], drop: boolean) {
  // cells as small as the budget lets: from the part's volume, then its walls
  let h = 4, cells = cellsOf(part, h);
  const used = () => cells.fill.reduce((n, v) => n + +(v >= 0.06), 0);
  for (let i = 0; i < 6 && h > 0.7; i++) {
    const n = used(), k = Math.cbrt(n / CELLS);
    if (n > CELLS * 0.75 && n < CELLS * 1.35) break;
    h = Math.max(0.7, h * Math.min(1.6, Math.max(0.45, k)));
    cells = cellsOf(part, h);
  }
  const net = netOf(cells), loads = loadsOf(net, marks, drop);
  return { net, loads, answers: loads.map((l) => net.solve(l)) };
}
/** how hard every spot works: the worst push at each, and the way the stress runs there */
export function loadMap(solved: Solved, s: Skin) {
  const { net, answers } = solved;
  const { pos, idx, F, N, nf, area, across } = s;
  const worst = new Float32Array(F);
  let T = new Float32Array(F * 6);
  const S = new Float64Array(6);
  const part6 = new Float32Array(F * 6);
  for (const { u } of answers) {
    const vm = new Float32Array(F);
    // a few million faces over all the pushes: no array is made per face
    for (let f = 0; f < F; f++) {
      const A = idx[f * 3] * 3, B = idx[f * 3 + 1] * 3, C = idx[f * 3 + 2] * 3;
      net.stress(u, (pos[A] + pos[B] + pos[C]) / 3, (pos[A + 1] + pos[B + 1] + pos[C + 1]) / 3, (pos[A + 2] + pos[B + 2] + pos[C + 2]) / 3, nf[f * 3], nf[f * 3 + 1], nf[f * 3 + 2], S);
      vm[f] = Math.sqrt(Math.max(0, 0.5 * ((S[0] - S[1]) ** 2 + (S[1] - S[2]) ** 2 + (S[2] - S[0]) ** 2) + 3 * (S[3] ** 2 + S[4] ** 2 + S[5] ** 2)));
      for (let r = 0; r < 6; r++) part6[f * 6 + r] = S[r];
    }
    for (let f = 0; f < F; f++) {
      worst[f] = Math.max(worst[f], vm[f]);
      // the square of the stress: pull and squeeze along one line count alike, and pushes add up without cancelling
      const a = part6[f * 6], b = part6[f * 6 + 1], c = part6[f * 6 + 2], d = part6[f * 6 + 3], e = part6[f * 6 + 4], g = part6[f * 6 + 5];
      T[f * 6] += a * a + d * d + g * g, T[f * 6 + 1] += d * d + b * b + e * e, T[f * 6 + 2] += g * g + e * e + c * c;
      T[f * 6 + 3] += a * d + d * b + g * e, T[f * 6 + 4] += d * g + b * e + e * c, T[f * 6 + 5] += g * a + e * d + c * g;
    }
  }
  // spread over the neighbours, so the lines bend smoothly and no cell's edge shows
  // fifty rounds and more on a fine skin: the neighbours that count are found once, and two pairs of buffers take turns
  const near = new Int32Array(F * 3).fill(-1);
  for (let f = 0; f < F; f++)
    for (let i = 0; i < 3; i++) {
      const g = (across[f * 3 + i] / 3) | 0;
      if (across[f * 3 + i] >= 0 && nf[f * 3] * nf[g * 3] + nf[f * 3 + 1] * nf[g * 3 + 1] + nf[f * 3 + 2] * nf[g * 3 + 2] >= 0.6) near[f * 3 + i] = g;
    }
  let W = worst, T2 = new Float32Array(F * 6), W2 = new Float32Array(F);
  for (let k = 0; k < Math.round((3.6 / s.most) ** 2); k++) {
    for (let f = 0; f < F; f++) {
      let w = area[f] + 1e-6;
      for (let r = 0; r < 6; r++) T2[f * 6 + r] = T[f * 6 + r] * w;
      W2[f] = W[f] * w;
      for (let i = 0; i < 3; i++) {
        const g = near[f * 3 + i];
        if (g < 0) continue;
        const a = area[g] + 1e-6;
        for (let r = 0; r < 6; r++) T2[f * 6 + r] += T[g * 6 + r] * a;
        W2[f] += W[g] * a, (w += a);
      }
      for (let r = 0; r < 6; r++) T2[f * 6 + r] /= w;
      W2[f] /= w;
    }
    [T, T2, W, W2] = [T2, T, W2, W];
  }
  /** the way the stress runs in each face */
  const way = new Float32Array(F * 3);
  for (let f = 0; f < F; f++) {
    const n = [nf[f * 3], nf[f * 3 + 1], nf[f * 3 + 2]], m = Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0];
    let x = [n[1] * m[2] - n[2] * m[1], n[2] * m[0] - n[0] * m[2], n[0] * m[1] - n[1] * m[0]];
    const l = Math.hypot(x[0], x[1], x[2]);
    x = x.map((v) => v / l);
    const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]], t = T.subarray(f * 6, f * 6 + 6);
    const on = (p: number[], q: number[]) => p[0] * (t[0] * q[0] + t[3] * q[1] + t[5] * q[2]) + p[1] * (t[3] * q[0] + t[1] * q[1] + t[4] * q[2]) + p[2] * (t[5] * q[0] + t[4] * q[1] + t[2] * q[2]);
    const a = 0.5 * Math.atan2(2 * on(x, y), on(x, x) - on(y, y));
    for (let k = 0; k < 3; k++) way[f * 3 + k] = Math.cos(a) * x[k] + Math.sin(a) * y[k];
  }
  // each vertex: the load as drawn, 1 near the top, and its rank among the outside's area
  const load = new Float32Array(N), sum = new Float32Array(N);
  for (let e = 0; e < idx.length; e++) (load[idx[e]] += W[(e / 3) | 0] * area[(e / 3) | 0]), (sum[idx[e]] += area[(e / 3) | 0]);
  for (let v = 0; v < N; v++) load[v] /= sum[v] || 1;
  const order = Array.from({ length: F }, (_, f) => f).filter((f) => s.out[f]).sort((a, b) => W[a] - W[b]);
  const total = order.reduce((t, f) => t + area[f], 0), steps = new Float32Array(257);
  let at = 0, run = 0;
  for (const f of order) {
    run += area[f];
    while (at < 256 && run >= (total * at) / 256) steps[at++] = W[f];
  }
  steps.fill(Infinity, at);
  const rank = Float32Array.from(load, (v) => {
    let a = 0, b = 256;
    while (b - a > 1) steps[(a + b) >> 1] <= v ? (a = (a + b) >> 1) : (b = (a + b) >> 1);
    return (a + (Number.isFinite(steps[a + 1]) ? Math.min(1, Math.max(0, (v - steps[a]) / (steps[a + 1] - steps[a] || 1))) : 0)) / 256;
  });
  const top = steps[245] < Infinity ? steps[245] : 1;
  return { ...solved, way, rank, load: load.map((v) => Math.min(1, v / (top || 1))) };
}

/** the axis the part and its load mirror across, if any: lines drawn on one side are then drawn again on the other */
function mirrorOf(s: Skin, rank: Float32Array) {
  const { pos, N, lo, hi } = s, size = 2.5, f = finder(size);
  for (let v = 0; v < N; v += 3) f.add(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 0, 0, 0, rank[v]);
  let best = -1, least = 0.07;
  for (const a of [0, 1]) {
    let off = 0, n = 0;
    for (let v = 0; v < N; v += 41) {
      const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      p[a] = lo[a] + hi[a] - p[a];
      let near = 1.2, r = -1;
      f.near(p[0], p[1], p[2], 1.2, (i) => {
        const d = Math.hypot(f.P[i * 9] - p[0], f.P[i * 9 + 1] - p[1], f.P[i * 9 + 2] - p[2]);
        if (d < near) (near = d), (r = f.P[i * 9 + 6]);
      });
      off += r < 0 ? 1 : Math.abs(r - rank[v]), n++;
    }
    if (off / n < least) (least = off / n), (best = a);
  }
  return best;
}

// ---- the looks: each gives mm inside a cut at every vertex, negative outside ----
type Ground = { s: Skin; l: Loaded; w: (typeof WEIGHT)[Line]; bare: number; /** mm to the nearest place to leave plain */ free: Float32Array; hot: (v: number) => boolean; mirror: number };
const REACH = 2; // mm past a line its distance is still exact

const flow = (G: Ground) => inked(G.s, strokes(G, G.l.way, G.w.land), G.w);
/** long lines along way, land mm of wall between them, as points 0.5 mm apart: place, normal, width, line, number on it */
function strokes({ s, l, w: weight, bare, free, mirror }: Ground, way: Float32Array, land: number) {
  const { pos, idx, F, nf, across, lo, hi } = s, w = { ...weight, land };
  const mid = mirror < 0 ? 0 : (lo[mirror] + hi[mirror]) / 2;
  const mean = (a: Float32Array, f: number) => (a[idx[f * 3]] + a[idx[f * 3 + 1]] + a[idx[f * 3 + 2]]) / 3;
  const widthAt = (f: number) => w.wide + (w.thin - w.wide) * Math.min(1, mean(l.rank, f) / Math.max(0.05, 1 - bare));
  const pts = finder(w.wide + w.land), step = 0.5;
  const room = MARGIN + w.thin / 2;
  type Pt = { p: number[]; f: number; w: number };
  /** is a place at least a wall away from every line drawn, and from this line's own earlier part */
  const clear = (p: number[], f: number, wide: number, share: number, own: Pt[]) => {
    const gap = wide / 2 + w.land * share;
    if (pts.near(p[0], p[1], p[2], gap + w.wide / 2, (i) => {
      const q = i * 9, P = pts.P;
      return P[q + 3] * nf[f * 3] + P[q + 4] * nf[f * 3 + 1] + P[q + 5] * nf[f * 3 + 2] > 0.2 && Math.hypot(P[q] - p[0], P[q + 1] - p[1], P[q + 2] - p[2]) < gap + P[q + 6] / 2;
    })) return false;
    for (let i = 0; i < own.length - (4 * (gap + w.wide)) / step; i += 2) {
      const q = own[i];
      if (Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < gap + q.w / 2 && nf[q.f * 3] * nf[f * 3] + nf[q.f * 3 + 1] * nf[f * 3 + 1] + nf[q.f * 3 + 2] * nf[f * 3 + 2] > 0.2) return false;
    }
    return true;
  };
  const dot = (a: ArrayLike<number>, b: ArrayLike<number>, i = 0, j = 0) => a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2];
  /** from a face along the stress until something stops it; the point walks face to face, turning over edges as a strip of paper would */
  function walk(p0: number[], f0: number, sign: number, own: Pt[]) {
    let p = [...p0], f = f0, left = step, guard = 0;
    let d = [0, 1, 2].map((a) => sign * way[f * 3 + a]);
    const line: Pt[] = [];
    while (line.length < 1200 && guard++ < 60000) {
      // bend toward the stress here, never back on itself
      const g = [0, 1, 2].map((a) => way[f * 3 + a]), c = dot(g, d);
      if (Math.abs(c) < 0.45) break;
      const q = d.map((v, a) => v + 0.35 * (Math.sign(c) * g[a] - v)), m = dot(q, nf, 0, f * 3);
      d = q.map((v, a) => v - m * nf[f * 3 + a]);
      const L = Math.hypot(d[0], d[1], d[2]);
      d = d.map((v) => v / L);
      // the edge it leaves the face by
      let best = Infinity, out = -1;
      for (let i = 0; i < 3; i++) {
        const A = idx[f * 3 + i] * 3, B = idx[f * 3 + ((i + 1) % 3)] * 3, e = [0, 1, 2].map((a) => pos[B + a] - pos[A + a]);
        const inward = [nf[f * 3 + 1] * e[2] - nf[f * 3 + 2] * e[1], nf[f * 3 + 2] * e[0] - nf[f * 3] * e[2], nf[f * 3] * e[1] - nf[f * 3 + 1] * e[0]];
        const v = dot(d, inward);
        if (v >= -1e-9) continue;
        const t = Math.max(0, dot([0, 1, 2].map((a) => pos[A + a] - p[a]), inward) / v);
        if (t < best) (best = t), (out = i);
      }
      if (best >= left) {
        p = p.map((v, a) => v + d[a] * left), (left = step);
        if (mirror >= 0 && p[mirror] < mid) {
          p[mirror] = mid;
          line.push({ p, f, w: widthAt(f) });
          return { line, joined: true };
        }
        const wide = widthAt(f);
        if (!s.out[f] || mean(free, f) < room || !clear(p, f, wide, 0.62, own.concat(line))) break;
        line.push({ p, f, w: wide });
        continue;
      }
      const o = out < 0 ? -1 : across[f * 3 + out];
      if (o < 0) break;
      p = p.map((v, a) => v + d[a] * best), (left -= best);
      const g2 = (o / 3) | 0, A = idx[f * 3 + out] * 3, B = idx[f * 3 + ((out + 1) % 3)] * 3;
      let e = [0, 1, 2].map((a) => pos[B + a] - pos[A + a]);
      const E = Math.hypot(e[0], e[1], e[2]) || 1;
      e = e.map((v) => v / E);
      const along = dot(d, e), over = Math.sqrt(Math.max(0, 1 - along * along));
      // into the next face, square to the shared edge
      const n2 = [nf[g2 * 3], nf[g2 * 3 + 1], nf[g2 * 3 + 2]], into = [e[1] * n2[2] - e[2] * n2[1], e[2] * n2[0] - e[0] * n2[2], e[0] * n2[1] - e[1] * n2[0]];
      d = e.map((v, a) => v * along + into[a] * over);
      p = p.map((v, a) => v + d[a] * 1e-4), (f = g2);
    }
    return { line, joined: false };
  }
  // the faces by place, to set a line down beside the last one
  const byPlace = finder(1.2);
  for (let f = 0; f < F; f++) if (s.out[f]) byPlace.add((pos[idx[f * 3] * 3] + pos[idx[f * 3 + 1] * 3] + pos[idx[f * 3 + 2] * 3]) / 3, (pos[idx[f * 3] * 3 + 1] + pos[idx[f * 3 + 1] * 3 + 1] + pos[idx[f * 3 + 2] * 3 + 1]) / 3, (pos[idx[f * 3] * 3 + 2] + pos[idx[f * 3 + 1] * 3 + 2] + pos[idx[f * 3 + 2] * 3 + 2]) / 3, nf[f * 3], nf[f * 3 + 1], nf[f * 3 + 2], f);
  const faceAt = (p: number[], n: number[]) => {
    let best = 1, at = -1;
    byPlace.near(p[0], p[1], p[2], 1, (i) => {
      const P = byPlace.P, q = i * 9, d = Math.hypot(P[q] - p[0], P[q + 1] - p[1], P[q + 2] - p[2]);
      if (d < best && P[q + 3] * n[0] + P[q + 4] * n[1] + P[q + 5] * n[2] > 0.5) (best = d), (at = P[q + 6]);
    });
    return at;
  };
  const centre = (f: number) => [0, 1, 2].map((a) => (pos[idx[f * 3] * 3 + a] + pos[idx[f * 3 + 1] * 3 + a] + pos[idx[f * 3 + 2] * 3 + a]) / 3);
  let id = 0;
  const queue: number[] = [];
  function draw(f: number, shortest: number) {
    if (f < 0 || !s.out[f] || mean(free, f) < room) return;
    const c = centre(f), wide = widthAt(f);
    if ((mirror >= 0 && c[mirror] < mid + 0.05) || !clear(c, f, wide, 1, [])) return;
    const a = walk(c, f, 1, []), b = walk(c, f, -1, a.line);
    const line = [...b.line.reverse(), { p: c, f, w: wide }, ...a.line];
    if (line.length * step < shortest) return;
    const n = line.length - 1, taper = Math.max(3, (2.2 * w.wide) / step);
    id++;
    line.forEach((q, i) => {
      // both ends run out to a point, but for an end that meets its own mirror image
      const end = Math.min(b.joined ? 1e9 : i, a.joined ? 1e9 : n - i) / taper;
      const half = Math.min(q.w, 2 * (mean(free, q.f) - MARGIN)) * Math.min(1, 0.25 + 0.75 * end);
      const N3 = [nf[q.f * 3], nf[q.f * 3 + 1], nf[q.f * 3 + 2]];
      pts.add(q.p[0], q.p[1], q.p[2], N3[0], N3[1], N3[2], half, id, i);
    });
    if (mirror >= 0) {
      id++;
      const from = pts.P.length - line.length * 9;
      for (let i = 0; i < line.length; i++) {
        const q = pts.P.slice(from + i * 9, from + i * 9 + 9);
        (q[mirror] = 2 * mid - q[mirror]), (q[3 + mirror] = -q[3 + mirror]);
        pts.add(q[0], q[1], q[2], q[3], q[4], q[5], q[6], id, i);
      }
    }
    // its neighbours start a line's width and a wall to either side
    for (let i = 2; i < line.length; i += 4) {
      const q = line[i], t = [0, 1, 2].map((a) => line[i].p[a] - line[i - 1].p[a]), L = Math.hypot(t[0], t[1], t[2]) || 1, m = [nf[q.f * 3], nf[q.f * 3 + 1], nf[q.f * 3 + 2]];
      const side = [m[1] * t[2] - m[2] * t[1], m[2] * t[0] - m[0] * t[2], m[0] * t[1] - m[1] * t[0]].map((v) => (v / L) * (q.w + w.land) * 1.04);
      for (const g of [1, -1]) queue.push(faceAt(q.p.map((v, a) => v + g * side[a]), m));
    }
  }
  // long lines first from the widest open ground, each next one beside the last; what is left takes shorter ones
  const ground = Array.from({ length: F }, (_, f) => f).filter((f) => s.out[f] && mean(free, f) > room).sort((a, b) => mean(free, b) - mean(free, a) || a - b);
  for (const shortest of [14 * w.wide, 7 * w.wide, 3.2 * w.wide]) {
    for (let i = 0; i < ground.length; i += shortest > 8 * w.wide ? 23 : 4) {
      draw(ground[i], shortest);
      for (let q = 0; q < queue.length; q++) draw(queue[q], shortest);
      queue.length = 0;
    }
  }
  return pts;
}
type Points = ReturnType<typeof finder>;
/** lines of points as mm inside them */
function inked({ pos, nv, N }: Skin, pts: Points, w: (typeof WEIGHT)[Line]) {
  const g = new Float32Array(N).fill(-REACH), P = pts.P;
  for (let v = 0; v < N; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    pts.near(x, y, z, w.wide / 2 + REACH, (i) => {
      const a = i * 9, b = a + 9;
      if (P[a + 3] * nv[v * 3] + P[a + 4] * nv[v * 3 + 1] + P[a + 5] * nv[v * 3 + 2] < 0.15) return;
      let d = Math.hypot(P[a] - x, P[a + 1] - y, P[a + 2] - z), half = P[a + 6] / 2;
      if (P[b + 7] === P[a + 7]) {
        const e = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], t = Math.min(1, Math.max(0, (e[0] * (x - P[a]) + e[1] * (y - P[a + 1]) + e[2] * (z - P[a + 2])) / (e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1)));
        d = Math.hypot(P[a] + t * e[0] - x, P[a + 1] + t * e[1] - y, P[a + 2] + t * e[2] - z), (half += (t * (P[b + 6] - P[a + 6])) / 2);
      }
      if (half - d > g[v]) g[v] = half - d;
    });
  }
  return g;
}

/** rings spreading from where the part works hardest, thin there and wider as the load fades */
function ripple({ s, w, hot }: Ground) {
  const d = soften(s, march(s, hot, 1e4), 2.2), at: [number, number][] = [];
  let most = 0;
  for (const v of d) if (v < 1e4 && v > most) most = v;
  for (let x = MARGIN + w.thin / 2, k = 0; x < most; k++) {
    const wide = w.thin + (w.wide - w.thin) * Math.min(1, k / 7);
    at.push([x, wide]);
    x += wide / 2 + w.land + (w.thin + (w.wide - w.thin) * Math.min(1, (k + 1) / 7)) / 2;
  }
  return d.map((x) => {
    let a = 0, b = at.length;
    while (b - a > 1) at[(a + b) >> 1][0] <= x ? (a = (a + b) >> 1) : (b = (a + b) >> 1);
    return Math.max(...[a, a + 1].map((i) => (at[i] ? at[i][1] / 2 - Math.abs(x - at[i][0]) : -REACH)));
  });
}

/** seeds spread evenly, across(v) mm apart and long times that along the stress, each with the load's rank there */
function scatter({ s, l, w, free, mirror }: Ground, across: (v: number) => number, long: number) {
  const { pos, idx, N, nv, lo, hi, first, around } = s, mid = mirror < 0 ? 0 : (lo[mirror] + hi[mirror]) / 2;
  let seeds = finder(w.cell * 1.4);
  // an even scatter: every place in a shuffled but fixed order, kept when no seed is nearer than a cell
  const order = Array.from({ length: N }, (_, v) => v).filter((v) => free[v] > 0).sort((a, b) => ((a * 2654435761) >>> 0) - ((b * 2654435761) >>> 0) || a - b);
  const gap = (x: number, y: number, z: number, v: number, i: number) => {
    const P = seeds.P, q = i * 9, d = [x - P[q], y - P[q + 1], z - P[q + 2]], f = around[first[v]] * 3, t = d[0] * l.way[f] + d[1] * l.way[f + 1] + d[2] * l.way[f + 2];
    return Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - t * t * (1 - 1 / long ** 2)));
  };
  const facing = (v: number, i: number) => nv[v * 3] * seeds.P[i * 9 + 3] + nv[v * 3 + 1] * seeds.P[i * 9 + 4] + nv[v * 3 + 2] * seeds.P[i * 9 + 5] > 0.1;
  for (const v of order) {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], r = across(v), n = [nv[v * 3], nv[v * 3 + 1], nv[v * 3 + 2]];
    if (mirror >= 0 && p[mirror] < mid) continue;
    const onAxis = mirror >= 0 && p[mirror] - mid < r * 0.5;
    if (onAxis) p[mirror] = mid;
    if (seeds.near(p[0], p[1], p[2], r * long, (i) => facing(v, i) && gap(p[0], p[1], p[2], v, i) < r)) continue;
    seeds.add(p[0], p[1], p[2], n[0], n[1], n[2]);
    if (mirror >= 0 && !onAxis) (p[mirror] = 2 * mid - p[mirror]), (n[mirror] = -n[mirror]), seeds.add(p[0], p[1], p[2], n[0], n[1], n[2]);
  }
  // each seed twice to the middle of its own cell, or the scatter leaves some cells twice their neighbours
  for (let k = 0; k < 2; k++) {
    const n = seeds.P.length / 9, sum = new Float64Array(n * 8);
    for (let v = 0; v < N; v++) {
      if (free[v] <= 0) continue;
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      let best = Infinity, at = -1;
      seeds.near(x, y, z, w.cell * 1.35 * long, (i) => void (facing(v, i) && gap(x, y, z, v, i) < best && ((best = gap(x, y, z, v, i)), (at = i))));
      if (at >= 0) [x, y, z, nv[v * 3], nv[v * 3 + 1], nv[v * 3 + 2], 1, l.rank[v]].forEach((c, a) => (sum[at * 8 + a] += c));
    }
    const moved = finder(w.cell * 1.4);
    for (let i = 0; i < n; i++) {
      const q = sum.subarray(i * 8, i * 8 + 8);
      if (q[6] < 4) continue;
      const L = Math.hypot(q[3], q[4], q[5]) || 1;
      moved.add(q[0] / q[6], q[1] / q[6], q[2] / q[6], q[3] / L, q[4] / L, q[5] / L, q[7] / q[6]);
    }
    seeds = moved;
  }
  return { seeds, gap, facing };
}

/** cells as in the open bone inside a vertebra: small with thick struts where the part works, large and thin-walled where it idles, all drawn out along the stress */
function bone(ground: Ground) {
  const { s, l, w, free } = ground, { pos, idx, N, first, around } = s, LONG = 1.6;
  const { seeds, gap, facing } = scatter(ground, (v) => w.cell * (1.35 - 0.7 * l.rank[v]), LONG), g = new Float32Array(N).fill(-REACH);
  for (let v = 0; v < N; v++) {
    if (free[v] <= 0) continue;
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2], near: [number, number][] = [];
    seeds.near(x, y, z, w.cell * 1.35 * LONG * 1.3, (i) => void (facing(v, i) && near.push([gap(x, y, z, v, i), i])));
    if (near.length < 2) continue;
    near.sort((a, b) => a[0] - b[0]);
    // the distance to the walls around this cell, blended so its corners round off
    let sum = 0;
    const P = seeds.P, [a, i] = near[0], k = w.cell * 0.09;
    for (const [b, j] of near.slice(1, 9)) {
      // how fast the two distances part, per mm walked toward the wall between the cells
      const e = [P[i * 9] - P[j * 9], P[i * 9 + 1] - P[j * 9 + 1], P[i * 9 + 2] - P[j * 9 + 2]], f = around[first[v]] * 3, t = (e[0] * l.way[f] + e[1] * l.way[f + 1] + e[2] * l.way[f + 2]) * (1 - 1 / LONG ** 2);
      const far = Math.hypot(e[0] - t * l.way[f], e[1] - t * l.way[f + 1], e[2] - t * l.way[f + 2]) || 1;
      sum += Math.exp(-(b * b - a * a) / (2 * far) / k);
    }
    g[v] = Math.max(-REACH, -k * Math.log(sum) - (w.land * (0.75 + 0.6 * l.rank[v])) / 2);
  }
  // one pass over the neighbours takes the steps between faces out of the stretch
  const G = g.slice();
  for (let v = 0; v < N; v++) {
    let t = 0, n = 0;
    for (let i = first[v]; i < first[v + 1]; i++) for (let c = 0; c < 3; c++) (t += g[idx[around[i] * 3 + c]]), n++;
    G[v] = t / n;
  }
  return G;
}

/** lines along the stress crossed by lines square to it, over and under in turn: the lower one stops a wall short of the upper */
function weave(G: Ground) {
  const { s, l, w } = G, { pos, F, N, nf, nv } = s, turned = new Float32Array(F * 3);
  for (let f = 0; f < F * 3; f += 3) for (let a = 0; a < 3; a++) turned[f + a] = nf[f + ((a + 1) % 3)] * l.way[f + ((a + 2) % 3)] - nf[f + ((a + 2) % 3)] * l.way[f + ((a + 1) % 3)];
  const A = strokes(G, l.way, w.land * 2 + w.thin), B = strokes(G, turned, w.land * 2 + w.thin), a = inked(s, A, w), b = inked(s, B, w);
  // where they cross: the nearest two points of each pair of lines
  type Cross = { p: number[]; n: number[]; d: number; on: [string, number][]; over: number };
  const pairs = new Map<string, Cross[]>(), far = w.wide + w.land;
  for (let i = 0; i < A.P.length; i += 9) B.near(A.P[i], A.P[i + 1], A.P[i + 2], 0.5, (j) => {
    const P = A.P, Q = B.P, q = j * 9, d = Math.hypot(P[i] - Q[q], P[i + 1] - Q[q + 1], P[i + 2] - Q[q + 2]);
    if (d > 0.5 || P[i + 3] * Q[q + 3] + P[i + 4] * Q[q + 4] + P[i + 5] * Q[q + 5] < 0.2) return;
    const k = `${P[i + 7]},${Q[q + 7]}`, had = pairs.get(k) ?? [], c: Cross = { p: P.slice(i, i + 3), n: P.slice(i + 3, i + 6), d, on: [[`a${P[i + 7]}`, P[i + 8]], [`b${Q[q + 7]}`, Q[q + 8]]], over: 0 };
    const at = had.findIndex((h) => Math.hypot(h.p[0] - c.p[0], h.p[1] - c.p[1], h.p[2] - c.p[2]) < far);
    at < 0 ? had.push(c) : d < had[at].d && (had[at] = c);
    pairs.set(k, had);
  });
  const all = [...pairs.values()].flat(), lines = new Map<string, number[]>(), next: number[][] = all.map(() => []);
  all.forEach((c, i) => c.on.forEach(([k]) => lines.set(k, [...(lines.get(k) ?? []), i])));
  for (const [k, on] of lines) {
    on.sort((i, j) => all[i].on[+(k[0] === 'b')][1] - all[j].on[+(k[0] === 'b')][1]);
    for (let i = 1; i < on.length; i++) next[on[i]].push(on[i - 1]), next[on[i - 1]].push(on[i]);
  }
  // one crossing along a line, the other goes over
  for (let i = 0; i < all.length; i++) {
    if (all[i].over) continue;
    all[i].over = 1;
    for (const q = [i]; q.length; ) {
      const c = q.shift()!;
      for (const j of next[c]) if (!all[j].over) (all[j].over = -all[c].over), q.push(j);
    }
  }
  const where = finder(far * 2);
  for (const c of all) where.add(c.p[0], c.p[1], c.p[2], c.n[0], c.n[1], c.n[2], c.over);
  return Float32Array.from({ length: N }, (_, v) => {
    if (a[v] <= -w.land && b[v] <= -w.land) return Math.max(a[v], b[v]);
    let best = Infinity, over = 1;
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    where.near(x, y, z, far * 2, (i) => {
      const P = where.P, q = i * 9, d = Math.hypot(P[q] - x, P[q + 1] - y, P[q + 2] - z);
      if (d < best && P[q + 3] * nv[v * 3] + P[q + 4] * nv[v * 3 + 1] + P[q + 5] * nv[v * 3 + 2] > 0.1) (best = d), (over = P[q + 6]);
    });
    const [up, low] = over > 0 ? [a[v], b[v]] : [b[v], a[v]];
    return Math.max(up, Math.min(low, -up - w.land * 0.8));
  });
}

/** the same number for the same place every time, 0 to 1, changing over about size mm */
function noiseAt(x: number, y: number, z: number, size: number) {
  const p = [x / size, y / size, z / size], c = p.map(Math.floor), t = p.map((v, i) => (v - c[i]) ** 2 * (3 - 2 * (v - c[i])));
  let sum = 0;
  for (let k = 0; k < 8; k++) {
    const o = [k & 1, (k >> 1) & 1, k >> 2];
    let h = Math.imul(c[0] + o[0], 0x27d4eb2d) ^ Math.imul(c[1] + o[1], 0x165667b1) ^ Math.imul(c[2] + o[2], 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    sum += (((h ^ (h >>> 16)) >>> 0) / 2 ** 32) * o.reduce((m, v, i) => m * (v ? t[i] : 1 - t[i]), 1);
  }
  return sum;
}

/** cracks running out from where the part works hardest, square to the stress where they can, wide at the root, each branch stopping on the one it meets */
function cracks(G: Ground) {
  const { s, l, w, free, hot, mirror } = G, { pos, idx, N, nv, first, around, lo, hi } = s;
  const mid = mirror < 0 ? 0 : (lo[mirror] + hi[mirror]) / 2, room = MARGIN + w.thin / 2;
  const on = (v: number) => free[v] > room && (mirror < 0 || pos[v * 3 + mirror] >= mid);
  const apart = (a: number, b: number) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  const rough = Float32Array.from({ length: N }, (_, v) => {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    return 0.25 + 3 * noiseAt(p[0], p[1], p[2], w.cell * 0.7) ** 2 + 0.8 * noiseAt(p[0], p[1], p[2], w.cell * 0.25);
  });
  // the easiest way back to a root from everywhere; ground cut off from the hot spots is rooted at its own hardest-working place
  const cost = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N), heap: [number, number][] = [];
  const add = (v: number, x: number) => {
    cost[v] = x;
    let i = heap.push([x, v]) - 1;
    while (i && heap[(i - 1) >> 1][0] > heap[i][0]) [heap[i], heap[(i - 1) >> 1]] = [heap[(i - 1) >> 1], heap[i]], (i = (i - 1) >> 1);
  };
  const spread = () => {
    while (heap.length) {
      const [x, v] = heap[0], end = heap.pop()!;
      if (heap.length) {
        heap[0] = end;
        for (let i = 0; ; ) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[i][0] <= heap[c][0]) break;
          [heap[i], heap[c]] = [heap[c], heap[i]], (i = c);
        }
      }
      if (done[v]) continue;
      done[v] = 1;
      for (let i = first[v]; i < first[v + 1]; i++) {
        const f = around[i] * 3;
        for (let k = 0; k < 3; k++) {
          const c = idx[f + k];
          if (done[c] || !on(c)) continue;
          const d = apart(v, c) || 1e-6, along = Math.abs((pos[c * 3] - pos[v * 3]) * l.way[f] + (pos[c * 3 + 1] - pos[v * 3 + 1]) * l.way[f + 1] + (pos[c * 3 + 2] - pos[v * 3 + 2]) * l.way[f + 2]) / d;
          const t = x + d * (rough[v] + rough[c]) * (0.6 + 0.8 * along);
          if (t < cost[c]) (from[c] = v), add(c, t);
        }
      }
    }
  };
  const near = march(s, hot, 30);
  // few roots, far apart, so the cracks gather into trees
  const roots = finder(w.cell * 2), between = w.cell * 3.5;
  for (const v of Array.from({ length: N }, (_, v) => v).filter((v) => on(v) && near[v] < room + 2 * s.most + 1.6).sort((a, b) => l.rank[b] - l.rank[a] || a - b)) {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    if (roots.near(p[0], p[1], p[2], between, (i) => Math.hypot(roots.P[i * 9] - p[0], roots.P[i * 9 + 1] - p[1], roots.P[i * 9 + 2] - p[2]) < between && roots.P[i * 9 + 3] * nv[v * 3] + roots.P[i * 9 + 4] * nv[v * 3 + 1] + roots.P[i * 9 + 5] * nv[v * 3 + 2] > 0.2)) continue;
    roots.add(p[0], p[1], p[2], nv[v * 3], nv[v * 3 + 1], nv[v * 3 + 2]), add(v, 0);
  }
  spread();
  for (const v of Array.from({ length: N }, (_, v) => v).filter((v) => on(v) && !done[v]).sort((a, b) => l.rank[b] - l.rank[a] || a - b)) if (!done[v]) add(v, 0), spread();
  // tips spread evenly, the furthest first, so the long cracks are there for the short ones to join
  const tips: number[] = [], taken = finder(w.cell * 1.5);
  for (const v of Array.from({ length: N }, (_, v) => v).filter(on).sort((a, b) => cost[b] - cost[a] || a - b)) {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], r = w.cell * (0.8 + 0.5 * (1 - l.rank[v]));
    if (taken.near(p[0], p[1], p[2], r, (i) => Math.hypot(taken.P[i * 9] - p[0], taken.P[i * 9 + 1] - p[1], taken.P[i * 9 + 2] - p[2]) < r && taken.P[i * 9 + 3] * nv[v * 3] + taken.P[i * 9 + 4] * nv[v * 3 + 1] + taken.P[i * 9 + 5] * nv[v * 3 + 2] > 0.2)) continue;
    taken.add(p[0], p[1], p[2], nv[v * 3], nv[v * 3 + 1], nv[v * 3 + 2]);
    tips.push(v);
  }
  const pts = finder(w.wide + w.land);
  let id = 0;
  for (const tip of tips) {
    let path: number[][] = [], joint = -1;
    for (let v = tip; v >= 0 && joint < 0; v = from[v]) {
      const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], nv[v * 3], nv[v * 3 + 1], nv[v * 3 + 2], free[v]];
      path.push(p);
      let best = Infinity;
      pts.near(p[0], p[1], p[2], w.wide + w.land, (i) => {
        const P = pts.P, q = i * 9, d = Math.hypot(P[q] - p[0], P[q + 1] - p[1], P[q + 2] - p[2]) - P[q + 6] / 2;
        if (d < w.thin / 2 + w.land && d < best && P[q + 3] * p[3] + P[q + 4] * p[4] + P[q + 5] * p[5] > 0.2) (best = d), (joint = i);
      });
    }
    let long = 0;
    for (let i = 1; i < path.length; i++) long += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
    if (long < (joint < 0 ? 4 : 1.8) * w.wide) continue;
    // the steps from corner to corner of the faces drawn out straight
    for (let k = 0; k < 3; k++) path = path.map((p, i) => (i && i < path.length - 1 ? p.map((v, a) => (path[i - 1][a] + 2 * v + path[i + 1][a]) / 4) : p));
    const root = joint < 0 ? w.wide : Math.max(w.thin, pts.P[joint * 9 + 6] * 0.8);
    if (joint >= 0) path.push([...pts.P.slice(joint * 9, joint * 9 + 6), path[path.length - 1][6]]);
    const n = path.length - 1;
    for (const side of mirror < 0 ? [0] : [0, 1]) {
      id++;
      path.forEach((p, i) => {
        const q = p.slice(), wide = Math.min(w.thin + (root - w.thin) * (i / n), 2 * Math.max(0.1, p[6] - MARGIN)) * Math.min(1, 0.3 + (i * s.most) / (3 * w.thin));
        if (side) (q[mirror] = 2 * mid - q[mirror]), (q[3 + mirror] = -q[3 + mirror]);
        pts.add(q[0], q[1], q[2], q[3], q[4], q[5], wide, id, i);
      });
    }
  }
  return inked(s, pts, w);
}

/** lines of equal load, as heights on a map: every fourth one wider, and where they crowd only every second, fourth or eighth goes on */
function contour({ s, l, w }: Ground) {
  const { pos, idx, N, F, nf, area } = s, h = soften(s, l.rank.slice(), 2.6), rise = new Float32Array(N * 3), sum = new Float32Array(N);
  for (let f = 0; f < F; f++) {
    const n = [nf[f * 3], nf[f * 3 + 1], nf[f * 3 + 2]], g = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const A = idx[f * 3 + ((i + 1) % 3)] * 3, B = idx[f * 3 + ((i + 2) % 3)] * 3, e = [0, 1, 2].map((a) => pos[B + a] - pos[A + a]), k = h[idx[f * 3 + i]] / (2 * area[f] || 1);
      for (let a = 0; a < 3; a++) g[a] += k * (n[(a + 1) % 3] * e[(a + 2) % 3] - n[(a + 2) % 3] * e[(a + 1) % 3]);
    }
    for (let i = 0; i < 3; i++) {
      const v = idx[f * 3 + i];
      sum[v] += area[f];
      for (let a = 0; a < 3; a++) rise[v * 3 + a] += g[a] * area[f];
    }
  }
  const steep = soften(s, Float32Array.from({ length: N }, (_, v) => Math.hypot(rise[v * 3], rise[v * 3 + 1], rise[v * 3 + 2]) / (sum[v] || 1)), 2.6);
  const line = (w.thin + w.wide) / 2, mean = steep.filter((_, v) => sum[v] > 0).sort(), step = Math.min(0.12, 1.1 * (line + w.land) * (mean[mean.length >> 1] || 0.01));
  return Float32Array.from({ length: N }, (_, v) => {
    const k = h[v] / step, slope = Math.max(steep[v], 1e-4), apart = step / slope;
    let best = -REACH;
    for (let i = Math.floor(k) - 7; i <= Math.ceil(k) + 7; i++) {
      const every = i % 8 === 0 ? 8 : i % 4 === 0 ? 4 : i % 2 === 0 ? 2 : 1;
      // a line narrows where its neighbours crowd it, and ends where the surface could no longer carry it
      const wide = Math.min(every > 2 ? w.wide : line, every * apart - w.land);
      if (wide > w.thin * 0.75) best = Math.max(best, wide / 2 - Math.abs(k - i) * apart);
    }
    return best;
  });
}

/** round scales lapped like a fish's, each over the next one out from where the part works hardest: small there, large where it idles */
function scales(G: Ground) {
  const { s, l, w, free, hot } = G, { pos, N, nv } = s, size = (r: number) => w.cell * 1.25 * (1.35 - 0.6 * r);
  const { seeds, gap, facing } = scatter(G, (v) => size(l.rank[v]), 1), P = seeds.P, away = march(s, hot, 1e4), at = finder(2);
  for (let v = 0; v < N; v++) if (free[v] > 0) at.add(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], nv[v * 3], nv[v * 3 + 1], nv[v * 3 + 2], away[v]);
  const turn = Float64Array.from({ length: P.length / 9 }, (_, i) => {
    let best = Infinity, d = 0;
    at.near(P[i * 9], P[i * 9 + 1], P[i * 9 + 2], 2, (j) => {
      const x = Math.hypot(at.P[j * 9] - P[i * 9], at.P[j * 9 + 1] - P[i * 9 + 1], at.P[j * 9 + 2] - P[i * 9 + 2]);
      if (x < best) (best = x), (d = at.P[j * 9 + 6]);
    });
    return d + i * 1e-6;
  });
  return Float32Array.from({ length: N }, (_, v) => {
    if (free[v] <= 0) return -REACH;
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2], rims: [number, number][] = [];
    seeds.near(x, y, z, size(0) + REACH, (i) => void (facing(v, i) && rims.push([turn[i], gap(x, y, z, v, i) - 0.86 * size(P[i * 9 + 6])])));
    // the top scale here shows its own rim and those of the scales over it, none from under it
    rims.sort((a, b) => a[0] - b[0]);
    let rim = REACH;
    for (const [, d] of rims) {
      rim = Math.min(rim, Math.abs(d));
      if (d < 0) break;
    }
    return (w.wide + (w.thin - w.wide) * l.rank[v]) / 2 - rim;
  });
}

/** round dots, large where the part idles and small and close where it works */
function dots(G: Ground) {
  const { s, l, w, free } = G, { pos, N } = s, apart = (r: number) => w.cell * (1.15 - 0.35 * r);
  const { seeds, gap, facing } = scatter(G, (v) => apart(l.rank[v]), 1), P = seeds.P, least = 1.18 * w.thin;
  const half = Float32Array.from({ length: P.length / 9 }, (_, i) => Math.max(least, (apart(P[i * 9 + 6]) - w.land * (1 + 0.5 * P[i * 9 + 6])) / 2));
  // whole dots only: one too near plain ground shrinks to fit, or goes
  for (let v = 0; v < N; v++) seeds.near(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], w.cell, (i) => {
    if (facing(v, i)) half[i] = Math.min(half[i], gap(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], v, i) + free[v] - MARGIN);
  });
  return Float32Array.from({ length: N }, (_, v) => {
    let best = -REACH;
    seeds.near(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], w.cell + REACH, (i) => {
      if (half[i] >= least * 0.99 && facing(v, i)) best = Math.max(best, half[i] - gap(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], v, i));
    });
    return best;
  });
}

// ---- imported art ----
/** mm to the nearest set pixel, squared pixels first: Felzenszwalb's two passes */
function reachOf(on: (i: number) => boolean, px: number) {
  const d = new Float64Array(px * px).map((_, i) => (on(i) ? 0 : 1e12)), f = new Float64Array(px), v = new Int32Array(px), z = new Float64Array(px + 1);
  const pass = (from: number, by: number) => {
    for (let q = 0; q < px; q++) f[q] = d[from + q * by];
    let k = 0;
    (v[0] = 0), (z[0] = -Infinity), (z[1] = Infinity);
    for (let q = 1; q < px; q++) {
      let s = 0;
      for (;;) {
        s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
        if (s > z[k] || !k) break;
        k--;
      }
      if (s > z[k]) k++;
      (v[k] = q), (z[k] = k ? s : -Infinity), (z[k + 1] = Infinity);
    }
    for (let q = 0, j = 0; q < px; q++) {
      while (z[j + 1] < q) j++;
      d[from + q * by] = (q - v[j]) ** 2 + f[v[j]];
    }
  };
  for (let x = 0; x < px; x++) pass(x, px);
  for (let y = 0; y < px; y++) pass(y * px, 1);
  return d.map(Math.sqrt);
}
/** the art as mm inside its ink, drawn to the line weight: gaps under a wall close up, strokes under the thinnest line are drawn at it */
function inkOf({ px, ink, size }: Art, w: (typeof WEIGHT)[Line]) {
  const mm = size / px, N = px * px;
  let on = Uint8Array.from(ink, (v) => +(v > 127));
  const grow = (a: Uint8Array, r: number) => {
    const d = reachOf((i) => !!a[i], px);
    return Uint8Array.from({ length: N }, (_, i) => +(d[i] * mm <= r));
  };
  const shrink = (a: Uint8Array, r: number) => {
    const d = reachOf((i) => !a[i], px);
    return Uint8Array.from({ length: N }, (_, i) => +(d[i] * mm > r));
  };
  const gap = w.land * 0.35, thin = w.thin / 2;
  on = shrink(grow(on, gap), gap);
  const sturdy = grow(shrink(on, thin * 0.9), thin * 0.9), weak = Uint8Array.from(on, (v, i) => +(v && !sturdy[i]));
  if (weak.includes(1)) {
    // a weak stroke grows from its middle: the ridge of its own distance
    const d = reachOf((i) => !on[i], px);
    const ridge = Uint8Array.from({ length: N }, (_, i) => +(weak[i] && d[i] >= Math.max(d[i - 1] ?? 0, d[i + 1] ?? 0, d[i - px] ?? 0, d[i + px] ?? 0) - 0.25));
    const g = grow(ridge, thin);
    on = on.map((v, i) => v | g[i]);
  }
  const inside = reachOf((i) => !on[i], px), outside = reachOf((i) => !!on[i], px);
  return Float32Array.from({ length: N }, (_, i) => (inside[i] - outside[i]) * mm);
}
/** the art over the surface: straight on through the middle, then bent round the part, so it wraps a curve without stretching */
function tattoo(s: Skin, art: Art, w: (typeof WEIGHT)[Line]) {
  const { pos, N, nv } = s, sd = inkOf(art, w), px = art.px, mm = art.size / px, n = art.n;
  const g = new Float32Array(N).fill(-99), a = (art.turn * Math.PI) / 180;
  // upright on a wall, +y up on a level face
  const up = Math.abs(n[2]) > 0.8 ? [0, 1, 0] : [0, 0, 1], k = up[0] * n[0] + up[1] * n[1] + up[2] * n[2];
  let V = up.map((v, i) => v - k * n[i]);
  const L = Math.hypot(V[0], V[1], V[2]);
  V = V.map((v) => v / L);
  const U = [V[1] * n[2] - V[2] * n[1], V[2] * n[0] - V[0] * n[2], V[0] * n[1] - V[1] * n[0]];
  // only ground reached over the surface from the middle, so a wall behind is not marked through
  let from = 0, near = Infinity;
  for (let v = 0; v < N; v++) {
    const d = Math.hypot(pos[v * 3] - art.p[0], pos[v * 3 + 1] - art.p[1], pos[v * 3 + 2] - art.p[2]);
    if (d < near && nv[v * 3] * n[0] + nv[v * 3 + 1] * n[1] + nv[v * 3 + 2] * n[2] > 0.5) (near = d), (from = v);
  }
  const way = march(s, (v) => v === from, 1e4);
  for (let v = 0; v < N; v++) {
    if (way[v] > art.size * 1.6 || nv[v * 3] * n[0] + nv[v * 3 + 1] * n[1] + nv[v * 3 + 2] * n[2] < -0.2) continue;
    const d = [0, 1, 2].map((i) => pos[v * 3 + i] - art.p[i]);
    const deep = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
    let x = d[0] * U[0] + d[1] * U[1] + d[2] * U[2], y = d[0] * V[0] + d[1] * V[1] + d[2] * V[2];
    const r = Math.hypot(x, y) || 1, bent = Math.hypot(r, Math.max(0, deep)) / r;
    (x *= bent), (y *= bent);
    const X = (Math.cos(a) * x + Math.sin(a) * y) / mm + px / 2 - 0.5, Y = px / 2 - 0.5 - (Math.cos(a) * y - Math.sin(a) * x) / mm;
    const i = Math.floor(X), j = Math.floor(Y);
    if (i < 0 || j < 0 || i >= px - 1 || j >= px - 1) continue;
    const t = X - i, u = Y - j, q = j * px + i;
    g[v] = (sd[q] * (1 - t) + sd[q + 1] * t) * (1 - u) + (sd[q + px] * (1 - t) + sd[q + px + 1] * t) * u;
  }
  return g;
}

// ---- pressing it in ----
/** every face split along g = level, so a line's edge is a true edge and not a saw of faces */
function split(P: number[], g: number[], deep: number[], T: number[], level: number) {
  for (let v = 0; v < g.length; v++) if (Math.abs(g[v] - level) < 0.03) g[v] = level;
  const cut = new Edges(T.length / 2), N: number[] = [], side = (v: number) => Math.sign(g[v] - level);
  const at = (a: number, b: number) => {
    const k = key(a, b);
    let m = cut.get(k);
    if (m === undefined) {
      const t = (level - g[a]) / (g[b] - g[a]);
      cut.set(k, (m = g.length));
      for (let i = 0; i < 3; i++) P.push(P[a * 3 + i] + t * (P[b * 3 + i] - P[a * 3 + i]));
      g.push(level), deep.push(deep[a] + t * (deep[b] - deep[a]));
    }
    return m;
  };
  for (let t = 0; t < T.length; t += 3) {
    const v = [T[t], T[t + 1], T[t + 2]], q = v.map(side);
    const x = [0, 1, 2].filter((i) => q[i] * q[(i + 1) % 3] < 0);
    if (!x.length) N.push(...v);
    else if (x.length === 1) {
      const i = x[0], a = v[i], b = v[(i + 1) % 3], c = v[(i + 2) % 3], m = at(a, b);
      N.push(a, m, c, m, b, c);
    } else {
      // c alone on its side
      const i = [0, 1, 2].find((i) => q[i] * q[(i + 1) % 3] < 0 && q[i] * q[(i + 2) % 3] < 0)!, c = v[i], a = v[(i + 1) % 3], b = v[(i + 2) % 3], m = at(c, a), n = at(b, c);
      N.push(c, m, n, m, a, b, m, b, n);
    }
  }
  return N;
}
export const volumeOf = ({ pos, idx }: Solid) => {
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    v += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) + pos[a + 1] * (pos[b + 2] * pos[c] - pos[b] * pos[c + 2]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  return v / 6;
};

export type Result = Solid & { /** share of the part's weight cut away, and of its stiffness under the worst push */ lighter: number; softer: number };
export function engrave(part: Solid, s: Skin, l: Loaded, r: Recipe, arts: Art[]): Result {
  const w = WEIGHT[r.line], { N, F, idx, pos, out, thick, first, around } = s;
  const edge = s.sharp.slice();
  for (let f = 0; f < F; f++) if (!out[f]) for (let i = 0; i < 3; i++) edge[idx[f * 3 + i]] = 1;
  // where the part works hardest; with nothing left bare the rings still need a place to start from
  const hot = (v: number) => !edge[v] && l.rank[v] > 1 - Math.max(r.bare, 0.02);
  // a case keeps its camera ring: a wider plain border round every opening
  const border = new Uint8Array(N);
  for (let f = 0; f < F; f++) if (!out[f]) for (let i = 0; i < 3; i++) border[idx[f * 3 + i]] = 1;
  const rim = march(s, (v) => !!edge[v], 30), open = r.drop ? march(s, (v) => !!border[v], 30) : rim, gap = 2.2;
  const stress = r.bare > 0 ? soften(s, march(s, hot, 30), 1.6) : new Float32Array(N).fill(30);
  const free = rim.map((d, v) => (edge[v] || (r.bare > 0 && hot(v)) ? 0 : Math.max(0, Math.min(d, stress[v], r.drop ? open[v] - gap : 99))));
  const ground: Ground = { s, l, w, bare: r.bare, free, hot, mirror: mirrorOf(s, l.rank) };
  const g = r.look === 'none' ? new Float32Array(N).fill(-REACH) : { flow, ripple, bone, weave, cracks, contour, scales, dots }[r.look](ground);
  for (let v = 0; v < N; v++) g[v] = Math.min(g[v], free[v] - MARGIN);
  const marks = arts.map((a) => tattoo(s, a, w));
  // art goes where it is put, over the bare ground too, and the pattern steps back from it
  for (const a of marks) for (let v = 0; v < N; v++) g[v] = Math.min(g[v], -a[v] - 2 * w.land);
  // a cut too small to read as one is left out
  const seen = new Uint8Array(N);
  for (let v = 0; v < N; v++) {
    if (g[v] <= 0 || seen[v]) continue;
    const patch = [v];
    let top = 0, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    seen[v] = 1;
    for (let q = 0; q < patch.length; q++) {
      const u = patch[q];
      top = Math.max(top, g[u]);
      for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], pos[u * 3 + a])), (hi[a] = Math.max(hi[a], pos[u * 3 + a]));
      for (let i = first[u]; i < first[u + 1]; i++) for (let c = 0; c < 3; c++) {
        const x = idx[around[i] * 3 + c];
        if (g[x] > 0 && !seen[x]) (seen[x] = 1), patch.push(x);
      }
    }
    if (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < 2.2 * w.thin || top < w.thin * 0.3) for (const u of patch) g[u] = -0.05;
  }
  for (const a of marks) for (let v = 0; v < N; v++) g[v] = Math.max(g[v], Math.min(a[v], rim[v] - MARGIN * 0.6));
  // deep where the part idles, never past WALL of what is under it
  let deep = Float32Array.from({ length: N }, (_, v) => Math.min(w.deep * r.depth * (1 - 0.5 * l.rank[v]), WALL * thick[v]));
  for (let k = 0; k < 6; k++) {
    const d = deep.slice();
    for (let v = 0; v < N; v++) {
      let t = 0, n = 0;
      for (let i = first[v]; i < first[v + 1]; i++) for (let c = 0; c < 3; c++) (t += deep[idx[around[i] * 3 + c]]), n++;
      d[v] = Math.min(deep[v], t / n);
    }
    deep = d;
  }
  // walls lean out, so a cut's roof prints on the bed side
  const lean = Math.min(0.45 * w.deep * r.depth, w.thin * 0.35);
  const P = Array.from(pos), G = Array.from(g), D = Array.from(deep);
  let T = split(P, G, D, Array.from(idx), 0);
  T = split(P, G, D, T, lean);
  const flat = { pos: Float32Array.from(P), idx: Uint32Array.from(T) }, { v: n } = normalsOf(flat), cutAt = flat.pos.slice();
  for (let v = 0; v < G.length; v++) {
    const d = D[v] * Math.min(1, Math.max(0, G[v] / lean));
    for (let a = 0; a < 3; a++) cutAt[v * 3 + a] -= n[v * 3 + a] * d;
  }
  const done = { pos: cutAt, idx: flat.idx };
  const net = netOf(cellsOf(done, l.net.cells.h, l.net.cells)), loads = loadsOf(net, r.marks, !!r.drop);
  const softer = Math.max(...loads.map((q, i) => 1 - l.answers[i].work / net.solve(q).work));
  return { ...done, lighter: 1 - volumeOf(done) / volumeOf(flat), softer: Math.max(0, softer) };
}
