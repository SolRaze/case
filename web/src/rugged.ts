// the rugged case builder: a two-shell hard case round a model the user picks, a phone, a saved playground part or a dropped stl.
// main.ts hands it the keys, the frame and the hud while view is 'rugged', through the same calls as the playground's; rugged.worker.ts builds the shells
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import theme, { still } from './theme';
import numbers from '../rugged.json';
import { dropImport, exportStl, IMPORT, keepImport, loadMy, partSolid } from './cases';
import { buildPhone, label, rough, type Finish, type PhoneSpec } from './phone';
import * as sfx from './sound';
import type { Dir, Key, playground } from './play';
import type { Built, Mesh, Shell } from './rugged.worker';

type Deps = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  paint: () => void;
  leave: () => void;
  ink: (tag: string, s: string, cls?: string) => HTMLElement;
  finish: Finish;
  phones: PhoneSpec[];
};

const S = theme.strings;
const C = theme.colors;
const N = numbers as unknown as Record<string, number>;
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const FAST = 3; // reduced motion: eases this much quicker
const MM = 0.01; // main.ts's scene unit is 100 mm
const DIST = 7; // the case's distance from the camera
const BED = [235, 235, 200]; // mm, solder's build volume: a shell bigger than it says so in the title
const OPEN = 20; // mm between the base and the open lid laid beside it
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'case';

/** a knob in the bar: its rugged.json name, its step, its range; min 0 reads Off */
type Knob = { key: 'CLEAR' | 'WALL' | 'BUMPER' | 'RIB_PITCH' | 'TONGUE_H'; name: string; step: number; min: number; max: number };
const KNOBS: Knob[] = [
  { key: 'CLEAR', name: S.clearance, step: 0.1, min: 0.2, max: 4 },
  // a tongue needs the base wall outside its rebate: TONGUE, LID_CLEAR and MIN_WALL; whole lines, as rugged.py sizes walls
  { key: 'WALL', name: S.wall, step: N.LINE, min: N.TONGUE + N.LID_CLEAR + N.MIN_WALL, max: 10 },
  { key: 'BUMPER', name: S.bumpers, step: 1, min: 0, max: 14 },
  { key: 'RIB_PITCH', name: S.ribs, step: 4, min: 0, max: 60 },
  { key: 'TONGUE_H', name: S.tongue, step: 2 * N.LAYER, min: 0, max: 12 },
];
// TODO(later): the six mechanism knobs wait on cad's parts/rugged/rugged.json; each becomes a Knob and a cut or boss in rugged.worker.ts once its numbers land there
const STUBS = [S.seal, S.hinge, S.latch, S.vent, S.padlock, S.insert];
type Act = 'import' | 'base' | 'lid' | 'insert';
const ACTS: Act[] = ['import', 'base', 'lid', 'insert'];
const actName: Record<Act, string> = { import: S.importStl, base: S.exportBase, lid: S.exportLid, insert: S.exportInsert };

type Src = { kind: 'phone' | 'my' | 'stl'; id: string; name: string };
type Saved = { src?: Src; stl?: Src; knobs: Partial<Record<Knob['key'], number>> };
const KEY = 'case.rugged';
function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && typeof s.knobs === 'object') return s;
  } catch {
    // unreadable storage starts fresh
  }
  return { knobs: {} };
}

export function rugged(d: Deps): ReturnType<typeof playground> {
  const saved = loadSaved();
  const save = () => localStorage.setItem(KEY, JSON.stringify(saved));
  const value = (k: Knob) => saved.knobs[k.key] ?? N[k.key];
  /** the models to build round: every phone, the saved playground parts, the last dropped stl */
  const sources = (): Src[] => [
    ...d.phones.map((p): Src => ({ kind: 'phone', id: p.id, name: label(p.id) })),
    ...Object.entries(loadMy()).map(([id, m]): Src => ({ kind: 'my', id, name: m.name })),
    ...(saved.stl ? [saved.stl] : []),
  ];
  const srcIndex = () => Math.max(0, sources().findIndex((s) => s.kind === saved.src?.kind && s.id === saved.src?.id));

  let sel = 0; // the rows: the model, the knobs, the stubs, the actions
  const ROWS = 1 + KNOBS.length + STUBS.length + ACTS.length;
  const actAt = (i: number) => ACTS[i - 1 - KNOBS.length - STUBS.length];
  let open = true; // the lid lies flipped beside the base, inside up as it prints, the model shows in the base
  let lift = 0; // 0 closed to 1 open, eased
  let shown = false;
  let oops = '';
  let built: Built | null = null;
  let env: [number, number, number] | null = null;
  const aim = { yaw: -0.6, tilt: 0.75 };
  const orbit = { ...aim };
  let zoom = 1;
  let rise = 0;
  let popAt = -1;
  let now = 0;

  const pivot = new THREE.Group();
  const world = new THREE.Group();
  world.rotation.x = -Math.PI / 2;
  world.scale.setScalar(MM);
  pivot.add(world);
  const shellMat = new THREE.MeshStandardMaterial({ color: theme.case.color, roughness: 0.55, side: THREE.DoubleSide });
  const base = new THREE.Mesh(new THREE.BufferGeometry(), shellMat);
  const lid = new THREE.Mesh(new THREE.BufferGeometry(), shellMat);
  const device = new THREE.Group();
  world.add(base, lid, device);
  pivot.traverse((o) => o.layers.set(1));
  pivot.visible = false;
  d.scene.add(pivot);

  const geometry = ({ pos, idx }: Mesh) =>
    toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setIndex(new THREE.BufferAttribute(idx, 1)), Math.PI / 6);

  // one build at a time; a newer one waits in next and replaces any waiting before it
  const worker = new Worker(new URL('./rugged.worker.ts', import.meta.url), { type: 'module' });
  let running = false;
  let next: { env: [number, number, number]; p: Shell } | null = null;
  const pump = () => {
    if (running || !next) return;
    running = true;
    worker.postMessage(next);
    next = null;
    d.paint();
  };
  worker.onmessage = (e: MessageEvent<Built & { error?: string }>) => {
    running = false;
    if (e.data.error) oops = e.data.error;
    else {
      oops = '';
      built = e.data;
      for (const [m, g] of [[base, e.data.base], [lid, e.data.lid]] as const) m.geometry.dispose(), (m.geometry = geometry(g));
      seatDevice();
      popAt = now;
    }
    pump();
    d.paint();
  };
  const shell = (): Shell => ({ ...(N as unknown as Shell), ...Object.fromEntries(KNOBS.map((k) => [k.key, value(k)])) });
  function rebuild() {
    save();
    if (!env) return;
    next = { env, p: shell() };
    pump();
  }

  /** the model's box in its own frame, read as it loads */
  const devBox = new THREE.Box3();
  /** the model on the base floor, centred in the cavity */
  function seatDevice() {
    if (!built || devBox.isEmpty()) return;
    const c = devBox.getCenter(new THREE.Vector3());
    device.position.set(-c.x, -c.y, built.floor - devBox.min.z);
  }
  const deviceMat = () => new THREE.MeshStandardMaterial({ color: d.finish.body, roughness: rough(d.finish, 0.35), metalness: 0.05 });
  let loadId = 0;
  /** the picked model into the cavity: its bounding box is the envelope the shells are built round */
  async function loadDevice() {
    const id = ++loadId;
    const src = sources()[srcIndex()];
    if (!src) return;
    saved.src = src;
    let obj: THREE.Object3D;
    if (src.kind === 'phone') obj = buildPhone(d.phones.find((p) => p.id === src.id)!, d.finish, 24).object;
    else {
      const s = await partSolid('', src.id).catch(() => undefined);
      if (id !== loadId) return;
      if (!s) {
        oops = S.notSolid;
        return d.paint();
      }
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(s.pos, 3)).setIndex(new THREE.BufferAttribute(s.idx, 1));
      g.computeVertexNormals();
      obj = new THREE.Mesh(g, deviceMat());
    }
    if (id !== loadId) return;
    obj.traverse((o) => o.layers.set(1));
    obj.updateMatrixWorld(true);
    devBox.setFromObject(obj);
    device.clear();
    device.add(obj);
    seatDevice();
    const size = devBox.getSize(new THREE.Vector3());
    env = [size.x, size.y, size.z].map((v) => Math.round(v * 100) / 100) as [number, number, number];
    rebuild();
    d.paint();
  }

  /** Import STL: welded, kept in IndexedDB under IMPORT like the playground's, then built round; the one before it is dropped */
  const file = Object.assign(document.createElement('input'), { type: 'file', accept: '.stl', hidden: true });
  document.body.append(file);
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f || !shown) return;
    const ref = `${IMPORT}rugged-${slug(f.name.replace(/\.stl$/i, ''))}-${Date.now().toString(36)}`;
    try {
      const g = mergeVertices(new THREE.BufferGeometry().setAttribute('position', new STLLoader().parse(await f.arrayBuffer()).getAttribute('position')));
      g.computeBoundingBox();
      const b = g.boundingBox!;
      if (!g.index || ![...b.min.toArray(), ...b.max.toArray()].every(isFinite)) throw new Error('empty');
      g.center();
      await keepImport(ref, { pos: Float32Array.from(g.getAttribute('position').array), idx: Uint32Array.from(g.index.array) });
      if (saved.stl) dropImport(saved.stl.id).catch(() => {});
      saved.stl = saved.src = { kind: 'stl', id: ref, name: f.name.replace(/\.stl$/i, '') };
      sel = 0;
      sfx.confirm();
      void loadDevice();
    } catch {
      dropImport(ref).catch(() => {});
      oops = S.notSolid;
      sfx.cancel();
    }
    d.paint();
  };

  const name = () => slug(sources()[srcIndex()]?.name ?? 'case');
  /** a menu action; false when there is nothing for it to act on */
  function act(a: Act) {
    if (a === 'import') return file.click(), true;
    if (a === 'insert' || !built) return false;
    const g = (a === 'base' ? base : lid).geometry.clone();
    // the lid prints top down, as rugged.py hands it out
    if (a === 'lid') g.rotateX(Math.PI).translate(0, 0, built.top);
    exportStl(g, `${name()}-rugged-${a}.stl`);
    return true;
  }

  const tooBig = () => !!built && (built.size[0] > BED[0] || built.size[1] > BED[1] || built.split > BED[2] || built.top - built.split > BED[2]);

  function press(k: Key) {
    oops = '';
    if (k === 'b') return d.leave();
    if (k === 'zl' || k === 'zr') return (zoom = clamp(zoom * (k === 'zr' ? 1.15 : 1 / 1.15), 0.4, 3)), sfx.tick();
    if (k === 'x') {
      open = !open;
      sfx.tick();
    } else if (k === 'a') {
      const a = actAt(sel);
      if (sel === 0) return move(1, 0);
      if (!a) return;
      if (!act(a)) return sfx.cancel();
      sfx.confirm();
    } else if (k === 'l' || k === 'r') {
      // L and R step the model from any row
      const was = sel;
      sel = 0;
      move(k === 'r' ? 1 : -1, 0);
      sel = was;
      return;
    } else return;
    d.paint();
  }

  function move(dx: number, dy: number) {
    oops = '';
    if (dy) {
      const n = clamp(sel + dy, 0, ROWS - 1);
      if (n === sel) return;
      sel = n;
    } else if (sel === 0) {
      const n = sources().length;
      if (n < 2) return sfx.cancel();
      saved.src = sources()[(srcIndex() + dx + n) % n];
      void loadDevice();
    } else if (sel <= KNOBS.length) {
      const k = KNOBS[sel - 1];
      // the tongue stops where rugged.worker.ts caps its rebate, over the base floor
      const max = k.key === 'TONGUE_H' && built ? Math.min(k.max, built.split - built.floor - N.LID_CLEAR) : k.max;
      const v = clamp(Math.round((value(k) + dx * k.step) * 100) / 100, k.min, max);
      if (v === value(k)) return sfx.cancel();
      saved.knobs[k.key] = v;
      rebuild();
    } else return sfx.cancel();
    sfx.tick();
    d.paint();
  }

  function drag(dx: number, dy: number, _x = 0, _y = 0, raise = false) {
    if (raise) return void (rise = clamp(rise - dy / innerHeight, -0.35, 0.35));
    aim.yaw += dx * 0.01;
    aim.tilt = clamp(aim.tilt + dy * 0.01, -0.2, 1.45);
  }

  function frame(dt: number, t: number) {
    now = t;
    if (!shown) return;
    const k = 1 - Math.exp(-8 * (still.matches ? FAST : 1) * dt);
    orbit.yaw += (aim.yaw - orbit.yaw) * k;
    orbit.tilt += (aim.tilt - orbit.tilt) * k;
    // landscape keeps the case left of the list, as the playground keeps its bed
    const pt = d.camera.aspect < 1;
    const h = 2 * DIST * Math.tan(THREE.MathUtils.degToRad(d.camera.fov / 2));
    pivot.position.copy(d.camera.position).add(new THREE.Vector3(pt ? 0 : -0.24 * h * d.camera.aspect, (pt ? 0.25 : 0.02) * h + rise * h, -DIST));
    pivot.rotation.set(orbit.tilt, orbit.yaw, 0);
    lift += ((open ? 1 : 0) - lift) * k;
    // the case fills about half the view's height whatever its size
    const across = built ? built.size[0] + lift * (built.size[0] + OPEN) : 150;
    const span = built ? Math.max(across, built.size[1], built.top) : 150;
    pivot.scale.setScalar(((pt ? 0.28 : 0.5) * h * zoom) / (span * MM));
    if (built) {
      // the lid turns over about its long side onto the bed beside the base, rising half its height on the way
      const step = built.size[0] + OPEN;
      lid.rotation.y = lift * Math.PI;
      lid.position.set(lift * step, 0, lift * built.top + Math.sin(lift * Math.PI) * built.top * 0.5);
      world.position.set((-lift * step * MM) / 2, (-built.top * MM) / 2, 0);
    }
    device.visible = lift > 0.02;
    const pop = popAt >= 0 ? clamp((t - popAt) / 0.25, 0, 1) : 1;
    base.scale.setScalar(1 + 0.03 * Math.sin(Math.PI * pop));
    lid.scale.copy(base.scale);
  }

  function rows(): [HTMLElement, boolean][] {
    const button = (s: string, on: boolean, click: () => void, cls = '') => {
      const b = d.ink('button', s, [on ? 'on' : '', cls].filter(Boolean).join(' '));
      b.onclick = click;
      return b;
    };
    // a tap picks a row, a tap on the picked row is A
    const pick = (i: number) => () => (i === sel ? press('a') : (sfx.tick(), (sel = i), d.paint()));
    const row = (i: number, label: string, val?: string, off = false): [HTMLElement, boolean] => {
      const on = i === sel;
      const l = document.createElement('li');
      if (off) l.className = 'off';
      const step = (dx: number) => () => ((sel = i), move(dx, 0));
      l.append(button(label, on, pick(i), 'name'));
      if (val !== undefined) l.append(button('‹', on, step(-1), 'step'), button(val, on, pick(i), 'value'), button('›', on, step(1), 'step'));
      return [l, on];
    };
    const mm = (k: Knob) => (value(k) <= 0 ? S.off : `${+value(k).toFixed(2)} mm`);
    return [
      row(0, S.model, sources()[srcIndex()]?.name ?? ''),
      ...KNOBS.map((k, i) => row(i + 1, k.name, mm(k))),
      // the mechanism knobs, shown and reachable, not yet built
      ...STUBS.map((s, i) => row(1 + KNOBS.length + i, s, S.notYet, true)),
      ...ACTS.map((a, i) => row(1 + KNOBS.length + STUBS.length + i, actName[a], undefined, a === 'insert' || (a !== 'import' && !built))),
    ];
  }

  // every key has a button in the bar
  function bar(): [Key | Dir, string, string?][] {
    const a = actAt(sel);
    const adjusts = sel <= KNOBS.length;
    return [
      ...(adjusts ? [['left', ''], ['right', S.adjust]] as [Dir, string][] : []),
      ...(a ? [['a', a === 'import' ? S.open : S.export] as [Key, string]] : []),
      ['b', S.back],
      ['x', open ? S.close : S.open],
      ['l', ''], ['r', S.model],
      ['zl', ''], ['zr', S.zoom],
    ];
  }

  return {
    enter() {
      shown = pivot.visible = true;
      void loadDevice();
    },
    exit() {
      shown = pivot.visible = false;
    },
    get shown() {
      return shown;
    },
    title: (): [string, string] => [S.rugged, oops || (running || next ? S.loading : tooBig() ? S.tooBig : (env ? env.map((v) => +v.toFixed(1)).join(' × ') + ' mm' : ''))],
    press,
    release() {},
    move,
    type: () => false,
    drag,
    tap() {},
    lift: () => false,
    carryTo: () => false,
    drop() {},
    zoomBy: (f: number) => (zoom = clamp(zoom * f, 0.4, 3)),
    stickSwap() {},
    get stickRises() {
      return false;
    },
    wheel: (dy: number) => (zoom = clamp(zoom * Math.exp(-dy * 0.001), 0.4, 3)),
    frame,
    rows,
    bar,
  };
}
