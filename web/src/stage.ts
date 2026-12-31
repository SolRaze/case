// the front page's scene: a shelf at the back with things standing on it, the ground before it with things lying down, all at their real size.
// Stage frame in mm: x right, y away from the viewer, z up from the ground; the whole of it leans toward the camera by LEAN
import * as THREE from 'three';

export const LEAN = -0.95;
/**
 * where a thing goes: at is the middle of its foot. Things are built lying on their backs, z up; stand lifts one onto its lower end, face to the viewer.
 * roll turns it in its own plane, yaw about the vertical, degrees; k is its size against the real one, for what is lost at true scale
 */
export type Spot = { at: [number, number, number]; stand?: boolean; roll?: number; yaw?: number; k?: number };
type Plan = { shelf: { x: [number, number]; y: [number, number]; z: number }; mid: [number, number]; size: [number, number]; spots: Record<string, Spot> };
/** mid and size: the part of the leaned scene, in mm across and up, that the window has to show */
export const WIDE: Plan = {
  shelf: { x: [-560, 1180], y: [330, 640], z: 330 },
  mid: [15, 295],
  size: [2560, 1700],
  spots: {
    solder: { at: [-900, 330, 0] },
    violin: { at: [-345, 490, 330], stand: true },
    ak: { at: [305, 490, 330], stand: true, roll: -90 },
    logo: { at: [935, 490, 330], stand: true, k: 1.25 },
    phone: { at: [1100, 420, 330], stand: true, k: 1.4 },
    shirt: { at: [-330, -330, 0], roll: 4 },
    rugged: { at: [450, -90, 0], yaw: -12, k: 1.35 },
    play: { at: [960, -350, 0], yaw: 14 },
  },
};
export const TALL: Plan = {
  shelf: { x: [-590, 590], y: [640, 930], z: 760 },
  mid: [0, 330],
  size: [1330, 2720],
  spots: {
    solder: { at: [-330, 250, 0] },
    violin: { at: [-420, 790, 760], stand: true },
    ak: { at: [130, 830, 760], stand: true, roll: -90 },
    logo: { at: [470, 700, 760], stand: true },
    phone: { at: [250, 690, 760], stand: true, k: 1.3 },
    rugged: { at: [270, 310, 0], yaw: -10, k: 1.3 },
    play: { at: [300, -250, 0], yaw: 12, k: 0.95 },
    shirt: { at: [0, -880, 0], roll: 3 },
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

/** the shelf: a board on two slab legs, a rail along its back foot */
export function buildShelf(p: Plan, board: THREE.Material, leg: THREE.Material) {
  const g = new THREE.Group(), { x, y, z } = p.shelf, t = 26, l = 30;
  const box = (w: number, d: number, h: number, m: THREE.Material, cx: number, cy: number, cz: number) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m);
    b.position.set(cx, cy, cz);
    g.add(b);
  };
  const cx = (x[0] + x[1]) / 2, cy = (y[0] + y[1]) / 2;
  box(x[1] - x[0], y[1] - y[0], t, board, cx, cy, z - t / 2);
  for (const e of [x[0] + 90, x[1] - 90]) box(l, y[1] - y[0] - 50, z - t, leg, e, cy, (z - t) / 2);
  box(x[1] - x[0] - 180, 18, 70, leg, cx, y[1] - 60, z - t - 60);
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
