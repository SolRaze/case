// the front page's arrange panel: every thing, the table, the doorframe, the corner and the camera moved by hand. Drag on the page or use the sliders.
// What is changed stays in this browser, localStorage case.stage.wide and case.stage.tall; Copy gives both layouts as text, to become stage.ts's own
import { TALL, WIDE, type Plan, type Spot } from './stage';
import theme from './theme';
import type * as THREE from 'three';

type Name = 'wide' | 'tall';
const OWN: Record<Name, Plan> = { wide: WIDE, tall: TALL };
/** Concrete's layouts are kept apart from the room's */
const slot = (n: Name) => `case.stage.${theme.name === 'concrete' ? 'concrete.' : ''}${n}`;
const KEYS = Object.keys(WIDE) as (keyof Plan)[];
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
/** the plan alone, without what the page hangs on it, in tenths and hundredths */
const plain = (p: Plan) => JSON.parse(JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, p[k]])), (_, v) => (typeof v === 'number' ? +v.toFixed(2) : v))) as Plan;
const numbers = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);

/** the layout kept in this browser, over the built-in one; a part that does not read is the built-in one's */
export function kept(name: Name, own: Plan): Plan {
  const p = copy(own);
  try {
    const s = JSON.parse(localStorage.getItem(slot(name)) ?? 'null') as Partial<Plan> | null;
    if (!s) return p;
    for (const k of ['mid', 'size', 'table', 'door', 'wall'] as const) if (numbers(s[k], own[k].length)) Object.assign(p, { [k]: s[k] });
    if (Number.isFinite(s.zoom) && s.zoom! > 0) p.zoom = s.zoom!;
    if (Number.isFinite(s.lean)) p.lean = s.lean!;
    if (Array.isArray(s.hide)) p.hide = s.hide;
    for (const k in own.spots) {
      const spot = s.spots?.[k];
      if (spot && numbers(spot.at, 3) && [spot.yaw, spot.tilt, spot.roll, spot.k].every((n) => n === undefined || Number.isFinite(n))) p.spots[k] = spot;
    }
  } catch {
    return copy(own);
  }
  return p;
}

type Host = {
  /** the layout the window's shape shows */
  now(): Name;
  plan(name: Name): Plan;
  changed(name: Name): void;
  /** the stage point under a window point, on the plane where axis is at v */
  at(x: number, y: number, axis: number, v: number): THREE.Vector3 | null;
  /** stage mm a window pixel */
  mm(): number;
  /** the thing under a window point */
  hit(x: number, y: number): string | null;
  picked(name: string): void;
};
const THINGS: Record<string, string> = { ak: 'Rifle', violin: 'Violin', shirt: 'Jacket', flux: 'Flux', solder: 'Solder', play: 'Playground', logo: 'Apple', rugged: 'Hard case', phone: 'Phone' };
const FRAMES: Record<string, string> = { table: 'Table', door: 'Doorframe', wall: 'Corner wall', camera: 'Camera' };
if (theme.name === 'concrete') delete FRAMES.table, delete FRAMES.door, delete FRAMES.wall; // it draws none
const DRAG = { move: 'Move', lift: 'Lift', turn: 'Turn', size: 'Size' } as const;
type Slider = [label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void];

export function arranger(canvas: HTMLElement, host: Host) {
  let on = false, sel = 'flux', mode: keyof typeof DRAG = 'move';
  let before: { name: Name; was: string }[] = [];
  const box = document.createElement('section');
  box.id = 'arrange';
  box.ariaLabel = 'Arrange';
  box.hidden = true;
  document.body.append(box);

  const plan = () => host.plan(host.now());
  const keep = () => localStorage.setItem(slot(host.now()), JSON.stringify(plain(plan())));
  /** called before a change, so Undo has the layout as it was */
  const mark = () => {
    const was = JSON.stringify(plain(plan())), last = before.at(-1);
    if (last?.was !== was || last.name !== host.now()) before.push({ name: host.now(), was });
    before = before.slice(-100);
  };
  const changed = () => (host.changed(host.now()), keep(), rebind());

  /** moves a thing or a frame by mm; the table takes along what stands on it */
  function shift(name: string, x: number, y: number, z: number) {
    const p = plan(), s = p.spots[name];
    if (s) s.at = [s.at[0] + x, s.at[1] + y, Math.max(0, s.at[2] + z)];
    else if (name === 'table') {
      const [x0, x1, y0, y1, h] = p.table, up = Math.max(30, h + z) - h;
      for (const t of Object.values(p.spots))
        if (!t.hung && Math.abs(t.at[2] - h) < 1 && t.at[0] >= x0 && t.at[0] <= x1 && t.at[1] >= y0 && t.at[1] <= y1) t.at = [t.at[0] + x, t.at[1] + y, t.at[2] + up];
      p.table = [x0 + x, x1 + x, y0 + y, y1 + y, h + up];
    } else if (name === 'door') p.door = [p.door[0] + x, p.door[1] + x, p.door[2] + y, Math.max(100, p.door[3] + z)];
    else if (name === 'wall') p.wall = [p.wall[0] + x, p.wall[1] + y, p.wall[2] + y, Math.max(100, p.wall[3] + z)];
    else p.mid = [p.mid[0] - x, p.mid[1] - y - z];
  }
  function grow(name: string, f: number) {
    const p = plan(), s = p.spots[name], about = (a: number, b: number) => [(a + b) / 2 - ((b - a) / 2) * f, (a + b) / 2 + ((b - a) / 2) * f];
    if (s) s.k = Math.min(4, Math.max(0.2, (s.k ?? 1) * f));
    else if (name === 'table') p.table = [...about(p.table[0], p.table[1]), ...about(p.table[2], p.table[3]), p.table[4]] as Plan['table'];
    else if (name === 'door') p.door = [...about(p.door[0], p.door[1]), p.door[2], p.door[3] * f] as Plan['door'];
    else if (name === 'wall') p.wall = [p.wall[0], ...about(p.wall[1], p.wall[2]), p.wall[3] * f] as Plan['wall'];
    else p.zoom = Math.min(4, Math.max(0.3, p.zoom * f));
  }

  function sliders(): Slider[] {
    const p = plan(), s = p.spots[sel];
    const cell = (a: number[], i: number, label: string, min: number, max: number): Slider => [label, min, max, 5, () => a[i], (v) => (a[i] = v)];
    const deg = (label: string, k: 'yaw' | 'tilt' | 'roll'): Slider => [label, -180, 180, 1, () => s[k] ?? 0, (v) => (s[k] = v)];
    if (s) return [cell(s.at, 0, 'Left, right', -2500, 2500), cell(s.at, 1, 'Front, back', -2000, 1500), cell(s.at, 2, 'Height', 0, 2500), deg('Turn', 'yaw'), deg('Lean back', 'tilt'), deg('Tip sideways', 'roll'), ['Size', 0.2, 4, 0.05, () => s.k ?? 1, (v) => (s.k = v)]];
    // the table's height goes through shift, so what stands on it comes along
    if (sel === 'table') return [cell(p.table, 0, 'Left edge', -2500, 2500), cell(p.table, 1, 'Right edge', -2500, 2500), cell(p.table, 2, 'Front edge', -2000, 1500), cell(p.table, 3, 'Back edge', -2000, 1500), ['Height', 30, 2000, 5, () => plan().table[4], (v) => shift('table', 0, 0, v - plan().table[4])]];
    if (sel === 'door') return [cell(p.door, 0, 'Left side', -2500, 2500), cell(p.door, 1, 'Right side', -2500, 2500), cell(p.door, 2, 'Front, back', -2000, 1500), cell(p.door, 3, 'Height', 100, 3000)];
    if (sel === 'wall') return [cell(p.wall, 0, 'Left, right', -2500, 2500), cell(p.wall, 1, 'Front edge', -2000, 1500), cell(p.wall, 2, 'Back edge', -2000, 1500), cell(p.wall, 3, 'Height', 100, 3000)];
    return [cell(p.mid, 0, 'Left, right', -2000, 2000), cell(p.mid, 1, 'Up, down', -1500, 3000), ['Zoom', 0.3, 4, 0.02, () => p.zoom, (v) => (p.zoom = v)], ['Look down', -90, 0, 1, () => p.lean, (v) => (p.lean = v)]];
  }

  let rows: [Slider, HTMLInputElement, HTMLInputElement][] = [];
  const sync = () => rows.forEach(([s, ...both]) => both.forEach((i) => i !== document.activeElement || i.type === 'range' ? (i.value = String(+s[4]().toFixed(2))) : 0));
  const button = (text: string, act: () => void, down?: boolean) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = act;
    if (down !== undefined) b.ariaPressed = String(down);
    return b;
  };
  const row = (cls: string, ...kids: Node[]) => {
    const d = document.createElement('div');
    d.className = cls;
    d.append(...kids);
    return d;
  };
  const check = (text: string, is: boolean, set: (v: boolean) => void) => {
    const l = document.createElement('label'), i = document.createElement('input');
    i.type = 'checkbox';
    i.checked = is;
    i.onchange = () => (mark(), set(i.checked), changed());
    l.append(i, text);
    return l;
  };
  function draw() {
    const p = plan(), s = p.spots[sel];
    const list = document.createElement('select');
    list.ariaLabel = 'What to change';
    for (const [k, v] of [...Object.entries(THINGS), ...Object.entries(FRAMES)]) list.add(new Option(v, k, false, k === sel));
    list.onchange = () => pick(list.value);
    const fold = button(box.classList.contains('folded') ? 'Show' : 'Hide', () => (box.classList.toggle('folded'), draw()));
    rows = sliders().map((r) => {
      const [label, min, max, step] = r;
      const [bar, num] = ['range', 'number'].map((type) => Object.assign(document.createElement('input'), { type, step: String(step), ariaLabel: label }));
      bar.min = String(min);
      bar.max = String(max);
      for (const i of [bar, num]) {
        let fresh = true; // one drag of a slider is one step of Undo
        i.oninput = () => {
          const v = i.valueAsNumber;
          if (!Number.isFinite(v)) return;
          if (fresh) mark(), (fresh = false);
          r[5](Math.min(max, Math.max(min, v)));
          changed();
        };
        i.onchange = () => ((fresh = true), i.blur(), sync());
      }
      return [r, bar, num];
    });
    const flags = document.createElement('div');
    flags.className = 'flags';
    if (s) flags.append(check('Stands up', !!s.stand, (v) => (s.stand = v)), check('On the wall', !!s.hung, (v) => (s.hung = v)), check('Hidden', !!s.off, (v) => (s.off = v)));
    else if (sel !== 'camera') flags.append(check('Hidden', p.hide.includes(sel), (v) => (p.hide = v ? [...p.hide, sel] : p.hide.filter((n) => n !== sel))));
    const say = button('Copy', async () => {
      const text = JSON.stringify({ wide: plain(host.plan('wide')), tall: plain(host.plan('tall')) });
      try {
        await navigator.clipboard.writeText(text);
        say.textContent = 'Copied';
      } catch {
        prompt('Copy this layout', text);
      }
    });
    box.replaceChildren(
      row('head', list, fold, button('Done', close)),
      row('modes', ...(Object.keys(DRAG) as (keyof typeof DRAG)[]).filter((k) => k !== 'turn' || s).map((k) => button(DRAG[k], () => ((mode = k), draw()), k === mode))),
      row('body', ...rows.map(([r, bar, num]) => row('slide', Object.assign(document.createElement('span'), { textContent: r[0] }), bar, num)), flags),
      row('foot', button('Undo', undo), button('Reset all', reset), say),
      Object.assign(document.createElement('p'), { textContent: host.now() === 'tall' ? 'Tall layout. Saved in this browser.' : 'Wide layout. Saved in this browser.' }),
    );
    sync();
  }
  /** a change can swap the plan's own arrays, so the sliders are read again after it */
  function put(name: Name, p: Plan) {
    Object.assign(host.plan(name), copy(p));
    host.changed(name);
    if (JSON.stringify(plain(host.plan(name))) === JSON.stringify(plain(OWN[name]))) localStorage.removeItem(slot(name));
    else localStorage.setItem(slot(name), JSON.stringify(plain(p)));
    draw();
  }
  function undo() {
    const last = before.pop();
    if (last) put(last.name, JSON.parse(last.was));
  }
  const reset = () => (mark(), put(host.now(), OWN[host.now()]));
  function pick(name: string) {
    sel = name;
    if (mode === 'turn' && !plan().spots[sel]) mode = 'move';
    if (name in THINGS) host.picked(name);
    draw();
  }
  function close() {
    on = false;
    box.hidden = true;
    delete document.body.dataset.arrange;
    host.picked(sel);
  }

  // a drag on the page: a thing under it is picked and carried; the table, a frame or the camera, once picked, is carried from anywhere
  let drag: { x: number; y: number; from: THREE.Vector3 | null; axis: number; v: number; hit: string | null; moved: boolean } | null = null;
  const plane = (): [number, number] => {
    const p = plan(), s = p.spots[sel];
    const y = s ? s.at[1] : sel === 'table' ? p.table[2] : sel === 'door' ? p.door[2] : p.wall[1];
    return mode === 'lift' || s?.hung ? [1, y] : [2, s ? s.at[2] : sel === 'table' ? p.table[4] : 0];
  };
  const grabAt = (e: PointerEvent, hit: string | null) => {
    const [axis, v] = plane();
    return { x: e.clientX, y: e.clientY, from: host.at(e.clientX, e.clientY, axis, v), axis, v, hit, moved: false };
  };
  const own = (e: Event) => on && (e.stopImmediatePropagation(), e.preventDefault(), true);
  canvas.addEventListener('pointerdown', (e) => {
    if (!own(e) || !e.isPrimary) return;
    (document.activeElement as HTMLElement | null)?.blur();
    const hit = host.hit(e.clientX, e.clientY);
    if (hit && sel in THINGS) pick(hit);
    drag = grabAt(e, hit);
    canvas.setPointerCapture(e.pointerId);
  }, true);
  canvas.addEventListener('pointermove', (e) => {
    if (!own(e) || !drag || !e.isPrimary) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      mark();
      drag.moved = true;
    }
    const s = plan().spots[sel];
    if (mode === 'turn' && s) s.yaw = ((((s.yaw ?? 0) + dx * 0.5 + 180) % 360) + 360) % 360 - 180;
    else if (mode === 'size') grow(sel, Math.exp(-dy * 0.005));
    else {
      if (sel === 'camera') shift(sel, dx * host.mm(), -dy * host.mm(), 0);
      else {
        const to = host.at(e.clientX, e.clientY, drag.axis, drag.v);
        if (!to || !drag.from) return;
        if (mode === 'lift') shift(sel, 0, 0, to.z - drag.from.z);
        else shift(sel, to.x - drag.from.x, to.y - drag.from.y, to.z - drag.from.z);
        drag.from = to;
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
      return changed();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    changed();
  }, true);
  /** shift and grow swap arrays the sliders hold */
  const rebind = () => {
    const next = sliders();
    rows.forEach((r, i) => next[i] && ((r[0][4] = next[i][4]), (r[0][5] = next[i][5])));
    sync();
  };
  canvas.addEventListener('pointerup', (e) => {
    if (!own(e) || !e.isPrimary) return;
    if (drag && !drag.moved && drag.hit && drag.hit !== sel) pick(drag.hit);
    drag = null;
  }, true);
  canvas.addEventListener('pointercancel', (e) => own(e) && (drag = null), true);
  addEventListener('resize', () => on && draw());

  return {
    get on() {
      return on;
    },
    open(name: string) {
      on = true;
      box.hidden = false;
      document.body.dataset.arrange = '';
      pick(name in THINGS ? name : 'flux');
    },
    close,
    /** the arrows: 10 mm across and up, on the floor or on the wall, or a step of the drag's own kind */
    nudge(dx: number, dy: number) {
      mark();
      const s = plan().spots[sel] as Spot | undefined;
      if (mode === 'turn' && s) s.yaw = (s.yaw ?? 0) + dx * 5;
      else if (mode === 'size') grow(sel, 1 - dy * 0.05 + dx * 0.05);
      else if (mode === 'lift' || s?.hung) shift(sel, mode === 'lift' ? 0 : dx * 10, 0, -dy * 10);
      else shift(sel, dx * 10, -dy * 10, 0);
      changed();
    },
  };
}
