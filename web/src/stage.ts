// the front page's scene, after the real room (Code/room/layout.json): violin and rifle stand in the left corner, the jacket hangs on the doorframe beside
// them, a table at desk height holds one printer and the playground, the apple is on the wall like a clock, the other printer in front. Door and table are outlines.
// Stage frame in mm: x right, y away from the viewer, z up from the floor; the whole of it leans toward the camera by LEAN
import * as THREE from 'three';

export const LEAN = -1.07;
/**
 * where a thing goes: at is the middle of its foot. Things are built lying on their backs, z up; stand lifts one onto its lower end, face to the viewer.
 * roll turns it in its own plane, yaw about the vertical, degrees; k is its size against the real one, for what is lost at true scale; hung ones cast no shade
 */
export type Spot = { at: [number, number, number]; stand?: boolean; hung?: boolean; roll?: number; yaw?: number; k?: number };
type Plan = { mid: [number, number]; size: [number, number]; table: [number, number][]; door: [number, number, number, number]; spots: Record<string, Spot> };
const TABLE = 700; // mm, the desk's top
/** mid and size: the part of the leaned scene, in mm across and up, that the window has to show; table: its outline; door: its frame's x from, x to, y, height */
export const WIDE: Plan = {
  mid: [-340, 590],
  size: [2700, 1770],
  table: [[-420, 500], [900, 500], [900, 0], [-420, 0]],
  door: [-1240, -510, 500, 1410],
  spots: {
    ak: { at: [-1585, 400, 0], stand: true, roll: -5 },
    violin: { at: [-1375, 330, 0], stand: true, roll: -9 },
    shirt: { at: [-875, 440, 528], stand: true, hung: true, roll: -3, yaw: 6 },
    flux: { at: [560, 255, TABLE], yaw: 34 },
    logo: { at: [215, 520, 1060], stand: true, hung: true, k: 1.6 },
    play: { at: [-150, 245, TABLE], k: 1.5 },
    phone: { at: [820, 120, TABLE], k: 1.4 },
    rugged: { at: [-120, 190, 0], yaw: 4, k: 1.3 },
    solder: { at: [470, -190, 0] },
  },
};
export const TALL: Plan = {
  mid: [0, 890],
  size: [1500, 2560],
  table: [[-660, 500], [660, 500], [660, 0], [-660, 0]],
  door: [-630, 130, 540, 2135],
  spots: {
    shirt: { at: [-250, 500, 1252], stand: true, hung: true, yaw: 4 },
    logo: { at: [450, 520, 1420], stand: true, hung: true, k: 1.7 },
    flux: { at: [330, 245, TABLE], yaw: 30 },
    play: { at: [-370, 240, TABLE], k: 1.4 },
    phone: { at: [600, 90, TABLE], k: 1.3 },
    rugged: { at: [-60, 200, 0], yaw: 3, k: 1.15 },
    solder: { at: [350, -260, 0] },
    ak: { at: [-580, -150, 0], stand: true, roll: -4, k: 0.8 },
    violin: { at: [-380, -230, 0], stand: true, roll: -4 },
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

/** the table's top as a thin outline over a breath of surface, and the doorframe the hanger hangs on */
export function buildTable(p: Plan, edge: THREE.LineBasicMaterial, top: THREE.MeshBasicMaterial) {
  const g = new THREE.Group();
  const loop = (z: number) => new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p.table.map(([x, y]) => new THREE.Vector3(x, y, z))), edge);
  const face = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(p.table.map(([x, y]) => new THREE.Vector2(x, y)))), top);
  face.position.z = TABLE - 2;
  g.add(face, loop(TABLE), loop(TABLE - 30));
  // the frame's outer and inner edge, open at the floor
  const [x0, x1, y, h] = p.door, w = 62;
  for (const e of [0, w]) g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([[x0 + e, 0], [x0 + e, h - e], [x1 - e, h - e], [x1 - e, 0]].map(([x, z]) => new THREE.Vector3(x, y, z))), edge));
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
