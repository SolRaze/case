// the Engrave page: the part on the bed with its load drawn on it, marks set by tapping it, and the pattern, line weight and art that go into the cut.
// play.ts shows it and hands it the keys while its mode is 'engrave'; engrave.worker.ts does the work
import * as THREE from 'three';
import { openFile } from './pad';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import theme from './theme';
import * as sfx from './sound';
import { LINES, LOOKS, artOf, keepArt, type Art, type Recipe } from './engrave';
import type { Solid, Vec } from './load';
import type { Answer, Ask } from './engrave.worker';

const S = theme.strings;
const C = theme.colors;
const DEPTHS = [0.5, 0.75, 1, 1.3];
const BARES = [0, 0.06, 0.12, 0.2, 0.3];
const TOUCH = ['push', 'hold', 'art'] as const;
// the part here is dark whatever the theme's case colour: the load glows on it and a cut reads by its lit edges
const DARK = '#26262a';
const PX = 384; // the square imported art is read at
export const plain = (drop = false): Recipe => ({ marks: [], look: 'flow', line: 'regular', depth: 1, bare: 0.12, drop });
type RowId = 'look' | 'line' | 'depth' | 'bare' | 'touch' | 'art' | 'size' | 'turn' | 'go';

/** an image as ink: its see-through parts stay bare; an image with none is split by brightness, the ink whichever side its border is not */
async function inkOf(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = PX;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const w = img.naturalWidth || PX, h = img.naturalHeight || PX, k = (PX - 8) / Math.max(w, h);
    g.drawImage(img, (PX - w * k) / 2, (PX - h * k) / 2, w * k, h * k);
    const d = g.getImageData(0, 0, PX, PX).data, ink = new Uint8Array(PX * PX);
    const x0 = Math.ceil((PX - w * k) / 2) + 1, y0 = Math.ceil((PX - h * k) / 2) + 1, x1 = PX - 1 - x0, y1 = PX - 1 - y0;
    let clear = 0, all = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) all++, (clear += +(d[(y * PX + x) * 4 + 3] < 128));
    if (clear > all * 0.02) for (let i = 0; i < ink.length; i++) ink[i] = d[i * 4 + 3];
    else {
      const lum = (i: number) => 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2], hist = new Float64Array(256);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) hist[lum(y * PX + x) | 0]++;
      // Otsu: the split that leaves the two sides most unlike
      let best = 0, cut = 128, n = 0, sum = 0;
      const total = hist.reduce((t, v, i) => t + v * i, 0);
      hist.forEach((v, i) => {
        (n += v), (sum += v * i);
        const b = n && all - n ? n * (all - n) * (sum / n - (total - sum) / (all - n)) ** 2 : 0;
        if (b > best) (best = b), (cut = i);
      });
      let dark = 0, rim = 0;
      for (let x = x0; x <= x1; x++) for (const y of [y0, y1]) rim++, (dark += +(lum(y * PX + x) <= cut));
      for (let y = y0; y <= y1; y++) for (const x of [x0, x1]) rim++, (dark += +(lum(y * PX + x) <= cut));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ink[y * PX + x] = lum(y * PX + x) <= cut === dark < rim / 2 ? 255 : 0;
    }
    if (!ink.some((v) => v > 127)) throw new Error('empty');
    return ink;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function cutter(d: { world: THREE.Group; paint: () => void; ray: (x: number, y: number) => THREE.Raycaster }) {
  const root = new THREE.Group(); // in the part's own frame
  root.matrixAutoUpdate = false;
  root.visible = false;
  const heat = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  const done = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.4 }));
  const pins = new THREE.Group();
  const aim = new THREE.Mesh(new THREE.SphereGeometry(0.8, 12, 8), new THREE.MeshBasicMaterial({ color: C.glow, transparent: true, opacity: 0.6 }));
  root.add(heat, done, pins, aim);
  root.traverse((o) => o.layers.set(1));
  d.world.add(root);

  let worker: Worker | null = null;
  let id = 0, part: Solid | null = null, sent = -1, big = 100;
  const mid = new THREE.Vector3();
  let recipe = plain();
  let art: (Art & { name: string }) | null = null;
  let touch: (typeof TOUCH)[number] = 'push';
  let at = 0;
  /** what the worker is on, and what is asked next: a newer ask replaces it */
  let busy: Ask | null = null, next: Ask | null = null;
  let stats: { lighter: number; softer: number } | null = null, bad = false;
  let result: Solid | null = null;

  const pump = () => {
    if (busy || !next || !part) return;
    (busy = next), (next = null);
    if (!worker) {
      worker = new Worker(new URL('./engrave.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<Answer>) => land(e.data);
      worker.onerror = () => land({ error: 'worker' });
    }
    worker.postMessage(busy.id === sent ? busy : { ...busy, part });
    sent = busy.id;
  };
  function ask(cut: boolean) {
    bad = false;
    next = { id, recipe: structuredClone(recipe), arts: cut && art ? [art] : [], cut };
    pump();
    d.paint();
  }
  function land(a: Answer) {
    const job = busy;
    busy = null;
    // a load map behind a newer one, or anything for a part put away, is dropped
    if (job?.id === id && part && !(next && !job.cut)) {
      if ('error' in a) (bad = true), sfx.cancel();
      else if (!a.cut) {
        const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(a.pos, 3)).setIndex(new THREE.BufferAttribute(a.idx, 1));
        const cold = new THREE.Color(DARK), warm = new THREE.Color(C.pick), hot = new THREE.Color('#ffffff'), c = new THREE.Color(), col = new Float32Array(a.pos.length);
        a.load.forEach((v, i) => (v < 0.65 ? c.lerpColors(cold, warm, (v / 0.65) ** 2) : c.lerpColors(warm, hot, (v - 0.65) / 0.35)).toArray(col, i * 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        heat.geometry.dispose();
        heat.geometry = toCreasedNormals(g, Math.PI / 6);
      } else if (JSON.stringify(job.recipe) === JSON.stringify(recipe)) {
        result = { pos: a.pos, idx: a.idx };
        stats = { lighter: a.lighter, softer: a.softer };
        const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(a.pos, 3)).setIndex(new THREE.BufferAttribute(a.idx, 1));
        done.geometry.dispose();
        done.geometry = toCreasedNormals(g, Math.PI / 6);
        at = rowIds().indexOf('go');
        sfx.confirm();
      }
    }
    show();
    pump();
    d.paint();
  }
  /** a setting moved: the cut shown is no longer its cut, so the load comes back */
  function changed(load = false) {
    (result = null), (stats = null), (bad = false);
    show();
    if (load) ask(false);
  }
  function show() {
    done.visible = !!result;
    heat.visible = !result;
    pins.visible = !result;
    for (const p of [...pins.children]) pins.remove(p);
    const r = Math.max(1.2, big * 0.016);
    const pin = (p: Vec, color: string, size = r) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), new THREE.MeshBasicMaterial({ color }));
      m.position.set(...p);
      m.layers.set(1);
      pins.add(m);
    };
    for (const m of recipe.marks) pin(m.p, m.kind === 'push' ? C.pick : C.glow);
    if (art) {
      // the art's own outline, lying on the part
      const c = document.createElement('canvas');
      c.width = c.height = PX;
      const g = c.getContext('2d')!, img = g.createImageData(PX, PX);
      art.ink.forEach((v, i) => img.data.set([255, 255, 255, v], i * 4));
      g.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(c);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(art.size, art.size), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, opacity: 0.85 }));
      const n = new THREE.Vector3(...art.n), up = Math.abs(n.z) > 0.8 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      const y = up.addScaledVector(n, -up.dot(n)).normalize(), x = new THREE.Vector3().crossVectors(y, n);
      m.matrix.makeBasis(x, y, n).multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(art.turn))).setPosition(...art.p);
      m.matrix.decompose(m.position, m.quaternion, m.scale);
      m.position.addScaledVector(n, 0.3);
      m.layers.set(1);
      m.renderOrder = 3;
      pins.add(m);
    }
  }

  const rowIds = (): RowId[] => ['look', 'line', 'depth', 'bare', 'touch', 'art', ...(art ? (['size', 'turn'] as const) : []), 'go'];
  const value = (r: RowId) =>
    ({
      look: recipe.look === 'none' ? S.artOnly : S[recipe.look],
      line: S[recipe.line],
      depth: `${recipe.depth * 100}%`,
      bare: `${Math.round(recipe.bare * 100)}%`,
      touch: S[touch],
      art: art ? art.name : S.add,
      size: `${art?.size ?? 0} mm`,
      turn: `${art?.turn ?? 0}°`,
      go: '',
    })[r];
  const name: Record<RowId, string> = { look: S.pattern, line: S.lineWeight, depth: S.depth, bare: S.keepPlain, touch: S.tapMarks, art: S.art, size: S.size, turn: S.turn, go: '' };

  const round = <T>(l: readonly T[], v: T, by: number) => l[(l.indexOf(v) + by + l.length) % l.length];
  /** ← → on a row; false when the row has nothing to step */
  function step(r: RowId, by: number) {
    if (r === 'look') recipe.look = round(LOOKS, recipe.look, by);
    else if (r === 'line') recipe.line = round(LINES, recipe.line, by);
    else if (r === 'depth') recipe.depth = round(DEPTHS, recipe.depth, by);
    else if (r === 'bare') recipe.bare = round(BARES, recipe.bare, by);
    else if (r === 'touch') return (touch = round(TOUCH.slice(0, art ? 3 : 2), touch, by)), true;
    else if (r === 'size' && art) art.size = Math.min(Math.round(big), Math.max(6, art.size + by * 2));
    else if (r === 'turn' && art) art.turn = (art.turn + by * 15 + 360) % 360;
    else return false;
    changed();
    return true;
  }

  let needTap = false; // a controller asked for the art's picker, which only a key or a tap opens
  const file = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*,.svg', hidden: true });
  document.body.append(file);
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f || !part) return;
    try {
      const ink = await inkOf(f), spot = side();
      art = { name: f.name.replace(/\.[^.]+$/, '').slice(0, 14), px: PX, ink, ...spot, size: Math.max(8, Math.round((big * 0.25) / 2) * 2), turn: 0 };
      touch = 'art';
      at = rowIds().indexOf('size');
      changed();
      sfx.confirm();
    } catch {
      bad = true;
      sfx.cancel();
    }
    d.paint();
  };

  /** the part's surface under a screen point, in its own frame */
  function look(x: number, y: number): { p: Vec; n: Vec } | null {
    const mesh = result ? done : heat;
    root.updateMatrixWorld(true);
    const hit = d.ray(x, y).intersectObject(mesh, false)[0];
    return hit?.face ? { p: mesh.worldToLocal(hit.point.clone()).toArray() as Vec, n: hit.face.normal.toArray() as Vec } : null;
  }
  /** where new art lands: the top face, or a case's back, nearest the part's middle */
  function side(): { p: Vec; n: Vec } {
    const pos = heat.geometry.getAttribute('position'), n = recipe.drop ? -1 : 1, c = heat.geometry.boundingBox ?? (heat.geometry.computeBoundingBox(), heat.geometry.boundingBox!);
    const mid = c.getCenter(new THREE.Vector3()), v = new THREE.Vector3();
    let best = Infinity, p: Vec = [mid.x, mid.y, n > 0 ? c.max.z : c.min.z];
    for (let i = 0; i < (pos?.count ?? 0); i += 3) {
      v.fromBufferAttribute(pos, i);
      const off = Math.hypot(v.x - mid.x, v.y - mid.y) + 20 * Math.abs(v.z - (n > 0 ? c.max.z : c.min.z));
      if (off < best) (best = off), (p = v.toArray() as Vec);
    }
    return { p, n: [0, 0, n] };
  }
  /** a tap on the part: a mark where it lands, a mark tapped goes; or the art moves there */
  function tap(x: number, y: number) {
    if (result) return changed(), d.paint();
    const hit = look(x, y);
    if (!hit) return;
    if (touch === 'art' && art) Object.assign(art, hit), changed();
    else {
      const near = recipe.marks.findIndex((m) => Math.hypot(...m.p.map((v, i) => v - hit.p[i])) < Math.max(3, big * 0.03));
      if (near >= 0) recipe.marks.splice(near, 1);
      else if (recipe.marks.filter((m) => m.kind === 'push').length >= 8 && touch === 'push') return sfx.cancel();
      else recipe.marks.push({ kind: touch === 'hold' ? 'hold' : 'push', ...hit });
      changed(true);
    }
    sfx.tick();
    d.paint();
  }

  return {
    /** the part's middle on the bed, and its longest side, mm: the page frames on it */
    stage: () => ({ mid, big }),
    /** m places the part's frame on the bed; a case comes with drop set, its back to the maker */
    start(solid: Solid, m: THREE.Matrix4, r: Recipe) {
      id++;
      part = solid;
      const { art: kept, ...rest } = r;
      recipe = structuredClone(rest);
      const b = new THREE.Box3().setFromArray(solid.pos as unknown as number[]);
      big = Math.max(...b.getSize(new THREE.Vector3()).toArray());
      b.getCenter(mid).applyMatrix4(m);
      (art = kept ? artOf(kept) : null), (touch = 'push'), (at = 0);
      root.matrix.copy(m);
      root.visible = true;
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(solid.pos, 3)).setIndex(new THREE.BufferAttribute(solid.idx, 1));
      const c = new THREE.Color(DARK);
      heat.geometry = toCreasedNormals(g, Math.PI / 6);
      heat.geometry.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: heat.geometry.getAttribute('position').count * 3 }, (_, i) => c.toArray()[i % 3]), 3));
      changed(true);
    },
    stop() {
      part = result = null;
      next = null;
      root.visible = false;
      for (const m of [heat, done]) m.geometry.dispose(), (m.geometry = new THREE.BufferGeometry());
      // a running cut holds a processor for seconds; the worker comes back with the next part
      worker?.terminate();
      (worker = null), (busy = null), (sent = -1);
    },
    tap,
    frame() {
      const hit = !result && part ? look(0, 0) : null;
      aim.visible = !!hit;
      if (hit) aim.position.set(...hit.p);
    },
    move(dx: number, dy: number) {
      const l = rowIds();
      if (dy) {
        const n = Math.min(l.length - 1, Math.max(0, at + dy));
        if (n === at) return;
        at = n;
        needTap = false;
      } else if (!step(l[at], dx)) return;
      sfx.tick();
      d.paint();
    },
    /** 'keep' with the finished part, 'back', or nothing to do for play.ts */
    press(k: string): { keep: Solid; recipe: Recipe } | 'back' | null {
      needTap = false;
      const r = rowIds()[Math.min(at, rowIds().length - 1)];
      if (k === 'b') {
        sfx.cancel();
        // from a finished cut back to its settings, from those out
        if (result) return changed(), null;
        return 'back';
      }
      if (k === 'x') return tap(0, 0), null;
      if (k === 'y') {
        sfx.cancel();
        if (art && (r === 'art' || r === 'size' || r === 'turn')) (art = null), (touch = 'push'), (at = rowIds().indexOf('art')), changed();
        else if (recipe.marks.length) (recipe.marks = []), changed(true);
        return null;
      }
      if (k !== 'a') return null;
      if (r === 'go') {
        if (result) return sfx.confirm(), { keep: result, recipe: { ...structuredClone(recipe), ...(art && { art: keepArt(art) }) } };
        if (busy?.cut || next?.cut) return null;
        if (recipe.look === 'none' && !art) return sfx.cancel(), null;
        sfx.confirm();
        ask(true);
      } else if (r === 'art') sfx.tick(), (needTap = !openFile(file));
      else if (step(r, 1)) sfx.tick();
      return null;
    },
    /** name, value, picked and the taps on each row; go's name is its action */
    rows: () =>
      rowIds().map((r, i) => ({
        name: r === 'go' ? (result ? S.keepCut : S.engrave) : name[r],
        value: r === 'art' && needTap ? S.needTap : value(r),
        on: i === at,
        pick: () => (at = i),
        step: r === 'art' || r === 'go' ? undefined : (by: number) => ((at = i), step(r, by)),
      })),
    status: () =>
      bad ? S.notSolid : busy?.cut || next?.cut ? S.engraving : busy || next ? S.findingLoad : stats ? `${S.lighter} ${(stats.lighter * 100).toFixed(1)}%  ${S.softer} ${(stats.softer * 100).toFixed(1)}%` : recipe.marks.length ? `${S.push} ${recipe.marks.filter((m) => m.kind === 'push').length}  ${S.hold} ${recipe.marks.filter((m) => m.kind === 'hold').length}` : recipe.drop ? S.droppedAll : S.knockedAll,
    get finished() {
      return !!result;
    },
    get onArt() {
      return !!art && ['art', 'size', 'turn'].includes(rowIds()[at]);
    },
  };
}
