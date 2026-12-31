// the front page's scene, laid out like the real room (Code/room/layout.json): jacket on a hanger at the left, an L of table at desk height with
// its arm coming toward the viewer at the right, one printer on it, the other under it, the rest on the floor. The table is an outline, not furniture.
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
  mid: [110, 550],
  size: [2900, 1980],
  table: [[-480, 500], [1290, 500], [1290, -960], [790, -960], [790, 0], [-480, 0]],
  rail: [-1330, -560, 330, 1275],
  spots: {
    shirt: { at: [-945, 330, 420], stand: true, hung: true, roll: -4, yaw: 10 },
    flux: { at: [-215, 240, TABLE] },
    solder: { at: [175, 170, 0] },
    violin: { at: [235, 330, TABLE], stand: true },
    play: { at: [640, 250, TABLE], k: 0.95 },
    phone: { at: [1010, 10, TABLE], k: 1.4 },
    logo: { at: [1035, -590, TABLE], k: 2.3 },
    ak: { at: [1080, 390, TABLE], stand: true, roll: 8, k: 0.84 },
    rugged: { at: [-590, -520, 0], yaw: 7, k: 1.3 },
  },
};
export const TALL: Plan = {
  mid: [0, 930],
  size: [1500, 2800],
  table: [[-660, 500], [660, 500], [660, -760], [170, -760], [170, 0], [-660, 0]],
  rail: [-520, 200, 520, 2250],
  spots: {
    shirt: { at: [-160, 520, 1390], stand: true, hung: true, yaw: 8 },
    ak: { at: [480, 420, TABLE], stand: true, roll: 3, k: 0.84 },
    flux: { at: [-410, 230, TABLE] },
    violin: { at: [90, 380, TABLE], stand: true },
    play: { at: [420, 10, TABLE], k: 0.85 },
    phone: { at: [250, 120, TABLE], k: 1.3 },
    logo: { at: [415, -490, TABLE], k: 1.8 },
    solder: { at: [-300, 160, 0] },
    rugged: { at: [-300, -640, 0], yaw: 5, k: 1.2 },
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
