// edit: a design's parts put on, joined, cut and moved on the open phone; main.ts hands it the keys and the pointer while view is 'edit'
import * as THREE from 'three';
import theme from './theme';
import * as sfx from './sound';
import { button, ink$, li, shoulder, type Press } from './glyph';
import { FEATURED, isSet, loadMy, MY, partSolid, placing, seat, SINK, solid, type Design as Look } from './cases';
import type { Move, Moves, Op, Part } from './parts';

type Start = { name: string; look: Look };
type Deps = {
  camera: THREE.PerspectiveCamera;
  caseMesh: THREE.Mesh;
  /** true while edit is the page shown */
  open: () => boolean;
  paint: () => void;
  /** the open phone */
  card: () => { id: string };
  /** what the start row steps, and the finished designs A on it steps */
  starts: () => Start[];
  creations: () => Start[];
  setParts: Map<string, Part[]>;
  myList: () => Part[];
  copyLook: (l: Look) => Look;
  sameLook: (a: Look, b: Look) => boolean;
  lookName: (l: Look) => string;
  /** puts a look on the phone, solved */
  wear: (l: Look) => void;
  /** keeps the draft over design at, -1 a new one */
  save: (draft: Look, at: number) => void;
  /** the phone's own design back on it, the draft dropped */
  drop: () => void;
  /** back to the page edit opened from */
  close: () => void;
};

const S = theme.strings;
const C = theme.colors;
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
// edit's move: the part where it will go, drawn over the case, and the grid it snaps to
// the ghost is lit and drawn once per pixel: its depth-only copy goes first, so its own far faces do not stack into blotches
// and the phone hides what sinks into it; the case writes no depth, so the ghost shows through the case
const ghostCut: THREE.Plane[] = [];
export const ghost = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshStandardMaterial({ color: C.pick, emissive: C.pick, emissiveIntensity: 0.35, roughness: 0.6, transparent: true, opacity: 0.6, depthWrite: false, clippingPlanes: ghostCut }),
);
ghost.matrixAutoUpdate = false;
const ghostDepth = new THREE.Mesh(ghost.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, clippingPlanes: ghostCut }));
ghostDepth.layers.set(1);
ghost.add(ghostDepth);
const setGhost = (g: THREE.BufferGeometry) => (ghost.geometry = ghostDepth.geometry = g);
export const snapGrid = new THREE.LineSegments(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: C.pick, transparent: true, opacity: 0.22, depthTest: false, depthWrite: false }),
);
for (const o of [ghost, snapGrid]) {
  o.layers.set(1);
  o.visible = false;
  o.renderOrder = 2;
}

export function editor(d: Deps) {
  const { camera, caseMesh, paint, setParts, myList, copyLook, sameLook, lookName, wear } = d;
  let draft: Look | null = null; // the case being made; nothing is saved until A
  let editing = -1; // the design A saves over, -1 a new one
  let psel = 0; // 0 the start row, then the parts added, all in one row, then undo and save
  let osel = -1; // the picked row of X's list, -1 while it is shut
  let adding = false; // Y opened the list of parts not yet added
  let asel = 0; // the picked row of that list
  let agroup: string | null = null; // the group of parts that list shows; null while it lists the groups
  let past: Look[] = []; // the draft before each change, newest last; Undo takes one back
  let origin: Look | null = null; // the look it opened on; B on a draft off it asks before dropping it
  let leaving = false; // B asked once, a second B drops the draft
  const orbit = { yaw: 0, tilt: 0 }; // a drag turns the phone to look round the case; a move starts square-on
  // Y on a part moves and turns it on the back; at is its place, from what B puts back, snap steps it on the grid and by ANGLE;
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

  /** the bar: what A does on the picked row, B, and X on a part; a move's other controls are rows beside the phone */
  function bar(): [Press, string][] {
    if (leaving) return [['a', S.stay], ['b', S.discard]];
    if (adding) return [['a', agroup === null ? S.enter : S.add], ['b', S.back]];
    if (osel >= 0) return [['a', S.enter], ['b', S.close]];
    if (moving) return [['a', S.place], ['b', S.cancel], ['x', S.options], ...(side ? [] : [['zl', ''], ['zr', S.lift]] as [Press, string][])];
    const k = rowKind();
    const x = { start: nextCreation() ? S.inspo : '', part: S.move, undo: S.undo, save: S.save }[k];
    return [...(x ? [['a', x] as [Press, string]] : []), ['b', S.back], ...(k === 'part' ? [['x', S.options] as [Press, string]] : []), ...(addable().length ? [['y', S.addPart] as [Press, string]] : [])];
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
    const next = d.creations()[(d.creations().findIndex((c) => sameLook(c.look, draft!)) + 1) % d.creations().length];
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
    if (!d.open() || draft?.style !== style) return -1;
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
    const url = mine ? `${d.card().id}|${style}|${name}|${loadMy()[name]?.version}` : `glb/${d.card().id}/${style}/${name}.glb`;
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
    if (!d.open() || draft?.style !== style) return;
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
  const wanted = () => (d.open() && draft && !moving ? (adding ? addRows()[asel] : partRows()[psel - 1]) : undefined);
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
    if (!d.open() || !moving) return;
    if (!shift([0, 0, 0, 0])) return sfx.cancel();
    sfx.tick();
    paint();
  }
  const opName: Record<Op, string> = { base: '', union: S.union, difference: S.difference, off: S.off };

  /** the rows beside the phone: Y's list, X's list, a move's controls, or the start, the part, undo and save; a tap picks a row, a tap on the picked row is A, ‹ › step it as ← → do */
  function rows(windowed: (rows: [HTMLElement, boolean][]) => HTMLElement[]): HTMLElement[] {
    if (!draft) return [];
    // X's list; a tap on a row does it
    const optRows = () => options().map(([s], i) => button(s, i === osel, () => ((osel = i), press('a'))));
    if (adding) {
      // Y's list: the groups, then one group's parts; a tap picks a row, a part shows on the case, a second tap is A
      const list = agroup === null ? addGroups().map((g) => `${g}  ${addable().filter((r) => groupOf(r.name) === g).length}`) : addRows().map((r) => `${partName(r.name)}  ${opName[addOp(r)]}`);
      return [
        li(ink$('p', agroup ?? S.addTitle, 'title')),
        ...windowed(
          list.map((s, i): [HTMLElement, boolean] => {
            const b = ink$('button', s, i === asel ? 'on' : '');
            b.onclick = () => (i === asel ? press('a') : (sfx.tick(), (asel = i), paint()));
            return [li(b), i === asel];
          }),
        ),
      ];
    }
    if (!moving && osel >= 0) {
      const p = partRows()[psel - 1];
      return [li(ink$('p', `${partName(p.name)}  ${opName[p.op]}`, 'title')), ...optRows()];
    }
    if (moving) {
      // a move: where the part is, then its controls, each with the button that also works it
      const at = moving.at;
      // the back faces the camera, so x to the right on screen and z up off the back are both minus in the case's frame
      const x = -at[0], z = OUT * (at[3] ?? 0);
      const pos: [string, number][] = side ? [['y', at[1]], ['z', z]] : [['x', x], ['y', at[1]], ...(z ? [['z', z] as [string, number]] : [])];
      const turn = document.createElement('li');
      turn.append(ink$('p', S.turn, 'name'), shoulder('l', S.turn, press), ink$('p', `${at[2]}°`, 'value'), shoulder('r', S.turn, press));
      return [
        li(ink$('p', partName(moving.name), 'title')),
        li(ink$('p', `${pos.map(([a, v]) => `${a} ${mm(v)}`).join('   ')} mm`, 'read')),
        ...(side ? [] : [turn]),
        ...optRows(),
      ];
    }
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
    return [
      ...windowed([
        [editRow(0, S.start, lookName(draft), '', d.starts().length > 1), !psel],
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
    ];
  }

  /** opens on a copy of look; Save puts it over design at */
  function start(look: Look, at: number) {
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
    wear(draft);
  }
  const changed = () => !!draft && !!origin && !sameLook(draft, origin);

  function press(k: Press) {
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
      d.save(draft, editing);
    } else if (k === 'b') {
      sfx.cancel();
      d.drop();
    } else return;
    draft = null;
    moving = null;
    placeGhost();
    d.close();
  }

  // ↑/↓ pick a row; ← → on the start row change the start, on the part row step the parts; in Y's and X's lists ↑/↓ pick a row
  // moving, the arrows step the part one grid line, or a fine step when free, the way they point on screen
  function move(dx: number, dy: number) {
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
      if (d.starts().length < 2) return;
      mark();
      // a changed draft or a creation steps from the first start
      const at = Math.max(d.starts().findIndex((s) => sameLook(s.look, draft!)), 0);
      draft = copyLook(d.starts()[(at + dx + d.starts().length) % d.starts().length].look);
      wear(draft);
    } else {
      if (parts.length < 2 || !parts[psel - 1]) return;
      psel = ((psel - 1 + dx + parts.length) % parts.length) + 1;
    }
    sfx.tick();
    paint();
  }

  /** a tap picks the part there, on the picked one it is A */
  function tap(x: number, y: number) {
    if (!draft || moving || adding || osel >= 0) return;
    void partAt(x, y).then((i) => {
      if (i < 0 || moving || adding || osel >= 0) return;
      leaving = false;
      if (i + 1 === psel) return press('a');
      psel = i + 1;
      sfx.tick();
      paint();
    });
  }
  let held: Move | null = null; // the part's place when the touch began
  function grab() {
    held = moving && [...moving.at];
  }
  /** a drag carries the ghost from where the touch found it, px py on; false with no part in hand */
  function carry(px: number, py: number) {
    if (!moving) return false;
    const [x, y, z] = toCase(px, py);
    const f = (held ??= [...moving.at]);
    shift([f[0] + x, f[1] + y, moving.at[2], (f[3] ?? 0) + z]);
    paint();
    return true;
  }

  return {
    start, press, move, tap, grab, carry, bar, rows, showPart, clipGhost, resetMove, changed,
    title: (name: (at: number) => string) => (leaving ? S.discardAsk : editing >= 0 ? name(editing) : S.new),
    /** Undo from any row; false with nothing to undo, or a list or a move open */
    undo: () => !!draft && !moving && !adding && undo(),
    /** the phone's turn: edge-on for a side move, square-on for a flat one, else as it was dragged */
    pose: () => ({ yaw: moving ? (side ? -Math.PI / 2 : 0) : orbit.yaw, tilt: moving ? 0 : orbit.tilt }),
    turn(yaw: number, tilt: number) {
      orbit.yaw = clamp(orbit.yaw + yaw, -3, 3);
      orbit.tilt = clamp(orbit.tilt + tilt, -0.7, 0.7);
    },
  };
}
