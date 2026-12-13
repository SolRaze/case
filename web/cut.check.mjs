// node cut.check.mjs | the plain block cut at two line weights gives these exact meshes; a faster cut must not move a vertex
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { engrave, loadMap, skinOf, solveLoad } from './src/engrave.ts';
const [a, b, c] = [50, 30, 6];
const part = {
  pos: Float32Array.from([0, 0, 0, a, 0, 0, a, b, 0, 0, b, 0, 0, 0, c, a, 0, c, a, b, c, 0, b, c]),
  idx: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]),
};
const bytes = (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const solved = solveLoad(part, [], false);
for (const [line, want] of [['regular', '3b094b962b041e96'], ['heavy', '0638dad1210438b6']]) {
  const t = performance.now(), skin = skinOf(part, line, false);
  const r = engrave(part, skin, loadMap(solved, skin), { marks: [], look: 'flow', line, depth: 1, bare: 0.12 }, []);
  const got = createHash('sha256').update(bytes(r.pos)).update(bytes(r.idx)).digest('hex').slice(0, 16);
  assert.equal(got, want, `${line}: the mesh changed`);
  console.log(line, got, Math.round(performance.now() - t), 'ms');
}
console.log('ok');
