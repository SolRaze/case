// The key map, one meaning a key on every page. A do | B back | X options of the picked thing | Y add | L R the tab, tool or kind beside |
// ZL ZR zoom, or up and down with a thing in hand | + the page's menu | R3 what the right stick does. A page that needs more puts it in the X list
// which button is which on a controller, shared with the Solder page (draw/pin/shelf.js)
import { isUsb, usbPads } from './usb';

export const STICK = 0.5;
/** the buttons a page reads, in the order buttons() gives them */
export const KEYS = ['a', 'b', 'x', 'y', 'l', 'r', 'zl', 'zr', 'plus', 'r3'] as const;
/** the directions, set by hand on a device without the standard mapping; after KEYS in buttons() */
export const WAYS = ['left', 'right', 'up', 'down'] as const;
/** button numbers from here are an axis pushed past STICK: some pads send a trigger that way */
const AXIS = 1e6;
const OWN = 'case.pads';
/**
 * the connected controller. Steam adds a standard virtual pad beside the raw one it reads: a standard one wins, or both would press; of several, the one used last.
 * A USB device counts beside them, unless the browser lists it as a gamepad too
 */
export function current(): Gamepad | undefined {
  const all = [...(navigator.getGamepads?.() ?? [])].filter((g) => !!g?.connected) as Gamepad[], std = all.filter((g) => g.mapping === 'standard');
  const more = usbPads().filter((u) => !all.some((g) => g.id.toLowerCase().includes(u.id.match(/Vendor: \w+ Product: \w+/)![0].toLowerCase())));
  return [...(std.length ? std : all), ...more].sort((a, b) => b.timestamp - a.timestamp)[0];
}
/** true while button i is held */
export const isDown = (p: Gamepad, i: number) => (i >= AXIS ? (p.axes[i - AXIS] ?? 0) > STICK : !!p.buttons[i]?.pressed);
/** every button held, for setting them. The left stick and the hats are directions, so they are not in it */
export function heldNow(p: Gamepad): number[] {
  const at = p.buttons.flatMap((b, i) => (b.pressed ? [i] : []));
  if (p.mapping === 'standard') return at;
  return [...at, ...p.axes.flatMap((a, i) => (i > 1 && i !== 9 && !(p.axes.length === 6 && i > 3) && a > STICK ? [AXIS + i] : []))];
}
/** a button's number as shown */
export const numbered = (i: number) => (i < 0 ? '-' : i >= AXIS ? `axis ${i - AXIS}` : String(i));
/** left right up down, from the d-pad, the hat, the left stick and the ones set by hand. bare: the buttons are being set, so a raw pad's 12 to 15 are not its d-pad */
export function ways(p: Gamepad, bare = false): [boolean, boolean, boolean, boolean] {
  const std = p.mapping === 'standard', at = buttons(p), [x = 0, y = 0] = p.axes, h = std ? [] : hat(p.axes);
  // 12 to 15 are a standard pad's d-pad; on a raw one they may be any button, one set by hand or about to be
  const d = (i: number) => isDown(p, i) && (std || !(bare || isUsb(p) || at.includes(i)));
  const mine = (i: number) => !bare && isDown(p, at[KEYS.length + i]);
  return [d(14) || !!h[0] || x < -STICK || mine(0), d(15) || !!h[1] || x > STICK || mine(1), d(12) || !!h[2] || y < -STICK || mine(2), d(13) || !!h[3] || y > STICK || mine(3)];
}
function owns(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(OWN) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
/** the buttons set by hand in Options, Controller, kept by the pad's id; -1 is a button it does not have */
export function own(id: string): number[] | undefined {
  const o = owns()[id];
  return Array.isArray(o) && (o.length === KEYS.length || o.length === KEYS.length + WAYS.length) && o.every((n) => Number.isInteger(n) && n >= -1) ? o : undefined;
}
/** keeps a pad's buttons, or forgets them */
export function setOwn(id: string, at?: number[]) {
  const all = owns();
  if (at) all[id] = at;
  else delete all[id];
  localStorage.setItem(OWN, JSON.stringify(all));
}
/**
 * the button index of each of KEYS, then of each of WAYS, as set by hand, else a guess. The standard mapping is by position: Nintendo's own pads have
 * B at the bottom and Y at the left, so both pairs swap; PowerA's have A right, B bottom, X left, Y top, so only A and B do.
 * A pad without the standard mapping sends its raw order; generic pads number the faces left, bottom, right, top and the shoulders L R ZL ZR from 4. + and R3 are 9 and 11 on both.
 * case.pad in localStorage overrides a raw pad's guess: the faces ("2,1,3,0"), or all eight ("2,1,3,0,4,5,6,7").
 * Steam Input presents every pad as a standard one. A USB device has no guess, its bits mean nothing until set.
 */
export function buttons(p: Gamepad): number[] {
  const none = WAYS.map(() => -1), set = own(p.id);
  if (set) return [...set, ...none].slice(0, KEYS.length + WAYS.length);
  if (isUsb(p)) return [...KEYS.map(() => -1), ...none];
  const powera = /20d6|spectra|powera/i.test(p.id);
  if (p.mapping === 'standard') return [...(powera ? [1, 0, 2, 3] : /nintendo|joy-?con|pro controller|057e/i.test(p.id) ? [1, 0, 3, 2] : [0, 1, 2, 3]), 4, 5, 6, 7, 9, 11, ...none];
  const raw = [...(powera ? [2, 1, 0, 3] : [2, 1, 3, 0]), 4, 5, 6, 7, 9, 11, ...none];
  const old = localStorage.getItem('case.pad')?.split(',').map(Number) ?? [];
  return (old.length === 4 || old.length === 8) && old.every((n) => Number.isInteger(n) && n >= 0) ? [...old, ...raw.slice(old.length)] : raw;
}
/**
 * a raw pad's d-pad, left right up down. Windows and macOS send one hat axis at 9: -1 up, stepping 2/7 clockwise round to 1 up-left, anything past 1 at rest.
 * Linux sends the hat as two axes, x then y, after the sticks: the last two of six
 */
export function hat(a: readonly number[]): [boolean, boolean, boolean, boolean] {
  if (a.length === 6) return [a[4] < -STICK, a[4] > STICK, a[5] < -STICK, a[5] > STICK];
  const v = a[9];
  if (v === undefined || v > 1.1 || v < -1.1) return [false, false, false, false];
  const step = Math.round((v + 1) * 3.5) % 8; // 0 up, 1 up-right ... 7 up-left
  return [step >= 5 && step <= 7, step >= 1 && step <= 3, step === 7 || step <= 1, step >= 3 && step <= 5];
}
/** opens a file input's picker; false where the browser would refuse it: it wants a click, key or touch just before, and a controller press is none */
export function openFile(input: HTMLInputElement): boolean {
  if (navigator.userActivation?.isActive === false) return false;
  input.click();
  return true;
}
