// the keys, the controller and the pointer: each turned into a press or a move, or handed to the open tool, edit or the arrange panel
import { toggleStill } from './theme';
import type { arranger } from './arrange';
import type { editor } from './edit';
import type { Press } from './glyph';
import type { menus } from './menu';
import { KEYS, STICK, buttons, current, hat } from './pad';
import type { Dir, playground } from './play';
import * as sfx from './sound';

export const DIR: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);

/** what the finger does to the 3D; main.ts reads it each frame and lets fling decay */
export const hand = {
  /** models: how far a held swipe has carried the row, in phones */
  drag: 0,
  /** extra spin from a swipe, decays to the idle spin */
  fling: 0,
  /** a finger is on the open phone: it turns with the finger, not by itself */
  grab: false,
};

type Deps = {
  canvas: HTMLElement;
  view: () => string;
  /** a move between pages is under way */
  busy: () => boolean;
  /** the playground or the rugged builder is open; play is the one that is */
  inTool: () => boolean;
  play: () => Omit<ReturnType<typeof playground>, 'engrave'>;
  edit: ReturnType<typeof editor>;
  menu: ReturnType<typeof menus>;
  arrange: ReturnType<typeof arranger>;
  press: (k: Press) => void;
  move: (dx: number, dy: number) => void;
  paint: () => void;
  /** a tap on the front, models or cases page, window px */
  tap: (x: number, y: number) => void;
  /** turns and tips the open phone, radians */
  turn: (spin: number, tilt: number) => void;
  /** the spin the open phone keeps by itself */
  idle: () => number;
  /** the models row: the picked phone, the last one, the gap between two in window widths */
  row: { at: () => number; last: number; step: () => number; pick: (n: number) => void };
};

/** starts listening; pad() is the controller's, main.ts calls it every frame */
export function inputs({ canvas, view, busy, inTool, play, edit, menu, arrange, press, move, paint, tap, turn, idle, row }: Deps) {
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
      '-': edit.resetMove,
      z: () => {
        if (view() !== 'edit' || !edit.undo()) return sfx.cancel();
        sfx.tick();
        paint();
      },
    };
    // the browser's own chords stay the browser's; naming in the playground takes the keys it types; a held key repeats only where a step should
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // a button reached with Tab takes its own Enter and Space
    if ((k === 'enter' || k === ' ') && e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) return;
    if (inTool() && !busy() && play().type(e.key)) return e.preventDefault();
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
    if (inTool() && ['enter', 'a', ' '].includes(e.key.toLowerCase())) play().release();
  });
  // a controller works the page as the keys do: the standard mapping's face buttons, shoulders and triggers press, the d-pad and the left stick move,
  // the right stick turns the playground's bed. A held direction, shoulder or trigger repeats after HOLD, then every AGAIN; held is each one's next repeat time
  const REPEAT = new Set(['l', 'r', 'zl', 'zr']);
  const HOLD = 0.4, AGAIN = 0.08, DEAD = 0.2;
  const held = new Map<string, number>();
  /** reads the controller, once a frame */
  function pad(now: number, dt: number) {
    const p = current();
    const spent = menu.pad(p);
    if (!p) return;
    const at = buttons(p), plus = at[8], r3 = at[9];
    const b = (i: number) => !!p.buttons[i]?.pressed;
    const [x = 0, y = 0, rx = 0, ry = 0] = p.axes;
    if (inTool() && Math.hypot(rx, ry) > DEAD) play().drag(rx * dt * 300, ry * dt * 300, 0, 0, play().stickRises);
    if (b(r3) && !held.has('r3') && inTool()) play().stickSwap(), paint();
    if (b(r3)) held.set('r3', now);
    else held.delete('r3');
    if (!spent && b(plus) && !held.has('plus')) press('plus');
    if (b(plus)) held.set('plus', now);
    else held.delete('plus');
    const standard = p.mapping === 'standard';
    const [hl, hr, hu, hd] = standard ? [false, false, false, false] : hat(p.axes);
    // 12 to 15 are a standard pad's d-pad; on a raw one they may be any button, one set by hand or about to be
    const d = (i: number) => b(i) && (standard || !(spent || at.includes(i)));
    const on: Record<string, boolean> = { left: d(14) || hl || x < -STICK, right: d(15) || hr || x > STICK, up: d(12) || hu || y < -STICK, down: d(13) || hd || y > STICK };
    KEYS.slice(0, 8).forEach((k, i) => (on[k] = b(at[i])));
    for (const k in on) {
      // while the buttons are being set only the directions count
      if (spent && !(k in DIR)) {
        held.delete(k);
        continue;
      }
      const next = held.get(k);
      if (!on[k]) {
        if (k === 'a' && held.has(k) && inTool()) play().release();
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

  // audio may only start inside a gesture
  // every gesture resumes it: a browser that suspends it on focus loss (Steam's overlay) only lets a gesture start it again
  addEventListener('pointerdown', sfx.unlock, { capture: true });
  addEventListener('keydown', sfx.unlock, { capture: true });

  // touch: tap picks, a second tap on the picked icon is A; vertical drag scrolls the grid,
  // on the cases and detail pages a touch holds the phone and a drag turns and tips it, let go mid-swipe and it flings on
  /** radians per pixel dragged across the open phone */
  const TURN = 0.012;
  let down: { x: number; y: number; last: number; lastY: number; t: number; v: number } | null = null;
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
    if (inTool() && touches.size === 1) play().lift(...ndc(e));
    if (view() === 'edit') edit.grab();
    if ((view() === 'cases' || view() === 'detail') && (!menu.at || menu.at === 'list')) {
      hand.grab = true;
      hand.fling = 0;
    }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) return;
    if (view() === 'edit' && edit.carry(e.clientX - down.x, e.clientY - down.y)) return;
    if (inTool() && touches.size === 2 && touches.has(e.pointerId)) {
      // two fingers pinch the zoom and, moving together, raise the bed
      const was = spread();
      const mid = () => [...touches.values()].reduce((y, t) => y + t[1] / 2, 0);
      const midWas = mid();
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (was > 0) play().zoomBy(spread() / was);
      play().drag(0, mid() - midWas, 0, 0, true);
    } else if (inTool() && play().carryTo(...ndc(e))) {
      // a lifted icon out over the bed rides the pointer
    } else if (inTool()) {
      // the drag acts where it started: over the shelf it scrolls, over the bed it turns, or with shift or the right button raises it
      play().drag(e.clientX - down.last, e.clientY - down.lastY, down.x / innerWidth, down.y / innerHeight, e.shiftKey || (e.buttons & 2) > 0);
      down.last = e.clientX;
      down.lastY = e.clientY;
    } else if (view() === 'models') {
      // the row follows the finger, never past its ends
      hand.drag = clamp((e.clientX - down.x) / (row.step() * innerWidth), row.at() - row.last, row.at());
    } else if (view() === 'edit') {
      edit.turn((e.clientX - down.last) * TURN, (e.clientY - down.lastY) * TURN);
      down.last = e.clientX;
      down.lastY = e.clientY;
    } else if (hand.grab) {
      const dx = (e.clientX - down.last) * TURN;
      turn(dx, (e.clientY - down.lastY) * TURN);
      down.v = dx / Math.max((e.timeStamp - down.t) / 1000, 1e-3);
      down.last = e.clientX;
      down.lastY = e.clientY;
      down.t = e.timeStamp;
    }
  });
  /** a pointer's place in view fractions -1 to 1, y up */
  const ndc = (e: PointerEvent): [number, number] => [(e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1];
  const untouch = (e: PointerEvent) => {
    if (inTool() && touches.size === 1) play().drop(...ndc(e));
    touches.delete(e.pointerId);
  };
  // the right button drags the playground's bed up and down, so its menu stays shut there
  canvas.addEventListener('contextmenu', (e) => inTool() && e.preventDefault());
  canvas.addEventListener('pointerup', untouch);
  canvas.addEventListener('pointercancel', (e) => {
    touches.delete(e.pointerId);
    if (inTool()) play().drop();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!inTool()) return;
      e.preventDefault();
      play().wheel(e.deltaY + e.deltaX, e.clientX / innerWidth, e.clientY / innerHeight);
    },
    { passive: false },
  );
  canvas.addEventListener('pointercancel', () => {
    down = null;
    hand.drag = 0;
    hand.grab = false;
  });
  canvas.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d) return;
    if (hand.grab) {
      hand.grab = false;
      // a swipe still moving at release carries on, a held stop does not
      if (e.timeStamp - d.t < 80) hand.fling = clamp(d.v - idle(), -30, 30);
    }
    const dx = e.clientX - d.x;
    if (hand.drag) {
      // a swipe lands on the nearest phone, a quick flick at least one along
      const n = clamp(Math.round(row.at() - hand.drag - (e.timeStamp - d.t < 250 ? Math.sign(hand.drag) * 0.4 : 0)), 0, row.last);
      hand.drag = 0;
      if (n !== row.at()) row.pick(n);
      return;
    }
    if (Math.hypot(dx, e.clientY - d.y) > 8) return;
    if (inTool()) return play().tap((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    if (view() === 'edit') return edit.tap(e.clientX, e.clientY);
    tap(e.clientX, e.clientY);
  });

  return { pad };
}
