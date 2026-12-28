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

/** a plain t-shirt, drawn for this site; outline units, y up, 118 tall */
function shirt() {
  const s = new THREE.Shape();
  s.moveTo(-14, 59);
  s.bezierCurveTo(-8, 50, 8, 50, 14, 59);
  s.lineTo(30, 54);
  s.quadraticCurveTo(38, 51, 44, 44);
  s.lineTo(62, 18);
  s.quadraticCurveTo(64, 14, 60, 11);
  s.lineTo(46, 2);
  s.quadraticCurveTo(42, 0, 40, 4);
  s.lineTo(36, 10);
  s.lineTo(36, -55);
  s.quadraticCurveTo(36, -59, 32, -59);
  s.lineTo(-32, -59);
  s.quadraticCurveTo(-36, -59, -36, -55);
  s.lineTo(-36, 10);
  s.lineTo(-40, 4);
  s.quadraticCurveTo(-42, 0, -46, 2);
  s.lineTo(-60, 11);
  s.quadraticCurveTo(-64, 14, -62, 18);
  s.lineTo(-44, 44);
  s.quadraticCurveTo(-38, 51, -30, 54);
  s.lineTo(-14, 59);
  return [s];
}

/** the printer page's emblem, a drop inside a ring; outline units, y up, 118 tall */
function drop() {
  const ring = new THREE.Shape().absarc(0, 0, 59, 0, Math.PI * 2, false);
  ring.holes.push(new THREE.Path().absarc(0, 0, 46, 0, Math.PI * 2, true));
  const s = new THREE.Shape();
  s.moveTo(0, 35);
  s.bezierCurveTo(16, 15, 25, 1, 25, -11);
  s.absarc(0, -11, 25, 0, Math.PI, true);
  s.bezierCurveTo(-25, 1, -16, 15, 0, 35);
  return [ring, s];
}

/**
 * The apple as a slab h mm tall and depth mm thick, centred, face toward +z; the same
 * material split as buildPhone: caps in the finish's body, the side wall in its frame.
 */
export const buildLogo = (h: number, depth: number, finish: Finish, seg: number) => slab(outline(), h, depth, finish, seg);

/** the apparel icon, a slab like the apple */
export const buildShirt = (h: number, depth: number, finish: Finish, seg: number) => slab(shirt(), h, depth, finish, seg);

/** the printer page's icon, a slab like the apple; the ring needs more sides than the rest to read as round */
export const buildDrop = (h: number, depth: number, finish: Finish, seg: number) => slab(drop(), h, depth, finish, seg * 2);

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
