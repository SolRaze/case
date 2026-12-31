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
import { openFile } from './pad';
import type { Dir, Key, playground } from './play';
import type { Built, Job, Mech, Mesh, Shell } from './rugged.worker';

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
const N: Shell = numbers;
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const FAST = 3; // reduced motion: eases this much quicker
const MM = 0.01; // main.ts's scene unit is 100 mm
const DIST = 7; // the case's distance from the camera
const BED = [235, 235, 200]; // mm, solder's build volume: a shell bigger than it says so in the title
const OPEN = 20; // mm between the base and the open lid laid beside it
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'case';

type Size = 'CLEAR' | 'WALL' | 'BUMPER' | 'RIB_PITCH' | 'TONGUE_H';
/** a knob in the bar: its rugged.json name, its step, its range; min 0 reads Off */
type Knob = { key: Size; name: string; step: number; min: number; max: number };
/** a mechanism in the bar: 0 is off; needs is the one it cannot stand without, switched on with it */
type Part = { key: keyof Mech; name: string; max: number; needs?: keyof Mech };
const KNOBS: Knob[] = [
  { key: 'CLEAR', name: S.clearance, step: 0.1, min: 0.2, max: 8 },
  // a tongue needs the base wall outside its rebate: TONGUE, LID_CLEAR and MIN_WALL; whole lines, as rugged.py sizes walls
  { key: 'WALL', name: S.wall, step: N.LINE, min: N.TONGUE + N.LID_CLEAR + N.MIN_WALL, max: 10 },
  { key: 'BUMPER', name: S.bumpers, step: 1, min: 0, max: 14 },
  { key: 'RIB_PITCH', name: S.ribs, step: 4, min: 0, max: 60 },
  { key: 'TONGUE_H', name: S.tongue, step: 2 * N.LAYER, min: 0, max: 12 },
];
// as rugged.py's asserts: the latches hold the lid on, a vent only matters on a sealed case, the insert sits on the vent boss
const PARTS: Part[] = [
  { key: 'SEAL', name: S.seal, max: 2, needs: 'LATCH' },
  { key: 'HINGE', name: S.hinge, max: 1, needs: 'LATCH' },
  { key: 'LATCH', name: S.latch, max: 4 },
  { key: 'VENT', name: S.vent, max: 1, needs: 'SEAL' },
  { key: 'LOCK', name: S.padlock, max: 1, needs: 'LATCH' },
  { key: 'INSERT', name: S.insert, max: 1, needs: 'VENT' },
];
const partOf = (key: keyof Mech) => PARTS.find((m) => m.key === key)!;
type Act = 'import' | 'base' | 'lid' | 'insert' | 'latch' | 'gasket';
const ACTS: Act[] = ['import', 'base', 'lid', 'insert', 'latch', 'gasket'];
const actName: Record<Act, string> = { import: S.importStl, base: S.exportBase, lid: S.exportLid, insert: S.exportInsert, latch: S.exportLatch, gasket: S.exportGasket };

type Src = { kind: 'phone' | 'my' | 'stl'; id: string; name: string };
type Saved = { src?: Src; stl?: Src; knobs: Partial<Record<Size | keyof Mech, number>> };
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

export function rugged(d: Deps): Omit<ReturnType<typeof playground>, 'engrave'> {
  const saved = loadSaved();
  const save = () => localStorage.setItem(KEY, JSON.stringify(saved));
  /** the most of a mechanism the model has room for, read off the model alone so no knob changes it */
  const room = (m: Part) => {
    if (!env) return m.max;
    if (m.key === 'LATCH') {
      // latches spread between the bumpers, each with its two bosses
      const zone = N.latch.width / 2 + N.latch.axial_gap + N.latch.boss;
      return clamp(Math.floor((Math.max(env[0], env[1]) / 2 - N.BUMPER_SPAN - zone) / (zone + 1)) + 1, 0, m.max);
    }
    if (m.key === 'VENT') return Math.min(env[0], env[1]) / 2 >= N.vent.disc / 2 + N.vent.disc_clear + N.MIN_WALL ? 1 : 0;
    return m.max;
  };
  const has = (key: keyof Mech): number => {
    const m = partOf(key);
    return m.needs && !has(m.needs) ? 0 : clamp(saved.knobs[key] ?? 0, 0, room(m));
  };
  /** a knob's least: the insert takes its wall and both fits out of the clearance, the seal its groove and two lines out of the wall */
  const least = (k: Knob) =>
    k.key === 'CLEAR' && has('INSERT') ? N.insert.wall + N.insert.clear + N.insert.pocket
    : k.key === 'WALL' && has('SEAL') ? k.min + N.seal.width + N.MIN_WALL
    : k.min;
  const value = (k: Knob) => Math.max(saved.knobs[k.key] ?? N[k.key], least(k));
  /** the models to build round: every phone, the saved playground parts, the last dropped stl */
  const sources = (): Src[] => [
    ...d.phones.map((p): Src => ({ kind: 'phone', id: p.id, name: label(p.id) })),
    ...Object.entries(loadMy()).map(([id, m]): Src => ({ kind: 'my', id, name: m.name })),
    ...(saved.stl ? [saved.stl] : []),
  ];
  const srcIndex = () => Math.max(0, sources().findIndex((s) => s.kind === saved.src?.kind && s.id === saved.src?.id));

  let sel = 0; // the rows: the model, the knobs, the mechanisms, the actions
  const ROWS = 1 + KNOBS.length + PARTS.length + ACTS.length;
  const actAt = (i: number) => ACTS[i - 1 - KNOBS.length - PARTS.length];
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
  // loose parts ride on the base; each latch is the one latch mesh on its own pivot
  const insert = new THREE.Mesh(new THREE.BufferGeometry(), shellMat);
  const gasket = new THREE.Mesh(new THREE.BufferGeometry(), shellMat);
  const latches = new THREE.Group();
  let latchGeo = new THREE.BufferGeometry();
  base.add(insert, gasket, latches);
  pivot.traverse((o) => o.layers.set(1));
  pivot.visible = false;
  d.scene.add(pivot);

  const geometry = ({ pos, idx }: Mesh) =>
    toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setIndex(new THREE.BufferAttribute(idx, 1)), Math.PI / 6);

  // one build at a time; a newer one waits in next and replaces any waiting before it
  const worker = new Worker(new URL('./rugged.worker.ts', import.meta.url), { type: 'module' });
  let running = false;
  let next: Job | null = null;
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
      for (const [m, g] of [[insert, built.insert], [gasket, built.gasket]] as const) m.geometry.dispose(), (m.geometry = g ? geometry(g) : new THREE.BufferGeometry());
      insert.position.z = built.floor;
      gasket.position.z = built.split - N.seal.depth;
      latchGeo.dispose();
      latchGeo = built.latch ? geometry(built.latch) : new THREE.BufferGeometry();
      latches.clear();
      for (const at of built.latches) {
        const pivotAt = new THREE.Group().add(new THREE.Mesh(latchGeo, shellMat));
        pivotAt.applyMatrix4(new THREE.Matrix4().fromArray(at));
        latches.add(pivotAt);
      }
      latches.traverse((o) => o.layers.set(1));
      seatDevice();
      popAt = now;
    }
    pump();
    d.paint();
  };
  const shell = (): Job['p'] => ({
    ...N,
    ...(Object.fromEntries(KNOBS.map((k) => [k.key, value(k)])) as Record<Size, number>),
    ...(Object.fromEntries(PARTS.map((m) => [m.key, has(m.key)])) as Mech),
  });
  function rebuild() {
    save();
    if (!env) return;
    next = { env, p: shell() };
    pump();
  }

  /** the model's box in its own frame, read as it loads */
  const devBox = new THREE.Box3();
  /** the model on the base floor or the insert's, centred in the cavity */
  function seatDevice() {
    if (!built || devBox.isEmpty()) return;
    const c = devBox.getCenter(new THREE.Vector3());
    device.position.set(-c.x, -c.y, built.seat - devBox.min.z);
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
  const ready = (a: Act) => a === 'import' || !!built?.[a];
  /** a menu action; false when there is nothing for it to act on */
  function act(a: Act) {
    if (a === 'import') return openFile(file) || (oops = S.needTap), true;
    if (!built || !ready(a)) return false;
    const g = (a === 'latch' ? latchGeo : { base, lid, insert, gasket }[a].geometry).clone();
    // the lid prints top down, as rugged.py hands it out
    if (a === 'lid') g.rotateX(Math.PI).translate(0, 0, built.top);
    // the latch prints on its side, as its mesh stands
    if (a === 'latch') g.computeBoundingBox(), g.translate(0, 0, -g.boundingBox!.min.z);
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

  /** a mechanism stepped; switching one on switches on what it needs, switching one off takes what needs it along */
  function stepPart(m: Part, dx: number) {
    const was = { ...saved.knobs };
    const v = clamp(has(m.key) + dx, 0, m.max);
    if (v === has(m.key)) return false;
    saved.knobs[m.key] = v;
    if (v) for (let n = m.needs; n; n = partOf(n).needs) has(n) || (saved.knobs[n] = n === 'LATCH' ? 2 : 1);
    else for (const n of PARTS) for (let up = n.needs; up; up = partOf(up).needs) if (up === m.key) delete saved.knobs[n.key];
    if (has(m.key) === v) return true;
    saved.knobs = was;
    oops = S.tooSmall;
    d.paint();
    return false;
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
      // the tongue steps from where rugged.worker.ts stopped it
      const max = k.key === 'TONGUE_H' && built ? Math.min(k.max, built.tongueMax) : k.max;
      const v = clamp(Math.round((Math.min(value(k), max) + dx * k.step) * 100) / 100, least(k), max);
      if (v === value(k)) return sfx.cancel();
      saved.knobs[k.key] = v;
      rebuild();
    } else if (sel <= KNOBS.length + PARTS.length) {
      if (!stepPart(PARTS[sel - 1 - KNOBS.length], dx)) return sfx.cancel();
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
    // the case fills about half the view's height whatever its size, less where the window is too narrow for it
    const step = built ? built.reach[0] + built.reach[1] + OPEN : 0;
    const across = built ? built.size[0] + lift * step : 150;
    const span = built ? Math.max(across, built.size[1], built.top) : 150;
    const narrow = Math.min(1, d.camera.aspect / (pt ? 0.45 : 1.45));
    pivot.scale.setScalar(((pt ? 0.28 : 0.5) * h * narrow * zoom) / (span * MM));
    if (built) {
      // the lid turns over about its long side onto the bed beside the base, rising half its height on the way
      lid.rotation.y = lift * Math.PI;
      lid.position.set(lift * step, 0, lift * built.top + Math.sin(lift * Math.PI) * built.top * 0.5);
      world.position.set((-lift * step * MM) / 2, (-built.top * MM) / 2, 0);
    }
    device.visible = insert.visible = gasket.visible = lift > 0.02;
    for (const l of latches.children) l.children[0].rotation.z = (-lift * Math.PI) / 2;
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
    const mm = (k: Knob) => {
      const v = k.key === 'TONGUE_H' && built ? Math.min(value(k), built.tongueMax) : value(k);
      return v <= 0 ? S.off : `${+v.toFixed(2)} mm`;
    };
    const state = ({ key }: Part) => {
      const v = has(key);
      if (!v) return S.off;
      return key === 'SEAL' ? [S.cord, 'TPU'][v - 1] : key === 'LATCH' ? (has('HINGE') ? `${v}` : `${v} ${S.perSide}`) : S.on;
    };
    return [
      row(0, S.model, sources()[srcIndex()]?.name ?? ''),
      ...KNOBS.map((k, i) => row(i + 1, k.name, mm(k))),
      ...PARTS.map((m, i) => row(1 + KNOBS.length + i, m.name, state(m))),
      ...ACTS.map((a, i) => row(1 + KNOBS.length + PARTS.length + i, a === 'import' && oops === S.needTap ? oops : actName[a], undefined, !ready(a))),
    ];
  }

  // every key has a button in the bar
  function bar(): [Key | Dir, string, string?][] {
    const a = actAt(sel);
    const adjusts = sel <= KNOBS.length + PARTS.length;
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
