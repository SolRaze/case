import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import styles from '../../styles.json';
import type { Move, Moves, Op } from './parts';
import type { Look, Recipe } from './engrave';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** the styles built for a phone in styles.json order, then its part sets; public/glb/index.json is written by glb.mjs */
export async function built(phone: string): Promise<string[]> {
  const index: Record<string, string[]> = await fetch('glb/index.json')
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  const have = new Set(index[phone] ?? []);
  return [...Object.keys(styles).filter((s) => have.has(s)), ...[...have].filter((s) => !(s in styles))];
}

/** where a moved part goes: turned about its own middle c, then shifted; solve.worker.ts and edit's ghost both place parts with it */
export function placing(c: THREE.Vector3, [dx, dy, deg = 0, dz = 0]: Move) {
  return new THREE.Matrix4()
    .makeTranslation(c.x + dx, c.y + dy, dz)
    .multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(deg)))
    .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, 0));
}

/** mm a joined part reaches into the shell from its back face, the case's lowest z: enough to fuse, never into the phone's pocket; solve.worker.ts cuts to it and edit's ghost shows it */
export const SINK = 0.4;

/** a part set, not a styles.json style: glb.mjs builds it from out/<phone>/<set>/parts.json */
export const isSet = (style: string) => !(style in styles);

/** one glb's mesh in the drawing frame, mm, indexed; glb.mjs writes one mesh per file */
export async function solid(url: string) {
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  let out = { pos: new Float32Array(), idx: new Uint32Array() };
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const q = m.geometry.getAttribute('position');
    const v = new THREE.Vector3();
    const pos = new Float32Array(q.count * 3);
    for (let i = 0; i < q.count; i++) v.fromBufferAttribute(q, i).applyMatrix4(m.matrixWorld).toArray(pos, i * 3);
    out = { pos, idx: Uint32Array.from(m.geometry.getIndex()!.array) };
  });
  return out;
}

/** an imported STL's part name starts with this; its mesh is welded, in the case's mm, and kept in IndexedDB, where solve.worker.ts reads it too */
export const IMPORT = 'stl:';
type Solid = Awaited<ReturnType<typeof solid>>;
const imports = <T>(mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    const open = indexedDB.open('case.imports', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('stl');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const r = ask(open.result.transaction('stl', mode).objectStore('stl'));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    };
  });
export const keepImport = (name: string, m: Solid) => imports('readwrite', (s) => s.put(m, name));
export const dropImport = (name: string) => imports('readwrite', (s) => s.delete(name));
/** a part's mesh: an import or a saved part from IndexedDB, undefined when gone; any other from its glb in dir */
export const partSolid = (dir: string, name: string): Promise<Solid> =>
  name.startsWith(IMPORT) || name.startsWith(MY) ? imports('readonly', (s) => s.get(name)) : solid(`${dir}/${name}.glb`);

/** a part saved from the playground: its mesh in case.imports under MY + slug, in the part frame; name, version and recipe in localStorage */
export const MY = 'my:';
/** featured: seeded by seedFeatured, listed under Featured in edit's Add part */
export type MyPart = { name: string; version: number; pieces: Piece[]; featured?: boolean };
const MYKEY = 'case.my';
export function loadMy(): Record<string, MyPart> {
  try {
    return JSON.parse(localStorage.getItem(MYKEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
export const saveMy = (m: Record<string, MyPart>) => localStorage.setItem(MYKEY, JSON.stringify(m));
/** a saved part on a case's back, given the base's box: turned 180° about x so its bed face meets the back, centred on the box, the bed face SINK into the shell.
 * solve.worker.ts and edit's ghost both seat with it */
export function seat({ pos, idx }: Solid, min: number[], max: number[]): Solid {
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3)
    for (const a of [0, 1]) {
      lo[a] = Math.min(lo[a], pos[i + a]);
      hi[a] = Math.max(hi[a], pos[i + a]);
    }
  const dx = (min[0] + max[0] - lo[0] - hi[0]) / 2, my = (lo[1] + hi[1]) / 2, cy = (min[1] + max[1]) / 2, z = min[2] + SINK;
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    out[i] = pos[i] + dx;
    out[i + 1] = cy - (pos[i + 1] - my);
    out[i + 2] = z - pos[i + 2];
  }
  return { pos: out, idx };
}

/** parts shipped in public/featured as <slug>.stl, lying flat with z their thin axis: the playground's palette adds them, and each is seeded once as a saved part; twin names a set part of the same shape, which edit lists in its place;
 * face is the file axis the shelf icon shows toward the viewer, for a part with no thin side (0 x, 1 y, 2 z);
 * rev goes up when the stl changes, so a browser that keeps the mesh fetches it again: the file's outline must stay the same, or placed ones shift; look is the pattern Engrave opens on */
export const FEATURED: { slug: string; name: string; twin?: string; face?: number; rev?: number; look?: Look }[] = [
  { slug: 'knuckle-plain', name: 'Plain knuckle' }, // sol, cad out/playground/knuckle-gta.stl
  { slug: 'mcknuckle', name: 'McKnuckle', rev: 1, look: 'flow' }, // MehTechArt, printables.com/model/1327313, CC BY-NC-SA, finger holes resized by sol
  { slug: 'knuckle-duster', name: 'Knuckle duster', rev: 1, look: 'ripple' }, // Picanto, printables.com/model/298271, CC BY, finger holes resized by sol
  { slug: 'ar-knuckle', name: 'AR knuckle', look: 'ripple' }, // Joji_Griez, printables.com/model/431868, CC BY-NC
  { slug: 'ar-knuckle-twin', name: 'AR knuckle twin', look: 'bone' }, // Joji_Griez, printables.com/model/431868, CC BY-NC
  { slug: 'spiky-knuckle', name: 'Spiky knuckle', rev: 1, look: 'bone' }, // mattie, printables.com/model/1384614, CC BY-NC, finger holes resized by sol
  { slug: 'spiked-knuckle', name: 'Spiked knuckle', look: 'flow' }, // Kavitate, printables.com/model/355631, public domain
  { slug: 'spine-chain', name: 'Spine chain', face: 0, look: 'none' }, // sol, CC BY; out/stand/fused/whole.stl decimated
  { slug: 'vertebra-c3', name: 'C3 vertebra', twin: 'C3', face: 0 }, // sol, CC BY; out/stand/fused/C3.stl decimated, same for C4-C7
  { slug: 'vertebra-c4', name: 'C4 vertebra', twin: 'C4' }, // sol, CC BY
  { slug: 'vertebra-c5', name: 'C5 vertebra', twin: 'C5', look: 'bone' }, // sol, CC BY
  { slug: 'vertebra-c6', name: 'C6 vertebra', twin: 'C6' }, // sol, CC BY
  { slug: 'vertebra-c7', name: 'C7 vertebra', twin: 'C7' }, // sol, CC BY
];
/** a featured part's mesh, centred like an import, kept in case.imports under IMPORT + slug; fetched once, or again when fresh */
export async function featuredSolid(slug: string, fresh = false): Promise<Solid> {
  const ref = IMPORT + slug;
  const kept = !fresh && (await partSolid('', ref));
  if (kept) return kept;
  const stl = new STLLoader().parse(await (await fetch(`featured/${slug}.stl`, { cache: 'no-cache' })).arrayBuffer());
  const g = mergeVertices(new THREE.BufferGeometry().setAttribute('position', stl.getAttribute('position')));
  g.center();
  const s = { pos: Float32Array.from(g.getAttribute('position').array), idx: Uint32Array.from(g.index!.array) };
  await keepImport(ref, s);
  return s;
}
/** a featured part as one stl piece standing on the bed */
export function featuredPiece(slug: string, { pos }: Solid): Piece {
  const b = new THREE.Box3().setFromArray(pos);
  const size = b.getSize(new THREE.Vector3()).toArray();
  return { kind: 'stl', ref: IMPORT + slug, pos: [0, 0, size[2] / 2], rot: [0, 0, 0], size, op: 'join', blend: 0 };
}
/** the featured slugs seeded before, slug@rev once a part has a rev; one deleted from the shelf, or saved over, is not seeded again */
const SEEDED = 'case.featured';
/** each featured part not seeded yet becomes a saved part: its mesh under MY + slug in the part frame, bed at z 0 */
export async function seedFeatured() {
  const done = new Set<string>(JSON.parse(localStorage.getItem(SEEDED) ?? '[]'));
  const idOf = (f: { slug: string; rev?: number }) => (f.rev ? `${f.slug}@${f.rev}` : f.slug);
  for (const f of FEATURED.filter((f) => !done.has(idOf(f)))) {
    const { slug, name } = f, seeded = done.has(slug);
    const s = await featuredSolid(slug, seeded);
    done.add(slug).add(idOf(f));
    if (seeded && !loadMy()[MY + slug]?.featured) {
      localStorage.setItem(SEEDED, JSON.stringify([...done]));
      continue;
    }
    const piece = featuredPiece(slug, s);
    const pos = s.pos.slice();
    for (let i = 2; i < pos.length; i += 3) pos[i] += piece.size[2] / 2;
    await keepImport(MY + slug, { pos, idx: s.idx });
    const my = loadMy();
    saveMy({ ...my, [MY + slug]: { name, version: (my[MY + slug]?.version ?? 0) + 1, pieces: [piece], featured: true } });
    localStorage.setItem(SEEDED, JSON.stringify([...done]));
  }
}

export type Shape = 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus';
/** one playground block in the part frame, mm, z up, the bed at z 0: pos its middle, rot degrees about x y z, size its outline before turning;
 * an stl piece's ref names its mesh in case.imports, kept centred on the origin. blend is the mm it melts into what comes before it */
export type Piece = { kind: Shape | 'stl'; pos: number[]; rot: number[]; size: number[]; op: 'join' | 'cut'; blend: number; ref?: string };
/** a piece turned by rot, then moved to pos; its size is the caller's */
export function pieceMatrix({ pos: [x, y, z], rot }: Piece) {
  const [a, b, c] = rot.map(THREE.MathUtils.degToRad);
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(a, b, c)).setPosition(x, y, z);
}

/** one case in the drawing frame, float positions with creased normals */
export async function load(phone: string, style: string) {
  const { pos, idx } = await solid(`glb/${phone}/${style}.glb`);
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return toCreasedNormals(g, Math.PI / 6);
}

/** a design the user saved from edit: a style, and on a part set the parts switched off their parts.json op; several may share a style */
/** cut names the engraved case in case.imports, shown in place of the parts it was made from; engraved is how, to take it up again */
/** phone is whose case it is; on marks the design that phone wears */
export type Template = { phone: string; on?: true; style: string; edited?: string; printed?: string; ops?: Record<string, Op>; moves?: Moves; cut?: string; engraved?: Recipe };
/** what a case is made of, a design without its history */
export type Design = Pick<Template, 'phone' | 'style' | 'ops' | 'moves' | 'cut'>;
/** worn: the index of the design on the open phone, -1 bare; cur is unused and kept for stored data */
export type Templates = { cur: number; worn: number; list: Template[] };
const KEY = 'case.templates';
/** designs stored with no phone are this one's */
const FIRST = '17e';

/** the saved designs of every phone; one on a style no longer built stays stored but is never worn */
export function loadTemplates(): Templates {
  let t: Templates = { cur: 0, worn: -1, list: [] };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && Array.isArray(s.list)) t = s;
  } catch {
    // unreadable storage starts a fresh list
  }
  const worn = t.list[t.worn];
  t.list = t.list.filter((x) => x.edited);
  t.cur = 0;
  for (const x of t.list) x.phone ??= FIRST;
  // stored before the designs carried on: worn names the one
  if (worn?.edited && !t.list.some((x) => x.on)) worn.on = true;
  t.worn = -1;
  return t;
}
export const saveTemplates = (t: Templates) => localStorage.setItem(KEY, JSON.stringify(t));

/** downloads the geometry as binary STL, mm, as case.py exports it */
export const stlOf = (geo: THREE.BufferGeometry) => new STLExporter().parse(new THREE.Mesh(geo), { binary: true });
export const exportStl = (geo: THREE.BufferGeometry, name: string) => download(stlOf(geo), name, 'model/stl');
export function download(data: BlobPart, name: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
