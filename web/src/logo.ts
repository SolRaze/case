import * as THREE from 'three';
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
    /** a cylinder, cone or prism between two radii, along x or z */
    rod(axis: 'x' | 'z', r1: number, r2: number, len: number, mat: THREE.Material, x: number, y: number, z: number, sides = Math.max(12, seg * 2)) {
      const g = new THREE.CylinderGeometry(r2, r1, len, sides);
      add(axis === 'x' ? g.rotateZ(-Math.PI / 2) : g.rotateX(Math.PI / 2), mat, x, y, z);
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
    done() {
      const k = h / 118, all = new THREE.Box3(), object = new THREE.Group();
      for (const p of parts) {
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

/** the printer page's icon: a nozzle, tip down, thread, hexagon and cone */
export function buildNozzle(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg), sides = Math.max(16, seg * 2);
  o.rod('z', 19, 19, 32, o.body, 0, 0, 54, sides);
  for (const z of [44, 53, 62]) o.rod('z', 22, 22, 4, o.body, 0, 0, z, sides);
  o.rod('z', 33, 33, 24, o.frame, 0, 0, 26, 6);
  o.rod('z', 7, 26, 36, o.body, 0, 0, -4, sides);
  o.rod('z', 7, 7, 7, o.frame, 0, 0, -25, sides);
  return o.done();
}

/** the prop's icon, a rifle on its side, muzzle right: flat plates, only the barrel, gas tube and magazine keep their curve */
export function buildRifle(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  o.cut(poly([[-75, 11], [-75, -15], [-70, -16], [-35, -4], [-35, 9], [-42, 7]]), 1, 10, o.frame);
  o.cut(poly([[-28, -4], [-37, -28], [-26, -31], [-17, -4]]), 2, 9, o.frame);
  const mag = new THREE.Shape();
  mag.moveTo(-5, -4);
  mag.quadraticCurveTo(-1, -26, 13, -41);
  mag.lineTo(26, -32);
  mag.quadraticCurveTo(13, -20, 11, -4);
  o.cut(mag, 2, 9, o.frame);
  o.cut(poly([[-36, -6], [14, -6], [14, 14], [10, 17], [-29, 17], [-36, 9]]), 0, 11, o.body);
  o.cut(poly([[13, -5], [42, -4], [42, 6], [13, 7]]), 1, 10, o.frame);
  o.rod('x', 2.6, 2.6, 38, o.body, 59, 1, 5.5);
  o.rod('x', 2.6, 2.6, 52, o.body, 38, 11, 5.5);
  o.cut(poly([[62, -1], [67, -1], [67, 19], [64, 19]]), 3, 8, o.body);
  o.cut(poly([[5, 16], [14, 13], [14, 21], [11, 21]]), 3, 8, o.body);
  return o.done();
}

/** the violin page's icon: flat body with its real outline, fingerboard, bridge, tailpiece, f-holes, pegs */
export function buildViolin(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const s = new THREE.Shape();
  s.moveTo(0, -59);
  s.bezierCurveTo(18, -59, 27, -52, 27, -41);
  s.bezierCurveTo(27, -34, 21, -31, 23, -26);
  s.bezierCurveTo(14, -24, 14, -9, 21, -7);
  s.bezierCurveTo(24, 4, 17, 13, 0, 13);
  s.bezierCurveTo(-17, 13, -24, 4, -21, -7);
  s.bezierCurveTo(-14, -9, -14, -24, -23, -26);
  s.bezierCurveTo(-21, -31, -27, -34, -27, -41);
  s.bezierCurveTo(-27, -52, -18, -59, 0, -59);
  for (const m of [1, -1]) s.holes.push(new THREE.Path([[9, -11], [11.5, -11], [14.5, -31], [12, -31]].map(([x, y]) => new THREE.Vector2(m * x, y))));
  o.cut(s, 0, 11, o.body);
  o.cut(poly([[-4, 10], [4, 10], [3.5, 60], [-3.5, 60]]), 3, 11, o.body);
  o.cut(poly([[-4.5, -12], [4.5, -12], [3.5, 45], [-3.5, 45]]), 10, 14, o.frame);
  o.cut(poly([[-8, -23], [8, -23], [8, -20], [-8, -20]]), 10, 18, o.frame);
  o.cut(poly([[-5.5, -32], [5.5, -32], [3, -54], [-3, -54]]), 10, 14, o.frame);
  for (const [y, m] of [[47, 1], [55, 1], [51, -1], [59, -1]]) o.cut(poly([[m * 3, y], [m * 13, y], [m * 13, y - 3.5], [m * 3, y - 3.5]]), 5, 9, o.frame);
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
/** the apparel icon: a knight's breastplate in flat folds about a ridge, its skirt below */
export function buildApparel(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  o.fold(BREAST, o.body);
  o.fold(SKIRT, o.frame);
  return o.done();
}

const boxed = (w: number, l: number, c: number, x = 0, y = 0) =>
  poly([[-w / 2 + c, -l / 2], [w / 2 - c, -l / 2], [w / 2, -l / 2 + c], [w / 2, l / 2 - c], [w / 2 - c, l / 2], [-w / 2 + c, l / 2], [-w / 2, l / 2 - c], [-w / 2, -l / 2 + c]].map(([a, b]) => [a + x, b + y]));
/** the rugged case builder's icon: a hard case lying shut, latches and handle on the side toward the viewer */
export function buildRugged(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const W = 124, L = 84;
  o.cut(boxed(W, L, 8), 0, 20, o.body);
  o.cut(boxed(W, L, 8), 22, 36, o.body);
  o.cut(boxed(W - 5, L - 5, 7), 19, 23, o.frame);
  o.cut(boxed(W - 34, L - 30, 4), 35, 39, o.frame);
  for (const x of [-38, 38]) o.cut(boxed(16, 6, 1, x, -L / 2 - 2), 11, 31, o.frame);
  o.cut(boxed(42, 6, 1, 0, -L / 2 - 14), 7, 13, o.frame);
  for (const x of [-18, 18]) o.cut(boxed(6, 14, 1, x, -L / 2 - 6), 7, 13, o.frame);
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
