// a signed distance field meshed as one closed surface: values on a grid, each cell split into six tetrahedra the same way
// in every cell (Kuhn), so neighbours share their faces' diagonals and every crossing vertex, and the mesh closes. Pure maths, no wasm.
// sdf.worker.ts runs it in place of Manifold.levelSet, which traps ("memory access out of bounds") on about half of all grids.

// the six tetrahedra of a cell, corners as bits x 1, y 2, z 4: each walks 0 to 7 along one order of the axes
const TETS = [
  [0, 1, 3, 7], [0, 1, 5, 7], [0, 2, 3, 7], [0, 2, 6, 7], [0, 4, 5, 7], [0, 4, 6, 7],
];

/** the surface where f is 0, positive inside, on cells of side edge over min..max; triangles wind outward */
export function march(f: (p: number[]) => number, min: number[], max: number[], edge: number) {
  const n = [0, 1, 2].map((a) => Math.max(1, Math.ceil((max[a] - min[a]) / edge)) + 1);
  const [nx, ny, nz] = n;
  const at = (i: number, a: number) => min[a] + Math.min(i * edge, max[a] - min[a]);
  const v = new Float32Array(nx * ny * nz);
  const p = [0, 0, 0];
  for (let k = 0, q = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, q++) {
        (p[0] = at(i, 0)), (p[1] = at(j, 1)), (p[2] = at(k, 2));
        // the outermost layer is outside, so a field that reaches the bounds still closes
        v[q] = i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1 ? Math.min(f(p), -1e-6) : f(p);
      }
  const step = [1, nx, nx * ny];
  const off = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => (c & 1 ? step[0] : 0) + (c & 2 ? step[1] : 0) + (c & 4 ? step[2] : 0));
  const pos: number[] = [], idx: number[] = [];
  // one vertex per crossed grid edge, keyed by its two grid points, so the cells on either side share it
  const made = new Map<number, number>();
  const N = nx * ny * nz;
  const xyz = (g: number) => [at(g % nx, 0), at(Math.floor(g / nx) % ny, 1), at(Math.floor(g / (nx * ny)), 2)];
  const cross = (a: number, b: number) => {
    if (a > b) [a, b] = [b, a];
    const key = a * N + b;
    let o = made.get(key);
    if (o === undefined) {
      const t = Math.min(Math.max(v[a] / (v[a] - v[b]), 1e-4), 1 - 1e-4), A = xyz(a), B = xyz(b);
      o = pos.length / 3;
      pos.push(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
      made.set(key, o);
    }
    return o;
  };
  // a triangle turned so its normal points from the inside corner ins toward the outside corner out
  const tri = (a: number, b: number, c: number, ins: number, out: number) => {
    const P = (o: number) => [pos[o * 3], pos[o * 3 + 1], pos[o * 3 + 2]];
    const [A, B, C] = [P(a), P(b), P(c)], I = xyz(ins), O = xyz(out);
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const d = nrm[0] * (O[0] - I[0]) + nrm[1] * (O[1] - I[1]) + nrm[2] * (O[2] - I[2]);
    if (d >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  const g = [0, 0, 0, 0];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const base = i + j * nx + k * nx * ny;
        let inside = 0;
        for (let c = 0; c < 8; c++) if (v[base + off[c]] > 0) inside++;
        if (inside === 0 || inside === 8) continue;
        for (const t of TETS) {
          for (let c = 0; c < 4; c++) g[c] = base + off[t[c]];
          const ins = g.filter((x) => v[x] > 0), outs = g.filter((x) => v[x] <= 0);
          if (ins.length === 0 || ins.length === 4) continue;
          if (ins.length === 1 || ins.length === 3) {
            const [one, rest] = ins.length === 1 ? [ins[0], outs] : [outs[0], ins];
            const [a, b, c] = rest.map((x) => cross(one, x));
            ins.length === 1 ? tri(a, b, c, one, rest[0]) : tri(a, b, c, rest[0], one);
          } else {
            const [i0, i1] = ins, [o0, o1] = outs;
            const a = cross(i0, o0), b = cross(i0, o1), c = cross(i1, o1), d = cross(i1, o0);
            tri(a, b, c, i0, o0);
            tri(a, c, d, i0, o0);
          }
        }
      }
  return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx) };
}
