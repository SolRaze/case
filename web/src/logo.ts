import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { rough, type Finish } from './phone';

// The front page's icons, all drawn for this site and laid on their backs like the playground's bed: top of the thing at +y,
// its height toward +z. Flat slabs with a sharp chamfered edge like the apple; a curve only where the real thing has one. stage.ts says where each stands.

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

/** the two materials and a group in outline units; done() scales it by h over 118 to mm and centres it, leaving scale and centre in userData */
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
      object.userData = { k, c };
      return { object, materials: [body, frame] };
    },
  };
}

/**
 * The real things, packed by Assets/draw/pin/icons.py and flux.blend.py: rifle, violin, jacket laid flat, both printers, in mm on their foot.
 * Third-party models among them: they sit in the ignored public/glb and never enter the repo; where a file is missing a plain block stands in
 */
const REAL = { ak: [187, 878, 60], violin: [206, 606, 93], jacket: [1000, 760, 70], solder: [468, 576, 558], flux: [407, 420, 621] } as const;
type Name = keyof typeof REAL;
type Mesh = { geo: THREE.BufferGeometry; map: THREE.Texture | null };
/** the meshes of a thing by name: body and frame, and the solder box's doors, inside and panel outlines */
export type Real = Record<Name, Partial<Record<string, Mesh>>>;
export async function realIcons(): Promise<Real> {
  const load = async (name: Name): Promise<[Name, Real[Name]]> => {
    try {
      const { scene } = await new GLTFLoader().loadAsync(`glb/icons/${name}.glb`);
      const out: Real[Name] = {};
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const map = (o.material as THREE.MeshStandardMaterial).map;
        out[o.name] = { geo: map ? (o.geometry.computeVertexNormals(), o.geometry) : toCreasedNormals(o.geometry, 0.6), map };
      });
      return [name, out];
    } catch {
      const [x, y, z] = REAL[name];
      return [name, { body: { geo: new THREE.BoxGeometry(x, y, z).translate(0, 0, z / 2), map: null } }];
    }
  };
  return Object.fromEntries(await Promise.all((Object.keys(REAL) as Name[]).map(load))) as Real;
}
/** one real thing in the finish; a mesh with its own picture, the jacket's cloth, keeps it; frame is that mesh's own colour */
export function buildReal(finish: Finish, seg: number, real: Real[Name], frame?: string) {
  const o = kit(118, finish, seg);
  if (frame) o.frame.color.set(frame);
  const cloth = real.body?.map && new THREE.MeshStandardMaterial({ map: real.body.map, color: '#d4d4d4', transparent: true, alphaTest: 0.5, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  if (real.body) o.add(real.body.geo, cloth || o.body);
  if (real.frame) o.add(real.frame.geo, o.frame);
  const { object, materials } = o.done();
  return { object, materials: cloth ? [cloth] : materials };
}

const boxed = (w: number, l: number, c: number, x = 0, y = 0) =>
  poly([[-w / 2 + c, -l / 2], [w / 2 - c, -l / 2], [w / 2, -l / 2 + c], [w / 2, l / 2 - c], [w / 2 - c, l / 2], [-w / 2 + c, l / 2], [-w / 2, l / 2 - c], [-w / 2, -l / 2 + c]].map(([a, b]) => [a + x, b + y]));
/** The printer in its enclosure, as designed. open(0..1) slides the front bay's door apart, a half to each side */
export function buildSolder(finish: Finish, seg: number, real: Real[Name]) {
  const o = kit(118, finish, seg);
  if (real.body) o.add(real.body.geo.clone(), o.body);
  if (real.frame) o.add(real.frame.geo.clone(), o.frame);
  const { object, materials } = o.done();
  const k = object.userData.k as number, c = object.userData.c as THREE.Vector3;
  const own = (color: string, metalness: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness, transparent: true });
  const door = own(finish.frame, 0.2), dark = own('#4a4c50', 0.2), metal = own('#85888d', 0.4), light = new THREE.MeshBasicMaterial({ color: '#e6edf5', transparent: true });
  // done() moves the meshes it is given, so it got copies and these sit in the file's own frame
  // the panel seams as lines: the grooves themselves are thinner than a pixel here
  const seam = new THREE.LineBasicMaterial({ color: '#54575d', transparent: true });
  const seams = (g: THREE.BufferGeometry) => new THREE.LineSegments(new THREE.EdgesGeometry(g, 40), seam);
  for (const m of [door, ...materials]) (m.polygonOffset = true), (m.polygonOffsetFactor = m.polygonOffsetUnits = 1);
  const hung = new THREE.Group(), inner = new THREE.Group(), half: THREE.Object3D[] = [];
  if (real.seams) hung.add(seams(real.seams.geo));
  for (const [name, m] of [['inside', dark], ['inside-frame', metal]] as const) if (real[name]) inner.add(new THREE.Mesh(real[name].geo, m));
  // a light strip under the bay's roof, behind the door
  const strip = new THREE.Mesh(new THREE.BoxGeometry(200, 8, 6), light);
  strip.position.set(0, -245, 372);
  inner.add(strip);
  for (const side of ['l', 'r']) {
    const g = new THREE.Group(), panel = real[`door-${side}`], line = real[`seams-${side}`];
    if (panel) g.add(new THREE.Mesh(panel.geo, door));
    if (line) g.add(seams(line.geo));
    half.push(g);
  }
  hung.add(inner, ...half);
  hung.scale.setScalar(k);
  hung.position.copy(c).multiplyScalar(-k);
  object.add(hung);
  const open = (v: number) => {
    // off its face first, then along it, so it clears the bay's own edge
    half.forEach((d, i) => d.position.set((i ? 1 : -1) * 134 * v, -14 * Math.min(1, v * 6), 0));
    inner.visible = v > 0.01;
  };
  open(0);
  return { object, materials: [...materials, door, dark, metal, light, seam], open };
}

/** a closed outline through straight runs and curves: [x, y] a corner, [cx, cy, x, y] a curve to x, y */
function path(pts: number[][]) {
  const s = new THREE.Shape();
  pts.forEach((q, i) => (i ? (q.length > 2 ? s.quadraticCurveTo(q[0], q[1], q[2], q[3]) : s.lineTo(q[0], q[1])) : s.moveTo(q[0], q[1])));
  return s;
}

/**
 * The rugged case builder's icon: a sealed hard case lying shut. Ribs run down both shells, a guard on every corner, lipped seam with its
 * gasket, two double latches with a grip, a lock plate beside each, pressure valve, hinge barrels, feet that fit the lid's stacking pads
 */
export function buildRugged(h: number, finish: Finish, seg: number) {
  const o = kit(h, finish, seg);
  const round = (w: number, l: number, r: number, x = 0, y = 0) => {
    const s = new THREE.Shape();
    for (const [cx, cy, q] of [[w / 2 - r, r - l / 2, -0.5], [w / 2 - r, l / 2 - r, 0], [r - w / 2, l / 2 - r, 0.5], [r - w / 2, r - l / 2, 1]]) s.absarc(x + cx, y + cy, r, q * Math.PI, (q + 0.5) * Math.PI, false);
    return s;
  };
  const W = 124, L = 92, X = W / 2, Y = L / 2;
  o.cut(round(W - 6, L - 6, 12), 0, 27, o.body);
  o.cut(round(W + 2, L + 2, 15), 24, 30.5, o.body);
  o.cut(round(W - 1, L - 1, 14), 30, 32.4, o.frame);
  o.cut(round(W + 2, L + 2, 15), 32, 38.5, o.body);
  o.cut(round(W - 6, L - 6, 12), 37, 55, o.body);
  // corner guards, bolted on, one a shell
  for (const m of [1, -1]) for (const n of [1, -1]) {
    const c = path([[X - 27, Y + 2], [X - 12, Y + 2], [X + 2, Y + 2, X + 2, Y - 12], [X + 2, Y - 27], [X - 7, Y - 27], [X - 7, Y - 14], [X - 14, Y - 7], [X - 27, Y - 7]].map((q) => q.map((v, i) => (i % 2 ? n : m) * v)));
    o.cut(c, 2, 22, o.frame);
    o.cut(c, 41, 58, o.frame);
    o.rod('z', 2, 2, 1.6, o.body, m * (X - 9), n * (Y - 9) + n * 4, 58.4);
  }
  // ribs: down the front and back walls, down the ends, along the lid
  for (const n of [1, -1]) for (const x of [-13, 0, 13]) {
    if (n < 0 && !x) continue;
    o.cut(boxed(5.5, 5, 1, x, n * (Y - 2.4)), 3, 24, o.body);
    o.cut(boxed(5.5, 5, 1, x, n * (Y - 2.4)), 39, 53, o.body);
  }
  for (const m of [1, -1]) for (const y of [-9, 9]) {
    o.cut(boxed(5, 7, 1, m * (X - 2.4), y), 3, 24, o.body);
    o.cut(boxed(5, 7, 1, m * (X - 2.4), y), 39, 53, o.body);
  }
  for (const x of [-34, -17, 17, 34]) o.cut(boxed(8, L - 24, 2, x), 54, 59, o.body);
  o.cut(boxed(22, 44, 3), 54, 56.6, o.frame);
  o.cut(boxed(17, 38, 2), 56, 57.4, o.body);
  // double latches: base plate, throw, grip lines; lock plates beside them
  for (const x of [-33, 33]) {
    o.cut(boxed(25, 7, 1.2, x, -Y - 2), 8, 50, o.frame);
    o.cut(boxed(19, 6, 1.2, x, -Y - 6.5), 11, 33, o.body);
    o.cut(boxed(19, 4, 1.2, x, -Y - 6), 36, 47, o.body);
    for (const z of [14, 18, 22]) o.cut(boxed(14, 3, 0.6, x, -Y - 9.4), z, z + 2.2, o.frame);
  }
  for (const x of [-52, 52]) {
    const lug = round(9, 12, 2, x, -Y - 3);
    lug.holes.push(new THREE.Path().absarc(x, -Y - 4.5, 2.3, 0, Math.PI * 2, true));
    o.cut(lug, 25, 30.5, o.frame);
    o.cut(lug, 32, 38, o.frame);
  }
  o.rod('y', 5.4, 5.4, 5, o.frame, 0, -Y - 1, 13);
  o.rod('y', 3, 3, 2, o.body, 0, -Y - 4, 13);
  for (const x of [-36, 0, 36]) o.rod('x', 4.2, 4.2, 22, o.frame, x, Y + 3, 31);
  for (const x of [-25, 25]) o.cut(boxed(14, L - 30, 2, x), -3, 1, o.frame);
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
