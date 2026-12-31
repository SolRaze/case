// the front page's scene, after the real room (Code/room/layout.json): jacket on a hanger at the left with violin and rifle on the floor under it,
// a table at desk height with one printer and the playground, the apple on the wall like a clock, the other printer in front. The table is an outline, not furniture.
// Stage frame in mm: x right, y away from the viewer, z up from the floor; the whole of it leans toward the camera by LEAN
import * as THREE from 'three';

export const LEAN = -1.07;
/**
 * where a thing goes: at is the middle of its foot. Things are built lying on their backs, z up; stand lifts one onto its lower end, face to the viewer.
 * roll turns it in its own plane, yaw about the vertical, degrees; k is its size against the real one, for what is lost at true scale; hung ones cast no shade
 */
export type Spot = { at: [number, number, number]; stand?: boolean; hung?: boolean; roll?: number; yaw?: number; k?: number };
type Plan = { mid: [number, number]; size: [number, number]; table: [number, number][]; rail: [number, number, number, number]; spots: Record<string, Spot> };
const TABLE = 700; // mm, the desk's top
/** mid and size: the part of the leaned scene, in mm across and up, that the window has to show; table: its outline; rail: x from, x to, y, z of what the hanger hangs on */
export const WIDE: Plan = {
  mid: [-215, 545],
  size: [2420, 1690],
  table: [[-480, 500], [880, 500], [880, 0], [-480, 0]],
  rail: [-1330, -560, 330, 1275],
  spots: {
    shirt: { at: [-945, 330, 420], stand: true, hung: true, roll: -4, yaw: 10 },
    violin: { at: [-930, 40, 0], roll: -76 },
    ak: { at: [-860, -300, 0], roll: -82 },
    flux: { at: [-215, 240, TABLE] },
    logo: { at: [75, 520, 1020], stand: true, hung: true, k: 1.6 },
    play: { at: [480, 245, TABLE], k: 1.5 },
    phone: { at: [790, 120, TABLE], k: 1.4 },
    rugged: { at: [-150, 190, 0], yaw: 4, k: 1.3 },
    solder: { at: [440, -190, 0] },
  },
};
export const TALL: Plan = {
  mid: [0, 835],
  size: [1500, 2740],
  table: [[-660, 500], [660, 500], [660, 0], [-660, 0]],
  rail: [-680, 180, 520, 2110],
  spots: {
    shirt: { at: [-250, 520, 1250], stand: true, hung: true, yaw: 8 },
    logo: { at: [450, 520, 1420], stand: true, hung: true, k: 1.7 },
    flux: { at: [-360, 240, TABLE] },
    play: { at: [300, 240, TABLE], k: 1.4 },
    phone: { at: [600, 90, TABLE], k: 1.3 },
    rugged: { at: [-340, 160, 0], yaw: 5, k: 1.3 },
    solder: { at: [330, -240, 0] },
    violin: { at: [-340, -380, 0], roll: -76 },
    ak: { at: [-110, -760, 0], roll: -84, k: 0.92 },
  },
};

const lean = new THREE.Matrix4().makeRotationX(LEAN);
/** a stage point as the leaned scene shows it: across, up, toward the viewer */
export const leaned = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(lean);
const rad = THREE.MathUtils.degToRad;
/** a thing's turn on the page, for an XYZ euler */
export const turned = (s: Spot): [number, number, number] => (s.stand ? [LEAN + Math.PI / 2, rad(s.yaw ?? 0), rad(s.roll ?? 0)] : [LEAN, 0, rad((s.yaw ?? 0) + (s.roll ?? 0))]);
/** how high the middle of a thing of this size sits over its foot */
export function rise(s: Spot, size: THREE.Vector3) {
  if (!s.stand) return size.z / 2;
  const a = rad(s.roll ?? 0);
  return (Math.abs(Math.cos(a)) * size.y + Math.abs(Math.sin(a)) * size.x) / 2;
}

/** the table's top as a thin outline over a breath of surface, and the rail the hanger hangs on */
export function buildTable(p: Plan, edge: THREE.LineBasicMaterial, top: THREE.MeshBasicMaterial) {
  const g = new THREE.Group();
  const loop = (z: number) => new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p.table.map(([x, y]) => new THREE.Vector3(x, y, z))), edge);
  const face = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(p.table.map(([x, y]) => new THREE.Vector2(x, y)))), top);
  face.position.z = TABLE - 2;
  g.add(face, loop(TABLE), loop(TABLE - 30));
  const [x0, x1, y, z] = p.rail;
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, y, z), new THREE.Vector3(x1, y, z)]), edge));
  return g;
}

/** a soft dark patch for under a thing, w by d mm */
let soft: THREE.Texture | null = null;
export function shade(w: number, d: number) {
  if (!soft) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d')!, r = x.createRadialGradient(32, 32, 4, 32, 32, 32);
    r.addColorStop(0, '#000c');
    r.addColorStop(0.55, '#0008');
    r.addColorStop(1, '#0000');
    x.fillStyle = r;
    x.fillRect(0, 0, 64, 64);
    soft = new THREE.CanvasTexture(c);
  }
  const m = new THREE.MeshBasicMaterial({ map: soft, transparent: true, depthWrite: false });
  return new THREE.Mesh(new THREE.PlaneGeometry(w * 1.5, d * 1.5), m);
}

/** the ground a thing covers, x by y, before its yaw */
export function turnedBulk(s: Spot, b: THREE.Vector3) {
  if (!s.stand) return new THREE.Vector2(b.x, b.y);
  const a = THREE.MathUtils.degToRad(s.roll ?? 0);
  return new THREE.Vector2(Math.abs(Math.cos(a)) * b.x + Math.abs(Math.sin(a)) * b.y, b.z);
}
