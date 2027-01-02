// The key map, one meaning a key on every page. A do | B back | X options of the picked thing | Y add | L R the tab, tool or kind beside |
// ZL ZR zoom, or up and down with a thing in hand | + the page's menu | R3 what the right stick does. A page that needs more puts it in the X list
// which button is which on a controller, shared with the Solder page (draw/pin/shelf.js)
export const STICK = 0.5;
/** the buttons a page reads, in the order buttons() gives them */
export const KEYS = ['a', 'b', 'x', 'y', 'l', 'r', 'zl', 'zr', 'plus', 'r3'] as const;
const OWN = 'case.pads';
/** the connected controller. Steam adds a standard virtual pad beside the raw one it reads: a standard one wins, or both would press; of several, the one used last */
export function current(): Gamepad | undefined {
  const all = [...(navigator.getGamepads?.() ?? [])].filter((g) => !!g?.connected) as Gamepad[], std = all.filter((g) => g.mapping === 'standard');
  return (std.length ? std : all).sort((a, b) => b.timestamp - a.timestamp)[0];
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
  return Array.isArray(o) && o.length === KEYS.length && o.every((n) => Number.isInteger(n) && n >= -1) ? o : undefined;
}
/** keeps a pad's buttons, or forgets them */
export function setOwn(id: string, at?: number[]) {
  const all = owns();
  if (at) all[id] = at;
  else delete all[id];
  localStorage.setItem(OWN, JSON.stringify(all));
}
/**
 * the button index of each of KEYS, as set by hand, else a guess. The standard mapping is by position: a pad with Nintendo's layout has B at the bottom and Y at
 * the left, so its pairs swap: Nintendo's own pads and PowerA's.
 * A pad without the standard mapping sends its raw order; generic pads number the faces Y B A X and the shoulders L R ZL ZR from 4. + and R3 are 9 and 11 on both.
 * case.pad in localStorage overrides a raw pad's guess: the faces ("2,1,3,0"), or all eight ("2,1,3,0,4,5,6,7").
 * Steam Input presents every pad as a standard one.
 */
export function buttons(p: Gamepad): number[] {
  const set = own(p.id);
  if (set) return set;
  if (p.mapping === 'standard') return [...(/nintendo|joy-?con|pro controller|057e|20d6|spectra|powera/i.test(p.id) ? [1, 0, 3, 2] : [0, 1, 2, 3]), 4, 5, 6, 7, 9, 11];
  const raw = [2, 1, 3, 0, 4, 5, 6, 7, 9, 11];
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
