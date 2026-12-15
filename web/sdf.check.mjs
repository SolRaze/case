// node sdf.check.mjs | boxes on grids where Manifold.levelSet traps, meshed by march.ts as sdf.worker.ts meshes them: each one closed solid of the right volume
import assert from 'node:assert';
import Module from 'manifold-3d';
import { march } from './src/march.ts';
import { cellsOf } from './src/load.ts';
const m = await Module();
m.setup();
for (const [L, W, H, e] of [[50, 30, 8, 0.2], [40, 40, 8, 0.22], [30, 30, 30, 0.29], [10, 10, 10, 1]]) {
  const f = ([x, y, z]) => {
    const a = Math.abs(x) - L / 2, b = Math.abs(y) - W / 2, c = Math.abs(z - H / 2) - H / 2;
    return -(Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0));
  };
  const g = march(f, [-L / 2 - e, -W / 2 - e, -e], [L / 2 + e, W / 2 + e, H + e], e);
  const s = new m.Manifold(new m.Mesh({ numProp: 3, vertProperties: g.pos, triVerts: g.idx }));
  assert.strictEqual(s.status(), 'NoError', `${L} x ${W} x ${H} at ${e}: not a closed solid`);
  assert.strictEqual(s.genus(), 0, `${L} x ${W} x ${H} at ${e}: holes`);
  // a cell rounds each edge and corner by up to its own size
  assert(Math.abs(s.volume() / (L * W * H) - 1) < 0.03 + e / Math.min(L, W, H), `${L} x ${W} x ${H} at ${e}: volume ${s.volume()}`);
  // simplified as sdf.worker.ts does: same load cells within a hair, so the engrave solve sees the same part
  const t = s.simplify(e * 0.05), cut = (x) => { const g = x.getMesh(); return cellsOf({ pos: g.vertProperties, idx: g.triVerts }, 1); };
  const c0 = cut(s), c1 = cut(t);
  assert.deepStrictEqual(c1.n, c0.n);
  assert(c0.fill.every((f, i) => Math.abs(f - c1.fill[i]) < 0.02), `${L} x ${W} x ${H} at ${e}: simplified fill differs`);
  console.log(L, W, H, e, s.numTri(), 'triangles,', t.numTri(), 'simplified');
  s.delete();
  t.delete();
}
console.log('ok');
