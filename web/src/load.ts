// where a solid works hardest: a 3D elastic solve on cells filled from its mesh. Pure maths, no page, no three; engrave.worker.ts runs it.
// Linear and even through the part: it compares places and engravings on one part, it is no strength rating

export type Vec = [number, number, number];
export type Solid = { pos: Float32Array; idx: Uint32Array };
/** a spot on the surface where the part is pushed, along -n, or held */
export type Mark = { kind: 'push' | 'hold'; p: Vec; n: Vec };

const NU = 0.36; // printed plastics sit at 0.35 to 0.4
const EMPTY = 0.06; // a cell filled less than this carries nothing
const TOL = 4e-3;
const MAX_ITER = 1500;

/** the solid as cells of h mm, each with the share of it that is filled: lines along z through SUB x SUB points of every cell column, exact along z */
const SUB = 4;
export type Cells = { h: number; n: Vec; o: Vec; fill: Float32Array };
export function cellsOf({ pos, idx }: Solid, h: number, like?: Cells): Cells {
  let o: Vec, n: Vec;
  if (like) ({ o, n } = like);
  else {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) (lo[i % 3] = Math.min(lo[i % 3], pos[i])), (hi[i % 3] = Math.max(hi[i % 3], pos[i]));
    // whole cells centred on the part, so a mirrored part gets mirrored cells
    n = lo.map((l, a) => Math.max(1, Math.ceil((hi[a] - l) / h - 1e-3))) as Vec;
    o = lo.map((l, a) => (l + hi[a]) / 2 - (n[a] * h) / 2) as Vec;
  }
  const s = h / SUB, w = n[0] * SUB, d = n[1] * SUB;
  const hits: number[][] = Array.from({ length: w * d }, () => []);
  // a hair off the lattice, so no line runs through a vertex or an edge
  const ex = 0.5 + 1.37e-4, ey = 0.5 + 2.11e-4;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const ax = (pos[a] - o[0]) / s - ex, ay = (pos[a + 1] - o[1]) / s - ey, bx = (pos[b] - o[0]) / s - ex, by = (pos[b + 1] - o[1]) / s - ey, cx = (pos[c] - o[0]) / s - ex, cy = (pos[c + 1] - o[1]) / s - ey;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (!area) continue;
    const x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx))), y1 = Math.min(d - 1, Math.floor(Math.max(ay, by, cy)));
    for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= y1; y++)
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= x1; x++) {
        const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area, v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
        if (u >= 0 && v >= 0 && u + v <= 1) hits[y * w + x].push((u * pos[a + 2] + v * pos[b + 2] + (1 - u - v) * pos[c + 2] - o[2]) / h);
      }
  }
  const fill = new Float32Array(n[0] * n[1] * n[2]);
  for (let y = 0; y < d; y++)
    for (let x = 0; x < w; x++) {
      const z = hits[y * w + x].sort((p, q) => p - q);
      const at = Math.floor(x / SUB) + n[0] * Math.floor(y / SUB);
      for (let i = 0; i + 1 < z.length; i += 2)
        for (let k = Math.max(0, Math.floor(z[i])); k < Math.min(n[2], z[i + 1]); k++) fill[at + n[0] * n[1] * k] += Math.max(0, Math.min(k + 1, z[i + 1]) - Math.max(k, z[i])) / (SUB * SUB);
    }
  return { h, n, o, fill };
}

const CORNER = Array.from({ length: 8 }, (_, i): Vec => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
// Hooke's law for E 1: normal stresses then xy yz zx
const LAME = NU / ((1 + NU) * (1 - 2 * NU)), MU = 1 / (2 * (1 + NU));
/** cells under the surface a point's own cell is looked for at */
const DEEP = [0.25, 0.6, 0, 1.1];
/** strain of the 24 corner moves at a point of a unit cell, coordinates -1 to 1 */
function strainRows(x: number, y: number, z: number) {
  const B = Array.from({ length: 6 }, () => new Float64Array(24));
  CORNER.forEach(([a, b, c], i) => {
    const dx = (a * (1 + b * y) * (1 + c * z)) / 4, dy = (b * (1 + a * x) * (1 + c * z)) / 4, dz = (c * (1 + a * x) * (1 + b * y)) / 4;
    put(B, i * 3, dx, dy, dz);
  });
  return B;
}
const put = (B: Float64Array[], k: number, dx: number, dy: number, dz: number) => {
  B[0][k] = dx, B[1][k + 1] = dy, B[2][k + 2] = dz;
  B[3][k] = dy, B[3][k + 1] = dx, B[4][k + 1] = dz, B[4][k + 2] = dy, B[5][k] = dz, B[5][k + 2] = dx;
};
/** one cell's 24 x 24 stiffness for E 1 and side 1. Nine inner bending modes are solved out of it (Wilson's element), so a wall one cell thick bends as a wall and not as a brick */
const KE = (() => {
  const N = 33, K = Array.from({ length: N }, () => new Float64Array(N));
  const g = 1 / Math.sqrt(3);
  for (const [a, b, c] of CORNER) {
    const x = a * g, y = b * g, z = c * g;
    const B = strainRows(x, y, z).map((r) => Float64Array.from({ length: N }, (_, i) => r[i] ?? 0));
    put(B, 24, -4 * x, 0, 0), put(B, 27, 0, -4 * y, 0), put(B, 30, 0, 0, -4 * z);
    for (let i = 0; i < N; i++) {
      const tr = (B[0][i] + B[1][i] + B[2][i]) * LAME;
      const S = [0, 1, 2].map((r) => tr + 2 * MU * B[r][i]).concat([3, 4, 5].map((r) => MU * B[r][i]));
      for (let j = 0; j < N; j++) for (let r = 0; r < 6; r++) K[i][j] += (S[r] * B[r][j]) / 8;
    }
  }
  for (let p = N - 1; p >= 24; p--) for (let i = 0; i < p; i++) {
    const f = K[i][p] / K[p][p];
    for (let j = 0; j < p; j++) K[i][j] -= f * K[p][j];
  }
  return Float64Array.from({ length: 576 }, (_, i) => K[(i / 24) | 0][i % 24]);
})();

/** one load case: a force per node, and what holds it. Unheld, the part's own weight answers the push, as in a drop */
export type Load = { force: Float64Array; hold?: Float64Array };
export type Net = ReturnType<typeof netOf>;

/** the nodes and cells that carry, and the solver over them */
export function netOf(c: Cells) {
  const { n, h, o, fill } = c;
  const mx = n[0] + 1, my = n[1] + 1;
  const node = new Int32Array(mx * my * (n[2] + 1)).fill(-1);
  // the largest connected body only: a crumb with nothing holding it has no answer
  const label = new Int32Array(fill.length).fill(-1);
  let best = -1, most = 0;
  for (let s = 0; s < fill.length; s++) {
    if (fill[s] < EMPTY || label[s] >= 0) continue;
    const stack = [s];
    label[s] = s;
    let count = 0;
    while (stack.length) {
      const q = stack.pop()!, x = q % n[0], y = ((q / n[0]) | 0) % n[1], z = (q / (n[0] * n[1])) | 0;
      count++;
      for (const [r, ok] of [[q - 1, x > 0], [q + 1, x < n[0] - 1], [q - n[0], y > 0], [q + n[0], y < n[1] - 1], [q - n[0] * n[1], z > 0], [q + n[0] * n[1], z < n[2] - 1]] as const)
        if (ok && label[r] < 0 && fill[r] >= EMPTY) (label[r] = s), stack.push(r);
    }
    if (count > most) (most = count), (best = s);
  }
  const cell: number[] = [], E: number[] = [], nodes: number[] = [];
  let count = 0;
  const slot = new Int32Array(fill.length).fill(-1);
  for (let q = 0; q < fill.length; q++) {
    if (label[q] !== best || best < 0) continue;
    const x = q % n[0], y = ((q / n[0]) | 0) % n[1], z = (q / (n[0] * n[1])) | 0;
    slot[q] = E.length;
    E.push(Math.min(1, fill[q]));
    for (let i = 0; i < 8; i++) {
      const k = x + (i & 1) + mx * (y + ((i >> 1) & 1) + my * (z + (i >> 2)));
      if (node[k] < 0) (node[k] = count++), nodes.push(k);
      cell.push(node[k]);
    }
  }
  const at = new Float64Array(count * 3);
  nodes.forEach((k, i) => at.set([o[0] + (k % mx) * h, o[1] + (((k / mx) | 0) % my) * h, o[2] + ((k / (mx * my)) | 0) * h], i * 3));
  const con = Int32Array.from(cell), e = Float64Array.from(E);
  /** each node's share of the part's weight */
  const mass = new Float64Array(count);
  for (let q = 0; q < e.length; q++) for (let i = 0; i < 8; i++) mass[con[q * 8 + i]] += e[q] / 8;

  const ue = new Float64Array(24);
  function mul(u: Float64Array, out: Float64Array, hold?: Float64Array) {
    out.fill(0);
    for (let q = 0; q < e.length; q++) {
      const b = q * 8, s = e[q];
      for (let i = 0; i < 8; i++) {
        const k = con[b + i] * 3;
        ue[i * 3] = u[k], ue[i * 3 + 1] = u[k + 1], ue[i * 3 + 2] = u[k + 2];
      }
      for (let i = 0; i < 24; i++) {
        let v = 0;
        const r = i * 24;
        for (let j = 0; j < 24; j += 4) v += KE[r + j] * ue[j] + KE[r + j + 1] * ue[j + 1] + KE[r + j + 2] * ue[j + 2] + KE[r + j + 3] * ue[j + 3];
        out[con[b + ((i / 3) | 0)] * 3 + (i % 3)] += v * s;
      }
    }
    if (hold) for (let i = 0; i < count; i++) if (hold[i]) for (let a = 0; a < 3; a++) out[i * 3 + a] += hold[i] * u[i * 3 + a];
  }

  // the coarse half of the solver: blocks of nodes moving and turning as one carry the long bends that single nodes pass on too slowly
  let side = 4, group = new Int32Array(count), groups = 0;
  for (; ; side++) {
    const seen = new Map<number, number>();
    nodes.forEach((k, i) => {
      const key = Math.floor((k % mx) / side) + 1000 * Math.floor((((k / mx) | 0) % my) / side) + 1e6 * Math.floor(((k / (mx * my)) | 0) / side);
      if (!seen.has(key)) seen.set(key, seen.size);
      group[i] = seen.get(key)!;
    });
    groups = seen.size;
    if (groups <= 220) break;
  }
  const mid = new Float64Array(groups * 3), num = new Float64Array(groups);
  for (let i = 0; i < count; i++) (num[group[i]]++, [0, 1, 2].forEach((a) => (mid[group[i] * 3 + a] += at[i * 3 + a])));
  for (let g = 0; g < groups; g++) for (let a = 0; a < 3; a++) mid[g * 3 + a] /= num[g];
  const reach = side * h; // turns count in the block's own size, so moves and turns weigh alike
  const arm = new Float64Array(count * 3);
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) arm[i * 3 + a] = (at[i * 3 + a] - mid[group[i] * 3 + a]) / reach;
  const G = groups * 6;
  const down = (r: Float64Array, out: Float64Array) => {
    out.fill(0);
    for (let i = 0; i < count; i++) {
      const k = i * 3, g = group[i] * 6, x = arm[k], y = arm[k + 1], z = arm[k + 2], a = r[k], b = r[k + 1], c = r[k + 2];
      out[g] += a, out[g + 1] += b, out[g + 2] += c, out[g + 3] += y * c - z * b, out[g + 4] += z * a - x * c, out[g + 5] += x * b - y * a;
    }
  };
  const addUp = (v: Float64Array, out: Float64Array) => {
    for (let i = 0; i < count; i++) {
      const k = i * 3, g = group[i] * 6, x = arm[k], y = arm[k + 1], z = arm[k + 2];
      out[k] += v[g] + v[g + 4] * z - v[g + 5] * y, out[k + 1] += v[g + 1] + v[g + 5] * x - v[g + 3] * z, out[k + 2] += v[g + 2] + v[g + 3] * y - v[g + 4] * x;
    }
  };
  function factor(hold?: Float64Array) {
    const A = new Float64Array(G * G);
    const R = (i: number) => {
      const x = arm[i * 3], y = arm[i * 3 + 1], z = arm[i * 3 + 2];
      return [1, 0, 0, 0, z, -y, 0, 1, 0, -z, 0, x, 0, 0, 1, y, -x, 0];
    };
    const acc = new Float64Array(18);
    for (let q = 0; q < e.length; q++) {
      const Rs = Array.from({ length: 8 }, (_, i) => R(con[q * 8 + i]));
      for (let i = 0; i < 8; i++)
        for (let j = 0; j < 8; j++) {
          const gi = group[con[q * 8 + i]] * 6, gj = group[con[q * 8 + j]] * 6;
          if (gj > gi) continue;
          for (let a = 0; a < 3; a++) for (let m = 0; m < 6; m++) {
            const r = (i * 3 + a) * 24 + j * 3;
            acc[a * 6 + m] = KE[r] * Rs[j][m] + KE[r + 1] * Rs[j][6 + m] + KE[r + 2] * Rs[j][12 + m];
          }
          for (let l = 0; l < 6; l++) for (let m = 0; m < 6; m++) A[(gi + l) * G + gj + m] += e[q] * (Rs[i][l] * acc[m] + Rs[i][6 + l] * acc[6 + m] + Rs[i][12 + l] * acc[12 + m]);
        }
    }
    if (hold) for (let i = 0; i < count; i++) if (hold[i]) {
      const r = R(i), g = group[i] * 6;
      for (let l = 0; l < 6; l++) for (let m = 0; m < 6; m++) A[(g + l) * G + g + m] += hold[i] * (r[l] * r[m] + r[6 + l] * r[6 + m] + r[12 + l] * r[12 + m]);
    }
    let top = 0;
    for (let i = 0; i < G; i++) top = Math.max(top, A[i * G + i]);
    for (let i = 0; i < G; i++) A[i * G + i] += top * 1e-7; // an unheld part may float; a block of one node cannot turn
    for (let j = 0; j < G; j++)
      for (let i = j; i < G; i++) {
        let v = A[i * G + j];
        for (let k = 0, p = i * G, q = j * G; k < j; k++) v -= A[p + k] * A[q + k];
        A[i * G + j] = i === j ? Math.sqrt(Math.max(v, top * 1e-9)) : v / A[j * G + j];
      }
    return (v: Float64Array) => {
      for (let i = 0; i < G; i++) {
        let s = v[i];
        for (let k = 0; k < i; k++) s -= A[i * G + k] * v[k];
        v[i] = s / A[i * G + i];
      }
      for (let i = G - 1; i >= 0; i--) {
        const s = (v[i] /= A[i * G + i]);
        for (let k = 0; k < i; k++) v[k] -= A[i * G + k] * s;
      }
    };
  }

  /** a push with nothing holding it: the part's weight, moving and turning, takes it up, so forces balance and the answer is one of bending only */
  function afloat(f: Float64Array) {
    const c = [0, 0, 0];
    let m = 0;
    for (let i = 0; i < count; i++) (m += mass[i]), [0, 1, 2].forEach((a) => (c[a] += mass[i] * at[i * 3 + a]));
    for (let a = 0; a < 3; a++) c[a] /= m;
    const F = [0, 0, 0], T = [0, 0, 0], J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < count; i++) {
      const r = [0, 1, 2].map((a) => at[i * 3 + a] - c[a]), g = [0, 1, 2].map((a) => f[i * 3 + a]), rr = r[0] ** 2 + r[1] ** 2 + r[2] ** 2;
      for (let a = 0; a < 3; a++) {
        F[a] += g[a];
        T[a] += r[(a + 1) % 3] * g[(a + 2) % 3] - r[(a + 2) % 3] * g[(a + 1) % 3];
        for (let b = 0; b < 3; b++) J[a][b] += mass[i] * ((a === b ? rr : 0) - r[a] * r[b]);
      }
    }
    const det = (M: number[][]) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const D = det(J), w = [0, 1, 2].map((k) => det(J.map((row, a) => row.map((v, b) => (b === k ? T[a] : v)))) / D);
    for (let i = 0; i < count; i++) {
      const r = [0, 1, 2].map((a) => at[i * 3 + a] - c[a]);
      for (let a = 0; a < 3; a++) f[i * 3 + a] -= mass[i] * (F[a] / m + w[(a + 1) % 3] * r[(a + 2) % 3] - w[(a + 2) % 3] * r[(a + 1) % 3]);
    }
  }

  const factors = new Map<Float64Array | undefined, ReturnType<typeof factor>>();
  /** conjugate gradients; returns the moves and the work the push does, large for a part that gives */
  function solve({ force, hold }: Load, start?: Float64Array) {
    const L = count * 3, f = force.slice();
    if (!hold) afloat(f);
    if (!factors.has(hold)) factors.set(hold, factor(hold));
    const coarse = factors.get(hold)!;
    const dia = new Float64Array(L);
    for (let q = 0; q < e.length; q++) for (let i = 0; i < 24; i++) dia[con[q * 8 + ((i / 3) | 0)] * 3 + (i % 3)] += KE[i * 25] * e[q];
    if (hold) for (let i = 0; i < L; i++) dia[i] += hold[(i / 3) | 0];
    const u = start?.slice() ?? new Float64Array(L), r = new Float64Array(L), z = new Float64Array(L), Ap = new Float64Array(L), g = new Float64Array(G);
    mul(u, r, hold);
    let f2 = 0;
    for (let i = 0; i < L; i++) (r[i] = f[i] - r[i]), (f2 += f[i] * f[i]);
    const pre = () => {
      for (let i = 0; i < L; i++) z[i] = r[i] / dia[i];
      down(r, g), coarse(g), addUp(g, z);
    };
    pre();
    const p = z.slice();
    let rz = 0, it = 0;
    for (let i = 0; i < L; i++) rz += r[i] * z[i];
    for (; it < MAX_ITER; it++) {
      mul(p, Ap, hold);
      let pAp = 0, r2 = 0;
      for (let i = 0; i < L; i++) pAp += p[i] * Ap[i];
      if (!(pAp > 0)) break;
      const a = rz / pAp;
      for (let i = 0; i < L; i++) (u[i] += a * p[i]), (r[i] -= a * Ap[i]), (r2 += r[i] * r[i]);
      if (r2 < f2 * TOL * TOL) break;
      pre();
      let next = 0;
      for (let i = 0; i < L; i++) next += r[i] * z[i];
      const b = next / rz;
      rz = next;
      for (let i = 0; i < L; i++) p[i] = z[i] + b * p[i];
    }
    let work = 0;
    for (let i = 0; i < L; i++) work += f[i] * u[i];
    return { u, work, it };
  }

  const l = new Float64Array(3), g0 = new Int32Array(3), m9 = new Float64Array(9);
  /** the stress at a surface point, p with its outward normal, as xx yy zz xy yz zx; read at the point itself, so a thin wall's bending shows */
  function stress(u: Float64Array, px: number, py: number, pz: number, nx: number, ny: number, nz: number, out: Float64Array) {
    for (let k = 0; k < 4; k++) {
      const deep = DEEP[k] * h;
      for (let a = 0; a < 3; a++) {
        const p = (a === 0 ? px : a === 1 ? py : pz) - o[a], v = (p - (a === 0 ? nx : a === 1 ? ny : nz) * deep) / h;
        g0[a] = Math.min(n[a] - 1, Math.max(0, Math.floor(v)));
        l[a] = Math.min(1, Math.max(-1, (p / h - g0[a]) * 2 - 1));
      }
      const s = slot[g0[0] + n[0] * (g0[1] + n[1] * g0[2])];
      if (s < 0) continue;
      m9.fill(0); // how each move changes along each axis
      for (let i = 0; i < 8; i++) {
        const c = CORNER[i], x = 1 + c[0] * l[0], y = 1 + c[1] * l[1], z = 1 + c[2] * l[2], q = con[s * 8 + i] * 3;
        const dx = (c[0] * y * z) / 4, dy = (c[1] * x * z) / 4, dz = (c[2] * x * y) / 4;
        for (let a = 0; a < 3; a++) (m9[a * 3] += u[q + a] * dx), (m9[a * 3 + 1] += u[q + a] * dy), (m9[a * 3 + 2] += u[q + a] * dz);
      }
      const tr = (m9[0] + m9[4] + m9[8]) * LAME;
      (out[0] = tr + 2 * MU * m9[0]), (out[1] = tr + 2 * MU * m9[4]), (out[2] = tr + 2 * MU * m9[8]);
      (out[3] = MU * (m9[1] + m9[3])), (out[4] = MU * (m9[5] + m9[7])), (out[5] = MU * (m9[2] + m9[6]));
      return true;
    }
    out.fill(0);
    return false;
  }
  return { cells: c, count, size: e.length, at, mass, solve, stress };
}

/** the load cases: each push against every hold at once. With no marks the part is knocked from its six sides, a case (drop) on its four corners and its back, each taken up by its own weight */
export function loadsOf(net: Net, marks: Mark[], drop: boolean): Load[] {
  const { at, count, cells } = net;
  const lo = [0, 1, 2].map((a) => cells.o[a]), hi = lo.map((l, a) => l + cells.n[a] * cells.h), mid = lo.map((l, a) => (l + hi[a]) / 2);
  const big = Math.max(...hi.map((v, a) => v - lo[a]));
  const spread = Math.max(0.06 * big, 2 * cells.h);
  /** the nodes near a spot, weighted to fall off smoothly, summing to 1 */
  const patch = (p: number[], r = spread) => {
    const w = new Float64Array(count);
    let near = Infinity, sum = 0;
    for (let i = 0; i < count; i++) near = Math.min(near, Math.hypot(at[i * 3] - p[0], at[i * 3 + 1] - p[1], at[i * 3 + 2] - p[2]));
    for (let i = 0; i < count; i++) {
      const d = Math.hypot(at[i * 3] - p[0], at[i * 3 + 1] - p[1], at[i * 3 + 2] - p[2]) / (near + r);
      if (d < 1) sum += w[i] = (1 - d * d) ** 2;
    }
    return w.map((v) => v / sum);
  };
  const push = (w: Float64Array, dir: number[]) => Float64Array.from({ length: count * 3 }, (_, i) => w[(i / 3) | 0] * dir[i % 3]);
  const held = marks.filter((m) => m.kind === 'hold');
  let hold: Float64Array | undefined;
  if (held.length) {
    hold = new Float64Array(count);
    // soft, as a hand or a pad holds: the whole patch shares the load
    for (const m of held) patch(m.p).forEach((v, i) => (hold![i] += v * big * 0.05));
  }
  const pushed = marks.filter((m) => m.kind === 'push');
  if (pushed.length) return pushed.map((m) => ({ force: push(patch(m.p), m.n.map((v) => -v)), hold }));
  const spots: [number[], number[]][] = drop
    ? [...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, y]): [number[], number[]] => [[x > 0 ? hi[0] : lo[0], y > 0 ? hi[1] : lo[1], mid[2]], [-x / Math.SQRT2, -y / Math.SQRT2, 0]]), [[mid[0], mid[1], lo[2]], [0, 0, 1]]]
    : [0, 1, 2].flatMap((a) => [1, -1].map((s): [number[], number[]] => [mid.map((m, b) => (b === a ? (s > 0 ? hi[a] : lo[a]) : m)), mid.map((_, b) => (b === a ? -s : 0))]));
  return spots.map(([p, dir]) => ({ force: push(patch(p, 2 * spread), dir), hold }));
}
