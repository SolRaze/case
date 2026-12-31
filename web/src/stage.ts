// the front page's scene: an open floor, tall things standing at its sides, the printers between them, the rest lying in front, all at their real size.
// Stage frame in mm: x right, y away from the viewer, z up from the floor; the whole of it leans toward the camera by LEAN
import * as THREE from 'three';

export const LEAN = -0.95;
/**
 * where a thing goes: at is the middle of its foot. Things are built lying on their backs, z up; stand lifts one onto its lower end, face to the viewer.
 * roll turns it in its own plane, yaw about the vertical, degrees; k is its size against the real one, for what is lost at true scale
 */
export type Spot = { at: [number, number, number]; stand?: boolean; roll?: number; yaw?: number; k?: number };
type Plan = { mid: [number, number]; size: [number, number]; spots: Record<string, Spot> };
/** mid and size: the part of the leaned scene, in mm across and up, that the window has to show */
// roll and yaw at the sides take back what the camera's perspective tips over
export const WIDE: Plan = {
  mid: [0, 150],
  size: [2620, 1600],
  spots: {
    violin: { at: [-1060, 380, 0], stand: true, roll: -9, k: 1.15 },
    solder: { at: [-460, 470, 0] },
    flux: { at: [300, 480, 0] },
    ak: { at: [1030, 380, 0], stand: true, roll: 10 },
    shirt: { at: [-560, -470, 0], roll: 2 },
    logo: { at: [130, -700, 0], k: 1.4 },
    rugged: { at: [440, -230, 0], yaw: -4, k: 1.25 },
    play: { at: [940, -330, 0], yaw: -9, k: 1.05 },
    phone: { at: [560, -720, 0], k: 1.5 },
  },
};
export const TALL: Plan = {
  mid: [0, 40],
  size: [1400, 2560],
  spots: {
    violin: { at: [-500, 940, 0], stand: true, roll: -4, k: 1.15 },
    solder: { at: [0, 1060, 0], k: 0.95 },
    ak: { at: [490, 900, 0], stand: true, roll: 4 },
    flux: { at: [-350, -60, 0] },
    rugged: { at: [320, 200, 0], yaw: -4, k: 1.3 },
    play: { at: [320, -370, 0], yaw: -4 },
    phone: { at: [60, -330, 0], k: 1.4 },
    shirt: { at: [0, -950, 0], roll: 2 },
    logo: { at: [0, -1490, 0], k: 1.15 },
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
