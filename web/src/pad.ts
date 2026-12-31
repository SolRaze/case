// The key map, one meaning a key on every page. A do | B back | X options of the picked thing | Y add | L R the tab, tool or kind beside |
// ZL ZR zoom, or up and down with a thing in hand | + the page's menu | R3 what the right stick does. A page that needs more puts it in the X list
// which button is which on a controller, shared with the Solder page (draw/pin/shelf.js)
export const STICK = 0.5;
/**
 * the button index of each of PAD: A, B, X, Y, L, R, ZL, ZR. The standard mapping is by position: a Nintendo pad's bottom button is B and its left is Y,
 * so its pairs swap; only Nintendo's own pads, a third-party one naming the Switch can already report by label.
 * A pad without the standard mapping sends its raw order; generic pads number the faces Y B A X and the shoulders L R ZL ZR from 4.
 * case.pad in localStorage overrides a raw pad: the faces ("2,1,3,0"), or all eight ("2,1,3,0,4,5,6,7").
 * Steam Input presents every pad as a standard one.
 */
export function buttons(p: Gamepad): number[] {
  if (p.mapping === 'standard') return [...(/nintendo|joy-?con|pro controller|057e/i.test(p.id) ? [1, 0, 3, 2] : [0, 1, 2, 3]), 4, 5, 6, 7];
  const raw = [2, 1, 3, 0, 4, 5, 6, 7];
  const own = localStorage.getItem('case.pad')?.split(',').map(Number) ?? [];
  return (own.length === 4 || own.length === 8) && own.every((n) => Number.isInteger(n) && n >= 0) ? [...own, ...raw.slice(own.length)] : raw;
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
