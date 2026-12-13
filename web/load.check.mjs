// node load.check.mjs | a 100 x 10 x 2 mm strip held at one end and pushed at the other must bend as beam theory says, even one cell thick
import assert from 'node:assert';
import { cellsOf, netOf } from './src/load.ts';
const [a, b, c] = [100, 10, 2];
const strip = {
  pos: Float32Array.from([0, 0, 0, a, 0, 0, a, b, 0, 0, b, 0, 0, 0, c, a, 0, c, a, b, c, 0, b, c]),
  idx: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]),
};
for (const h of [2, 1]) {
  const net = netOf(cellsOf(strip, h));
  const end = [...Array(net.count).keys()].filter((i) => net.at[i * 3] > a - 0.1);
  const force = new Float64Array(net.count * 3), hold = new Float64Array(net.count);
  for (const i of end) force[i * 3 + 2] = 1 / end.length;
  for (let i = 0; i < net.count; i++) if (net.at[i * 3] < 0.1) hold[i] = 1e4;
  const bend = net.solve({ force, hold }).work / h, beam = (4 * a ** 3) / (b * c ** 3);
  assert(Math.abs(bend / beam - 1) < 0.03, `cells of ${h} mm: ${bend} against ${beam}`);
}
console.log('ok');
