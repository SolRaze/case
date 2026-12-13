// node engrave.check.mjs | every look cuts a plain block and leaves it one closed surface
import assert from 'node:assert';
import { LOOKS, engrave, loadMap, skinOf, solveLoad, volumeOf } from './src/engrave.ts';
const [a, b, c] = [50, 30, 6];
const part = {
  pos: Float32Array.from([0, 0, 0, a, 0, 0, a, b, 0, 0, b, 0, 0, 0, c, a, 0, c, a, b, c, 0, b, c]),
  idx: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]),
};
const skin = skinOf(part, 'regular', false), load = loadMap(solveLoad(part, [], false), skin);
for (const look of LOOKS) {
  const r = engrave(part, skin, load, { marks: [], look, line: 'regular', depth: 1, bare: 0.12 }, []);
  const edges = new Map();
  for (let e = 0; e < r.idx.length; e++) {
    const k = `${r.idx[e]},${r.idx[e % 3 === 2 ? e - 2 : e + 1]}`;
    assert(!edges.has(k), `${look}: an edge used twice`);
    edges.set(k, 1);
  }
  for (const k of edges.keys()) assert(edges.has(k.split(',').reverse().join()), `${look}: an open edge`);
  assert(r.pos.every(Number.isFinite) && volumeOf(r) > 0, look);
  assert(look === 'none' ? Math.abs(r.lighter) < 1e-6 : r.lighter > 0.004 && r.lighter < 0.2, `${look}: ${r.lighter} cut away`);
  console.log(look, (r.lighter * 100).toFixed(1));
}
console.log('ok');
