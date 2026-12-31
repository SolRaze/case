import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { rough, type Finish } from './phone';

// The front page's icons, all drawn for this site and laid on their backs like the playground's bed: top of the thing at +y,
// its height toward +z. Flat slabs with a sharp chamfered edge like the apple; a curve only where the real thing has one.

/** an apple with a bite and a leaf, drawn for this site; outline units, y up, 118 tall */
function outline() {
  const body = new THREE.Shape();
  body.moveTo(0, 35);
  body.bezierCurveTo(8, 42, 30, 48, 42, 30);
  body.bezierCurveTo(28, 22, 26, 2, 47, -8);
  body.bezierCurveTo(42, -28, 32, -46, 22, -50);
  body.bezierCurveTo(14, -54, 8, -46, 0, -45);
  body.bezierCurveTo(-8, -46, -14, -54, -22, -50);
  body.bezierCurveTo(-40, -42, -52, -10, -48, 12);
  body.bezierCurveTo(-45, 36, -24, 48, -10, 40);
  body.bezierCurveTo(-5, 38, -3, 36, 0, 35);
  const leaf = new THREE.Shape();
  leaf.moveTo(1, 42);
  leaf.bezierCurveTo(2, 56, 10, 64, 22, 66);
  leaf.bezierCurveTo(22, 54, 14, 44, 1, 42);
  return [body, leaf];
}

/** a closed polygon, drawn for this site; outline units, y up */
function poly(pts: number[][]) {
  return new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
}

function slab(shapes: THREE.Shape[], h: number, depth: number, finish: Finish, seg: number) {
  const k = h / 118;
  const bevel = 0.8 / k;
  const geo = new THREE.ExtrudeGeometry(shapes, {
    depth: depth / k - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: seg,
  });
  geo.scale(k, k, k);
  geo.center();
  const m = (color: string, o: Partial<THREE.MeshStandardMaterialParameters>) =>
    new THREE.MeshStandardMaterial({ color, transparent: true, flatShading: seg <= 8, ...o });
  const face = m(finish.body, { roughness: rough(finish, 0.35), metalness: 0.05 });
  const side = m(finish.frame, { roughness: rough(finish, 0.3), metalness: 0.8 });
  const object = new THREE.Group();
  object.add(new THREE.Mesh(geo, [face, side]));
  return { object, materials: [face, side] };
}

/**
 * The apple as a slab h mm tall and depth mm thick, centred, face toward +z; the same
 * material split as buildPhone: caps in the finish's body, the side wall in its frame.
 */
export const buildLogo = (h: number, depth: number, finish: Finish, seg: number) => slab(outline(), h, depth, finish, seg);

/** the two materials and a group in outline units, 118 to the icon's height; done() scales it to h mm and centres it */
function kit(h: number, finish: Finish, seg: number) {
  const m = (color: string, o: Partial<THREE.MeshStandardMaterialParameters>) =>
    new THREE.MeshStandardMaterial({ color, transparent: true, flatShading: seg <= 8, ...o });
  const body = m(finish.body, { roughness: rough(finish, 0.35), metalness: 0.05 });
  const frame = m(finish.frame, { roughness: rough(finish, 0.3), metalness: 0.8 });
  const parts: THREE.Mesh[] = [];
  const add = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    parts.push(new THREE.Mesh(g.translate(x, y, z), mat));
  };
  return {
    body,
    frame,
    add,
    /** an outline from z0 up to z1 with the apple's chamfer */
    cut(shape: THREE.Shape, z0: number, z1: number, mat: THREE.Material) {
      const b = 0.95;
      add(new THREE.ExtrudeGeometry(shape, { depth: z1 - z0 - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: seg }), mat, 0, 0, z0 + b);
    },
    /** a cylinder, cone or prism between two radii, r1 at the low end, along x, y or z */
    rod(axis: 'x' | 'y' | 'z', r1: number, r2: number, len: number, mat: THREE.Material, x: number, y: number, z: number, sides = Math.max(12, seg * 2)) {
      const g = new THREE.CylinderGeometry(r2, r1, len, sides);
      add(axis === 'x' ? g.rotateZ(-Math.PI / 2) : axis === 'z' ? g.rotateX(Math.PI / 2) : g, mat, x, y, z);
    },
    /** a folded plate, mirrored about its ridge: each row is [edge x, y, z], [fold x, y, z], [ridge y, z], top row first; walls drop to z 0 */
    fold(rows: [number[], number[], number[]][], mat: THREE.Material, z = 0) {
      const line = ([e, f, c]: number[][]) => [[-e[0], e[1], e[2]], [-f[0], f[1], f[2]], [0, c[0], c[1]], [f[0], f[1], f[2]], [e[0], e[1], e[2]]];
      const grid = rows.map((r) => {
        const l = line(r);
        return [[l[0][0], l[0][1], 0], ...l, [l[4][0], l[4][1], 0]];
      });
      const flat = (l: number[][]) => l.map(([x, y]) => [x, y, 0]);
      const all = [flat(grid[0]), ...grid, flat(grid[grid.length - 1])];
      const pos: number[] = [];
      for (let r = 0; r + 1 < all.length; r++)
        for (let c = 0; c < 6; c++) {
          const [a, b, d, e] = [all[r][c], all[r + 1][c], all[r + 1][c + 1], all[r][c + 1]];
          // the diagonal mirrors with the side
          pos.push(...(c < 3 ? [a, b, d, a, d, e] : [a, b, e, b, d, e]).flat());
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      add(g, mat, 0, 0, z);
    },
    /** upright turns the rifle, drawn along x, to stand along y at 118 long, the real one's length */
    done(upright = false) {
      const k = h / 118, all = new THREE.Box3(), object = new THREE.Group();
      for (const p of parts) {
        if (upright) p.geometry.rotateZ(Math.PI / 2).scale(0.73, 0.73, 0.73);
        p.geometry.computeBoundingBox();
        all.union(p.geometry.boundingBox!);
      }
      const c = all.getCenter(new THREE.Vector3());
      for (const p of parts) {
        p.geometry.translate(-c.x, -c.y, -c.z).scale(k, k, k);
        object.add(p);
      }
      return { object, materials: [body, frame] };
    },
  };
}

/**
 * The real rifle and violin, packed by Assets/draw/pin/icons.py, 118 long in this file's frame, their meshes named body and frame.
 * Third-party models: they sit in the ignored public/glb and never enter the repo; without the files the drawn icons below stand in.
 */
export type Real = Partial<Record<'ak' | 'violin', { body: THREE.BufferGeometry; frame: THREE.BufferGeometry }>>;
export async function realIcons(): Promise<Real> {
  const out: Real = {};
  await Promise.all(
    (['ak', 'violin'] as const).map(async (name) => {
      try {
        const { scene } = await new GLTFLoader().loadAsync(`glb/icons/${name}.glb`);
        const geo = (part: string) => {
          let g: THREE.BufferGeometry | undefined;
          scene.getObjectByName(part)!.traverse((o) => (g ??= (o as THREE.Mesh).geometry));
          return toCreasedNormals(g!, 0.6);
        };
        out[name] = { body: geo('body'), frame: geo('frame') };
      } catch {
        // no file on this server: the drawn icon stands in
      }
    }),
  );
  return out;
}
export function buildReal(h: number, finish: Finish, seg: number, real: NonNullable<Real['ak']>) {
  const o = kit(h, finish, seg);
  o.add(real.body, o.body);
  o.add(real.frame, o.frame);
  return o.done();
}

/** the printer page's icon: a nozzle lying down, thread, hexagon, cone and bore, tip toward the viewer */
export function buildNozzle(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg), sides = Math.max(24, seg * 2);
  o.rod('y', 17, 17, 50, o.body, 0, 34, 0, sides);
  for (let y = 16; y < 56; y += 6.5) o.rod('y', 20, 20, 3.2, o.body, 0, y, 0, sides);
  o.rod('y', 33, 33, 24, o.frame, 0, -2, 0, 6);
  o.rod('y', 24, 24, 5, o.body, 0, -16, 0, sides);
  o.rod('y', 8, 24, 27, o.frame, 0, -32, 0, sides);
  o.rod('y', 8, 8, 5, o.frame, 0, -48, 0, sides);
  o.rod('y', 3.4, 3.4, 1, o.body, 0, -50.6, 0, sides);
  return o.done();
}

/** a closed outline through straight runs and curves: [x, y] a corner, [cx, cy, x, y] a curve to x, y */
function path(pts: number[][]) {
  const s = new THREE.Shape();
  pts.forEach((q, i) => (i ? (q.length > 2 ? s.quadraticCurveTo(q[0], q[1], q[2], q[3]) : s.lineTo(q[0], q[1])) : s.moveTo(q[0], q[1])));
  return s;
}

/** the prop's icon, a rifle standing muzzle up, its side to the viewer; drawn along x, muzzle right, 6 mm a unit */
export function buildRifle(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg), Z = 6;
  // stock with its butt plate
  o.cut(path([[-73, 4], [-73, -17], [-36, -5], [-36, 8], [-44, 7]]), 1, 11, o.frame);
  o.cut(poly([[-76, 4.5], [-76, -18], [-72.6, -17], [-72.6, 4.2]]), 0.5, 11.5, o.body);
  // receiver, ribbed dust cover, ejection port, bolt handle, selector, rivets
  o.cut(poly([[-37, -6], [9, -6], [9, 8], [-37, 8]]), 0.5, 11.5, o.body);
  o.cut(path([[-36, 7], [4, 7], [4, 13], [1, 16, -3, 16], [-30, 16], [-36, 15, -36, 9]]), 1.5, 10.5, o.body);
  for (const x of [-27, -22, -17]) o.cut(poly([[x, 8.5], [x + 1.6, 8.5], [x + 1.6, 15], [x, 15]]), 9.5, 11.6, o.body);
  o.cut(poly([[-11, 7], [3, 7], [3, 12], [-11, 12]]), 9, 11.8, o.frame);
  o.rod('z', 1.5, 1.5, 7, o.frame, 0, 9.5, 14);
  o.cut(poly([[-26, 1], [-6, 4.5], [-6, 6.5], [-26, 4.5]]), 10.5, 12.8, o.frame);
  for (const [x, y] of [[-33, 2], [-33, -3], [-14, -3], [5, 3], [5, -3]]) o.rod('z', 1.1, 1.1, 2, o.frame, x, y, 11.6);
  // grip, trigger and its guard
  o.cut(path([[-29, -5], [-35, -17, -37, -29], [-28, -31], [-24, -17, -19, -5]]), 1.5, 10.5, o.frame);
  const guard = poly([[-20, -5], [-20, -13.5], [-5, -13.5], [-5, -5]]);
  guard.holes.push(new THREE.Path([[-17.8, -6], [-7, -6], [-7, -11.4], [-17.8, -11.4]].map(([x, y]) => new THREE.Vector2(x, y))));
  o.cut(guard, 4, 8, o.body);
  o.cut(path([[-14, -5], [-14, -9, -11.5, -11], [-10.5, -10], [-12, -8, -11.5, -5]]), 4.6, 7.4, o.frame);
  // magazine, bent, with its pressed ribs
  o.cut(path([[-4, -5], [-2, -27, 12, -44], [24, -36], [12, -22, 10, -5]]), 2, 10, o.body);
  for (const [a, b] of [[-1, 0.8], [3.4, 5.2], [7.4, 9]]) o.cut(path([[a, -8], [a + 2.2, -25, a * 0.75 + 14.6, -39.5], [b * 0.75 + 14.6, -38.4], [b + 2.2, -24, b, -8]]), 9, 11.2, o.body);
  // rear sight, handguards with their slots, gas tube, barrel, cleaning rod, gas block, front sight, slant brake
  o.cut(poly([[8, -4], [15, -4], [15, 15], [11, 17], [4, 15], [8, 12]]), 1.5, 10.5, o.body);
  o.cut(path([[14.5, -5], [22, -7, 30, -6], [38, -4], [38, 4], [14.5, 4]]), 0.5, 11.5, o.frame);
  o.cut(poly([[14.5, 6], [34, 6], [34, 13], [14.5, 14]]), 1.5, 10.5, o.frame);
  o.cut(poly([[18, -2.4], [34, -1.6], [34, 0], [18, 0]]), 11, 12.6, o.body);
  o.cut(poly([[37, -5], [40.5, -5], [40.5, 14], [37, 14]]), 1.5, 10.5, o.body);
  o.rod('x', 2.5, 2.5, 44, o.body, 57, 2, Z);
  o.rod('x', 2.7, 2.7, 16, o.body, 42, 10, Z);
  o.rod('x', 0.9, 0.9, 34, o.frame, 56, -2.6, Z);
  o.cut(poly([[47, -1], [53, -1], [53, 5], [50, 13], [46, 13], [46, 5]]), 2.5, 9.5, o.body);
  o.cut(poly([[66, -4], [71, -4], [71, 8], [70, 17], [67, 17], [66, 8]]), 2.5, 9.5, o.body);
  o.cut(poly([[77, -1.6], [85, -1.6], [82, 5.6], [77, 5.6]]), 2.4, 9.6, o.body);
  return o.done(true);
}

/** the violin page's icon at a real one's proportions, 5 mm a unit: plates over the ribs, f-holes, fingerboard, strings, bridge, tailpiece, chin rest, pegs, scroll */
export function buildViolin(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  /** the outline, k wider or slimmer all round */
  const body = (k: number) => {
    const right = [[13, -59, 20.6, -54, 20.6, -43], [20.6, -36, 17, -33.5, 18.5, -29], [11.5, -28, 9.5, -14, 15.5, -11], [13.8, -8, 16.7, -4, 16.7, 1], [16.7, 9, 10, 11.4, 0, 11.4]];
    const s = new THREE.Shape(), cy = -23.8, f = (x: number, y: number) => [x * (1 + k / 18), cy + (y - cy) * (1 + k / 35)] as const;
    s.moveTo(...f(0, -59));
    for (const c of right) s.bezierCurveTo(...f(c[0], c[1]), ...f(c[2], c[3]), ...f(c[4], c[5]));
    for (let i = right.length - 1; i >= 0; i--) {
      const c = right[i], [x, y] = i ? right[i - 1].slice(4) : [0, -59];
      s.bezierCurveTo(...f(-c[2], c[3]), ...f(-c[0], c[1]), ...f(-x, y));
    }
    return s;
  };
  const top = body(0);
  for (const m of [1, -1]) {
    // an f: two round ends on a slanted slit
    const f = [[5.6, -17], [6.6, -15.6], [8.2, -16.4], [8, -18.4], [7.4, -19.6], [11.2, -28.5], [12, -30.6], [10.8, -32], [9.2, -31.2], [9.4, -29.4], [10, -28.6], [6.2, -19.6]];
    top.holes.push(new THREE.Path(f.map(([x, y]) => new THREE.Vector2(m * x, y))));
  }
  o.cut(body(0), 0, 2.4, o.body);
  o.cut(body(-0.9), 1.5, 9, o.frame);
  o.cut(top, 8, 10.6, o.body);
  // neck, fingerboard, nut
  o.cut(poly([[-2.6, 10], [2.6, 10], [2.3, 42], [-2.3, 42]]), 5, 11.5, o.body);
  o.cut(poly([[-4.2, -12], [4.2, -12], [2.5, 41], [-2.5, 41]]), 11.6, 14, o.frame);
  // peg box, two cheeks with the strings' slot between, then the scroll
  for (const m of [1, -1]) o.cut(poly([[m * 1.2, 41], [m * 3, 41], [m * 2.6, 55], [m * 1.2, 55]]), 4, 12, o.body);
  o.cut(poly([[-2, 41], [2, 41], [2, 55], [-2, 55]]), 4, 7, o.body);
  o.rod('x', 4.4, 4.4, 5, o.body, 0, 57, 7);
  o.rod('x', 2.6, 2.6, 8, o.body, 0, 57, 7);
  o.rod('x', 1, 1, 10, o.frame, 0, 57, 7);
  for (const [y, m] of [[44, 1], [51, 1], [47.5, -1], [54, -1]]) {
    o.rod('x', 0.9, 0.9, 12, o.frame, m * 5, y - 0.5, 9);
    o.cut(poly([[m * 9, y - 2], [m * 13, y - 2.8], [m * 13, y + 1.8], [m * 9, y + 1]]), 8, 10, o.frame);
  }
  // bridge, tailpiece, end button, chin rest, four strings down to the tailpiece
  o.cut(poly([[-5, -25.2], [5, -25.2], [5, -23.8], [-5, -23.8]]), 10, 18, o.frame);
  o.cut(poly([[-4.4, -36], [4.4, -36], [2.4, -57], [-2.4, -57]]), 12, 15, o.frame);
  o.rod('y', 1.5, 1.5, 3, o.frame, 0, -60, 5);
  o.cut(path([[-5.5, -47], [-8, -43, -14, -44], [-20, -46, -19, -53], [-15, -58, -6, -57.5]]), 11, 14, o.frame);
  const wire = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), d = b.clone().sub(a);
    const g = new THREE.CylinderGeometry(0.28, 0.28, d.length(), 5).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    const c = a.add(b).multiplyScalar(0.5);
    o.add(g, o.frame, c.x, c.y, c.z);
  };
  for (const i of [-1.5, -0.5, 0.5, 1.5]) {
    wire(i * 1.7, -36, 15, i * 2.4, -24.5, 18.2);
    wire(i * 2.4, -24.5, 18.2, i * 1.1, 41, 14.6);
  }
  return o.done();
}

type Row = [number[], number[], number[]];
const BREAST: Row[] = [
  [[27, 56, 5], [14, 58, 7], [40, 9]],
  [[25, 36, 6], [13, 34, 13], [30, 17]],
  [[39, 18, 6], [20, 14, 17], [10, 23]],
  [[36, -4, 6], [18, -8, 17], [-12, 24]],
  [[28, -26, 6], [14, -29, 12], [-33, 17]],
];
const SKIRT: Row[] = [
  [[30, -29, 5], [15, -32, 9], [-36, 13]],
  [[39, -50, 5], [19, -55, 10], [-61, 14]],
];
/** the apparel icon: a t-shirt wearing a knight's breastplate, its flat folds about a ridge, its skirt below, a plate on each shoulder */
export function buildApparel(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const right = [[30, 62], [47, 53], [72, 18], [52, 6], [43, 18], [43, -74]];
  const tee = new THREE.Shape();
  tee.moveTo(-15, 66);
  tee.quadraticCurveTo(0, 48, 15, 66);
  for (const [x, y] of right) tee.lineTo(x, y);
  for (const [x, y] of [...right].reverse()) tee.lineTo(-x, y);
  o.cut(tee, 0, 12, o.body);
  o.fold(BREAST, o.frame, 11);
  o.fold(SKIRT, o.frame, 11);
  for (const m of [1, -1]) {
    o.cut(poly([[31, 59], [46, 51], [58, 34], [45, 25], [31, 40]].map(([x, y]) => [m * x, y])), 11, 19, o.frame);
    o.cut(poly([[33, 56], [44, 50], [51, 40], [43, 34], [34, 43]].map(([x, y]) => [m * x, y])), 18, 24, o.frame);
  }
  return o.done();
}

const boxed = (w: number, l: number, c: number, x = 0, y = 0) =>
  poly([[-w / 2 + c, -l / 2], [w / 2 - c, -l / 2], [w / 2, -l / 2 + c], [w / 2, l / 2 - c], [w / 2 - c, l / 2], [-w / 2 + c, l / 2], [-w / 2, l / 2 - c], [-w / 2, -l / 2 + c]].map(([a, b]) => [a + x, b + y]));
/** the rugged case builder's icon, what it builds: a deep two-shell box lying shut, a bumper on every corner, ribbed walls and lid, two latches toward the viewer */
export function buildRugged(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const W = 112, L = 84, X = W / 2, Y = L / 2;
  o.cut(boxed(W, L, 10), 0, 30, o.body);
  o.cut(boxed(W - 5, L - 5, 9), 29, 34, o.frame);
  o.cut(boxed(W, L, 10), 33, 56, o.body);
  // bumpers: the corner's own chamfer standing 5 proud, one on each shell
  for (const m of [1, -1]) for (const n of [1, -1]) {
    const c = [[X - 24, Y + 5], [X - 7, Y + 5], [X + 5, Y - 7], [X + 5, Y - 24], [X - 6, Y - 24], [X - 24, Y - 6]].map(([x, y]) => [m * x, n * y]);
    o.cut(poly(c), -3, 26, o.frame);
    o.cut(poly(c), 37, 60, o.frame);
  }
  // ribs down the front wall and along the lid
  for (const x of [-7, 7]) for (const [a, b] of [[2, 27], [36, 54]]) o.cut(boxed(6, 7, 1, x, -Y - 1), a, b, o.body);
  for (const x of [-20, 0, 20]) o.cut(boxed(9, L - 12, 2, x), 55, 60, o.body);
  // latches: plate across the seam, lever on it
  for (const x of [-23, 23]) {
    o.cut(boxed(16, 9, 1, x, -Y - 3), 14, 48, o.frame);
    o.cut(boxed(10, 6, 1, x, -Y - 9), 17, 36, o.body);
  }
  return o.done();
}

/**
 * The playground's icon, drawn for this site: a print bed h mm tall with a block, a post and a cone standing on it,
 * centred, the solids toward +z; the bed in the finish's body, the solids in its frame.
 */
export function buildPlay(h: number, finish: Finish, seg: number) {
  const m = (color: string, o: Partial<THREE.MeshStandardMaterialParameters>) =>
    new THREE.MeshStandardMaterial({ color, transparent: true, flatShading: seg <= 8, ...o });
  const bed = m(finish.body, { roughness: rough(finish, 0.35), metalness: 0.05 });
  const solid = m(finish.frame, { roughness: rough(finish, 0.3), metalness: 0.8 });
  const w = h * 0.7, t = h * 0.05, r = h * 0.08;
  const plate = new THREE.Shape();
  plate.moveTo(-w / 2 + r, -h / 2);
  for (const [x, y, a] of [[w / 2 - r, -h / 2 + r, -0.5], [w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 0.5], [-w / 2 + r, -h / 2 + r, 1]])
    plate.absarc(x, y, r, a * Math.PI, (a + 0.5) * Math.PI, false);
  const object = new THREE.Group();
  object.add(new THREE.Mesh(new THREE.ExtrudeGeometry(plate, { depth: t, bevelEnabled: false, curveSegments: seg }).translate(0, 0, -t), bed));
  // each solid stands on the bed's face at z 0
  const stand = (g: THREE.BufferGeometry, x: number, y: number, tall: number, turn = 0) =>
    object.add(new THREE.Mesh(g.rotateX(Math.PI / 2).rotateZ(turn).translate(x * h, y * h, tall / 2), solid));
  stand(new THREE.BoxGeometry(h * 0.3, h * 0.3, h * 0.3), -0.14, 0.26, h * 0.3, 0.3);
  stand(new THREE.CylinderGeometry(h * 0.11, h * 0.11, h * 0.5, seg * 2), 0.17, 0, h * 0.5);
  stand(new THREE.ConeGeometry(h * 0.17, h * 0.42, seg * 2), -0.13, -0.27, h * 0.42);
  return { object, materials: [bed, solid] };
}
