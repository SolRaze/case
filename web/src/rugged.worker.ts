// the rugged case's two shells round a device's bounding box, on the Manifold engine the playground uses.
// The shape follows cad's parts/rugged.py, one set of numbers through web/rugged.json: a square cavity CLEAR round the device and
// over it, not under; WALL round that; corner bumpers BUMPER proud over BUMPER_SPAN with BUMPER_CHAMFER off the outer edge; ribs RIB
// proud, RIB_W wide, about RIB_PITCH apart between the bumpers; the lid's tongue, the inner TONGUE of its wall, drops TONGUE_H into a
// rebate in the base wall with LID_CLEAR each side and at its foot. Base and lid meet at the cavity's middle, both on whole LAYERs.
// Frame: x y centred on the device, z 0 under the base floor, both shells as assembled; rugged.ts flips the lid for its export
import Module, { type CrossSection, type Manifold } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';

const wasm = Module({ locateFile: () => wasmUrl }).then((m) => (m.setup(), m));

/** rugged.json's numbers, with the bar's knobs over them */
export type Shell = {
  CLEAR: number; WALL: number; BUMPER: number; RIB_PITCH: number; TONGUE_H: number;
  FLOOR: number; LAYER: number; BUMPER_SPAN: number; BUMPER_CHAMFER: number; RIB: number; RIB_W: number; TONGUE: number; LID_CLEAR: number;
};
export type Mesh = { pos: Float32Array<ArrayBuffer>; idx: Uint32Array<ArrayBuffer> };
/** both shells, and the heights the view places the device and the lid by */
export type Built = { base: Mesh; lid: Mesh; floor: number; split: number; top: number; size: [number, number] };

self.onmessage = (e: MessageEvent<{ env: [number, number, number]; p: Shell }>) =>
  build(e.data.env, e.data.p).then(
    (b) => self.postMessage(b, { transfer: [b.base.pos.buffer, b.base.idx.buffer, b.lid.pos.buffer, b.lid.idx.buffer] }),
    (err) => self.postMessage({ error: String(err?.message ?? err) }),
  );

async function build([ex, ey, ez]: [number, number, number], p: Shell): Promise<Built> {
  const { CrossSection, Manifold } = await wasm;
  const temp: (Manifold | CrossSection)[] = [];
  const keep = <T extends Manifold | CrossSection>(m: T) => (temp.push(m), m);
  const cx = ex / 2 + p.CLEAR, cy = ey / 2 + p.CLEAR; // cavity half sizes
  const ox = cx + p.WALL, oy = cy + p.WALL;
  const floor = p.FLOOR;
  const cz1 = floor + ez + p.CLEAR;
  const split = Math.round((floor + cz1) / 2 / p.LAYER) * p.LAYER;
  const top = split + Math.ceil((cz1 + p.FLOOR - split) / p.LAYER - 1e-6) * p.LAYER;
  const roof = top - p.FLOOR; // the cavity only grows
  // the rebate stops LID_CLEAR over the base floor, on a whole LAYER; rugged.ts caps its knob at the same depth
  const tongueH = Math.min(p.TONGUE_H, Math.floor((split - floor - p.LID_CLEAR) / p.LAYER) * p.LAYER);
  const tongue = tongueH > 0;

  const rect = (hx: number, hy: number) => keep(CrossSection.square([2 * hx, 2 * hy], true));
  const rectAt = (x0: number, x1: number, y0: number, y1: number) => keep(CrossSection.square([x1 - x0, y1 - y0]).translate([x0, y0]));
  // the plan every shell is extruded from: the wall, the bumpers on its corners, the ribs between them
  const plan: CrossSection[] = [rect(ox, oy)];
  if (p.BUMPER > 0)
    for (const dx of [-1, 1])
      for (const dy of [-1, 1]) {
        const s = p.BUMPER_SPAN, b = p.BUMPER, c = Math.min(p.BUMPER_CHAMFER, b);
        const pts: [number, number][] = [[-s, -s], [b, -s], [b, b - c], [b - c, b], [-s, b]].map(([a, e]) => [dx * (ox + a) , dy * (oy + e)]);
        plan.push(keep(new CrossSection([dx * dy > 0 ? pts : pts.reverse()])));
      }
  if (p.RIB_PITCH > 0)
    for (const [u, w, along] of [[cx, oy, 'x'], [cy, ox, 'y']] as const) {
      // rib centres along a wall, clear of the bumpers, as rugged.py's rib_us
      const lo = -u - p.WALL + p.BUMPER_SPAN, hi = u + p.WALL - p.BUMPER_SPAN;
      const n = Math.floor((hi - lo) / p.RIB_PITCH);
      for (let k = 0; k < n; k++) {
        const c = lo + ((hi - lo) * (k + 0.5)) / n, a = c - p.RIB_W / 2, z = c + p.RIB_W / 2;
        for (const sd of [-1, 1]) {
          const [r0, r1] = sd > 0 ? [w - 0.5, w + p.RIB] : [-w - p.RIB, -w + 0.5];
          plan.push(along === 'x' ? rectAt(a, z, r0, r1) : rectAt(r0, r1, a, z));
        }
      }
    }
  const outline = keep(CrossSection.union(plan));
  const slab = (cs: CrossSection, z0: number, z1: number) => keep(keep(cs.extrude(z1 - z0)).translate([0, 0, z0]));
  const cavity = (z0: number, z1: number, grow = 0) => slab(rect(cx + grow, cy + grow), z0, z1);

  let base = keep(slab(outline, 0, split).subtract(cavity(floor, split + 1)));
  if (tongue) base = keep(base.subtract(cavity(split - tongueH, split + 1, p.TONGUE + p.LID_CLEAR)));
  let lid = keep(slab(outline, split, top).subtract(cavity(split - 1, roof)));
  if (tongue) {
    const ring = keep(rect(cx + p.TONGUE, cy + p.TONGUE).subtract(rect(cx, cy)));
    lid = keep(lid.add(slab(ring, split - tongueH + p.LID_CLEAR, split + 0.01)));
  }
  const mesh = (m: Manifold): Mesh => {
    const g = m.getMesh();
    return { pos: g.vertProperties.slice(), idx: g.triVerts.slice() };
  };
  const out: Built = { base: mesh(base), lid: mesh(lid), floor, split, top, size: [2 * (ox + p.BUMPER), 2 * (oy + p.BUMPER)] };
  for (const t of temp) t.delete();
  return out;
}
