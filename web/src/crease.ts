// the edge lines of a case: what THREE.EdgesGeometry finds, with numbers for keys, so a fused case of some 100,000 triangles does not hold the page
import * as THREE from 'three';

const STEP = 1e4; // vertices closer than 1 / STEP mm are one

/** the edges where two faces meet at more than deg degrees, and those with a face on one side only, as line segments */
export function creaseLines(g: THREE.BufferGeometry, deg: number): THREE.BufferGeometry {
  const pos = g.getAttribute('position').array, index = g.index?.array;
  const count = index ? index.length : pos.length / 3, sharp = Math.cos(deg * THREE.MathUtils.DEG2RAD);
  // vertex ids by place: an open table of the first vertex seen at each
  const points = pos.length / 3, size = 2 ** Math.ceil(Math.log2(points * 2 + 2)), first = new Int32Array(size).fill(-1), id = new Int32Array(points);
  const grid = (i: number) => Math.round(pos[i] * STEP);
  for (let v = 0; v < points; v++) {
    const x = grid(v * 3), y = grid(v * 3 + 1), z = grid(v * 3 + 2);
    let s = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    s = (s ^ (s >>> 15)) & (size - 1);
    while (first[s] >= 0 && (grid(first[s] * 3) !== x || grid(first[s] * 3 + 1) !== y || grid(first[s] * 3 + 2) !== z)) s = (s + 1) & (size - 1);
    if (first[s] < 0) first[s] = v;
    id[v] = first[s];
  }
  const at = (i: number) => (index ? index[i] : i);
  // an edge is named by the corner it starts on: head and next chain the edges leaving a vertex, state is 1 waiting for the other face, 2 met
  const head = new Int32Array(points).fill(-1), next = new Int32Array(count), state = new Uint8Array(count);
  const end = (c: number) => at(c % 3 === 2 ? c - 2 : c + 1);
  const find = (from: number, to: number) => {
    let c = head[from];
    while (c >= 0 && id[end(c)] !== to) c = next[c];
    return c;
  };
  const normal = new Float64Array(count); // three a face, as its corners are
  const out: number[] = [];
  const line = (a: number, b: number) => out.push(pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2], pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]);
  for (let i = 0; i + 2 < count; i += 3) {
    const t = [at(i), at(i + 1), at(i + 2)], [p, q, r] = t.map((v) => v * 3);
    const [a, b, c] = t.map((v) => id[v]);
    if (a === b || b === c || c === a) continue;
    const ux = pos[r] - pos[q], uy = pos[r + 1] - pos[q + 1], uz = pos[r + 2] - pos[q + 2];
    const vx = pos[p] - pos[q], vy = pos[p + 1] - pos[q + 1], vz = pos[p + 2] - pos[q + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    (normal[i] = nx / l), (normal[i + 1] = ny / l), (normal[i + 2] = nz / l);
    for (let j = 0; j < 3; j++) {
      const from = id[t[j]], to = id[t[(j + 1) % 3]], other = find(to, from);
      if (other >= 0 && state[other] === 1) {
        const o = other - (other % 3);
        if (normal[i] * normal[o] + normal[i + 1] * normal[o + 1] + normal[i + 2] * normal[o + 2] <= sharp) line(t[j], t[(j + 1) % 3]);
        state[other] = 2;
      } else if (find(from, to) < 0) (next[i + j] = head[from]), (head[from] = i + j), (state[i + j] = 1);
    }
  }
  for (let c = 0; c < count; c++) if (state[c] === 1) line(at(c), end(c));
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
}
