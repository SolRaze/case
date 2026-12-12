// the rugged case's shells, latch, insert and gasket round a device's bounding box, on the Manifold engine the playground uses.
// The shape follows cad's parts/rugged.py, one set of numbers through web/rugged.json: a square cavity CLEAR round the device and
// over it, not under; WALL round that; corner bumpers BUMPER proud over BUMPER_SPAN with BUMPER_CHAMFER off the outer edge; ribs RIB
// proud, RIB_W wide, about RIB_PITCH apart between the bumpers; the lid's tongue, the inner TONGUE of its wall, drops TONGUE_H into a
// rebate in the base wall with LID_CLEAR each side and at its foot. Base and lid meet at the cavity's middle, both on whole LAYERs.
// SEAL is a groove in the base split face outside the rebate; HINGE knuckles on one long wall; LATCH over-centre latches on the wall
// facing it, or on both long walls; VENT a disc recess over a hole in the floor; LOCK a padlock ring and tab on each latch; INSERT a pocket insert.
// Two departures: the floor and lid top thicken until a latch fits a thin device, and a vent with no insert sits flush in the floor, under the device.
// Frame: built with the long side along x, the hinge on +y, then turned so the device keeps its own x y and the hinge of a tall one is on +x;
// x y centred on the device, z 0 under the base floor, both shells as assembled; rugged.ts flips the lid for its export
import Module, { type CrossSection, type Manifold, type Mat4 } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';

const wasm = Module({ locateFile: () => wasmUrl }).then((m) => (m.setup(), m));

type Nums<K extends string> = Record<K, number>;
/** rugged.json's numbers, with the bar's knobs over them */
export type Shell = Nums<
  | 'CLEAR' | 'WALL' | 'BUMPER' | 'RIB_PITCH' | 'TONGUE_H'
  | 'FLOOR' | 'LAYER' | 'LINE' | 'MIN_WALL' | 'BUMPER_SPAN' | 'BUMPER_CHAMFER' | 'RIB' | 'RIB_W' | 'TONGUE' | 'LID_CLEAR'
> & {
  seal: Nums<'depth' | 'width' | 'gasket_clear' | 'gasket_squeeze' | 'gasket_sag'>;
  hinge: Nums<'base_bore' | 'lid_bore' | 'knuckle_r' | 'gap' | 'axial_gap' | 'knuckle_len' | 'stop_t' | 'stop_h'>;
  latch: Nums<
    | 'width' | 'knuckle_r' | 'bore' | 'drop' | 'keeper' | 'keeper_root' | 'keeper_z' | 'plate' | 'gap' | 'hook'
    | 'tip' | 'tip_ramp' | 'lip' | 'lip_out' | 'boss' | 'axial_gap' | 'over_center' | 'preload_peak'
  >;
  vent: Nums<'disc' | 'disc_clear' | 'hole' | 'recess'>;
  lock: Nums<'hole' | 'ring' | 'fin'>;
  insert: Nums<'wall' | 'floor' | 'clear' | 'pocket' | 'grip'>;
};
/** the mechanisms: SEAL 0 off, 1 cord, 2 printed gasket; LATCH latches per wall; the rest 0 or 1 */
export type Mech = Nums<'SEAL' | 'HINGE' | 'LATCH' | 'VENT' | 'LOCK' | 'INSERT'>;
export type Job = { env: [number, number, number]; p: Shell & Mech };
export type Mesh = { pos: Float32Array<ArrayBuffer>; idx: Uint32Array<ArrayBuffer> };
/** the parts, and the heights and reaches the view places them by */
export type Built = {
  base: Mesh;
  lid: Mesh;
  /** z 0 on the cavity floor, as it prints */
  insert: Mesh | null;
  /** z 0 on its foot, as it prints */
  gasket: Mesh | null;
  /** one latch, closed, about its pivot: x outward, y up, z along the wall, so it prints on its side as it stands */
  latch: Mesh | null;
  /** where each latch's pivot sits, column-major */
  latches: number[][];
  floor: number;
  /** the height the device rests at: the cavity floor, or the insert's */
  seat: number;
  split: number;
  top: number;
  /** the deepest tongue this case takes */
  tongueMax: number;
  size: [number, number];
  /** how far the base and the lid reach past the middle toward +x */
  reach: [number, number];
};

type P2 = [number, number];
const SEG = 48;

self.onmessage = (e: MessageEvent<Job>) =>
  build(e.data.env, e.data.p).then(
    (b) => self.postMessage(b, { transfer: [b.base, b.lid, b.insert, b.gasket, b.latch].flatMap((m) => (m ? [m.pos.buffer, m.idx.buffer] : [])) }),
    (err) => self.postMessage({ error: String(err?.message ?? err) }),
  );

const circ = ([x, y]: P2, r: number) => Array.from({ length: SEG }, (_, k): P2 => [x + r * Math.cos((2 * Math.PI * k) / SEG), y + r * Math.sin((2 * Math.PI * k) / SEG)]);

/** the latch's closed pose in a wall's frame: d off the wall's outer face, z off the split */
function latchPose(p: Shell) {
  const L = p.latch, K = p.lock;
  const oc = (L.over_center * Math.PI) / 180, sin = Math.sin(oc), cos = Math.cos(oc);
  const E: P2 = [L.keeper, L.keeper_z]; // keeper tooth apex, the one contact
  const A: P2 = [E[0] + (L.gap + L.plate / 2 + sin * (L.drop + E[1])) / cos, -L.drop]; // pivot, on the plate's axis
  const R = Math.hypot(E[0] - A[0], E[1] - A[1]);
  const ue: P2 = [(E[0] - A[0]) / R, (E[1] - A[1]) / R];
  const M: P2 = [ue[0] * cos - ue[1] * sin, ue[0] * sin + ue[1] * cos]; // hook face normal
  const preload = R * cos - (R - L.preload_peak); // apex into the hook face, closed
  /** plate frame: o off the apex along the plate's outward normal, s along the plate */
  const lp = (o: number, s: number): P2 => [E[0] + o * cos - s * sin, E[1] + o * sin + s * cos];
  /** d of the plate line o off the apex, at height z */
  const plateD = (z: number, o: number) => E[0] + (o - sin * (z - E[1])) / cos;
  const lockR = K.hole / 2 + K.ring;
  const lockZ = -lockR - p.LAYER;
  const lock: P2 = [plateD(lockZ, L.gap + L.plate + K.hole / 2), lockZ]; // padlock hole centre

  const t: P2 = [-M[1], M[0]]; // along the hook face, inward
  const f0: P2 = [E[0] - preload * M[0], E[1] - preload * M[1]];
  const outer = (q: P2): P2 => {
    const k = (L.gap + L.plate - (cos * (q[0] - E[0]) + sin * (q[1] - E[1]))) / (cos * t[0] + sin * t[1]);
    return [q[0] + k * t[0], q[1] + k * t[1]];
  };
  const up = (q: P2, h: number): P2 => [q[0] + h * M[0], q[1] + h * M[1]];
  const along = (k: number): P2 => [f0[0] + k * t[0], f0[1] + k * t[1]];
  const S = (q: P2) => (q[1] - E[1]) * cos - (q[0] - E[0]) * sin;
  const tip = along(L.tip);
  const end = S(outer(up(f0, L.hook))) + L.lip;
  const o0 = L.gap, o1 = L.gap + L.plate, sa = S(A);
  const pieces: P2[][] = [
    circ(A, L.knuckle_r),
    [lp(o0, sa), lp(o1, sa), lp(o1, end), lp(o0, end)],
    [up(tip, L.tip_ramp), along(L.tip - L.tip_ramp), outer(f0), outer(up(f0, L.hook)), up(tip, L.hook)],
    [lp(o1 - 0.5, end - L.plate), lp(o1 + L.lip_out, end - L.plate), lp(o1 + L.lip_out, end), lp(o1 - 0.5, end)],
  ];
  const sl = (lockZ - E[1]) / cos; // the lock tab spans the plate either side of the hole
  const tab: P2[] = [...circ(lock, lockR), lp(o0 + L.plate / 2, sl - lockR), lp(o0 + L.plate / 2, sl + lockR)];
  return { A, E, lock, lockR, plateD, pieces, tab };
}

async function build([ex, ey, ez]: Job['env'], p: Job['p']): Promise<Built> {
  const { CrossSection, Manifold } = await wasm;
  const temp: (Manifold | CrossSection)[] = [];
  const keep = <T extends Manifold | CrossSection>(m: T) => (temp.push(m), m);
  try {
    const tall = ey > ex; // built lying along x, turned back at the end
    if (tall) [ex, ey] = [ey, ex];
    const { seal: JS, hinge: JH, latch: JL, vent: JV, lock: JK, insert: JI } = p;
    const cx = ex / 2 + p.CLEAR, cy = ey / 2 + p.CLEAR; // cavity half sizes
    const ox = cx + p.WALL, oy = cy + p.WALL;
    const layers = (v: number) => Math.ceil(v / p.LAYER - 1e-6) * p.LAYER;
    const under = p.INSERT ? JI.floor : 0; // the insert's floor lifts the device
    let floor = p.FLOOR;
    let cz1 = floor + under + ez + p.CLEAR;
    let split = Math.round((floor + cz1) / 2 / p.LAYER) * p.LAYER;
    let top = split + layers(cz1 + p.FLOOR - split);
    let roof = top - p.FLOOR; // the cavity only grows
    if (p.LATCH) {
      // the pivot knuckle stays over the bed and the keeper tooth under the lid's top
      const lift = layers(Math.max(0, JL.drop + JL.knuckle_r - split));
      (floor += lift), (cz1 += lift), (split += lift), (top += lift), (roof += lift);
      top = Math.max(top, split + layers(JL.keeper_z + p.LAYER));
    }
    const axis = p.WALL + JH.knuckle_r + JH.gap; // hinge axis off the cavity face, at the split
    // the rebate stops LID_CLEAR over the base floor, on a whole LAYER; a hinged tongue swings in by less than CLEAR
    const swing = p.HINGE ? Math.sqrt((axis + p.CLEAR) ** 2 - axis ** 2) + p.LID_CLEAR : Infinity;
    const tongueMax = Math.max(0, Math.floor(Math.min(split - floor - p.LID_CLEAR, swing) / p.LAYER + 1e-6) * p.LAYER);
    const tongueH = Math.min(p.TONGUE_H, tongueMax);
    const tongue = tongueH > 0;

    const rect = (hx: number, hy: number) => keep(CrossSection.square([2 * hx, 2 * hy], true));
    const rectAt = (x0: number, x1: number, y0: number, y1: number) => keep(CrossSection.square([x1 - x0, y1 - y0]).translate([x0, y0]));
    const slab = (cs: CrossSection, z0: number, z1: number) => keep(keep(cs.extrude(z1 - z0)).translate([0, 0, z0]));
    const disc = (r: number, z0: number, z1: number) => slab(keep(CrossSection.circle(r, SEG)), z0, z1);
    /** the cavity's outline grown by o; a sealed case arcs the corners about the cavity's, so the groove keeps its distance to the rebate */
    const ring = (o: number) => (p.SEAL ? keep(rect(cx, cy).offset(o, 'Round', 2, SEG)) : rect(cx + o, cy + o));
    const poly = (pts: P2[]) => keep(new CrossSection([pts], 'NonZero'));
    const hull = (pts: P2[]) => keep(CrossSection.hull([pts]));

    // a long wall's frame: d off its outer face, z off the split, u along it; the -y wall is the +y one turned half round, so one latch fits both
    type Side = 1 | -1;
    const frame = (sd: Side, [d, z]: P2 = [0, 0], u = 0): Mat4 => [0, sd, 0, 0, 0, 0, 1, 0, sd, 0, 0, 0, sd * u, sd * (oy + d), split + z, 1];
    const prism = (sd: Side, u0: number, u1: number, cs: CrossSection) => keep(slab(cs, u0, u1).transform(frame(sd)));
    const rod = (sd: Side, u0: number, u1: number, c: P2, r: number) => prism(sd, u0, u1, keep(keep(CrossSection.circle(r, SEG)).translate(c)));
    /** a boss outline carried back into its wall */
    const rooted = (pts: P2[], z0: number, z1: number) => keep(hull([...pts, [0, z0], [0, z1]]).add(rectAt(-0.5, 0.01, z0, z1)));

    const latchZone = JL.width / 2 + JL.axial_gap + JL.boss; // half the wall a latch and its bosses take
    const reachU = ox - p.BUMPER_SPAN - latchZone;
    if (p.LATCH && reachU < (p.LATCH - 1) * (latchZone + 1)) throw new Error('latches do not fit the wall');
    const latchUs = Array.from({ length: p.LATCH }, (_, k) => (p.LATCH === 1 ? 0 : -reachU + (2 * reachU * k) / (p.LATCH - 1)));
    const latchSides: Side[] = !p.LATCH ? [] : p.HINGE ? [-1] : [1, -1];

    // the plan both shells are extruded from: the wall, the bumpers on its corners, the ribs between them
    const plan: CrossSection[] = [rect(ox, oy)];
    if (p.BUMPER > 0)
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          const s = p.BUMPER_SPAN, b = p.BUMPER, c = Math.min(p.BUMPER_CHAMFER, b);
          const pts: P2[] = [[-s, -s], [b, -s], [b, b - c], [b - c, b], [-s, b]];
          plan.push(poly(pts.map(([a, e]) => [dx * (ox + a), dy * (oy + e)])));
        }
    if (p.RIB_PITCH > 0)
      for (const [u, w, along] of [[cx, oy, 'x'], [cy, ox, 'y']] as const) {
        // rib centres along a wall, clear of the bumpers and the latches, none on the hinge wall, as rugged.py's rib_us
        const lo = -u - p.WALL + p.BUMPER_SPAN, hi = u + p.WALL - p.BUMPER_SPAN;
        const n = Math.floor((hi - lo) / p.RIB_PITCH);
        for (let k = 0; k < n; k++) {
          const c = lo + ((hi - lo) * (k + 0.5)) / n, a = c - p.RIB_W / 2, z = c + p.RIB_W / 2;
          for (const sd of [-1, 1] as Side[]) {
            if (along === 'x' && p.HINGE && sd > 0) continue;
            if (along === 'x' && latchSides.includes(sd) && latchUs.some((l) => Math.abs(c - l) < latchZone + p.RIB_W / 2 + p.MIN_WALL)) continue;
            const [r0, r1] = sd > 0 ? [w - 0.5, w + p.RIB] : [-w - p.RIB, -w + 0.5];
            plan.push(along === 'x' ? rectAt(a, z, r0, r1) : rectAt(r0, r1, a, z));
          }
        }
      }
    let outline = keep(CrossSection.union(plan));
    // bumpers past the hinge axis would sweep into each other
    if (p.HINGE) outline = keep(outline.subtract(rectAt(-2 * ox, 2 * ox, cy + axis, cy + axis + 100)));

    const add = { base: [] as Manifold[], lid: [] as Manifold[] };
    const cut = { base: [] as Manifold[], lid: [] as Manifold[] };

    if (p.HINGE) {
      // knuckles between the bumpers, an odd count, the base's at both ends to hold the rod
      const c: P2 = [axis - p.WALL, 0], gap = JH.axial_gap;
      const lo = -ox + p.BUMPER_SPAN + gap, hi = -lo;
      let n = Math.max(3, Math.round((hi - lo) / JH.knuckle_len));
      n += 1 - (n % 2);
      const len = (hi - lo - (n - 1) * gap) / n;
      const round = circ(c, JH.knuckle_r);
      // the stop block on a base knuckle meets the lid's outer face; every underside rises at 45 degrees or steeper
      const st = c[0] + JH.knuckle_r + JH.gap + JH.stop_t;
      const basePts: P2[] = [...round, [st, 0], [st, JH.stop_h]];
      const shapes = {
        base: rooted(basePts, Math.min(...basePts.map(([d, z]) => z - d)), 0),
        lid: rooted(round, 0, Math.max(...round.map(([d, z]) => z + d))),
      };
      for (let k = 0; k < n; k++) {
        const u = lo + k * (len + gap), half = k % 2 ? 'lid' : 'base';
        add[half].push(prism(1, u, u + len, shapes[half]));
      }
      cut.base.push(rod(1, -ox - 10, ox + 10, c, JH.base_bore / 2));
      cut.lid.push(rod(1, -ox - 10, ox + 10, c, JH.lid_bore / 2));
    }

    let latch: Manifold | null = null;
    const latchAt: { sd: Side; u: number }[] = [];
    if (p.LATCH) {
      const { A, E, lock, lockR, plateD, pieces, tab } = latchPose(p);
      const w = JL.width / 2;
      const boss = (pts: P2[]) => rooted(pts, Math.min(...pts.map(([d, z]) => z - d)), Math.max(...pts.map(([, z]) => z)));
      const knuckle = circ(A, JL.knuckle_r);
      const bosses = [boss(p.LOCK ? [...knuckle, ...circ(lock, lockR)] : knuckle), boss(knuckle)]; // the padlock ring is on the -u one
      // the pad the plate stops on, and the lid's keeper tooth: 45 degrees up to the apex, two lines flat under it
      const z0 = A[1] + JL.knuckle_r + JL.gap + 0.5, z1 = -p.LAYER, d0 = plateD(z0, JL.gap);
      const pad = poly([[-0.5, z0 - d0 - 0.5], [d0, z0], [plateD(z1, JL.gap), z1], [-0.5, z1]]);
      const foot = E[1] - JL.keeper;
      const tooth = poly([[-0.5, foot - JL.keeper_root], [E[0], E[1] - p.MIN_WALL], E, [-0.5, foot - 0.5]]);
      for (const sd of latchSides)
        for (const u of latchUs) {
          latchAt.push({ sd, u });
          add.base.push(prism(sd, u - latchZone, u - w - JL.axial_gap, bosses[0]), prism(sd, u + w + JL.axial_gap, u + latchZone, bosses[1]), prism(sd, u - w, u + w, pad));
          cut.base.push(rod(sd, u - latchZone - 1, u + latchZone + 1, A, JH.base_bore / 2));
          if (p.LOCK) cut.base.push(rod(sd, u - latchZone - 1, u - w, lock, JK.hole / 2));
          add.lid.push(prism(sd, u - w, u + w, tooth));
        }
      let body = slab(keep(CrossSection.union(pieces.map(poly))), -w, w);
      if (p.LOCK) {
        body = keep(body.add(slab(hull(tab), -w, -w + JK.fin)));
        body = keep(body.subtract(slab(keep(keep(CrossSection.circle(JK.hole / 2, SEG)).translate(lock)), -w - 1, w + 1)));
      }
      body = keep(body.subtract(slab(keep(keep(CrossSection.circle(JL.bore / 2, SEG)).translate(A)), -w - 1, w + 1)));
      latch = keep(body.translate([-A[0], -A[1], 0]));
    }

    const ventR = JV.disc / 2 + JV.disc_clear;
    const bossR = ventR + p.MIN_WALL; // the vent boss stands as high as the insert's floor and holds it
    if (p.VENT) {
      if (under) add.base.push(disc(bossR, floor - 0.5, floor + under));
      cut.base.push(disc(JV.hole / 2, -1, split), disc(ventR, floor + under - JV.recess, split));
    }
    const sealIn = p.TONGUE + p.LID_CLEAR + p.MIN_WALL; // groove inner edge off the cavity face
    if (p.SEAL) cut.base.push(slab(keep(ring(sealIn + JS.width).subtract(ring(sealIn))), split - JS.depth, split + 1));

    const cavity = (z0: number, z1: number) => slab(rect(cx, cy), z0, z1);
    const all = (m: Manifold, more: Manifold[], z0: number, z1: number) => {
      if (!more.length) return m;
      const clip = slab(rect(4 * ox, 4 * ox), z0, z1);
      return keep(m.add(keep(keep(Manifold.union(more)).intersect(clip))));
    };
    const less = (m: Manifold, cuts: Manifold[]) => (cuts.length ? keep(m.subtract(keep(Manifold.union(cuts)))) : m);

    let base = keep(slab(outline, 0, split).subtract(cavity(floor, split + 1)));
    if (tongue) base = keep(base.subtract(slab(ring(p.TONGUE + p.LID_CLEAR), split - tongueH, split + 1)));
    base = less(all(base, add.base, 0, top), cut.base);
    let lid = keep(slab(outline, split, top).subtract(cavity(split - 1, roof)));
    if (tongue) lid = keep(lid.add(slab(keep(ring(p.TONGUE).subtract(rect(cx, cy))), split - tongueH + p.LID_CLEAR, split + 0.01)));
    lid = less(all(lid, add.lid, 0, top), cut.lid);

    let insert: Manifold | null = null;
    if (p.INSERT) {
      const c = JI.clear, k = JI.pocket;
      insert = keep(slab(rect(cx - c, cy - c), 0, split - floor).subtract(slab(rect(ex / 2 + k, ey / 2 + k), under, split)));
      insert = keep(insert.subtract(disc(bossR - JI.grip, -1, split)));
    }
    let gasket: Manifold | null = null;
    if (p.SEAL === 2) {
      const a = sealIn + JS.gasket_clear, b = sealIn + JS.width - JS.gasket_clear;
      gasket = slab(keep(ring(b).subtract(ring(a))), 0, JS.depth / (1 - JS.gasket_squeeze) + JS.gasket_sag);
    }

    const turn = (m: Manifold) => (tall ? keep(m.rotate([0, 0, -90])) : m);
    const mesh = (m: Manifold): Mesh => {
      const g = m.getMesh();
      return { pos: g.vertProperties.slice(), idx: g.triVerts.slice() };
    };
    base = turn(base);
    lid = turn(lid);
    const bb = base.boundingBox(), lb = lid.boundingBox();
    const latches = latchAt.map(({ sd, u }) => {
      const m = [...frame(sd, latchPose(p).A, u)];
      if (tall) for (const c of [0, 4, 8, 12]) [m[c], m[c + 1]] = [m[c + 1], -m[c]];
      return m;
    });
    // an open latch lies straight out from its pivot
    const out = latch && latches.some((m) => m[0] > 0.5) ? latches[0][12] + latch.boundingBox().max[1] : 0;
    return {
      base: mesh(base), lid: mesh(lid), insert: insert && mesh(turn(insert)), gasket: gasket && mesh(turn(gasket)), latch: latch && mesh(latch), latches,
      floor, seat: floor + under, split, top, tongueMax,
      size: [0, 1].map((k) => Math.max(bb.max[k], lb.max[k]) - Math.min(bb.min[k], lb.min[k])) as [number, number],
      reach: [Math.max(bb.max[0], out), lb.max[0]],
    };
  } finally {
    for (const t of temp) t.delete();
  }
}
