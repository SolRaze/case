import * as THREE from 'three';
import '@fontsource/arimo/latin-700.css';
import theme, { look as themeLook, looks, still, toggleStill } from './theme';
import specs from '../phones.json';
import { buildLocked, buildPhone, edges, lockedEdge, framed, label, look, lookT, sheetLook, type PhoneSpec } from './phone';
import { buildJacket, buildLogo, buildPlay, buildReal, buildRugged, buildSolder, realIcons } from './logo';
import { arranger, kept } from './arrange';
import { buildFrames, leaned, room, shade, TALL, turned, unleaned, WIDE, type Plan } from './stage';
import { fromHour, lit } from './sky';
import { READY, order, styleName, year } from './catalog';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { built, dropImport, exportStl, FEATURED, IMPORT, isSet, keepImport, load, loadMy, loadTemplates, MY, partSolid, placing, saveTemplates, seat, seedFeatured, SINK, solid, type Template } from './cases';
import { combine, opsKey, partList, type Move, type Moves, type Op, type Part } from './parts';
import { inkLayer } from './ink';
import { arrow, glyph, shoulder } from './glyph';
import { STICK, buttons, hat } from './pad';
import * as sfx from './sound';
import { picker, screenRect } from './pick';
import { playground, type Dir } from './play';
import { rugged } from './rugged';

const S = theme.strings;
const C = theme.colors;
const css = document.documentElement.style;
css.setProperty('--font', theme.font);
for (const [k, v] of Object.entries(C)) if (typeof v === 'string') css.setProperty(`--${k}`, v);
C.field.forEach((v, i) => css.setProperty(`--field${i}`, v));
C.detail.forEach((v, i) => css.setProperty(`--detail${i}`, v));

const $ = (id: string) => document.getElementById(id)!;
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const clock = () => performance.now() / 1000;
/** the page the url asked for on load, read before the first paint rewrites it */
const start = decodeURIComponent(location.hash.slice(1));
// the entry the page loaded on; a popstate to an entry with no state is a url typed or followed while open
history.replaceState({ landing: true }, '');
/** reduced motion, theme.ts: no idle spin, sway, overshoot, flip or tilt; poses ease FAST times quicker, a swipe still turns the phone */
const FAST = 3;
const ease = (k: number, dt: number) => 1 - Math.exp(-k * (still.matches ? FAST : 1) * dt);
const idle = () => (still.matches ? 0 : theme.spin);
const phones = order(specs as unknown as PhoneSpec[]);
const spec = (id: string) => phones.find((p) => p.id === id)!;
/** the open phone; the front page always has theme.card */
let card = spec(theme.card);

// scene: 1 unit = 100 mm
const MM = 0.01;
const COLS = 3;
const CELL = { w: 1.2, h: 1.6 }; // under TILT a row's lower third tucks behind the next row, so three rows clear the footer
const FOV = 40;
const T = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const TILT = 0.3; // the grid's plane leans back by this: lower rows sit nearer the camera and read bigger
const REST = { x: 0.2, y: 0 }; // grid pose: upright and square, top leaning toward the camera
const D = 4.2; // distance from the camera of the front page's icons and the open phone
const EDIT = 3; // edit's phone sits this many D away, scaled to match
const FLIP = THREE.MathUtils.degToRad(95);
const LOGO_H = 100; // mm

// two renderers over one scene: layer 0 at the console's line count, layer 1 (the open case) at full resolution
const low = new THREE.WebGLRenderer({ canvas: $('view') as HTMLCanvasElement, alpha: true });
const hi = new THREE.WebGLRenderer({ canvas: $('hi') as HTMLCanvasElement, alpha: true, antialias: true });
hi.localClippingEnabled = true; // edit's ghost is cut to the case's outline, as the solve cuts the part
const ink = inkLayer($('ink') as HTMLCanvasElement, $('ui'), C.pick);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
// key and rim ride with the camera, aimed at the icons' distance; away from a sky theme neither may sit near the view axis,
// or a straight-on black back mirrors it and reads grey
const key = new THREE.DirectionalLight(0xffffff, 2.2);
// key comes from the field's bright corner: style.css runs the field at 115deg, so its light is at 295deg, 25 degrees above level
const LIT = THREE.MathUtils.degToRad(115 + 180);
key.position.set(5 * Math.sin(LIT), 5 * Math.cos(LIT), -1);
const rim = new THREE.DirectionalLight(0xffffff, 1.2);
rim.position.set(3, -1, -7);
const sky = new THREE.HemisphereLight(0xffffff, 0x404040, 1.6);
for (const l of [key, rim, sky]) l.layers.enableAll();
for (const l of [key, rim]) {
  l.target.position.set(0, 0, -D);
  camera.add(l.target);
}
camera.add(key, rim);
scene.add(camera, sky);

// a sky theme lights by the hour, local time or ?t=<hour>, and on a phone its tilt swings the light up to 20 degrees
// as if the light stayed in the room; reduced motion keeps the tilt out
/** a sky theme's models in satin, so the moving light shows on their faces, not only their edges */
const finish = theme.sky ? { ...theme.finish, satin: 0.6 } : theme.finish;
let glowNight = 1; // the selection glow's scale: dimmed by night, or it outshines the field
let pin: number | null = null; // the playground's Light pins the hour; null follows the clock
let relight = () => {};
if (theme.sky) {
  const at = Number(new URLSearchParams(location.search).get('t') ?? NaN);
  // the key at 3x: on the near-black finish it is the only light that shows which side the sun or moon is on
  const KEY = key.intensity * 3, SKY = sky.intensity, RIM = rim.intensity, R = rim.position.clone();
  let tilt = 0;
  relight = () => {
    const d = new Date();
    const l = fromHour(pin ?? (Number.isNaN(at) ? d.getHours() + d.getMinutes() / 60 : at));
    l.angle += tilt;
    const s = lit(l, C.field);
    $('bg').style.background = s.background;
    // placed as the static key, only turned by the hour: near the view axis a straight-on black back mirrors it and reads grey
    key.position.set(5 * s.key[0], 5 * s.key[1], -1);
    key.color.setHSL(...s.tint);
    key.intensity = KEY * s.keyScale;
    // the rim swings with the light by its turn from the 115deg field as written, so 9:00 keeps the glints where they were
    const turn = THREE.MathUtils.degToRad(l.angle - 115);
    rim.position.set(R.x * Math.cos(turn) + R.y * Math.sin(turn), R.y * Math.cos(turn) - R.x * Math.sin(turn), R.z);
    rim.color.setHSL(...s.tint);
    rim.intensity = RIM * s.keyScale;
    sky.intensity = SKY * s.skyScale;
    // by night: locked phones' wireframe and the button discs' rims lift off the field, the glow drops
    lockedEdge(l.dark ? '#4a505c' : '#000000');
    ink.ring = l.dark ? '#ffffff38' : '';
    glowNight = l.dark ? 0.45 : 1;
  };
  relight();
  setInterval(relight, 60_000);
  const onTilt = (e: DeviceOrientationEvent) => {
    if (still.matches || e.gamma === null || e.beta === null) return;
    // left-right tilt whichever way the screen is turned
    const turn = screen.orientation?.angle ?? 0;
    const side = turn === 90 ? e.beta : turn === 270 || turn === -90 ? -e.beta : turn === 180 ? -e.gamma : e.gamma;
    tilt += ((clamp(side, -45, 45) / 45) * 20 - tilt) * 0.15;
    relight();
  };
  addEventListener('deviceorientation', onTilt);
  // iOS gives no tilt until asked from a touchend (pointerup is no gesture there); called on the class or it throws.
  // the listener stays until iOS answers, so a call it refuses is asked again on the next tap
  const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  if (DOE.requestPermission && !still.matches) {
    const ask = () => DOE.requestPermission!().then(() => removeEventListener('touchend', ask), () => {});
    addEventListener('touchend', ask);
  }
}

/** a hot white core whose light bleeds past the icon's edges: the selection glows */
function glowSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, C.glow);
  r.addColorStop(0.08, C.glow);
  r.addColorStop(0.18, C.glow + 'aa');
  r.addColorStop(0.36, C.glow + '33');
  r.addColorStop(0.65, C.glow + '0c');
  r.addColorStop(1, C.glow + '00');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(c),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }),
  );
  s.renderOrder = 1;
  return s;
}
const glow = glowSprite();
const dot = glowSprite();
scene.add(glow, dot);

type Item = {
  holder: THREE.Group;
  materials: THREE.Material[];
  h: number; // height at scale 1
  pos: THREE.Vector3;
  scale: number;
  opacity: number;
  spin: number;
  tilt: number;
  born: number; // when it pops in on a page
  ready: boolean;
};
function item(object: THREE.Object3D, materials: THREE.Material[], h: number): Item {
  const holder = new THREE.Group();
  object.scale.setScalar(MM);
  holder.add(object);
  holder.visible = false;
  materials = [...materials, sheetLook(object)];
  scene.add(holder);
  return { holder, materials, h: h * MM, pos: new THREE.Vector3(), scale: 1, opacity: 0, spin: REST.y, tilt: REST.x, born: 0, ready: true };
}

// the models page: one finish for every phone, a black silhouette where no case is finished yet
// a theme with a sheet draws every model's creases
look(theme.sheet ? 1 : 0, theme.sheet);
const bodies = phones.map((p) => (READY.has(p.id) ? buildPhone(p, finish, 8) : buildLocked(p, 8)));
const models = bodies.map((b, i) => item(b.object, b.materials, phones[i].L));
let fit = models[phones.indexOf(card)]; // the open phone's model

// the open phone's case: full resolution and see-through, over a depth-only copy of the phone so the phone hides what is behind it
const caseMat = new THREE.MeshStandardMaterial({
  color: theme.case.color, roughness: 0.3, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
});
const caseMesh = new THREE.Mesh(new THREE.BufferGeometry(), caseMat);
const caseLine = sheetLook(caseMesh);
const centre = new THREE.Vector3();
// edit's move: the part where it will go, drawn over the case, and the grid it snaps to
// the ghost is lit and drawn once per pixel: its depth-only copy goes first, so its own far faces do not stack into blotches
// and the phone hides what sinks into it; the case writes no depth, so the ghost shows through the case
const ghostCut: THREE.Plane[] = [];
const ghost = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshStandardMaterial({ color: C.pick, emissive: C.pick, emissiveIntensity: 0.35, roughness: 0.6, transparent: true, opacity: 0.6, depthWrite: false, clippingPlanes: ghostCut }),
);
ghost.matrixAutoUpdate = false;
const ghostDepth = new THREE.Mesh(ghost.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, clippingPlanes: ghostCut }));
ghostDepth.layers.set(1);
ghost.add(ghostDepth);
const setGhost = (g: THREE.BufferGeometry) => (ghost.geometry = ghostDepth.geometry = g);
const snapGrid = new THREE.LineSegments(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: C.pick, transparent: true, opacity: 0.22, depthTest: false, depthWrite: false }),
);
// pushed back a hair: the case's inner skin lies on the phone and would otherwise z-fight it
const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 });
caseMesh.layers.set(1);
for (const o of [ghost, snapGrid]) {
  o.layers.set(1);
  o.visible = false;
  o.renderOrder = 2;
}
let mask: THREE.Mesh[] = [];
/** hangs the case, the ghost and the grid on the open phone, over its depth-only copy */
function mount() {
  centre.set(card.W / 2, -card.L / 2, -card.T / 2);
  for (const m of mask) m.removeFromParent();
  const g = bodies[phones.indexOf(card)].frame;
  mask = ([...g.children] as THREE.Mesh[])
    .filter((m) => m !== caseMesh && m !== ghost && (m as THREE.Object3D) !== snapGrid)
    .map((m) => {
      const d = new THREE.Mesh(m.geometry, depthOnly);
      d.layers.set(1);
      return d;
    });
  g.add(...mask, caseMesh, ghost, snapGrid);
}
mount();

// the front page: a phone opens its cases page, the apple opens the models, the bed opens the playground, the hard case opens the rugged builder, the PAGES icons leave for a page of their own
/** the projects: pages built apart and put beside this one, draw/pin/deploy*.sh */
const PAGES: Record<string, string> = { solder: 'solder/', ak: 'ak/', violin: 'violin/', shirt: 'apparel/', flux: 'https://flux.knave/' };
const isGlyph = (icon: string) => icon === 'logo' || icon === 'play' || icon === 'rugged' || icon in PAGES;
const real = await realIcons();
/** each thing on the front page at its real size, mm, and the printer's box, which opens */
const box = buildSolder(finish, 16, real.solder);
const thing = (icon: string, seg: number) =>
  icon === 'logo' ? buildLogo(190, 20, finish, seg)
  : icon === 'play' ? buildPlay(330, finish, seg)
  : icon === 'rugged' ? buildRugged(330, finish, 16)
  : icon === 'solder' ? box
  : icon === 'flux' ? buildReal(finish, 16, real.flux, '#5c5f64')
  : icon === 'ak' || icon === 'violin' ? buildReal(finish, 16, real[icon])
  : icon === 'shirt' ? buildJacket(finish, 16, real.jacket)
  : buildPhone(spec(icon), finish, seg);
const DOT = 330; // mm: the pick's glow is one size, whatever it sits on
const front = theme.front.map((f) => {
  const { object, materials } = thing(f.icon, f.seg);
  return item(object, materials, DOT);
});
/** each one's size, mm, as built: lying down */
const bulk = front.map((it) => new THREE.Box3().setFromObject(it.holder.children[0]).getSize(new THREE.Vector3()).divideScalar(MM));
// the things' own shade on the floor, for the wide window and the tall one
const edge = new THREE.LineBasicMaterial({ color: '#8b8f96', transparent: true });
const top = new THREE.MeshBasicMaterial({ color: '#8b8f96', transparent: true, depthWrite: false, side: THREE.DoubleSide });
const named = (i: number) => (isGlyph(theme.front[i].icon) ? theme.front[i].icon : 'phone');
type Set = Plan & { g: THREE.Group; under: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] };
/** a plan's outlines and shades, built again after each change to it */
function setStage(p: Set) {
  p.g.traverse((o) => (o instanceof THREE.Mesh || o instanceof THREE.Line) && o.geometry.dispose());
  p.under.forEach((m) => m.material.dispose());
  p.g.clear();
  p.g.rotation.x = THREE.MathUtils.degToRad(p.lean);
  p.g.add(buildFrames(p, edge, top));
  p.under = front.map((_, i) => {
    const spot = p.spots[named(i)], k = spot.k ?? 1, on = room(spot, bulk[i]);
    const m = shade(on.x * k, on.y * k);
    m.position.set(spot.at[0], spot.at[1], spot.at[2] + 2);
    m.rotation.z = THREE.MathUtils.degToRad(spot.yaw ?? 0);
    if (!spot.hung) p.g.add(m);
    return m;
  });
}
const plans = [kept('wide', WIDE), kept('tall', TALL)].map((plan) => {
  const p: Set = { ...plan, g: new THREE.Group(), under: [] };
  p.g.visible = false;
  scene.add(p.g);
  setStage(p);
  return p;
});
/** the lamp over the floor: full by night, when the sky leaves the things black on black */
const lamp = new THREE.PointLight('#dfe8ff', 0, 0, 1.4);
scene.add(lamp);
let shown0 = 0; // the shades' and the lamp's own fade
const ROLL = 1.1; // s from the press to the way in while the printer's door slides open

// the built styles and part sets; the parts of each set, read once; the starts edit offers in its first row
let styles: string[] = [];
const setParts = new Map<string, Part[]>();
type Look = Pick<Template, 'phone' | 'style' | 'ops' | 'moves' | 'cut'>;
const copyLook = (l: Look): Look => ({ phone: l.phone, style: l.style, ops: l.ops && { ...l.ops }, moves: l.moves && { ...l.moves } });
let starts: { name: string; look: Look }[] = [];
/** finished designs kept out of the start row: A on it steps through them */
let creations: typeof starts = [];
let store = loadTemplates();

/** solved cases by style and ops, shared by the ring, the phone, edit and print; oldest dropped past GEOS */
const geos = new Map<string, Promise<THREE.BufferGeometry>>();
const GEOS = 24;
/** the playground's saved parts as parts that start off; edit's Add part lists them under My parts */
const myList = (): Part[] => Object.keys(loadMy()).map((name) => ({ name, op: 'off' }));
/** the version of each saved part a look has on; one deleted since is left out, and the solve skips it */
function myVers(t: Look) {
  const my = loadMy();
  return Object.fromEntries(Object.keys(t.ops ?? {}).flatMap((n) => (my[n] && t.ops![n] !== 'off' ? [[n, my[n].version]] : [])));
}
const keyOf = (t: Look) =>
  t.cut ? t.cut : isSet(t.style) ? `${t.style}|${opsKey(t.ops, [...(setParts.get(t.style) ?? []), ...myList()], t.moves)}|${JSON.stringify(myVers(t))}` : t.style;
const sameLook = (a: Look, b: Look) => a.style === b.style && keyOf(a) === keyOf(b);
/** an engraved case, kept whole in case.imports */
async function cutCase(ref: string) {
  const s = await partSolid('', ref);
  if (!s) throw new Error('missing');
  return toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(s.pos, 3)).setIndex(new THREE.BufferAttribute(s.idx, 1)), Math.PI / 6);
}
/** a design's case; lane 'edit' replaces the queued solve it overtakes, which then rejects and leaves the cache */
function caseOf(t: Look, lane?: string) {
  const k = `${t.phone}/${keyOf(t)}`;
  if (!geos.has(k)) {
    const p = t.cut ? cutCase(t.cut) : isSet(t.style) ? combine(t.phone, t.style, t.ops ?? {}, t.moves ?? {}, lane, myVers(t)) : load(t.phone, t.style);
    p.catch(() => geos.delete(k));
    geos.set(k, p);
    if (geos.size > GEOS) geos.delete(geos.keys().next().value!);
  }
  return geos.get(k)!;
}
let solving = 0; // 1 while the phone's solve is in flight
let asked = 0; // counts wear's calls and never rewinds: only the latest may land
/** puts a design's case on the open phone */
function wear(t?: Look) {
  if (!t) return;
  const n = ++asked;
  solving = 1;
  caseOf(t, 'edit').then(
    (g) => {
      if (n !== asked) return;
      solving = 0;
      caseMesh.geometry = g;
      edges(caseMesh);
      paint();
    },
    () => {
      if (n !== asked) return;
      solving = 0;
      sfx.cancel();
      paint();
    },
  );
}

/** one ring item per saved design, made the first time the ring asks; a solve another lane overtook is asked again */
const items = new Map<Template, Item>();
function itemOf(t: Template) {
  let it = items.get(t);
  if (it) return it;
  const m = new THREE.MeshStandardMaterial({ color: theme.case.grid, roughness: 0.6, transparent: true });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
  it = item(framed(card, mesh), [m], card.L);
  it.ready = false;
  const fill = (): Promise<void> =>
    caseOf(t).then((g) => {
      mesh.geometry = g;
      edges(mesh);
      it!.ready = true;
    }, fill);
  fill();
  items.set(t, it);
  return it;
}
function dropItem(t: Template) {
  const it = items.get(t);
  if (!it) return;
  scene.remove(it.holder);
  it.materials.forEach((m) => m.dispose());
  items.delete(t);
}

/** the case a bare phone shows on its page and exports: its plain one */
const stock = () => starts.find((s) => !isSet(s.look.style))?.look;
/** puts the phone's own design on it, its plain case when it has none */
const dress = () => wear(store.list[store.worn] ?? stock());
/** design i goes on the open phone; each phone keeps its own */
function putOn(i: number) {
  store.list.forEach((t, j) => {
    if (t.phone !== card.id) return;
    if (i === j) t.on = true;
    else delete t.on;
  });
  store.worn = i;
}

type Range = { styles: string[]; starts: typeof starts; creations: typeof creations };
/** what each phone opened so far has built, so going back to one does not wait */
const ranges = new Map<string, Range>();
async function rangeOf(id: string): Promise<Range> {
  const list = await built(id);
  for (const s of list.filter(isSet)) setParts.set(s, (await partList(id, s)).list);
  // a part set starts bare, its shell with every part off; a style as built. A set with its parts.json ops is a creation
  const sets = list.filter(isSet);
  return {
    styles: list,
    starts: [
      ...sets.map((s) => ({
        name: sets.length > 1 ? `${S.base} ${styleName(s)}` : S.base,
        look: { phone: id, style: s, ops: Object.fromEntries(setParts.get(s)!.filter((p) => p.op !== 'base').map((p): [string, Op] => [p.name, 'off'])) },
      })),
      ...list.filter((s) => !isSet(s)).map((s) => ({ name: styleName(s), look: { phone: id, style: s } })),
    ],
    creations: sets.map((s) => ({ name: styleName(s), look: { phone: id, style: s } })),
  };
}
function stockUp(r: Range) {
  ({ styles, starts, creations } = r);
  store.worn = store.list.findIndex((t) => t.on && t.phone === card.id && styles.includes(t.style));
  // a page's rows work on the design worn; a link's place on the ring stays
  if (view === 'detail') ring = Math.max(edited().indexOf(store.list[store.worn]), 0);
  dress();
}
/** the open phone becomes p: its designs, its styles and the case on it; resolves once they are in */
async function openPhone(p: PhoneSpec) {
  if (p !== card) {
    asked++; // a solve for the last phone must not land on this one
    solving = 0;
    card = p;
    fit = models[phones.indexOf(p)];
    caseMesh.geometry = new THREE.BufferGeometry();
    mount();
    stockUp({ styles: [], starts: [], creations: [] });
  }
  if (!ranges.has(p.id)) {
    const r = await rangeOf(p.id);
    // nothing built means the index did not load: the next visit asks again
    if (r.styles.length) ranges.set(p.id, r);
    else return;
  } else if (styles.length) return;
  if (card !== p) return;
  stockUp(ranges.get(p.id)!);
  paint();
}

type View = 'boot' | 'models' | 'cases' | 'detail' | 'edit' | 'info' | 'play' | 'rugged';
/** the playground and the rugged builder: canvas tools that take the keys, the pointer and the bar through play */
const inTool = () => view === 'play' || view === 'rugged';
let view: View = 'boot';
let from: 'boot' | 'detail' = 'boot'; // where B on the cases page goes
let msel = 0; // models grid
let fsel = 0; // front page, an index into fronts()
let entered = 0; // the theme.front icon the open page came from
let ring = 0; // cases page: the picked design, counted across ring pages
let turn = 0; // the ring's eased rotation, in slots
// the command list: 0 shut, 1 Edit Copy Print Delete, 2 Export Order, 3 are you sure, 4 printing
let menu = 0;
let cmd = 0;
let yes = false;
let opener = 0; // the row that opened the command list's second level, where B puts the cursor back
let draft: Look | null = null; // edit: the case being made; nothing is saved until A
let editing = -1; // edit: the design A saves over, -1 a new one
let psel = 0; // edit: 0 the start row, then the parts added, all in one row, then undo and save
let osel = -1; // edit: the picked row of X's list, -1 while it is shut
let adding = false; // edit: Y opened the list of parts not yet added
let asel = 0; // edit: the picked row of that list
let agroup: string | null = null; // edit: the group of parts that list shows; null while it lists the groups
let past: Look[] = []; // edit: the draft before each change, newest last; Undo takes one back
let origin: Look | null = null; // edit: the look it opened on; B on a draft off it asks before dropping it
let leaving = false; // edit: B asked once, a second B drops the draft
const orbit = { yaw: 0, tilt: 0 }; // edit: a drag turns the phone to look round the case; a move starts square-on
// edit: Y on a part moves and turns it on the back; at is its place, from what B puts back, snap steps it on the grid and by ANGLE;
// c is the part's middle, lo hi the x y z shifts that keep that middle over the case and within RISE of the back, box the case's outline, part the part's
let moving: {
  name: string; from: Move; at: Move; snap: boolean; c: THREE.Vector3; lo: number[]; hi: number[]; box: THREE.Box3; part: THREE.Box3; union: boolean;
} | null = null;
let side = false; // moving: the phone turned to its edge, the arrows then shift the part along y and z
const RISE = 15; // mm a part may sink into or lift off the back
const GRID = 2; // mm between grid lines, one snapped step
const OUT = -1; // the back faces -z, so up off it is down in z
const FINE = 0.25; // mm one free arrow step
const ANGLE = 15; // degrees one snapped turn; a free turn is 1
let back: 'cases' | 'detail' = 'cases'; // where edit returns
let printAt = -1;
let flip: { i: number; t0: number; dir: 1 | -1 } | null = null;
let busy = false;
let drag = 0; // models: how far a held swipe has carried the row, in phones
let fling = 0; // extra spin from a swipe, decays to the idle spin
let grab = false; // a finger is on the open phone: it turns with the finger, not by itself
let dist = 4;
let loading = false;

const RING = 8; // designs on one ring page
/** the open phone's saved designs on built styles, in the order they were made */
const edited = () => store.list.filter((t) => t.edited && t.phone === card.id && styles.includes(t.style));
/** the cases page as the showcase page: its ring holds the creations, A opens a copy of one in edit */
let gallery = false;
/** showcase's preview: the picked creation alone on the phone, big and turning */
let peek = false;
/** the phone in the ring's middle tries the picked creation on */
const tryOn = () => gallery && wear(creations[ring].look);
/** the designs on the ring */
const ringList = (): Template[] => (gallery ? creations.map((c) => c.look) : edited());
const shown = () => ringList().map(itemOf);
/** the picked design's index in store.list, -1 with none */
const tpl = () => store.list.indexOf(edited()[ring]);
/** a look's start name; a part set's look that is no start is custom */
const lookName = (t: Look) => [...starts, ...creations].find((s) => sameLook(s.look, { ...t, cut: undefined }))?.name ?? (isSet(t.style) ? S.custom : styleName(t.style));
/** a design's name on screen: its look's, numbered when designs share it */
function designName(t: Look) {
  const n = lookName(t);
  const same: Look[] = edited().filter((x) => lookName(x) === n);
  return same.length > 1 && same.includes(t) ? `${n} ${same.indexOf(t) + 1}` : n;
}
/** the front page's icons, as theme.front indices: the phones with a design, the apple and the playground */
const fronts = () => theme.front.flatMap((f, i) => ((isGlyph(f.icon) || (f.icon === card.id && edited().length)) && !spotOf(i).off ? [i] : []));
const opens = (i: number) => (theme.front[i].icon === 'logo' ? 'models' : theme.front[i].icon === 'play' ? 'play' : theme.front[i].icon === 'rugged' ? 'rugged' : theme.front[i].icon in PAGES ? theme.front[i].icon : 'cases');
const portrait = () => camera.aspect < 1;

const rowOf = (i: number) => Math.floor(i / COLS);
const flat = (i: number) => ({ x: ((i % COLS) - (COLS - 1) / 2) * CELL.w, v: -rowOf(i) * CELL.h });
const onPlane = (x: number, v: number) => new THREE.Vector3(x, v * Math.cos(TILT), -v * Math.sin(TILT));
const slot = (i: number) => onPlane(flat(i).x, flat(i).v);
const camAt = () => new THREE.Vector3(0, 0, dist);
/** a point d in front of the camera's resting place, fx and fy in fractions of the view's width and height there */
const ahead = (fx: number, fy: number, d: number) =>
  camAt().add(new THREE.Vector3(fx * 2 * d * T * camera.aspect, fy * 2 * d * T, -d));
/** the scale that makes something h tall fill frac of the view's height at distance d */
const fill = (frac: number, d: number, h: number) => (frac * 2 * d * T) / h;

function layout() {
  const w = innerWidth;
  const h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const pr = clamp(theme.lines / h, 0.2, 1);
  low.setPixelRatio(pr);
  low.setSize(w, h, false);
  hi.setPixelRatio(Math.min(devicePixelRatio, 2));
  hi.setSize(w, h, false);
  ink.resize(pr);
  // fit the columns across, and at least two rows of height
  dist = Math.max((COLS * CELL.w + 0.4) / 2 / (T * camera.aspect), (CELL.h * 2.4) / 2 / T);
}

type Target = { pos: THREE.Vector3; scale: number; opacity: number; spin: boolean; tilt?: number; sway?: number; yaw?: number };
const gone = (i: number): Target => ({ pos: slot(i).setZ(slot(i).z - 2), scale: 0.6, opacity: 0, spin: false });

// the models page is one row: the picked phone big in the middle, its neighbours stepped back and turned in at the sides, the picked one rocks and carries the glow
const sway = (picked: boolean) => (picked && !still.matches ? 0.35 * Math.sin(clock() * 1.6) : 0);
/** the row's step, as a fraction of the view's width */
/** one scale for the row, from the tallest phone, so phones keep their real sizes against each other */
const tallest = Math.max(...models.map((m) => m.h));
const STEP = () => (portrait() ? 0.5 : 0.2);
function gridTarget(i: number): Target {
  if (view !== 'models') return gone(i);
  const o = i - msel + drag;
  const a = Math.abs(o);
  return {
    pos: ahead(o * STEP(), 0.03, D + Math.min(a, 2) * 1.2),
    scale: fill(portrait() ? 0.4 : 0.5, D, tallest),
    opacity: clamp(2.5 - a, 0, 1),
    spin: false,
    yaw: -clamp(o, -1, 1) * 0.5,
    sway: sway(i === msel && !drag),
  };
}
/** the cases page's middle, in fractions of the view: the ring sits round it */
const hub = () => (portrait() ? { x: 0, y: 0.06 } : { x: -0.2, y: 0.02 });
/** the open phone: in the ring's middle, turning; bigger and still, back to the camera, in edit */
function openTarget(it: Item): Target {
  const pt = portrait();
  if (view === 'edit') {
    // EDIT times as far and as much bigger: the parts stand tens of mm off the back, and up close perspective spreads them past the case's sides
    const E = D * EDIT;
    const yaw = moving ? (side ? -Math.PI / 2 : 0) : orbit.yaw;
    const tilt = moving ? 0 : orbit.tilt;
    // landscape: left of the list, which style.css #parts starts at 56%
    if (!pt) return { pos: ahead(-0.2, 0.02, E), scale: fill(0.74, E, it.h), opacity: 1, spin: false, tilt, yaw };
    // portrait: in the band between the header and the part list
    const list = $('parts').getBoundingClientRect();
    const top = 0.1 * innerHeight, bottom = list.height ? list.top - 0.02 * innerHeight : 0.88 * innerHeight;
    const y = 0.5 - (top + bottom) / 2 / innerHeight;
    // 0.86: the case and its parts stand past the phone's own height
    return { pos: ahead(0, y, E), scale: fill(Math.min(0.62, (0.86 * (bottom - top)) / innerHeight), E, it.h), opacity: 1, spin: false, tilt, yaw };
  }
  if (view === 'detail' && pt) {
    // above its text, however many rows that has
    const top = 0.1 * innerHeight, bottom = $('detail').getBoundingClientRect().top - 0.02 * innerHeight;
    return { pos: ahead(0, 0.5 - (top + bottom) / 2 / innerHeight, D), scale: fill(Math.min(0.36, (0.94 * (bottom - top)) / innerHeight), D, it.h), opacity: 1, spin: true };
  }
  if (view === 'detail' || peek) return { pos: ahead(pt ? 0 : -0.2, pt ? 0.1 : 0.02, D), scale: fill(pt ? 0.36 : 0.62, D, it.h), opacity: 1, spin: true };
  return { pos: ahead(hub().x, hub().y, D), scale: fill(pt ? 0.24 : 0.36, D, it.h), opacity: 1, spin: true };
}
const page = () => Math.floor(ring / RING);
/** design j on the cases page: this page's designs evenly round the phone, the picked one at the bottom */
function ringTarget(it: Item, j: number): Target {
  const n = shown().length;
  const k = j - page() * RING;
  const m = Math.min(RING, n - page() * RING);
  if (view !== 'cases' || peek || k < 0 || k >= m) return gone(j);
  const a = -Math.PI / 2 + ((k - turn) * 2 * Math.PI) / m;
  const pt = portrait();
  const pos = ahead(hub().x + Math.cos(a) * (pt ? 0.34 : 0.17), hub().y + Math.sin(a) * (pt ? 0.22 : 0.3), D);
  return { pos, scale: fill(pt ? 0.1 : 0.13, D, it.h), opacity: 1, spin: false, sway: sway(j === ring) };
}
/** X on a model: the phone small and rocking, centred over the labels and level with the name in style.css #info */
function infoTarget(it: Item): Target {
  const col = $('i-list').querySelector('dt')?.getBoundingClientRect();
  const row = $('i-name').getBoundingClientRect();
  const x = col ? (col.left + col.right) / 2 / innerWidth - 0.5 : -0.3;
  const y = 0.5 - (row.top + row.bottom) / 2 / innerHeight;
  return { pos: ahead(x, y, D), scale: fill(0.3, D, it.h), opacity: 1, spin: false, sway: sway(true) };
}
const ACROSS = new THREE.Vector3(1, 0, 0);
const PICKED = 1.05; // the picked thing's size against the rest
const planNow = () => plans[portrait() ? 1 : 0];
const spotOf = (i: number) => planNow().spots[named(i)];
/** scene units a mm of the stage: the window shows the plan's whole size, clear of the title above and the prompts below */
const stageK = () => planNow().zoom * Math.min((0.8 * 2 * D * T) / planNow().size[1], (0.96 * 2 * D * T * camera.aspect) / planNow().size[0]);
/** a stage point in the scene */
function staged(x: number, y: number, z: number) {
  const k = stageK(), p = leaned(planNow(), x, y, z), [mx, my] = planNow().mid;
  return ahead(0, 0.01, D).add(new THREE.Vector3((p.x - mx) * k, (p.y - my) * k, p.z * k));
}
/** the stage point under a window point, on the plane where the stage's axis (0 x, 1 y, 2 z) is at v */
function stageAt(x: number, y: number, axis: number, v: number) {
  const k = stageK(), now = planNow(), [mx, my] = now.mid, o = ahead(0, 0.01, D);
  const back = (p: THREE.Vector3) => unleaned(now, p.sub(o).divideScalar(k).add(new THREE.Vector3(mx, my, 0)));
  ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera);
  const a = back(ray.ray.origin.clone()), b = back(ray.ray.at(1, new THREE.Vector3())), t = (v - a.getComponent(axis)) / (b.getComponent(axis) - a.getComponent(axis));
  return Number.isFinite(t) ? a.lerp(b, t) : null;
}
function frontTarget(i: number): Target {
  const shown = fronts(), spot = spotOf(i), k = spot.k ?? 1, picked = i === shown[fsel] ? PICKED : 1;
  return {
    // grown from its foot, so a picked thing stays on the floor
    pos: staged(spot.at[0], spot.at[1], spot.at[2] + (room(spot, bulk[i]).z / 2) * k * picked),
    scale: (stageK() / MM) * k * picked,
    opacity: view === 'boot' && shown.includes(i) ? 1 : 0,
    spin: false,
  };
}
/** the next thing over in a direction, by where the things stand on the page; off to the side counts double */
function frontStep(dx: number, dy: number) {
  const shown = fronts(), at = shown.map((i) => frontTarget(i).pos), me = at[fsel];
  let best = fsel, least = Infinity;
  at.forEach((p, k) => {
    const x = p.x - me.x, y = me.y - p.y, along = x * dx + y * dy, off = Math.abs(x * dy) + Math.abs(y * dx);
    if (k !== fsel && along > 0.05 && along + 2 * off < least) (best = k), (least = along + 2 * off);
  });
  return best;
}

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * ease(k, dt);
const unwind = (a: number, rest: number) => rest + (((a - rest) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
/** pop-in: 0 before it is born, overshooting a little to 1 over 0.3 s; reduced motion eases out, no overshoot */
const pop = (it: Item, now: number) => {
  const k = it.ready ? clamp((now - it.born) / 0.3, 0, 1) : 0;
  if (still.matches) return 1 - (1 - k) ** 3;
  return k && 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2;
};

/** the shades, the lamp and the printer's door follow the page */
function dressStage(dt: number) {
  shown0 = damp(shown0, view === 'boot' ? 1 : 0, 6, dt);
  const now = planNow(), k = stageK(), here = fronts();
  for (const p of plans) {
    p.g.visible = p === now && shown0 > 0.01;
    if (!p.g.visible) continue;
    p.g.scale.setScalar(k);
    p.g.position.copy(staged(0, 0, 0));
    p.under.forEach((m, i) => ((m.visible = here.includes(i)), (m.material.opacity = shown0 * 0.8)));
  }
  edge.opacity = shown0 * (glowNight < 1 ? 0.55 : 0.95);
  edge.color.set(glowNight < 1 ? '#8b8f96' : '#4c4f54'); // pale lines by night, dark ones on the bright field
  top.opacity = shown0 * 0.07;
  lamp.position.copy(staged(now.mid[0], -500, 1500));
  lamp.intensity = shown0 * (glowNight < 1 ? 60 : 24);
  // up before the way in, down on the way back; the clock drives it, so a slow screen still sees the printer
  const t = flip && opens(flip.i) === 'solder' ? (flip.dir > 0 ? (clock() - flip.t0 + ROLL) / 0.65 : 1 - (clock() - flip.t0) / 0.35) : 0;
  const v = still.matches ? 0 : clamp(t, 0, 1);
  box.open(v * v * (3 - 2 * v));
}

function pose(it: Item, t: Target, dt: number, grow = 1) {
  it.pos.x = damp(it.pos.x, t.pos.x, 7, dt);
  it.pos.y = damp(it.pos.y, t.pos.y, 7, dt);
  it.pos.z = damp(it.pos.z, t.pos.z, 7, dt);
  it.scale = damp(it.scale, t.scale, 7, dt);
  it.opacity = damp(it.opacity, t.opacity, 6, dt);
  if (t.spin && grab) {
    // pointermove turns it
  } else if (t.spin) {
    it.spin += dt * (idle() + fling);
    it.tilt = damp(it.tilt, -0.05, 4, dt);
  } else {
    // ease back to the rest pose the short way round
    it.spin = damp(unwind(it.spin, REST.y), REST.y + (t.yaw ?? 0) + (t.sway ?? 0), 5, dt);
    it.tilt = damp(it.tilt, t.tilt ?? REST.x, 5, dt);
  }
  it.holder.position.copy(it.pos);
  it.holder.scale.setScalar(it.scale * grow);
  it.holder.rotation.set(it.tilt, it.spin, 0);
  it.holder.visible = it.opacity > 0.01 && grow > 0;
  for (const m of it.materials) {
    const a = m.userData.alpha ?? 1;
    m.opacity = it.opacity * a;
    m.depthWrite = it.opacity > 0.98 && a === 1;
  }
}

const timer = new THREE.Timer();
let hiDrawn = false;
low.setAnimationLoop((t) => {
  timer.update(t);
  const dt = Math.min(timer.getDelta(), 0.05);
  const now = clock();
  pad(now, dt);
  bed.frame(dt, now);
  rug.frame(dt, now);
  fling = damp(fling, 0, 1.5, dt);
  const open = view === 'cases' || view === 'detail' || view === 'edit';

  models.forEach((it, i) => pose(it, view === 'info' && i === msel ? infoTarget(it) : open && it === fit ? openTarget(it) : gridTarget(i), dt, view === 'models' ? pop(it, now) : 1));
  // the ring turns the short way round to the picked design
  const list = shown();
  const m = Math.min(RING, list.length - page() * RING);
  if (m > 0) {
    const to = ring - page() * RING;
    turn = (turn + m) % m;
    turn += ((((to - turn) % m) + m * 1.5) % m - m / 2) * ease(8, dt);
  }
  for (const it of items.values()) {
    const j = list.indexOf(it);
    pose(it, j < 0 ? gone(0) : ringTarget(it, j), dt, view === 'cases' ? pop(it, now) : 1);
  }

  dressStage(dt);
  // the front icons hold their own pose; the entered one flips toward the camera and blows up
  let k = 0;
  if (flip && !still.matches) {
    const s = clamp((now - flip.t0) / 0.35, 0, 1); // t0 lies ahead while the door slides
    k = flip.dir > 0 ? s * s : (1 - s) ** 2;
    if (flip.dir < 0 && s >= 1) flip = null;
  } else if (flip?.dir === -1) flip = null;
  front.forEach((it, i) => {
    pose(it, frontTarget(i), dt);
    const f = flip && flip.i === i ? k : 0;
    it.holder.quaternion.setFromAxisAngle(ACROSS, f * FLIP).multiply(turned(planNow(), spotOf(i)));
    it.holder.scale.setScalar(it.scale * (1 + 8 * f));
  });

  const grid = view === 'models' ? models : view === 'cases' ? list : [];
  const busyPop = grid.some((it) => !it.ready || now < it.born + 0.3) || ((solving > 0 || !ranges.has(card.id)) && open && view !== 'edit');
  if (busyPop !== loading) {
    loading = busyPop;
    paint();
  }
  // more ring pages on the cases page
  const pages = Math.ceil(list.length / RING);
  const more = view === 'cases' && !menu ? [page() > 0, page() < pages - 1] : [false, false];
  (['up', 'down'] as const).forEach((k, i) => {
    if (more[i] !== k in document.body.dataset) more[i] ? (document.body.dataset[k] = '') : delete document.body.dataset[k];
  });

  // the case on 17e: any template while editing, else the worn one, open or on the models page; printing blows it outward and away
  const caseOn = view === 'edit' || view === 'detail' || (view === 'cases' && gallery) || (store.worn >= 0 && (open || view === 'models' || view === 'info'));
  // a solve in flight in edit dims the case it will replace
  let alpha = caseOn ? fit.opacity * theme.case.opacity * (view === 'edit' && solving ? 0.7 : 1) : 0;
  let s = 1;
  if (printAt >= 0) {
    const p = clamp((now - printAt) / 0.7, 0, 1);
    if (!still.matches) s = 1 + 0.6 * (1 - (1 - p) ** 3);
    alpha *= 1 - p;
  }
  caseMesh.scale.setScalar(s);
  caseMesh.position.copy(centre).multiplyScalar(1 - s);
  caseMat.opacity = alpha;
  caseLine.opacity = alpha * lookT();
  if (ghost.visible) clipGhost();
  caseMesh.visible = alpha > 0.003;

  // front page: a centre dot in front of the icon and an underglow behind it on the same spot
  // phone selection grid and the cases ring: one glow on the icon's lower part, depth-tested so a row in front covers it
  // both jump, never glide
  const lit = view === 'boot' ? front[fronts()[fsel]] : view === 'models' ? models[msel] : view === 'cases' && !menu ? list[ring] : null;
  if (lit && !flip && !busy) {
    const g = view === 'boot' ? 1 : Math.min(pop(lit, now), 1);
    const h = lit.h * lit.scale;
    const toCam = camera.position.clone().sub(lit.pos);
    const o = theme.dot * glowNight * (still.matches ? 1 : 0.85 + 0.15 * Math.sin(now * 2.1)) * lit.opacity * g;
    if (view === 'boot') {
      dot.position.copy(lit.pos).add(toCam.clone().setLength(0.3));
      dot.scale.setScalar(h * 0.55);
      // past the icon's bounding radius, or the tilted icon's far half pokes through the additive glow
      glow.position.copy(lit.pos).sub(toCam.setLength(h * 0.55));
      glow.scale.set(h * 1.9, h * 0.9, 1);
      glow.material.opacity = dot.material.opacity = o;
    } else {
      dot.position.copy(lit.pos);
      dot.position.y -= h * 0.42;
      dot.position.add(camera.position.clone().sub(dot.position).setLength(0.3));
      dot.scale.setScalar(h * 1.2);
      dot.material.opacity = o;
      glow.material.opacity = 0;
    }
    dot.material.depthTest = view !== 'boot';
  } else glow.material.opacity = dot.material.opacity = 0;

  // the playground places its bed from where the camera stands
  const c = camAt();
  if (!inTool()) camera.position.set(damp(camera.position.x, c.x, 8, dt), damp(camera.position.y, c.y, 8, dt), damp(camera.position.z, c.z, 8, dt));
  camera.layers.set(0);
  low.render(scene, camera);
  if (caseMesh.visible || bed.shown || rug.shown || hiDrawn) {
    camera.layers.set(1);
    hi.render(scene, camera);
    camera.layers.set(0);
    hiDrawn = caseMesh.visible || bed.shown || rug.shown;
  }
  ink.draw();
});

// text and buttons
type Press = Exclude<keyof typeof glyph, Dir>;
($('up') as HTMLImageElement).src = arrow('M12 0 24 12H0Z', 1);
($('down') as HTMLImageElement).src = arrow('M0 0H24L12 12Z', 0);
// opened from atlas or orrery: the front page's B goes back there. Kept for the tab, a trip to solder/ changes the referrer
if (/^https:\/\/(atlas|orrery)\.knave\//.test(document.referrer)) sessionStorage.setItem('case.atlas', document.referrer);
const atlas = sessionStorage.getItem('case.atlas');
const home: [Press, string][] = atlas ? [['b', S.back]] : [];
const bars: Record<View, [Press, string][]> = {
  boot: [['a', S.enter], ...home, ['x', S.options]],
  models: [['a', S.enter], ['b', S.back], ['x', S.info]],
  cases: [['a', S.wear], ['b', S.back], ['x', S.options]],
  detail: [],
  edit: [['a', S.save], ['b', S.back]],
  info: [['b', S.back]],
  play: [],
  rugged: [],
};

/** edit's bar: what A does on the picked row, B, and X on a part; a move's other controls are rows beside the phone */
function editBar(): [Press, string][] {
  if (leaving) return [['a', S.stay], ['b', S.discard]];
  if (adding) return [['a', agroup === null ? S.enter : S.add], ['b', S.back]];
  if (osel >= 0) return [['a', S.enter], ['b', S.close]];
  if (moving) return [['a', S.place], ['b', S.cancel], ['x', S.options], ...(side ? [] : [['zl', ''], ['zr', S.lift]] as [Press, string][])];
  const k = rowKind();
  const x = { start: nextCreation() ? S.inspo : '', part: S.move, undo: S.undo, save: S.save }[k];
  return [...(x ? [['a', x] as [Press, string]] : []), ['b', S.back], ...(k === 'part' ? [['x', S.options] as [Press, string]] : []), ...(addable().length ? [['y', S.addPart] as [Press, string]] : [])];
}

/** the keyboard keys behind a bar button, shown on hover where the key is not the button's own letter; keydown below binds them */
const keysOf: Partial<Record<Press | Dir, string>> = { a: 'A, Enter', b: 'B, Esc', zl: 'Shift + ↓', zr: 'Shift + ↑', left: '←', right: '→', up: '↑', down: '↓' };
/** an open list's bar: A names the picked row's act and is left off a row it cannot do; B closes the list, or leaves the page when the list is the page, as detail's is */
function menuBar(): [Press, string][] {
  const r = rows()[cmd];
  const a = menu === 3 ? (yes ? S.yes : S.no) : menu === 5 ? S.enter : r?.[2] ? r[1] : '';
  return [...(a ? [['a', a] as [Press, string]] : []), ['b', view === 'detail' && menu === 1 ? S.back : S.close]];
}

const text = (id: string, s: string) => ($(id).textContent = s);

/** the showcase button, top right of a phone's page: Y opens the creations */
const inspoOpen = () => view === 'detail' && menu === 1 && creations.length > 0;
($('inspo').firstElementChild as HTMLImageElement).src = glyph.y;
$('inspo').lastElementChild!.textContent = S.inspo;
// it stays in the page, so a click must not leave it focused to take a later Enter
$('inspo').onclick = (e) => {
  (e.currentTarget as HTMLElement).blur();
  press('y');
};
const ink$ = (tag: string, s: string, cls = '') => {
  const e = document.createElement(tag);
  e.className = 'ink' + (cls && ' ' + cls);
  e.textContent = s;
  // the step arrows read as quotation marks to a screen reader
  if (s === '‹' || s === '›') e.ariaLabel = s === '‹' ? 'Previous' : 'Next';
  return e;
};
const bed = playground({ scene, camera, paint, leave, ink: ink$, hour: (h) => ((pin = h), relight()), finish });
const rug = rugged({ scene, camera, paint, leave, ink: ink$, finish, phones });
/** the open tool: the playground or the rugged builder */
let play: Omit<typeof bed, 'engrave'> = bed;
seedFeatured().then(paint, () => {});

type Row = [id: 'new' | 'edit' | 'engrave' | 'copy' | 'print' | 'delete' | 'cases' | 'export' | 'order' | 'motion' | 'sound' | 'arrange' | (typeof looks)[number], label: string, ok: boolean];
/** a phone with one plain style has nothing to change in edit */
const editable = () => starts.length > 1 || creations.length > 0;
/** what can be done to a design; more: the phone has others to go to */
const designRows = (ok: boolean, more: boolean): Row[] => [
  ...(editable() ? [['edit', S.edit, ok] as Row] : []),
  ['engrave', S.engrave, ok],
  ['copy', S.copy, ok],
  ['print', theme.order ? S.print : S.exportStl, ok],
  ...(more ? [['cases', S.myCases, true] as Row] : []),
  ['delete', S.delete, ok],
];
/** the command list's rows and whether each can be picked; detail works on the worn design, cases on the picked one */
function rows(): Row[] {
  const has = shown().length > 0;
  if (menu === 1 && view === 'detail')
    return store.worn >= 0
      ? designRows(true, edited().length > 1)
      : [['new', S.new, starts.length > 0], ['export', S.exportStl, !!stock()], ...(has ? [['cases', S.myCases, true] as Row] : [])];
  if (menu === 1) return designRows(has, false);
  if (menu === 2) return [['export', S.export, true], ['order', S.order, !!theme.order]];
  if (menu === 5) return [...looks.map((l): Row => [l, S[l], true]), ['motion', `${S.motion} ${still.matches ? S.reduced : S.full}`, true], ['sound', `${S.sound} ${sfx.silent() ? S.off : S.on}`, true], ['arrange', S.arrange, true]];
  return [];
}

/** a part set's parts but the base, then the saved parts, each with its op in the draft and in parts.json */
const setRows = () => {
  if (!draft || !isSet(draft.style)) return [];
  const set = setParts.get(draft.style) ?? [];
  // a featured part whose twin is in the set is that set part again
  const mine = myList().filter((p) => !set.some((q) => q.name === FEATURED.find((f) => MY + f.slug === p.name)?.twin));
  return [...set, ...mine].filter((p) => p.op !== 'base').map((p) => ({ name: p.name, def: p.op, op: draft!.ops?.[p.name] ?? p.op }));
};
/** the op Add part puts a part on: its parts.json op, a saved part joined */
const addOp = (r: { def: Op }): Op => (r.def === 'off' ? 'union' : r.def);
/** edit's part rows: the parts on the case, joined ones then cut ones, as the list groups them; Y lists the rest */
const partRows = () => {
  const on = setRows();
  return [...on.filter((r) => r.op === 'union'), ...on.filter((r) => r.op === 'difference')];
};
/** the theme's plain names for part files a visitor cannot read */
const PARTS: Record<string, string> = theme.parts;
/** a part file's name as a label: clipper-seat reads Clipper seat; a saved part by the name it was saved under */
const partName = (n: string) => (n.startsWith(MY) ? (loadMy()[n]?.name ?? n.slice(MY.length)) : PARTS[n] ?? n.charAt(0).toUpperCase() + n.slice(1).replace(/-/g, ' '));
/** what a part is for, from the theme's groups by part name; a part in none of them is Other */
const GROUPS: Record<string, string[]> = theme.groups;
const groupOf = (name: string) =>
  name.startsWith(MY) ? (loadMy()[name]?.featured ? S.featured : S.myParts) : (Object.keys(GROUPS).find((g) => GROUPS[g].includes(name)) ?? S.other);
/** the parts off the case, by name with C10 after C9 */
const addable = () =>
  setRows()
    .filter((r) => r.op === 'off' && (r.def !== 'off' || r.name.startsWith(MY)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
/** the groups with a part left to add, in the theme's order, Other last */
const addGroups = () => [...Object.keys(GROUPS), S.featured, S.myParts, S.other].filter((g) => addable().some((r) => groupOf(r.name) === g));
/** Y's list one group deep: that group's parts left to add */
const addRows = () => addable().filter((r) => groupOf(r.name) === agroup);
/** edit's rows: the start, the picked part, then what A can do: undo, save */
type Kind = 'start' | 'part' | 'undo' | 'save';
/** the creation A on the start row steps to, undefined when there is none other than the draft */
const nextCreation = () => {
  const next = creations[(creations.findIndex((c) => sameLook(c.look, draft!)) + 1) % creations.length];
  return next && !sameLook(next.look, draft!) ? next : undefined;
};
const tail = (): Kind[] => [...(past.length ? ['undo' as const] : []), 'save'];
const rowKind = (i = psel): Kind => (i === 0 ? 'start' : i <= partRows().length ? 'part' : (tail()[i - partRows().length - 1] ?? 'save'));
/** psel dy rows on; the parts are one row, entered at the first */
function rowStep(dy: number) {
  const n = partRows().length, one = n ? 1 : 0;
  const at = !psel ? 0 : psel <= n ? 1 : psel - n + one;
  const to = clamp(at + dy, 0, one + tail().length);
  return to === at ? psel : to <= one ? to : to - one + n;
}
/** X's list: what else can be done with the part in hand or picked, and doing it; false when it cannot */
function options(): [string, () => boolean][] {
  const m = moving;
  if (m)
    return [
      [`${S.grid}  ${m.snap ? S.snap : S.free}`, () => ((m.snap = !m.snap), m.snap && shift(m.at), true)],
      [`${S.view}  ${side ? S.side : S.flat}`, () => ((side = !side), grid(), true)],
      [S.reset, () => shift([0, 0, 0, 0])],
    ];
  const r = partRows()[psel - 1];
  if (!r) return [];
  const put = (op: Op) => {
    setOp(r.name, r.def, op);
    // the row changes group or goes; the pick goes with it
    const i = partRows().findIndex((x) => x.name === r.name);
    psel = i < 0 ? Math.min(psel, partRows().length) : i + 1;
    return true;
  };
  return [
    [r.op === 'union' ? S.difference : S.union, () => put(r.op === 'union' ? 'difference' : 'union')],
    ...(moveOf(r.name).some(Boolean) ? [[S.reset, () => (mark(), setMove(r.name, [0, 0, 0, 0]), wear(draft!), true)] as [string, () => boolean]] : []),
    [S.remove, () => put('off')],
  ];
}
/** the part on the case at a window point: the one whose surface the drawn case shows there, the smallest where two share it */
async function partAt(x: number, y: number) {
  const style = draft!.style;
  const ray = new THREE.Raycaster();
  ray.layers.enable(1); // the case is drawn on layer 1
  ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera);
  caseMesh.updateWorldMatrix(true, false);
  const at = ray.intersectObject(caseMesh, false)[0]?.distance;
  if (at === undefined) return -1;
  const near = caseMesh.getWorldScale(new THREE.Vector3()).x * 0.5; // mm, over the solver's rounding
  const geos = await Promise.all(partRows().map(async (r) => ({ r, g: await partGeo(style, r.name) })));
  if (view !== 'edit' || draft?.style !== style) return -1;
  let best = '', size = Infinity;
  for (const { r, g } of geos) {
    const m = new THREE.Mesh(g, bothSides);
    m.matrixWorld.multiplyMatrices(caseMesh.matrixWorld, placing(g.boundingBox!.getCenter(new THREE.Vector3()).setZ(0), moveOf(r.name)));
    const d = g.boundingBox!.getSize(new THREE.Vector3());
    const v = d.x * d.y * d.z;
    if (v < size && ray.intersectObject(m, false).some((h) => Math.abs(h.distance - at) < near)) (best = r.name), (size = v);
  }
  return partRows().findIndex((r) => r.name === best);
}
const bothSides = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
/** remembers the draft as it is, before a change */
function mark() {
  past.push(copyLook(draft!));
  if (past.length > 50) past.shift();
}
/** the draft as it was before its last change; the pick stays on Undo while there is more to undo, never slides onto Save */
function undo() {
  const l = past.pop();
  if (!l) return false;
  const k = rowKind();
  draft = l;
  wear(draft);
  psel = k !== 'undo' ? Math.min(psel, partRows().length) : past.length ? 1 + partRows().length + tail().indexOf('undo') : 0;
  return true;
}
/** the draft with one part on op; a part on its parts.json op keeps no entry */
function setOp(name: string, def: Op, op: Op) {
  mark();
  const ops = { ...draft!.ops, [name]: op };
  if (op === def) delete ops[name];
  // a part taken off forgets its move
  if (op === 'off') setMove(name, [0, 0, 0, 0]);
  draft = { ...draft!, ops: Object.keys(ops).length ? ops : undefined };
  wear(draft);
}
/** the draft with one part placed at at; a part in its own place keeps no entry */
function setMove(name: string, at: Move) {
  const moves: Moves = { ...draft!.moves, [name]: at };
  if (!at.some(Boolean)) delete moves[name];
  draft = { ...draft!, moves: Object.keys(moves).length ? moves : undefined };
}
const moveOf = (name: string): Move => {
  const m = draft?.moves?.[name];
  return [m?.[0] ?? 0, m?.[1] ?? 0, m?.[2] ?? 0, m?.[3] ?? 0];
};
const mm = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${+Math.abs(v).toFixed(2)}`;

/** one part's solid as a geometry, for the ghost, and its box, for the move's range */
const partGeos = new Map<string, Promise<THREE.BufferGeometry>>();
function partGeo(style: string, name: string): Promise<THREE.BufferGeometry> {
  const mine = name.startsWith(MY);
  const url = mine ? `${card.id}|${style}|${name}|${loadMy()[name]?.version}` : `glb/${card.id}/${style}/${name}.glb`;
  // a saved part seats on the base's back as the solve seats it
  const base = () => partGeo(style, setParts.get(style)!.find((p) => p.op === 'base')!.name);
  if (!partGeos.has(url))
    partGeos.set(
      url,
      (mine ? Promise.all([partSolid('', name), base()]).then(([m, b]) => seat(m, b.boundingBox!.min.toArray(), b.boundingBox!.max.toArray())) : solid(url)).then(({ pos, idx }) => {
        const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setIndex(new THREE.BufferAttribute(idx, 1));
        g.computeBoundingBox();
        return g;
      }),
    );
  return partGeos.get(url)!;
}
/** Y on a part: its ghost over the case, free to go anywhere its middle stays over the base shell */
async function startMove(name: string) {
  const style = draft!.style;
  const [g, base] = await Promise.all([partGeo(style, name), partGeo(style, setParts.get(style)!.find((p) => p.op === 'base')!.name)]);
  if (view !== 'edit' || draft?.style !== style) return;
  const p = g.boundingBox!, b = base.boundingBox!;
  const at = moveOf(name);
  const c = p.getCenter(new THREE.Vector3()).setZ(0);
  const union = partRows().find((r) => r.name === name)?.op === 'union';
  side = false;
  orbit.yaw = orbit.tilt = 0;
  moving = {
    name, from: at, at: [...at], snap: true, c, box: b, part: p, union,
    lo: [b.min.x - c.x, b.min.y - c.y, -RISE], hi: [b.max.x - c.x, b.max.y - c.y, RISE],
  };
  setGhost(g);
  grid();
  placeGhost();
  paint();
}
/** the snap grid: over the shell's outline on its back face, or edge-on across y and every z the part can reach, through the shell's middle */
function grid() {
  const { box: b, part: p } = moving!;
  const v: number[] = [];
  const lines = (from: number, to: number, line: (t: number) => number[]) => {
    for (let t = Math.ceil(from / GRID) * GRID; t <= to; t += GRID) v.push(...line(t));
  };
  if (side) {
    const x = (b.min.x + b.max.x) / 2;
    const z0 = Math.min(b.min.z, p.min.z) - RISE, z1 = Math.max(b.max.z, p.max.z) + RISE;
    lines(z0, z1, (z) => [x, b.min.y, z, x, b.max.y, z]);
    lines(b.min.y, b.max.y, (y) => [x, y, z0, x, y, z1]);
  } else {
    // the back is the face nearer the camera
    caseMesh.updateWorldMatrix(true, false);
    const d = (z: number) => new THREE.Vector3(0, 0, z).applyMatrix4(caseMesh.matrixWorld).distanceTo(camera.position);
    const z = d(b.min.z) < d(b.max.z) ? b.min.z : b.max.z;
    lines(b.min.x, b.max.x, (x) => [x, b.min.y, z, x, b.max.y, z]);
    lines(b.min.y, b.max.y, (y) => [b.min.x, y, z, b.max.x, y, z]);
  }
  snapGrid.geometry.dispose();
  snapGrid.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
}
/** edit's picked part, faint over the case where it sits, so the row and the part read as one: a part row's, or in Y's list the part A would add; moving takes over from it */
let picked: { name: string; c: THREE.Vector3; box: THREE.Box3; union: boolean } | null = null;
const wanted = () => (view === 'edit' && draft && !moving ? (adding ? addRows()[asel] : partRows()[psel - 1]) : undefined);
async function showPart() {
  const r = wanted();
  const union = !!r && (adding ? addOp(r) : r.op) === 'union'; // adding: the op it will get, not the one it has while off
  if (!r) picked = null;
  else if (picked?.name !== r.name || picked.union !== union) {
    // nothing shows while the part loads: the last part's ghost is not this row's
    picked = null;
    placeGhost();
    const style = draft!.style;
    const [g, base] = await Promise.all([partGeo(style, r.name), partGeo(style, setParts.get(style)!.find((p) => p.op === 'base')!.name)]);
    if (wanted()?.name !== r.name) return;
    picked = { name: r.name, c: g.boundingBox!.getCenter(new THREE.Vector3()).setZ(0), box: base.boundingBox!, union };
    setGhost(g);
  }
  placeGhost();
}
/** the ghost: the moving part where it will go, else the picked one where it is; added parts in the pick colour, cuts in red */
function placeGhost() {
  const s = moving ?? picked;
  ghost.visible = !!s;
  snapGrid.visible = !!moving?.snap;
  if (!s) return;
  const mat = ghost.material;
  mat.color.set(s.union ? C.pick : C.del);
  mat.emissive.copy(mat.color);
  mat.opacity = moving ? 0.6 : 0.35;
  ghost.matrix.copy(placing(s.c, moving?.at ?? moveOf(s.name)));
}
/** a union part's ghost cut to the case's sides and SINK into its back, as the solver cuts it, in world space, so it follows the phone; a cut part shows whole */
function clipGhost() {
  const m = moving ?? picked;
  const planes = ghostCut;
  planes.length = 0;
  if (!m?.union) return;
  const { min, max } = m.box;
  // pose moved the phone this frame; the renderer has not walked the scene yet
  caseMesh.updateWorldMatrix(true, false);
  const n = new THREE.Matrix3().getNormalMatrix(caseMesh.matrixWorld);
  for (const [nx, ny, d] of [[1, 0, -min.x], [-1, 0, max.x], [0, 1, -min.y], [0, -1, max.y]])
    planes.push(new THREE.Plane(new THREE.Vector3(nx, ny, 0), d).applyMatrix4(caseMesh.matrixWorld, n));
  planes.push(new THREE.Plane(new THREE.Vector3(0, 0, -1), min.z + SINK).applyMatrix4(caseMesh.matrixWorld, n));
}
/** a shift on screen, in px with y down, as a shift in the case's x y z mm: across x and y on the back, z and y edge-on */
function toCase(px: number, py: number): number[] {
  caseMesh.updateWorldMatrix(true, false);
  const s = (v: THREE.Vector3) => {
    v.applyMatrix4(caseMesh.matrixWorld).project(camera);
    return [(v.x * innerWidth) / 2, (-v.y * innerHeight) / 2];
  };
  const [u, w] = side ? [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)] : [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)];
  const [o, eu, ew] = [s(new THREE.Vector3()), s(u.clone()), s(w.clone())];
  const a = eu[0] - o[0], c = eu[1] - o[1], b = ew[0] - o[0], d = ew[1] - o[1];
  const det = a * d - b * c || 1;
  const du = (d * px - b * py) / det, dw = (a * py - c * px) / det;
  return side ? [0, dw, du] : [du, dw, 0];
}
/** moves the ghost to at, snapped, kept in range and its turn within ±180°; false when it could not go there */
function shift(at: Move) {
  const m = moving!;
  const [x, y, z] = [at[0], at[1], at[3] ?? 0].map((v, i) => clamp(m.snap ? Math.round(v / GRID) * GRID : Math.round(v / FINE) * FINE, m.lo[i], m.hi[i]));
  const deg = Math.round(m.snap ? Math.round(at[2] / ANGLE) * ANGLE : at[2]);
  const q: Move = [x, y, ((((deg + 180) % 360) + 360) % 360) - 180, z];
  if (q.every((v, i) => v === m.at[i])) return false;
  m.at = q;
  placeGhost();
  return true;
}
/** L1 turns the moving part counter-clockwise on screen, R1 clockwise: one ANGLE snapped, a degree free */
function turnBy(dir: 1 | -1) {
  const m = moving!;
  // the back faces the camera mirrored, so a turn on screen is the other way round in the case's frame
  const [x, y] = toCase(1, 0), [x2, y2] = toCase(0, -1);
  const flip = Math.sign(x * y2 - y * x2) || 1;
  return shift([m.at[0], m.at[1], m.at[2] + dir * flip * (m.snap ? ANGLE : 1), m.at[3]]);
}
/** a move back to the part's own place */
function resetMove() {
  if (view !== 'edit' || !moving) return;
  if (!shift([0, 0, 0, 0])) return sfx.cancel();
  sfx.tick();
  paint();
}
const opName: Record<Op, string> = { base: '', union: S.union, difference: S.difference, off: S.off };

/** "1 case", "2 cases": the theme's count words are plurals ending in s */
const many = (n: number, word: string) => `${n} ${n === 1 ? word.replace(/s$/, '') : word}`;
function paint() {
  document.body.dataset.view = view;
  syncUrl();
  if (menu) document.body.dataset.menu = '';
  else delete document.body.dataset.menu;
  if (inspoOpen()) document.body.dataset.inspo = '';
  else delete document.body.dataset.inspo;
  const p = phones[msel];
  const list = ringList();
  const pages = Math.ceil(list.length / RING);
  text('brand', S.brand);
  const count = view === 'models' ? many(models.length, S.models) : view === 'cases' ? many(list.length, S.cases) : '';
  text('sub', count);
  text('loading', S.loading);
  if (loading) document.body.dataset.loading = '';
  else delete document.body.dataset.loading;

  let n1 = '';
  let n2 = '';
  if (view === 'boot') {
    const f = theme.front[fronts()[fsel]].icon;
    n1 = f === 'logo' ? S.title : f === 'play' ? S.play : f === 'rugged' ? S.rugged : f in PAGES ? S[f as 'shirt' | 'solder' | 'ak' | 'violin' | 'flux'] : label(f);
    n2 = f === 'logo' ? many(models.length, S.models) : isGlyph(f) ? '' : many(list.length, S.cases);
  } else if (view === 'models') {
    n1 = label(p.id);
  } else if (view === 'cases') {
    n1 = gallery ? creations[ring].name : list.length ? designName(list[ring]) : S.noCases;
    const where = gallery ? S.inspo : label(card.id);
    n2 = pages > 1 ? `${where} ${page() + 1}/${pages}` : where;
  } else if (view === 'edit') {
    n1 = leaving ? S.discardAsk : editing >= 0 ? designName(store.list[editing]) : S.new;
    n2 = solving ? S.loading : label(card.id);
  } else if (inTool()) [n1, n2] = play.title();
  text('n1', n1);
  text('n2', n2);

  const w = store.list[store.worn];
  text('d-maker', S.title);
  text('d-name', label(p.id));
  text('d-case', w ? `${designName(w)} ${S.case}`.toUpperCase() : stock() ? `${styleName(stock()!.style)} ${S.case}`.toUpperCase() : '');
  text('d-size', `${p.W} × ${p.L} × ${p.T} mm`);

  const own = store.list.filter((t) => t.phone === p.id), wornOn = own.find((t) => t.on);
  const made = p.id === card.id ? edited().length : own.length;
  text('i-name', `${S.product} ${label(p.id)}`);
  const on = p.id === card.id && store.worn >= 0 ? designName(store.list[store.worn]) : wornOn ? styleName(wornOn.style) : S.bare;
  $('i-list').replaceChildren(
    ...[
      [S.maker, S.title],
      [S.released, year(p.id)],
      [S.size, `${p.W} × ${p.L} × ${p.T} mm`],
      [S.made, made ? String(made) : S.none],
      [S.wearing, on],
    ].flatMap(([k, v]) => [ink$('dt', k), ink$('dd', v)]),
  );

  // the console's flow: the chosen option stays as the heading, then a question or the work
  const ul = $('commands');
  const li = (e: HTMLElement) => {
    const l = document.createElement('li');
    l.append(e);
    return l;
  };
  const button = (s: string, on: boolean, click: () => void, cls = '') => {
    const b = ink$('button', s, [on ? 'on' : '', cls].filter(Boolean).join(' '));
    b.onclick = click;
    return li(b);
  };
  const row = ([id, s, ok]: Row, i: number) => {
    const l = button(s, ok && i === cmd, () => (!ok ? sfx.cancel() : cmd === i ? press('a') : (sfx.tick(), (cmd = i), paint())), [ok ? '' : 'off', id === 'delete' ? 'del' : ''].filter(Boolean).join(' '));
    // still focusable, so a screen reader finds the row and hears why nothing happens
    if (!ok) l.firstElementChild!.ariaDisabled = 'true';
    return l;
  };
  if (menu === 1) ul.replaceChildren(...rows().map(row));
  else if (menu === 2) ul.replaceChildren(li(ink$('p', S.print)), ...rows().map(row));
  else if (menu === 3) {
    ul.replaceChildren(
      li(ink$('p', S.delete, 'del')),
      li(ink$('p', S.sure)),
      button(S.yes, yes, () => (yes ? press('a') : (sfx.tick(), (yes = true), paint()))),
      button(S.no, !yes, () => (!yes ? press('a') : (sfx.tick(), (yes = false), paint()))),
    );
  } else if (menu === 4) ul.replaceChildren(...(theme.order ? [S.print, S.printing] : [S.exportStl, S.loading]).map((t) => li(ink$('p', t))), li(ink$('p', S.keep)));
  else if (menu === 5) ul.replaceChildren(li(ink$('p', S.options)), ...rows().map(row));
  else ul.replaceChildren();

  // edit's rows: the start, each part, then add, undo and save; a tap picks a row, a tap on the picked row is A, ‹ › step it as ← → do
  const parts = $('parts');
  // rows are a finger tall on a touch screen, and only as many show as fit beside or under the phone
  const rowH = Math.max(parseFloat(getComputedStyle(parts).fontSize) * 1.6, matchMedia('(pointer: coarse)').matches ? 40 : 0);
  parts.style.setProperty('--row', `${rowH}px`);
  const fits = Math.max(4, Math.floor((innerHeight * (portrait() ? (view === 'rugged' ? 0.42 : 0.36) : 0.7)) / rowH));
  /** the rows that fit, the picked one kept in the middle; ▲ ▼ stand in for the rows cut off */
  const windowed = (rows: [HTMLElement, boolean][]) => {
    const els = rows.map((r) => r[0]);
    if (els.length <= fits) return els;
    const from = clamp(rows.findIndex((r) => r[1]) - (fits >> 1), 0, els.length - fits);
    const cut = els.slice(from, from + fits);
    if (from > 0) cut[0] = li(ink$('p', '▲', 'more'));
    if (from + fits < els.length) cut[fits - 1] = li(ink$('p', '▼', 'more'));
    return cut;
  };
  // X's list; a tap on a row does it
  const optRows = () => options().map(([s], i) => button(s, i === osel, () => ((osel = i), press('a'))));
  if (view === 'edit' && draft && adding) {
    // Y's list: the groups, then one group's parts; a tap picks a row, a part shows on the case, a second tap is A
    const list = agroup === null ? addGroups().map((g) => `${g}  ${addable().filter((r) => groupOf(r.name) === g).length}`) : addRows().map((r) => `${partName(r.name)}  ${opName[addOp(r)]}`);
    parts.replaceChildren(
      li(ink$('p', agroup ?? S.addTitle, 'title')),
      ...windowed(
        list.map((s, i): [HTMLElement, boolean] => {
          const b = ink$('button', s, i === asel ? 'on' : '');
          b.onclick = () => (i === asel ? press('a') : (sfx.tick(), (asel = i), paint()));
          return [li(b), i === asel];
        }),
      ),
    );
  } else if (view === 'edit' && draft && !moving && osel >= 0) {
    const p = partRows()[psel - 1];
    parts.replaceChildren(li(ink$('p', `${partName(p.name)}  ${opName[p.op]}`, 'title')), ...optRows());
  } else if (view === 'edit' && draft && moving) {
    // a move: where the part is, then its controls, each with the button that also works it
    const at = moving.at;
    // the back faces the camera, so x to the right on screen and z up off the back are both minus in the case's frame
    const x = -at[0], z = OUT * (at[3] ?? 0);
    const pos: [string, number][] = side ? [['y', at[1]], ['z', z]] : [['x', x], ['y', at[1]], ...(z ? [['z', z] as [string, number]] : [])];
    const turn = document.createElement('li');
    turn.append(ink$('p', S.turn, 'name'), shoulder('l', S.turn, press), ink$('p', `${at[2]}°`, 'value'), shoulder('r', S.turn, press));
    parts.replaceChildren(
      li(ink$('p', partName(moving.name), 'title')),
      li(ink$('p', `${pos.map(([a, v]) => `${a} ${mm(v)}`).join('   ')} mm`, 'read')),
      ...(side ? [] : [turn]),
      ...optRows(),
    );
  } else if (view === 'edit' && draft) {
    const editRow = (i: number, name: string, value: string, cls = '', steps = true) => {
      const on = i === psel;
      const l = document.createElement('li');
      if (cls) l.className = cls;
      const b = (s: string, click: () => void, c = '') => {
        const e = ink$('button', s, [on ? 'on' : '', c].filter(Boolean).join(' '));
        e.onclick = click;
        return e;
      };
      // a tap on the picked part is A: it moves the part
      const pick = () => {
        if (on) return void (i && press('a'));
        sfx.tick();
        psel = i;
        leaving = false;
        paint();
      };
      const step = (d: number) => () => {
        psel = i;
        move(d, 0);
      };
      // a row with one value keeps the arrows' room, so the values stay in one column
      const arrow = (s: string, d: number) => (steps ? b(s, step(d), 'step') : Object.assign(ink$('p', s, 'step'), { style: 'visibility: hidden' }));
      l.append(b(name, pick, 'name'), arrow('‹', -1), b(value, pick, 'value'), arrow('›', 1));
      return l;
    };
    // a part off its parts.json op or out of its own place shows in the title colour
    const changed = (r: { name: string; op: Op; def: Op }) => r.op !== r.def || moveOf(r.name).some(Boolean);
    const P = partRows();
    const names: Record<string, string> = { undo: S.undo, save: S.save };
    parts.replaceChildren(
      ...windowed([
        [editRow(0, S.start, lookName(draft), '', starts.length > 1), !psel],
        // the parts are one row that names the picked one; ← → step them, a tap on the case picks one
        ...(P.length ? [[editRow(psel - 1 in P ? psel : 1, S.part, partName((P[psel - 1] ?? P[0]).name), changed(P[psel - 1] ?? P[0]) ? 'moved' : '', P.length > 1), psel - 1 in P] as [HTMLElement, boolean]] : []),
        ...tail().map((k, i): [HTMLElement, boolean] => {
          const n = P.length + 1 + i;
          const b = ink$('button', names[k], n === psel ? 'on' : '');
          b.onclick = () => {
            if (n === psel) return press('a');
            sfx.tick();
            psel = n;
            leaving = false;
            paint();
          };
          const l = li(b);
          l.className = i ? 'act' : 'act first';
          return [l, n === psel];
        }),
      ]),
    );
  } else if (inTool()) parts.replaceChildren(...windowed(play.rows()));
  else parts.replaceChildren();
  void showPart();

  const bar = $('bar');
  const keys: [Press | Dir, string, string?][] =
    menu === 4 ? [] : menu ? menuBar() : view === 'edit' ? editBar() : inTool() ? play.bar() : view === 'cases' && gallery ? [['a', S.remix], ['b', S.back], ...(peek ? [] : [['x', S.preview] as [Press, string]])] : view === 'cases' && !list.length ? [['a', S.enter], ['b', S.back]] : view === 'models' && !READY.has(p.id) ? [['b', S.back], ['x', S.info]]
    : view === 'cases' && !gallery && tpl() === store.worn ? [['b', S.back], ['x', S.options]] : bars[view];
  // marks with no word of their own stay on one line with the next, which names them; a screen reader hears each as that word and its way
  const groups: HTMLElement[] = [];
  let group: HTMLElement | null = null;
  const way: Partial<Record<Press | Dir, string>> = { left: S.left, right: S.right, up: S.up, down: S.down, l: S.left, r: S.right, zl: '−', zr: '+' };
  keys.forEach(([k, s, aria], i) => {
    const b = document.createElement('button');
    const img = document.createElement('img');
    img.className = 'px';
    img.src = glyph[k];
    img.alt = '';
    b.append(img);
    b.append(ink$('span', s));
    const named = keys.slice(i).find((x) => x[1]);
    const base = named?.[2] ?? named?.[1] ?? '';
    if (!s || group || named?.[2]) b.ariaLabel = [`${base} ${way[k] ?? k}`, s && s !== base ? s : ''].filter(Boolean).join(', ');
    // a click has no hold, so the playground's A is let go at once
    b.onclick = () => (DIR[k] ? move(...DIR[k]) : (press(k as Press), inTool() && k === 'a' && play.release()));
    b.title = keysOf[k] ?? '';
    group ??= document.createElement('div');
    // the front page's Theme is no step on the way in: it sits apart, at the bar's right
    if (view === 'boot' && !menu && k === 'x') group.className = 'aside';
    group.append(b);
    if (s || i === keys.length - 1) {
      groups.push(group);
      group = null;
    }
  });
  bar.replaceChildren(...groups);
  document.body.style.setProperty('--bar', `${bar.offsetHeight}px`);
}

const fade = $('fade');
/** black over everything: snaps on, then lifts over ms */
function lift(ms: number) {
  fade.style.transition = 'none';
  fade.style.opacity = '1';
  void fade.offsetWidth;
  fade.style.transition = `opacity ${ms}ms linear`;
  fade.style.opacity = '0';
}

/** seconds between one icon popping in and the next */
const STAGGER = 0.14;
/** the cases page; its designs pop in one by one after delay seconds */
function openCases(delay: number) {
  view = 'cases';
  menu = 0;
  ring = clamp(ring, 0, Math.max(shown().length - 1, 0));
  turn = ring - page() * RING;
  const now = clock();
  shown().forEach((it, j) => {
    it.pos.copy(ringTarget(it, j).pos);
    it.born = now + delay + (j % RING) * STAGGER;
  });
}

/** the console's memory card select: the icon flips up into the camera, then the page fades in and its icons pop in one by one */
function enterFront() {
  sfx.card();
  busy = true;
  const i = (entered = fronts()[fsel]);
  const wait = opens(i) === 'solder' && !still.matches ? ROLL : 0;
  flip = { i, t0: clock() + wait, dir: 1 };
  document.body.dataset.busy = '';
  setTimeout(() => {
    // a project's page is its own build; it lifts the black this leaves on
    if (opens(i) in PAGES) {
      fade.style.transition = 'none';
      fade.style.opacity = '1';
      return void (location.href = PAGES[opens(i)]);
    }
    flip = null;
    for (const it of front) it.opacity = 0;
    if (opens(i) === 'cases') {
      from = 'boot';
      camera.position.copy(camAt());
      fit.pos.copy(openTarget(fit).pos);
      openCases(0.35);
    } else if (opens(i) === 'play' || opens(i) === 'rugged') {
      view = opens(i) as 'play' | 'rugged';
      play = view === 'rugged' ? rug : bed;
      camera.position.copy(camAt());
      play.enter();
    } else {
      view = 'models';
      camera.position.copy(camAt());
      const now = clock();
      // the rows in view come in one by one; the rest land with the last of them
      let k = 0;
      models.forEach((it, j) => {
        const t = gridTarget(j);
        it.pos.copy(t.pos);
        it.born = now + 0.35 + (t.opacity > 0 ? k++ : k) * STAGGER;
      });
    }
    delete document.body.dataset.busy;
    busy = false;
    lift(500);
    paint();
  }, 350 + wait * 1000);
}

/** back to the front page: a quick black, then the icon un-flips into place */
function leave() {
  sfx.cancel();
  busy = true;
  fade.style.transition = 'opacity 180ms linear';
  fade.style.opacity = '1';
  setTimeout(() => {
    for (const it of view === 'models' ? models : [...shown(), fit]) it.opacity = 0;
    play.exit();
    view = 'boot';
    void openPhone(spec(theme.card));
    camera.position.copy(camAt());
    // back on the icon it came from; a phone whose last design went is off the front page
    fsel = Math.max(fronts().indexOf(entered), 0);
    front.forEach((it, i) => {
      it.pos.copy(frontTarget(i).pos);
      it.opacity = frontTarget(i).opacity;
    });
    flip = { i: fronts()[fsel], t0: clock(), dir: -1 };
    busy = false;
    lift(300);
    paint();
  }, 180);
}

/** back from a project's page, which leaves its icon's name behind: on its icon, un-flipping, as leave does for this build's own pages */
function fromPage() {
  const back = sessionStorage.getItem('case.from') ?? '';
  sessionStorage.removeItem('case.from');
  if (!(back in PAGES) || start) return;
  const at = fronts().findIndex((i) => opens(i) === back);
  if (at < 0) return;
  fsel = at;
  flip = { i: fronts()[at], t0: clock(), dir: -1 };
}
// the browser's back can wake this page as it was left, black and busy
addEventListener('pageshow', (e) => {
  if (!e.persisted || !busy) return;
  busy = false;
  delete document.body.dataset.busy;
  fromPage();
  lift(300);
  paint();
});

/** Engrave: the picked design, plain again, on the playground's bed; what comes back is kept with the design */
async function engraveCase(t: Template) {
  const home = view;
  busy = true;
  fade.style.transition = 'opacity 180ms linear';
  fade.style.opacity = '1';
  const swap = (to: () => void) => {
    busy = false;
    to();
    camera.position.copy(camAt());
    lift(300);
    paint();
  };
  try {
    const g = mergeVertices(new THREE.BufferGeometry().setAttribute('position', (await caseOf({ ...t, cut: undefined })).getAttribute('position')), 1e-4);
    const solid = { pos: Float32Array.from(g.getAttribute('position').array), idx: Uint32Array.from(g.index!.array) };
    await new Promise((r) => setTimeout(r, 180));
    swap(() => {
      for (const it of shown()) it.opacity = 0;
      menu = 0;
      view = 'play';
      play = bed;
      bed.enter();
      bed.engrave(solid, t.engraved, (r) => {
        void (async () => {
          if (r) {
            const ref = `${IMPORT}cut-${Date.now().toString(36)}`, was = t.cut;
            await keepImport(ref, r.solid);
            (t.cut = ref), (t.engraved = r.recipe), (t.edited = new Date().toISOString());
            delete t.printed;
            if (was) dropImport(was).catch(() => {});
            dropItem(t);
            saveTemplates(store);
            ring = Math.max(edited().indexOf(t), 0);
          }
        })()
          .catch(() => sfx.cancel())
          .then(() => {
            bed.exit();
            view = home;
            if (home === 'detail') (menu = 1), (cmd = 0), dress();
            else tryOn();
            camera.position.copy(camAt());
            paint();
          });
      });
    });
  } catch {
    sfx.cancel();
    swap(() => {});
  }
}

/** Export: the picked design goes on the phone, blows away and downloads */
function print() {
  const i = view === 'detail' ? store.worn : tpl();
  const t = store.list[i] ?? (view === 'detail' ? stock() : undefined);
  if (!t) return;
  if (i >= 0) putOn(i);
  wear(t);
  menu = 4;
  sfx.print();
  printAt = clock();
  const file = `iphone-${card.id}-${designName(t).toLowerCase().replace(/\s+/g, '-')}.stl`;
  caseOf(t).then((g) => exportStl(g, file));
  if (i >= 0) {
    store.list[i].printed = new Date().toISOString();
    saveTemplates(store);
  }
  setTimeout(() => {
    menu = view === 'detail' ? 1 : 0;
    printAt = -1;
    paint();
  }, 1800);
}

/** Order: a mail to theme.order naming the design, until a checkout exists */
function mail() {
  const t = store.list[tpl()];
  if (!t) return;
  menu = 0;
  location.href = `mailto:${theme.order}?subject=${encodeURIComponent(`${label(card.id)} ${designName(t)} ${S.case}`)}`;
}

/** Delete: that design only */
function remove() {
  const i = view === 'detail' ? store.worn : tpl();
  const t = store.list[i];
  if (!t) return;
  store.list.splice(i, 1);
  if (store.worn === i) store.worn = -1;
  else if (store.worn > i) store.worn--;
  dropItem(t);
  if (t.cut) dropImport(t.cut).catch(() => {});
  saveTemplates(store);
  menu = 0;
  ring = clamp(ring, 0, Math.max(shown().length - 1, 0));
  turn = ring - page() * RING;
  dress();
}

/** a look kept as a new design and put on, for a phone with nothing to change in edit */
function keep(l: Look) {
  const t: Template = { ...copyLook(l), phone: card.id, edited: new Date().toISOString() };
  store.list.push(t);
  putOn(store.list.length - 1);
  ring = edited().indexOf(t);
  saveTemplates(store);
  wear(t);
}
/** the open phone's designs on the ring, from its page */
function toCases() {
  from = 'detail';
  openCases(0.1);
}

/** edit opens on a copy of look; A saves it over design at, or as a new design when at is -1 */
function startEdit(look: Look, at: number) {
  back = view === 'detail' ? 'detail' : 'cases';
  draft = copyLook(look);
  editing = at;
  origin = copyLook(look);
  past = [];
  leaving = false;
  orbit.yaw = orbit.tilt = 0;
  psel = 0;
  adding = false;
  osel = -1;
  moving = null;
  placeGhost();
  menu = 0;
  view = 'edit';
  wear(draft);
}

// the url: the page and what is picked on it, so a reload or a link lands there; a draft or an open menu is not kept.
// Off the front page one extra history entry sits on top, so the browser's back is B: it pops the entry, B runs, and the entry comes back while off the front page
let guarded = false;
let unguarding = false;
function route() {
  if (view === 'models' || view === 'info') return `${view}/${phones[msel].id}`;
  const at = card.id === theme.card ? '' : `/${card.id}`;
  if (view === 'cases') return `${gallery ? 'showcase' : 'cases'}${at}/${ring + 1}`;
  if (view === 'detail' || view === 'edit') return `${view}${at}`;
  return view === 'boot' ? '' : view;
}
function syncUrl() {
  if (unguarding) return;
  const r = route();
  const url = r ? `#${r}` : location.pathname + location.search;
  if (view !== 'boot' && !guarded) {
    history.pushState({ guard: true }, '', url);
    guarded = true;
  } else if (view === 'boot' && guarded) {
    // back on the front page by B: drop the extra entry, its popstate writes the url
    guarded = false;
    unguarding = true;
    history.back();
  } else if (decodeURIComponent(location.hash.slice(1)) !== r) history.replaceState(history.state, '', url);
}
addEventListener('popstate', () => {
  if (!history.state) return location.reload();
  if (unguarding) {
    unguarding = false;
    return syncUrl();
  }
  guarded = false;
  if (!busy && !flip) press('b');
  if (!busy) paint();
});
/** a link's page: in through its front page icon as a press would, then on to the page under it */
function arrive(r: string) {
  const [page, ...args] = r.split('/');
  const p = phones.find((p) => p.id === args[0] && (page !== 'cases' || args.length > 1)) ?? spec(theme.card);
  const other = p.id !== theme.card;
  const under = ['models', 'info', 'detail', 'showcase'].includes(page) || (other && ['cases', 'edit'].includes(page)) ? 'models' : page === 'cases' || page === 'edit' ? 'cases' : page === 'play' || page === 'rugged' ? page : null;
  if (!under) return;
  // with no designs the phone is off the front page, its cases are reached from the models
  let i = fronts().findIndex((f) => opens(f) === under);
  if (i < 0) i = fronts().findIndex((f) => opens(f) === 'models');
  if (i < 0) return;
  fsel = i;
  const pick = Math.max(parseInt(args[args.length - 1]) - 1, 0) || 0;
  msel = phones.indexOf(p);
  if (page === 'cases' && !other) ring = pick;
  enterFront();
  setTimeout(() => {
    if (page === 'info') {
      view = 'info';
      return paint();
    }
    if (view === 'models' && page !== 'models') press('a');
    // the showcase's designs may still be loading on a cold start
    if (page === 'showcase') opened.then(() => inspoOpen() && press('y'));
    if (page === 'cases' && other)
      opened.then(() => {
        if (view !== 'detail' || !edited().length) return;
        toCases();
        ring = clamp(pick, 0, edited().length - 1);
        paint();
      });
  }, 400);
}

/** a key while the command list is open */
function command(k: Press) {
  if (menu === 4) return;
  if (k === 'b') {
    sfx.cancel();
    // back one level, the cursor on the row that opened it
    cmd = menu === 1 || menu === 5 ? 0 : opener;
    menu = menu === 1 || menu === 5 ? 0 : 1;
    if (view === 'detail' && !menu) {
      view = 'models';
    }
    return paint();
  }
  if (k === 'y') {
    if (!inspoOpen()) return;
    sfx.confirm();
    gallery = true;
    ring = 0;
    openCases(0.1);
    tryOn();
    return paint();
  }
  if (k !== 'a') return;
  if (menu === 3) {
    if (yes) {
      sfx.confirm();
      remove();
      if (view === 'detail') menu = 1;
      cmd = 0;
    } else {
      sfx.cancel();
      menu = 1;
      cmd = opener;
    }
    return paint();
  }
  const r = rows()[cmd];
  if (!r?.[2]) return sfx.cancel();
  sfx.confirm();
  // a look is read once at load: keep it, drop any ?theme=, reload
  if (menu === 5) {
    if (r[0] === 'motion') {
      toggleStill();
      return paint();
    }
    if (r[0] === 'sound') {
      sfx.toggleMute();
      return paint();
    }
    if (r[0] === 'arrange') {
      menu = 0;
      paint();
      return arrange.open(named(fronts()[fsel]));
    }
    if (r[0] === themeLook) {
      menu = 0;
      return paint();
    }
    localStorage.setItem('case.theme', r[0]);
    location.replace(location.pathname);
    return;
  }
  const i = view === 'detail' ? store.worn : tpl();
  const t = store.list[i];
  if (r[0] === 'new') editable() ? startEdit(starts[0].look, -1) : keep(starts[0].look);
  else if (r[0] === 'cases') toCases();
  else if (r[0] === 'edit') startEdit(t, i);
  else if (r[0] === 'engrave') return void engraveCase(t);
  else if (r[0] === 'copy') editable() ? startEdit(t, -1) : keep(t);
  else if (r[0] === 'print' && !theme.order) print();
  else if (r[0] === 'print' || r[0] === 'delete') {
    opener = cmd;
    menu = r[0] === 'print' ? 2 : 3;
    cmd = 0;
    yes = false;
  } else if (r[0] === 'export') print();
  else mail();
  paint();
}

function press(k: Press) {
  if (busy || flip) return;
  if (arrange.on) return k === 'b' ? arrange.close() : undefined;
  if (inTool()) return play.press(k);
  // + belongs to the playground alone
  if (k === 'plus') return;
  if (view === 'boot') {
    if (menu) return command(k);
    if (k === 'x') {
      sfx.confirm();
      menu = 5;
      cmd = looks.indexOf(themeLook as (typeof looks)[number]);
      return paint();
    }
    if (k === 'y') {
      sfx.confirm();
      return arrange.open(named(fronts()[fsel]));
    }
    if (k === 'a') return enterFront();
    if (k === 'b' && atlas) location.href = atlas;
    return;
  }
  if (view === 'models') {
    if (k === 'b') return leave();
    if (k === 'x') {
      sfx.confirm();
      view = 'info';
      return paint();
    }
    if (k !== 'a') return;
    if (!READY.has(phones[msel].id)) return sfx.cancel();
    sfx.confirm();
    opened = openPhone(phones[msel]);
    view = 'detail';
    menu = 1;
    cmd = 0;
    // detail's rows work on the worn design
    ring = Math.max(edited().indexOf(store.list[store.worn]), 0);
  } else if (view === 'detail') return command(k);
  else if (view === 'cases') {
    if (menu) return command(k);
    if (gallery) {
      if (k === 'a') {
        sfx.confirm();
        peek = false;
        startEdit(creations[ring].look, -1);
      } else if (k === 'x' || (k === 'b' && peek)) {
        sfx[peek ? 'cancel' : 'confirm']();
        peek = !peek;
      } else if (k === 'b') {
        sfx.cancel();
        gallery = false;
        dress();
        ring = Math.max(edited().indexOf(store.list[store.worn]), 0);
        view = 'detail';
        menu = 1;
        cmd = 0;
      } else return sfx.cancel();
      return paint();
    }
    if (k === 'b') {
      if (from === 'boot') return leave();
      sfx.cancel();
      view = 'detail';
      menu = 1;
      cmd = 0;
      msel = models.indexOf(fit);
      ring = Math.max(edited().indexOf(store.list[store.worn]), 0);
    } else if (k === 'x') {
      if (!shown().length) return sfx.cancel();
      sfx.confirm();
      menu = 1;
      cmd = 0;
    } else if (k === 'a') {
      // A puts the picked design on the phone; on the bare phone it opens the model's detail, where New is
      const i = tpl();
      if (i >= 0 && i === store.worn) return sfx.cancel();
      sfx.confirm();
      putOn(i);
      saveTemplates(store);
      dress();
      if (i < 0) {
        msel = models.indexOf(fit);
        view = 'detail';
        menu = 1;
        cmd = 0;
      }
    }
  } else if (view === 'edit') {
    if (!draft) return;
    // B on a changed draft asks first: B again drops it, anything else keeps editing
    if (leaving) {
      leaving = false;
      if (k !== 'b') {
        sfx.tick();
        return paint();
      }
    } else if (k === 'b' && !adding && !moving && osel < 0 && origin && !sameLook(draft, origin)) {
      sfx.cancel();
      leaving = true;
      return paint();
    }
    // the add list: A opens the picked group, then adds the picked part on its parts.json op; B goes back a level, then shuts the list
    if (adding) {
      const groups = addGroups();
      if (agroup === null) {
        if (k === 'a' && groups[asel]) {
          sfx.confirm();
          agroup = groups[asel];
          asel = 0;
        } else if (k === 'b') {
          sfx.cancel();
          adding = false;
        } else return;
        return paint();
      }
      const r = addRows()[asel];
      if (k === 'a' && r) {
        sfx.confirm();
        setOp(r.name, r.def, addOp(r));
        psel = partRows().findIndex((x) => x.name === r.name) + 1;
      } else if (k === 'b') {
        sfx.cancel();
        // a lone group opened straight away; there is no group list to go back to
        if (groups.length > 1) {
          asel = Math.max(groups.indexOf(agroup), 0);
          agroup = null;
          return paint();
        }
      } else return;
      adding = false;
      return paint();
    }
    // X's list: A does the picked row, B or X shuts it
    if (osel >= 0) {
      const o = options()[osel];
      if (k !== 'a' && k !== 'b' && k !== 'x') return;
      osel = -1;
      if (k !== 'a' || !o?.[1]()) sfx.cancel();
      else sfx.confirm();
      placeGhost();
      return paint();
    }
    if (k === 'x') {
      if (!options().length) return sfx.cancel();
      sfx.confirm();
      osel = 0;
      return paint();
    }
    // moving: A places the part and solves, B puts it back, L R turn it, ZL ZR sink and raise it
    if (moving) {
      const m = moving;
      if (k === 'a') {
        sfx.confirm();
        moving = null;
        if (m.at.some((v, i) => v !== m.from[i])) {
          mark();
          setMove(m.name, m.at);
          wear(draft);
        }
      } else if (k === 'b') {
        sfx.cancel();
        moving = null;
      } else if (k === 'l' || k === 'r') {
        if (side) return sfx.cancel();
        if (!turnBy(k === 'l' ? 1 : -1)) return sfx.cancel();
        sfx.tick();
      } else if (k === 'zl' || k === 'zr') {
        const [x, y, a, z = 0] = m.at;
        if (!shift([x, y, a, z + (k === 'zr' ? 1 : -1) * OUT * (m.snap ? GRID : FINE)])) return sfx.cancel();
        sfx.tick();
      }
      placeGhost();
      return paint();
    }
    // Y opens the add list from any row
    if (k === 'y') {
      if (!addable().length) return sfx.cancel();
      sfx.confirm();
      adding = true;
      asel = 0;
      agroup = addGroups().length > 1 ? null : addGroups()[0];
      return paint();
    }
    // A works the picked row: a part moves, Undo steps back, Save saves; the start row steps the creations
    if (k === 'a') {
      const kind = rowKind();
      if (kind === 'start') {
        const next = nextCreation();
        if (!next) return sfx.cancel();
        sfx.confirm();
        mark();
        draft = copyLook(next.look);
        wear(draft);
        return paint();
      }
      if (kind === 'part') {
        sfx.confirm();
        return void startMove(partRows()[psel - 1].name);
      }
      if (kind === 'undo') {
        if (undo()) sfx.tick();
        else sfx.cancel();
        return paint();
      }
      sfx.confirm();
      const old = store.list[editing];
      const t: Template = { ...old, phone: card.id, style: draft.style, ops: draft.ops, moves: draft.moves, edited: new Date().toISOString() };
      // the engraving was cut from the old parts: new ones start plain, unchanged ones keep it
      if (old?.cut && keyOf({ ...old, cut: undefined }) !== keyOf({ ...t, cut: undefined })) delete t.cut, delete t.engraved;
      if (old && !sameLook(old, t)) delete t.printed;
      if (old) {
        dropItem(old);
        store.list[editing] = t;
      } else store.list.push(t);
      putOn(store.list.indexOf(t));
      // a remix saved from the showcase page lands on the user's own cases
      gallery = false;
      ring = edited().indexOf(t);
    } else if (k === 'b') {
      sfx.cancel();
      dress();
    } else return;
    draft = null;
    moving = null;
    placeGhost();
    saveTemplates(store);
    view = back;
    if (view === 'cases') tryOn();
    if (back === 'detail') {
      menu = 1;
      cmd = 0;
    }
  } else if (view === 'info') {
    if (k !== 'b') return;
    sfx.cancel();
    view = 'models';
  }
  paint();
}

function move(dx: number, dy: number) {
  if (busy || flip) return;
  if (arrange.on) return arrange.nudge(dx, dy);
  if (inTool()) return play.move(dx, dy);
  if (view === 'boot' && !menu) {
    const n = frontStep(dx, dy);
    if (n === fsel) return;
    fsel = n;
  } else if (view === 'models') {
    const n = msel + dx;
    if (!dx || n < 0 || n >= models.length) return;
    msel = n;
  } else if (view === 'edit') {
    // ↑/↓ pick a row; ← → on the start row change the start, on the part row step the parts; in Y's and X's lists ↑/↓ pick a row
    // moving, the arrows step the part one grid line, or a fine step when free, the way they point on screen
    if (!draft) return;
    leaving = false;
    const parts = partRows();
    if (osel >= 0) {
      const n = clamp(osel + dy, 0, options().length - 1);
      if (n === osel) return;
      osel = n;
    } else if (moving) {
      const v = toCase(dx, dy);
      const big = Math.max(...v.map(Math.abs));
      const step = moving.snap ? GRID : FINE;
      const d = v.map((t) => (Math.abs(t) > big / 2 ? Math.sign(t) * step : 0));
      const a = moving.at;
      if (!shift([a[0] + d[0], a[1] + d[1], a[2], (a[3] ?? 0) + d[2]])) return sfx.cancel();
    } else if (adding) {
      const n = clamp(asel + dy, 0, (agroup === null ? addGroups() : addRows()).length - 1);
      if (!dy || n === asel) return;
      asel = n;
    } else if (dy) {
      const n = rowStep(dy);
      if (n === psel) return;
      psel = n;
    } else if (!psel) {
      if (starts.length < 2) return;
      mark();
      // a changed draft or a creation steps from the first start
      const at = Math.max(starts.findIndex((s) => sameLook(s.look, draft!)), 0);
      draft = copyLook(starts[(at + dx + starts.length) % starts.length].look);
      wear(draft);
    } else {
      if (parts.length < 2 || !parts[psel - 1]) return;
      psel = ((psel - 1 + dx + parts.length) % parts.length) + 1;
    }
  } else if (view === 'info' || menu === 4) return;
  else if (menu === 3) yes = !yes;
  else if (menu) {
    // up and down step over the rows that cannot be picked
    const r = rows();
    if (!dy) return;
    let n = cmd;
    do n = (n + dy + r.length) % r.length;
    while (!r[n][2] && n !== cmd);
    if (n === cmd) return;
    cmd = n;
  } else {
    // ←/→ turn the ring, ↑/↓ change its page
    const n = shown().length;
    const p = page();
    const m = Math.min(RING, n - p * RING);
    if (!n) return;
    if (dx) {
      const r = p * RING + ((ring - p * RING + dx + m) % m);
      if (r === ring) return;
      ring = r;
    } else {
      const q = clamp(p + dy, 0, Math.ceil(n / RING) - 1);
      if (q === p) return;
      ring = q * RING;
      openCases(0);
    }
    tryOn();
  }
  sfx.tick();
  paint();
}

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  // the arrange panel's own fields keep their keys, Esc aside
  if (arrange.on && k !== 'escape' && e.target instanceof HTMLElement && e.target.closest('#arrange')) return;
  const map: Record<string, () => void> = {
    arrowleft: () => move(-1, 0),
    arrowright: () => move(1, 0),
    arrowup: () => move(0, -1),
    arrowdown: () => move(0, 1),
    enter: () => press('a'),
    a: () => press('a'),
    ' ': () => press('a'),
    escape: () => press('b'),
    backspace: () => press('b'),
    b: () => press('b'),
    x: () => press('x'),
    y: () => press('y'),
    l: () => press('l'),
    r: () => press('r'),
    m: sfx.toggleMute,
    q: () => (toggleStill(), sfx.tick(), paint()),
    '+': () => press('plus'),
    '=': () => press('plus'),
    '-': resetMove,
    z: () => {
      if (view !== 'edit' || !draft || moving || adding || !undo()) return sfx.cancel();
      sfx.tick();
      paint();
    },
  };
  // the browser's own chords stay the browser's; naming in the playground takes the keys it types; a held key repeats only where a step should
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // a button reached with Tab takes its own Enter and Space
  if ((k === 'enter' || k === ' ') && e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) return;
  if (inTool() && !busy && play.type(e.key)) return e.preventDefault();
  // shift with ↑ ↓ is ZR and ZL: the playground's up and down
  if (e.shiftKey && (k === 'arrowup' || k === 'arrowdown')) {
    e.preventDefault();
    return press(k === 'arrowup' ? 'zr' : 'zl');
  }
  if (e.repeat && !k.startsWith('arrow') && k !== 'l' && k !== 'r') return;
  if (map[k]) {
    e.preventDefault();
    map[k]();
  }
});
// the playground's shelf tells a tap of A from a hold, so it hears A let go
addEventListener('keyup', (e) => {
  if (inTool() && ['enter', 'a', ' '].includes(e.key.toLowerCase())) play.release();
});
// a controller works the page as the keys do: the standard mapping's face buttons, shoulders and triggers press, the d-pad and the left stick move,
// the right stick turns the playground's bed. A held direction, shoulder or trigger repeats after HOLD, then every AGAIN; held is each one's next repeat time
const PAD: Press[] = ['a', 'b', 'x', 'y', 'l', 'r', 'zl', 'zr'];
const DIR: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const REPEAT = new Set(['l', 'r', 'zl', 'zr']);
const HOLD = 0.4, AGAIN = 0.08, DEAD = 0.2;
const held = new Map<string, number>();
function pad(now: number, dt: number) {
  // Steam adds a standard virtual pad beside the raw one it reads; the standard one wins, or both would press
  const all = navigator.getGamepads?.().filter((g) => g?.connected) ?? [];
  const p = all.find((g) => g!.mapping === 'standard') ?? all[0];
  if (!p) return;
  const b = (i: number) => !!p.buttons[i]?.pressed;
  const [x = 0, y = 0, rx = 0, ry = 0] = p.axes;
  if (inTool() && Math.hypot(rx, ry) > DEAD) play.drag(rx * dt * 300, ry * dt * 300, 0, 0, play.stickRises);
  // R3, the right stick's click, and + or Start are 11 and 9 on the standard mapping and on the raw pads seen so far
  if (b(11) && !held.has('r3') && inTool()) play.stickSwap(), paint();
  if (b(11)) held.set('r3', now);
  else held.delete('r3');
  if (b(9) && !held.has('plus')) press('plus');
  if (b(9)) held.set('plus', now);
  else held.delete('plus');
  const standard = p.mapping === 'standard';
  const [hl, hr, hu, hd] = standard ? [false, false, false, false] : hat(p.axes);
  const on: Record<string, boolean> = { left: b(14) || hl || x < -STICK, right: b(15) || hr || x > STICK, up: b(12) || hu || y < -STICK, down: b(13) || hd || y > STICK };
  const at = buttons(p);
  PAD.forEach((k, i) => (on[k] = b(at[i])));
  for (const k in on) {
    const next = held.get(k);
    if (!on[k]) {
      if (k === 'a' && held.has(k) && inTool()) play.release();
      held.delete(k);
    } else if (next === undefined || ((k in DIR || REPEAT.has(k)) && now >= next)) {
      held.set(k, now + (next === undefined ? HOLD : AGAIN));
      // a pad press resumes the sound where the browser counts it as a gesture
      sfx.unlock();
      if (k in DIR) move(...DIR[k]);
      else press(k as Press);
    }
  }
}

// a changed draft is lost with the tab, so closing it asks
addEventListener('beforeunload', (e) => {
  if (view === 'edit' && draft && origin && !sameLook(draft, origin)) e.preventDefault();
});

// audio may only start inside a gesture
// every gesture resumes it: a browser that suspends it on focus loss (Steam's overlay) only lets a gesture start it again
addEventListener('pointerdown', sfx.unlock, { capture: true });
addEventListener('keydown', sfx.unlock, { capture: true });

// touch: tap picks, a second tap on the picked icon is A; vertical drag scrolls the grid,
// on the cases and detail pages a touch holds the phone and a drag turns and tips it, let go mid-swipe and it flings on
const ray = new THREE.Raycaster();
const canvas = $('view');
/** the front thing under a window point */
function frontAt(x: number, y: number) {
  ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera);
  const shown = fronts(), hit = ray.intersectObjects(shown.map((i) => front[i].holder), true)[0];
  let o: THREE.Object3D | undefined = hit?.object;
  while (o?.parent && o.parent !== scene) o = o.parent;
  return shown.find((i) => front[i].holder === o);
}
const arrange = arranger(canvas, {
  now: () => (portrait() ? 'tall' : 'wide'),
  plan: (name) => plans[name === 'tall' ? 1 : 0],
  changed: (name) => {
    setStage(plans[name === 'tall' ? 1 : 0]);
    fsel = clamp(fsel, 0, fronts().length - 1);
  },
  at: stageAt,
  mm: () => (2 * D * T) / innerHeight / stageK(),
  hit: (x, y) => {
    const i = frontAt(x, y);
    return i === undefined ? null : named(i);
  },
  picked: (name) => {
    const i = fronts().findIndex((f) => named(f) === name);
    if (i >= 0) fsel = i;
    paint();
  },
});
/** radians per pixel dragged across the open phone */
const TURN = 0.012;
let down: { x: number; y: number; last: number; lastY: number; t: number; v: number; from?: Move } | null = null;
// two fingers on the playground pinch its bed's zoom
const touches = new Map<number, [number, number]>();
const spread = () => {
  const [a, b] = [...touches.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
};
canvas.addEventListener('pointerdown', (e) => {
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  down = { x: e.clientX, y: e.clientY, last: e.clientX, lastY: e.clientY, t: e.timeStamp, v: 0 };
  // one pointer on a playground shelf icon lifts it, for a drag onto the bed
  if (inTool() && touches.size === 1) play.lift(...ndc(e));
  if ((view === 'cases' || view === 'detail') && menu < 2) {
    grab = true;
    fling = 0;
  }
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!down) return;
  if (moving && view === 'edit') {
    // a drag carries the ghost from where the touch found it
    const [x, y, z] = toCase(e.clientX - down.x, e.clientY - down.y);
    const f = (down.from ??= [...moving.at]);
    shift([f[0] + x, f[1] + y, moving.at[2], (f[3] ?? 0) + z]);
    paint();
  } else if (inTool() && touches.size === 2 && touches.has(e.pointerId)) {
    // two fingers pinch the zoom and, moving together, raise the bed
    const was = spread();
    const mid = () => [...touches.values()].reduce((y, t) => y + t[1] / 2, 0);
    const midWas = mid();
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (was > 0) play.zoomBy(spread() / was);
    play.drag(0, mid() - midWas, 0, 0, true);
  } else if (inTool() && play.carryTo(...ndc(e))) {
    // a lifted icon out over the bed rides the pointer
  } else if (inTool()) {
    // the drag acts where it started: over the shelf it scrolls, over the bed it turns, or with shift or the right button raises it
    play.drag(e.clientX - down.last, e.clientY - down.lastY, down.x / innerWidth, down.y / innerHeight, e.shiftKey || (e.buttons & 2) > 0);
    down.last = e.clientX;
    down.lastY = e.clientY;
  } else if (view === 'models') {
    // the row follows the finger, never past its ends
    drag = clamp((e.clientX - down.x) / (STEP() * innerWidth), msel - models.length + 1, msel);
  } else if (view === 'edit') {
    orbit.yaw = clamp(orbit.yaw + (e.clientX - down.last) * TURN, -3, 3);
    orbit.tilt = clamp(orbit.tilt + (e.clientY - down.lastY) * TURN, -0.7, 0.7);
    down.last = e.clientX;
    down.lastY = e.clientY;
  } else if (grab) {
    const dx = (e.clientX - down.last) * TURN;
    fit.spin += dx;
    fit.tilt = clamp(fit.tilt + (e.clientY - down.lastY) * TURN, -0.7, 0.7);
    down.v = dx / Math.max((e.timeStamp - down.t) / 1000, 1e-3);
    down.last = e.clientX;
    down.lastY = e.clientY;
    down.t = e.timeStamp;
  }
});
/** a pointer's place in view fractions -1 to 1, y up */
const ndc = (e: PointerEvent): [number, number] => [(e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1];
const untouch = (e: PointerEvent) => {
  if (inTool() && touches.size === 1) play.drop(...ndc(e));
  touches.delete(e.pointerId);
};
// the right button drags the playground's bed up and down, so its menu stays shut there
canvas.addEventListener('contextmenu', (e) => inTool() && e.preventDefault());
canvas.addEventListener('pointerup', untouch);
canvas.addEventListener('pointercancel', (e) => {
  touches.delete(e.pointerId);
  if (inTool()) play.drop();
});
canvas.addEventListener(
  'wheel',
  (e) => {
    if (!inTool()) return;
    e.preventDefault();
    play.wheel(e.deltaY + e.deltaX, e.clientX / innerWidth, e.clientY / innerHeight);
  },
  { passive: false },
);
canvas.addEventListener('pointercancel', () => {
  down = null;
  drag = 0;
  grab = false;
});
canvas.addEventListener('pointerup', (e) => {
  const d = down;
  down = null;
  if (!d) return;
  if (grab) {
    grab = false;
    // a swipe still moving at release carries on, a held stop does not
    if (e.timeStamp - d.t < 80) fling = clamp(d.v - idle(), -30, 30);
  }
  const dx = e.clientX - d.x;
  if (drag) {
    // a swipe lands on the nearest phone, a quick flick at least one along
    const n = clamp(Math.round(msel - drag - (e.timeStamp - d.t < 250 ? Math.sign(drag) * 0.4 : 0)), 0, models.length - 1);
    drag = 0;
    if (n !== msel) {
      msel = n;
      sfx.tick();
      paint();
    }
    return;
  }
  if (Math.hypot(dx, e.clientY - d.y) > 8) return;
  if (inTool()) return play.tap((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (view === 'edit' && draft && !moving && !adding && osel < 0) {
    // a tap picks the part there, on the picked one it is A
    void partAt(e.clientX, e.clientY).then((i) => {
      if (i < 0 || moving || adding || osel >= 0) return;
      leaving = false;
      if (i + 1 === psel) return press('a');
      psel = i + 1;
      sfx.tick();
      paint();
    });
    return;
  }
  const list = view === 'boot' ? fronts().map((i) => front[i]) : view === 'models' ? models : view === 'cases' && !menu ? shown() : [];
  if (!list.length) return;
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const hit = ray.intersectObjects(list.filter((it) => it.holder.visible).map((it) => it.holder), true)[0];
  if (!hit) return;
  let o: THREE.Object3D = hit.object;
  while (o.parent && o.parent !== scene) o = o.parent;
  const i = list.findIndex((it) => it.holder === o);
  if (i < 0) return;
  const cur = view === 'boot' ? fsel : view === 'models' ? msel : ring;
  if (i === cur) return press('a');
  if (view === 'boot') fsel = i;
  else if (view === 'cases') {
    ring = i;
    tryOn();
  }
  else {
    msel = i;
  }
  sfx.tick();
  paint();
});

if (import.meta.env.DEV)
  picker(
    () => (menu ? `${view} menu ${menu}` : view),
    (x, y) => {
      const named: [Item, string][] = [
        ...models.map((it, i): [Item, string] => [it, `model ${phones[i].id}`]),
        ...front.map((it, i): [Item, string] => [it, `front ${theme.front[i].icon}`]),
        ...[...items].map(([t, it]): [Item, string] => [it, `case ${designName(t)}`]),
      ].filter(([it]) => it.holder.visible && it.opacity > 0.05);
      ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), camera);
      const hit = ray.intersectObjects(named.map(([it]) => it.holder), true)[0];
      let o = hit?.object;
      while (o?.parent && o.parent !== scene) o = o.parent;
      const n = named.find(([it]) => it.holder === o);
      return n ? { name: `${n[1]} (3D)`, rect: screenRect(n[0].holder, camera) } : null;
    },
  );

// the lists show as many rows as the window fits, so a resize paints them again
addEventListener('resize', () => (layout(), paint()));
msel = models.indexOf(fit);
layout();
models.forEach((it, i) => it.pos.copy(gone(i).pos));
/** the last openPhone, for a link that waits on it */
let opened = openPhone(card);
front.forEach((it, i) => {
  const t = frontTarget(i);
  it.pos.copy(t.pos);
  it.scale = t.scale;
});
camera.position.copy(camAt());
fromPage();
lift(300);
paint();
// the phone's cases have to be in, or a link to them finds no icon to go in through
void opened.catch(() => {}).then(() => view === 'boot' && !busy && !menu && arrive(start));
