// engrave.ts off the page: cut.ts posts one job at a time, this answers with the load map, or with the engraved part as one closed solid
import Module, { type Manifold } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { engrave, loadMap, skinOf, solveLoad, type Art, type Line, type Loaded, type Recipe, type Solved } from './engrave';
import type { Mark, Solid } from './load';

/** part comes once per id; marks and drop decide the load, the rest of the recipe the cut */
export type Ask = { id: number; part?: Solid; recipe: Recipe; arts?: Art[]; cut: boolean };
export type Answer = { error: string } | { cut: false; pos: Float32Array<ArrayBuffer>; idx: Uint32Array<ArrayBuffer>; load: Float32Array<ArrayBuffer> } | { cut: true; pos: Float32Array<ArrayBuffer>; idx: Uint32Array<ArrayBuffer>; lighter: number; softer: number };

const wasm = Module({ locateFile: () => wasmUrl }).then((m) => (m.setup(), m));
const EVEN = 0.01; // mm a face may move when faces that say the same are joined
async function whole({ pos, idx }: Solid, f: (m: Manifold) => Manifold) {
  const { Manifold, Mesh } = await wasm;
  const mesh = new Mesh({ numProp: 3, vertProperties: pos, triVerts: idx });
  mesh.merge();
  const m = new Manifold(mesh), out = f(m), g = out.getMesh();
  // a merge list stands for welded vertices; applied here, so every face shares its corners
  const to = new Uint32Array(g.vertProperties.length / 3).map((_, i) => i);
  g.mergeFromVert?.forEach((v, i) => (to[v] = g.mergeToVert![i]));
  const solid = { pos: g.vertProperties.slice(), idx: g.triVerts.map((v) => to[v]) };
  m.delete(), out.delete();
  return solid;
}

let id = -1, part: Solid, drop = false;
let solved: { key: string; s: Solved } | null = null;
let skins = new Map<Line, ReturnType<typeof skinOf>>(), maps = new Map<Line, Loaded>();
const skin = (line: Line) => {
  if (!skins.has(line)) {
    skins = new Map([...skins].slice(-1)); // each is tens of MB: the last and the new one
    skins.set(line, skinOf(part, line, drop));
  }
  return skins.get(line)!;
};
function loaded(line: Line, marks: Mark[]) {
  const key = JSON.stringify(marks);
  if (solved?.key !== key) (solved = { key, s: solveLoad(part, marks, drop) }), maps.clear();
  if (!maps.has(line)) maps = new Map([...maps].slice(-1)).set(line, loadMap(solved.s, skin(line)));
  return maps.get(line)!;
}

self.onmessage = (e: MessageEvent<Ask>) => run(e.data).catch((err) => self.postMessage({ error: String(err?.message ?? err) }));
async function run(a: Ask) {
  if (a.id !== id) {
    part = await whole(a.part!, (m) => m.simplify(EVEN));
    (id = a.id), (drop = !!a.recipe.drop), (solved = null), skins.clear(), maps.clear();
  }
  if (!a.cut) {
    // the widest line's surface is the coarsest: enough to show the load on
    const l = loaded('heavy', a.recipe.marks), s = skin('heavy');
    const pos = s.pos.slice() as Float32Array<ArrayBuffer>, idx = s.idx.slice() as Uint32Array<ArrayBuffer>, load = l.load.slice() as Float32Array<ArrayBuffer>;
    return self.postMessage({ cut: false, pos, idx, load } satisfies Answer, { transfer: [pos.buffer, idx.buffer, load.buffer] });
  }
  const r = engrave(part, skin(a.recipe.line), loaded(a.recipe.line, a.recipe.marks), a.recipe, a.arts ?? []);
  const out = (await whole(r, (m) => m.simplify(EVEN))) as { pos: Float32Array<ArrayBuffer>; idx: Uint32Array<ArrayBuffer> };
  self.postMessage({ cut: true, ...out, lighter: r.lighter, softer: r.softer } satisfies Answer, { transfer: [out.pos.buffer, out.idx.buffer] });
}
