// node art.check.mjs | art saved with a recipe comes back through JSON cutting where it cut and cuts the same mesh
import assert from 'node:assert';
import { artOf, engrave, keepArt, loadMap, skinOf, solveLoad } from './src/engrave.ts';
const [a, b, c] = [50, 30, 6];
const part = {
  pos: Float32Array.from([0, 0, 0, a, 0, 0, a, b, 0, 0, b, 0, 0, 0, c, a, 0, c, a, b, c, 0, b, c]),
  idx: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]),
};
const px = 64, ink = Uint8Array.from({ length: px * px }, (_, i) => (Math.hypot((i % px) - 32, ((i / px) | 0) - 32) < 20 ? 255 : (i * 37) % 128));
const art = { name: 'ring', px, ink, p: [25, 15, 6], n: [0, 0, 1], size: 20, turn: 30 };
const recipe = { marks: [], look: 'none', line: 'regular', depth: 1, bare: 0.12, art: keepArt(art) };
const back = JSON.parse(JSON.stringify(recipe));
const got = artOf(back.art);
assert.deepStrictEqual({ ...got, ink: [...got.ink] }, { ...art, ink: [...ink].map((v) => (v > 127 ? 255 : 0)) }, 'art changed on the way through JSON');
const skin = skinOf(part, 'regular', false), load = loadMap(solveLoad(part, [], false), skin);
const cut = (x) => engrave(part, skin, load, back, [x]);
const r0 = cut(art), r1 = cut(got);
assert.deepStrictEqual([r0.pos, r0.idx], [r1.pos, r1.idx], 'kept art cuts differently');
assert(r0.lighter > 0, 'the art cut nothing');
console.log('recipe with art', JSON.stringify(recipe).length, 'chars, cut', (r0.lighter * 100).toFixed(2), '% lighter, same mesh', r0.idx.length / 3, 'faces');
console.log('ok');
