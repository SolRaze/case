import * as THREE from 'three';
import { rough, type Finish } from './phone';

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

/** the printer page's icon, a hotend: finned heatsink, heat break, heater block with its cartridge hole, nozzle; 118 tall */
function hotend() {
  const right: number[][] = [[10, 59]];
  for (let y = 54; y > 0; y -= 11) right.push([14, y], [38, y], [38, y - 6], [14, y - 6]);
  right.push([14, -7], [6, -7], [6, -14], [40, -14], [40, -39], [15, -39], [15, -46], [4, -59]);
  const s = poly([...right, ...right.map(([x, y]) => [-x, y]).reverse()]);
  s.holes.push(new THREE.Path().absarc(23, -26.5, 6.5, 0, Math.PI * 2, true));
  return [s];
}

/** the prop's icon, a rifle from the side, muzzle right; 150 wide */
function rifle() {
  const s = poly([[-75, 11], [-75, -15], [-70, -16], [-38, -3], [-29, -3], [-37, -28], [-26, -31], [-17, -7], [-5, -7]]);
  s.quadraticCurveTo(-1, -26, 13, -40);
  s.lineTo(25, -32);
  s.quadraticCurveTo(12, -20, 11, -6);
  for (const [x, y] of [[40, -4], [40, 0], [75, 0], [75, 5], [67, 5], [67, 17], [62, 17], [60, 6], [40, 7], [40, 13], [13, 14], [11, 19], [5, 19], [3, 15], [-28, 15], [-33, 8], [-42, 6]]) s.lineTo(x, y);
  return [s];
}

/** the violin page's icon: body with f-holes, neck, pegs, scroll; 118 tall */
function violin() {
  const s = new THREE.Shape();
  const side = (m: number) => {
    // up the right side for m 1, down the left for -1
    const c: number[][] = [[0, -59], [18, -59, 27, -52, 27, -41], [27, -34, 21, -31, 24, -25], [14, -24, 14, -9, 21, -7], [24, 4, 17, 13, 4, 13]];
    const head: number[][] = [[4, 13], [3.5, 37], [12, 37], [12, 41], [3.5, 41], [3.5, 45], [12, 45], [12, 49], [6, 50], [7, 59]];
    if (m > 0) {
      s.moveTo(0, -59);
      for (const q of c.slice(1)) s.bezierCurveTo(q[0], q[1], q[2], q[3], q[4], q[5]);
      for (const [x, y] of head.slice(1)) s.lineTo(x, y);
    } else {
      for (const [x, y] of [...head].reverse()) s.lineTo(-x, y);
      for (let i = c.length - 1; i > 0; i--) {
        const q = c[i], to = c[i - 1].slice(-2);
        s.bezierCurveTo(-q[2], q[3], -q[0], q[1], -to[0], to[1]);
      }
    }
  };
  side(1);
  side(-1);
  for (const m of [1, -1]) s.holes.push(new THREE.Path([[8, -12], [10.5, -12], [13, -30], [10.5, -30]].map(([x, y]) => new THREE.Vector2(m * x, y))));
  return [s];
}

/**
 * The apple as a slab h mm tall and depth mm thick, centred, face toward +z; the same
 * material split as buildPhone: caps in the finish's body, the side wall in its frame.
 */
export const buildLogo = (h: number, depth: number, finish: Finish, seg: number) => slab(outline(), h, depth, finish, seg);

/** a knight's chest plate, drawn for this site: breastplate, a round guard on each shoulder, two waist bands; outline units, y up, 118 tall */
function chestPlate() {
  const plate = new THREE.Shape();
  plate.moveTo(-15, 59);
  plate.bezierCurveTo(-11, 44, 11, 44, 15, 59);
  plate.lineTo(27, 56);
  plate.quadraticCurveTo(24, 32, 40, 20);
  plate.bezierCurveTo(46, 2, 36, -14, 29, -24);
  plate.quadraticCurveTo(0, -34, -29, -24);
  plate.bezierCurveTo(-36, -14, -46, 2, -40, 20);
  plate.quadraticCurveTo(-24, 32, -27, 56);
  plate.closePath();
  const shoulder = (m: number) => {
    const s = new THREE.Shape();
    s.moveTo(m * 31, 57);
    s.bezierCurveTo(m * 50, 58, m * 64, 44, m * 65, 20);
    s.quadraticCurveTo(m * 55, 14, m * 45, 21);
    s.quadraticCurveTo(m * 29, 34, m * 31, 57);
    return s;
  };
  // each band dips to a point in the middle and stands wider than the one above
  const band = (y: number, w: number) => poly([[-w, y], [0, y - 5], [w, y], [w + 4, y - 11], [0, y - 17], [-w - 4, y - 11]]);
  return [plate, shoulder(1), shoulder(-1), band(-29, 30), band(-45, 36)];
}

/** the apparel icon: the chest plate as a slab like the apple, a keel standing toward +z down its middle */
export function buildChestPlate(h: number, depth: number, finish: Finish, seg: number) {
  const { object, materials } = slab(chestPlate(), h, depth, finish, seg);
  const k = h / 118;
  const keel = new THREE.ConeGeometry(1, 1, 4).toNonIndexed();
  keel.computeVertexNormals();
  keel.rotateX(Math.PI / 2).scale(31 * k, 36 * k, depth * 1.1).translate(0, 13 * k, depth);
  object.add(new THREE.Mesh(keel, materials[0]));
  return { object, materials };
}

/** the icons of the pages beside this build, slabs like the apple */
export const buildHotend = (h: number, depth: number, finish: Finish, seg: number) => slab(hotend(), h, depth, finish, seg * 2);
export const buildRifle = (h: number, depth: number, finish: Finish, seg: number) => slab(rifle(), h, depth, finish, seg);
export const buildViolin = (h: number, depth: number, finish: Finish, seg: number) => slab(violin(), h, depth, finish, seg);

/** a closed hard case, drawn for this site: the base and lid with a seam between them, the handle over the lid; outline units, y up, 118 tall */
const CASE = { x: 62, y0: -50, seam: 10, gap: 2.5, y1: 40, r: 12, top: 68 };
function hardCase() {
  const { x, y0, seam, gap, y1, r, top } = CASE;
  const box = (a: number, b: number, c: number, d: number, rr: number) => {
    const s = new THREE.Shape();
    s.moveTo(a + rr, b);
    s.lineTo(c - rr, b);
    s.quadraticCurveTo(c, b, c, b + rr);
    s.lineTo(c, d - rr);
    s.quadraticCurveTo(c, d, c - rr, d);
    s.lineTo(a + rr, d);
    s.quadraticCurveTo(a, d, a, d - rr);
    s.lineTo(a, b + rr);
    s.quadraticCurveTo(a, b, a + rr, b);
    return s;
  };
  // the handle: a loop standing on the lid, its grip hole over the lid
  const handle = box(-28, y1, 28, top, 9);
  const hole = box(-19, y1 + 5, 19, top - 9, 4);
  handle.holes.push(new THREE.Path(hole.getPoints()));
  return [box(-x, y0, x, seam - gap / 2, r), box(-x, seam + gap / 2, x, y1, r), handle];
}

/** the rugged case builder's icon: the hard case as a slab like the apple, two latches across its seam standing toward +z in the finish's frame */
export function buildRugged(h: number, depth: number, finish: Finish, seg: number) {
  const { object, materials } = slab(hardCase(), h, depth, finish, seg);
  const k = h / 118;
  const mid = (CASE.y0 + CASE.top) / 2; // slab centres the outline
  const latch = materials[1];
  for (const x of [-34, 34]) {
    const g = new THREE.BoxGeometry(18 * k, 30 * k, depth * 0.35);
    g.translate(x * k, (CASE.seam - 2 - mid) * k, depth / 2 + depth * 0.1);
    object.add(new THREE.Mesh(g, latch));
  }
  return { object, materials };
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
