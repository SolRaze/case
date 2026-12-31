// the front page's scene, after the real room (Code/room/layout.json): violin and rifle lean in the left corner, in front of the doorframe the jacket hangs on,
// a table at desk height, one printer on it and one before it, both facing in. Door, table and corner are outlines. arrange.ts moves all of it by hand
// Stage frame in mm: x right, y away from the viewer, z up from the floor; the whole of it leans toward the camera by the plan's lean
import * as THREE from 'three';
import theme from './theme';

/**
 * where a thing goes: at is the middle of its foot. Things are built lying on their backs, z up; stand lifts one onto its lower end, face to the viewer.
 * roll turns it in its own plane, tilt tips it back, yaw turns it about the vertical, degrees; k is its size against the real one, for what is lost at true scale;
 * hung ones cast no shade, off ones are left out
 */
export type Spot = { at: [number, number, number]; stand?: boolean; hung?: boolean; off?: boolean; roll?: number; tilt?: number; yaw?: number; k?: number };
/**
 * mid and size: the part of the leaned scene, in mm across and up, that the window has to show, zoom on top of it; lean in degrees.
 * table: x from, x to, y front, y back, height; door: x from, x to, y, height; wall, the corner's side: x, y front, y back, height; hide: outlines left out
 */
export type Plan = {
  mid: [number, number]; size: [number, number]; zoom: number; lean: number;
  table: [number, number, number, number, number]; door: [number, number, number, number]; wall: [number, number, number, number];
  hide: string[]; spots: Record<string, Spot>;
};
const TABLE = 700; // mm, the desk's top
const ROOM_WIDE: Plan = {
  mid: [-340, 590],
  size: [2700, 1770],
  zoom: 1,
  lean: -61,
  table: [-420, 900, 0, 500, TABLE],
  door: [-1240, -510, 500, 1410],
  wall: [-1330, -420, 500, 1410],
  hide: [],
  spots: {
    ak: { at: [-1215, 40, 0], stand: true, roll: 5, yaw: 28 },
    violin: { at: [-960, -170, 0], stand: true, roll: 8, yaw: 28 },
    shirt: { at: [-875, 440, 528], stand: true, hung: true, roll: -3, yaw: 6 },
    flux: { at: [560, 255, TABLE], yaw: -50 },
    logo: { at: [-120, -230, 0], stand: true, k: 1.3 },
    play: { at: [-150, 245, TABLE], k: 1.5 },
    phone: { at: [820, 120, TABLE], k: 1.4 },
    rugged: { at: [-120, 190, 0], yaw: 4, k: 1.3 },
    solder: { at: [470, -190, 0], yaw: -75 },
  },
};
const ROOM_TALL: Plan = {
  mid: [0, 890],
  size: [1500, 2560],
  zoom: 1,
  lean: -61,
  table: [-20, 580, -400, 500, TABLE],
  door: [-600, 0, 540, 2135],
  wall: [-640, -200, 540, 2135],
  hide: [],
  spots: {
    shirt: { at: [-279, 440, 812], stand: true, hung: true, yaw: 4 },
    play: { at: [428, 500, 1610], stand: true, hung: true, tilt: -33, yaw: -30, k: 1.33 },
    flux: { at: [280, 90, TABLE], yaw: -50 },
    phone: { at: [470, -280, TABLE], k: 1.3 },
    ak: { at: [-510, 200, 0], stand: true, roll: 4, yaw: 20 },
    violin: { at: [-526, -40, 0], stand: true, roll: 18, yaw: 46, k: 1.1 },
    rugged: { at: [-355, -430, 0], yaw: 32, k: 1.15 },
    logo: { at: [284, 500, 1338], stand: true, hung: true, k: 1.16 },
    solder: { at: [270, -500, 0], yaw: -75 },
  },
};

/** the Concrete look's layouts: things laid face up in even gaps on one plane, seen from above; the thick ones sit lower, so the caps come out level */
const LAID_WIDE: Plan = {
  zoom: 1, table: [0, 0, 0, 0, 0], door: [0, 0, 0, 0], wall: [0, 0, 0, 0], hide: ['table', 'door', 'wall'],
  mid: [15, -75], size: [2980, 1560], lean: -24,
  spots: {
    violin: { at: [-1190, 240, 60], k: 1.4 },
    shirt: { at: [-519, 235, 0] },
    ak: { at: [-829, -495, 90], roll: -90, k: 1.15 },
    flux: { at: [278, 302, -300], tilt: 58, roll: -55, k: 1.2 },
    solder: { at: [982, 340, -450], tilt: 62, roll: -90, k: 1.2 },
    play: { at: [182, -455, -60], tilt: 20, k: 1.33 },
    logo: { at: [566, -500, 120], k: 1.55 },
    rugged: { at: [1065, -470, -80], k: 1.5 },
    phone: { at: [-173, -495, 90], k: 2 },
  },
};
const LAID_TALL: Plan = {
  zoom: 1, table: [0, 0, 0, 0, 0], door: [0, 0, 0, 0], wall: [0, 0, 0, 0], hide: ['table', 'door', 'wall'],
  mid: [0, -110], size: [1580, 2560], lean: -24,
  spots: {
    shirt: { at: [-250, 780, 0], k: 1 },
    violin: { at: [440, 760, 60], k: 1.4 },
    ak: { at: [-130, 130, 90], roll: -90, k: 1.2 },
    flux: { at: [-400, -420, -300], tilt: 58, roll: -55, k: 1.1 },
    solder: { at: [300, -400, -450], tilt: 62, roll: -90, k: 1.1 },
    play: { at: [-480, -1130, -60], tilt: 20, k: 1.2 },
    logo: { at: [-120, -1160, 120], k: 1.45 },
    rugged: { at: [380, -1150, -80], k: 1.45 },
    phone: { at: [540, 130, 90], k: 1.8 },
  },
};
/** the look's own layouts, wide window and tall */
export const [WIDE, TALL] = theme.name === 'concrete' ? [LAID_WIDE, LAID_TALL] : [ROOM_WIDE, ROOM_TALL];

const rad = THREE.MathUtils.degToRad;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const about = (axis: THREE.Vector3, deg: number) => new THREE.Quaternion().setFromAxisAngle(axis, rad(deg));
/** a stage point as the leaned scene shows it: across, up, toward the viewer */
export const leaned = (p: Plan, x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(about(X, p.lean));
/** and back */
export const unleaned = (p: Plan, v: THREE.Vector3) => v.applyQuaternion(about(X, -p.lean));
/** a thing's turn on the stage */
const turn = (s: Spot) => about(Z, s.yaw ?? 0).multiply(about(X, (s.stand ? 90 : 0) - (s.tilt ?? 0))).multiply(about(Z, s.roll ?? 0));
/** and on the page */
export const turned = (p: Plan, s: Spot) => about(X, p.lean).multiply(turn(s));
/** the room a thing of this size takes up on the stage, x, y and z, its yaw left out: the shade carries that itself */
export function room(s: Spot, size: THREE.Vector3) {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(turn({ ...s, yaw: 0 })).elements, d = size.toArray();
  return new THREE.Vector3(...[0, 1, 2].map((r) => [0, 1, 2].reduce((n, c) => n + Math.abs(e[c * 4 + r]) * d[c], 0)));
}

/** the table's top as a thin outline over a breath of surface, the doorframe the hanger hangs on, and the side wall that makes the corner */
export function buildFrames(p: Plan, edge: THREE.LineBasicMaterial, top: THREE.MeshBasicMaterial) {
  const g = new THREE.Group();
  const line = (pts: number[][]) => g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z))), edge));
  if (!p.hide.includes('table')) {
    const [x0, x1, y0, y1, h] = p.table;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), top);
    face.position.set((x0 + x1) / 2, (y0 + y1) / 2, h - 2);
    g.add(face);
    for (const z of [h, h - 30]) line([[x0, y1, z], [x1, y1, z], [x1, y0, z], [x0, y0, z], [x0, y1, z]]);
  }
  // each frame's outer and inner edge, open at the floor
  const w = 62;
  if (!p.hide.includes('door')) {
    const [x0, x1, y, h] = p.door;
    for (const e of [0, w]) line([[x0 + e, y, 0], [x0 + e, y, h - e], [x1 - e, y, h - e], [x1 - e, y, 0]]);
  }
  if (!p.hide.includes('wall')) {
    const [x, y0, y1, h] = p.wall;
    line([[x, y0, 0], [x, y0, h], [x, y1, h], [x, y1, 0], [x, y0, 0]]);
  }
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
