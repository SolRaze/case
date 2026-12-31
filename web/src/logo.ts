import * as THREE from 'three';
import { rough, type Finish } from './phone';

// The front page's icons, all drawn for this site as solids laid on their backs like the playground's bed:
// top of the thing at +y, its height toward +z, the big mass in the finish's body and the fittings in its frame.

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
    /** an outline as a cushion t thick, its rim rounded over r; z is its middle */
    puff(shape: THREE.Shape, t: number, r: number, mat: THREE.Material, z = 0) {
      const g = new THREE.ExtrudeGeometry(shape, { depth: t * 0.2, bevelEnabled: true, bevelThickness: t * 0.4, bevelSize: r, bevelOffset: -r, bevelSegments: Math.max(3, seg / 4), curveSegments: seg });
      add(g, mat, 0, 0, z - t * 0.1);
    },
    /** a cylinder or cone between two radii, along x or y */
    rod(axis: 'x' | 'y', r1: number, r2: number, len: number, mat: THREE.Material, x: number, y: number, z = 0, sides = seg * 2) {
      const g = new THREE.CylinderGeometry(r1, r2, len, sides);
      add(axis === 'x' ? g.rotateZ(-Math.PI / 2) : g, mat, x, y, z);
    },
    box(w: number, l: number, t: number, mat: THREE.Material, x: number, y: number, z = 0) {
      add(new THREE.BoxGeometry(w, l, t), mat, x, y, z);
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

/** the apple, full and round, with its bite and leaf */
export function buildLogo(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const [body, leaf] = outline();
  o.puff(body, 27, 8, o.body);
  o.puff(leaf, 13, 3, o.frame, 5);
  return o.done();
}

/** the printer page's icon, a hotend: finned heatsink, heat break, heater block with its cartridge, nozzle */
export function buildHotend(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  o.rod('y', 13, 13, 66, o.frame, 0, 26);
  for (let y = 53; y > 0; y -= 11) o.rod('y', 32, 32, 5.5, o.body, 0, y);
  o.rod('y', 6, 6, 12, o.frame, 0, -11);
  o.box(66, 25, 38, o.body, 4, -27);
  o.rod('x', 6.5, 6.5, 84, o.frame, 6, -27, 9);
  o.rod('y', 11, 11, 8, o.frame, 0, -43, 0, 6);
  o.rod('y', 10, 3, 12, o.frame, 0, -53);
  return o.done();
}

/** the prop's icon, a rifle on its side, muzzle right */
export function buildRifle(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  o.puff(poly([[-75, 11], [-75, -15], [-70, -16], [-36, -4], [-36, 9], [-42, 7]]), 17, 4, o.frame);
  o.puff(poly([[-38, -6], [13, -6], [13, 14], [11, 17], [-30, 17], [-38, 9]]), 20, 3, o.body);
  o.puff(poly([[-29, -3], [-37, -28], [-26, -31], [-17, -3]]), 13, 3, o.frame);
  const mag = new THREE.Shape();
  mag.moveTo(-5, -3);
  mag.quadraticCurveTo(-1, -26, 13, -41);
  mag.lineTo(26, -32);
  mag.quadraticCurveTo(13, -20, 11, -3);
  o.puff(mag, 13, 2.5, o.body);
  o.puff(poly([[12, -5], [42, -4], [42, 6], [12, 6]]), 20, 4, o.frame);
  o.rod('x', 5, 5, 32, o.frame, 27, 11);
  o.rod('x', 3, 3, 40, o.body, 58, 2);
  o.rod('x', 3, 3, 20, o.body, 51, 10);
  o.rod('x', 4.6, 4.6, 9, o.body, 77, 2);
  o.box(5, 19, 6, o.body, 65, 10);
  o.box(9, 5, 8, o.body, 9, 19);
  return o.done();
}

/** the violin page's icon: arched body, fingerboard over the neck, bridge, tailpiece, pegs and scroll */
export function buildViolin(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const s = new THREE.Shape();
  s.moveTo(0, -59);
  s.bezierCurveTo(18, -59, 27, -52, 27, -41);
  s.bezierCurveTo(27, -34, 21, -31, 22, -25);
  s.bezierCurveTo(14, -22, 14, -11, 20, -8);
  s.bezierCurveTo(24, 4, 17, 13, 0, 13);
  s.bezierCurveTo(-17, 13, -24, 4, -20, -8);
  s.bezierCurveTo(-14, -11, -14, -22, -22, -25);
  s.bezierCurveTo(-21, -31, -27, -34, -27, -41);
  s.bezierCurveTo(-27, -52, -18, -59, 0, -59);
  o.puff(s, 24, 4.5, o.body);
  o.box(7, 40, 8, o.body, 0, 30, 6);
  o.box(8, 58, 4, o.frame, 0, 17, 14);
  o.box(17, 3, 10, o.frame, 0, -24, 15);
  o.puff(poly([[-6, -31], [6, -31], [3.5, -53], [-3.5, -53]]), 6, 1.5, o.frame, 14);
  for (const m of [1, -1]) o.box(2.4, 17, 3, o.frame, m * 11.5, -22, 11.5);
  o.box(8, 16, 9, o.body, 0, 50, 5);
  o.rod('x', 6.5, 6.5, 11, o.body, 0, 60, 3);
  for (const [y, m] of [[47, 1], [53, 1], [45, -1], [51, -1]]) {
    o.rod('x', 1.6, 1.6, 12, o.frame, m * 8, y, 6);
    o.rod('x', 3.4, 3.4, 4, o.frame, m * 14, y, 6);
  }
  return o.done();
}

/** a t-shirt, outline units */
function shirt() {
  const right: number[][] = [[31, 54], [44, 45], [63, 16], [46, 3], [37, 13], [37, -59]];
  const s = new THREE.Shape();
  s.moveTo(-14, 59);
  s.quadraticCurveTo(0, 47, 14, 59);
  for (const [x, y] of right) s.lineTo(x, y);
  for (const [x, y] of right.reverse()) s.lineTo(-x, y);
  return s;
}

/** the apparel icon: a t-shirt with a knight's breastplate built into its chest, ridge down the middle, two bands under it */
export function buildApparel(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  o.puff(shirt(), 24, 6, o.body);
  // one curved plate: half width w(v) from the lower edge up, crown toward +z highest at the ridge
  const curve = (low: number, high: number, w: (v: number) => number, lift: number, scoop: number, dip: number) => {
    const g = new THREE.PlaneGeometry(2, 1, 12, 10);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      // the first and last row drop straight into the shirt, so the plate has an edge
      const u = p.getX(i), row = Math.round((p.getY(i) + 0.5) * 10), rim = row === 0 || row === 10, v = Math.min(1, Math.max(0, (row - 1) / 8)), a = Math.abs(u);
      const top = high - scoop * Math.max(0, 1 - (a / 0.62) ** 2), bottom = low - dip * (1 - a);
      p.setXYZ(i, u * w(v), bottom + (top - bottom) * v, rim ? 4 : 10 + lift * Math.sqrt(1 - 0.96 * u * u) * (0.75 + 0.25 * Math.sin(Math.PI * Math.min(1, v * 1.15))) + 11 * (1 - a));
    }
    g.computeVertexNormals();
    o.add(g, o.frame);
  };
  const chest = [[0, 27], [0.3, 33], [0.55, 36], [0.72, 30], [0.86, 25], [1, 25]];
  curve(-20, 53, (v) => {
    const i = Math.max(1, chest.findIndex(([t]) => t >= v));
    const [a, b] = [chest[i - 1], chest[i]];
    return a[1] + ((b[1] - a[1]) * (v - a[0])) / (b[0] - a[0]);
  }, 21, 17, 9);
  curve(-32, -22, (v) => 31 - 3 * v, 14, 0, 9);
  curve(-46, -36, (v) => 35 - 3 * v, 14, 0, 9);
  return o.done();
}

/** the rugged case builder's icon: a closed hard case lying shut, corner guards, ribbed lid, two latches and the handle on the side toward the viewer */
export function buildRugged(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const slabOf = (w: number, l: number, r: number, z0: number, z1: number, mat: THREE.Material, x = 0, y = 0) => {
    const s = new THREE.Shape();
    for (const [cx, cy, q] of [[w / 2 - r, r - l / 2, -0.5], [w / 2 - r, l / 2 - r, 0], [r - w / 2, l / 2 - r, 0.5], [r - w / 2, r - l / 2, 1]]) s.absarc(cx, cy, r, q * Math.PI, (q + 0.5) * Math.PI, false);
    o.add(new THREE.ExtrudeGeometry(s, { depth: z1 - z0 - 4, bevelEnabled: true, bevelThickness: 2, bevelSize: 2, bevelOffset: -2, bevelSegments: 1, curveSegments: Math.max(3, seg / 2) }), mat, x, y, z0 + 2);
  };
  const W = 128, L = 88;
  slabOf(W, L, 11, 0, 25, o.body);
  slabOf(W - 6, L - 6, 9, 22, 31, o.frame); // the seal, a step in between the halves
  slabOf(W, L, 11, 28, 46, o.body);
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    slabOf(26, 26, 9, -2, 21, o.frame, x * (W / 2 - 10), y * (L / 2 - 10));
    slabOf(26, 26, 9, 32, 49, o.frame, x * (W / 2 - 10), y * (L / 2 - 10));
  }
  for (const x of [-27, 0, 27]) slabOf(13, L - 22, 4, 40, 51, o.body, x);
  for (const x of [-36, 36]) {
    o.box(17, 7, 30, o.frame, x, -L / 2 - 2, 27);
    o.box(11, 4, 9, o.body, x, -L / 2 - 6, 34);
  }
  for (const x of [-19, 19]) o.box(6, 18, 8, o.frame, x, -L / 2 - 7, 15);
  o.rod('x', 5, 5, 44, o.frame, 0, -L / 2 - 16, 15);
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
