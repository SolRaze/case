// Options, Controller: shows what the connected controller sends and sets its buttons by pressing them, so any pad works
import theme from './theme';
import * as sfx from './sound';
import { KEYS, WAYS, buttons, current, heldNow, numbered, own, setOwn } from './pad';
import { addUsb, settle, settling } from './usb';
import { ink$, li } from './glyph';

const S = theme.strings;
const NAME = ['A', 'B', 'X', 'Y', 'L', 'R', 'ZL', 'ZR', '+', 'R3', S.left, S.right, S.up, S.down];

export function padSetter(paint: () => void) {
  let got: number[] | null = null; // the buttons pressed so far while setting, in KEYS order
  let id = ''; // the pad being set
  let down: number[] = []; // held at the last frame
  let wait = false; // set or stopped: nothing counts until every button is let go
  let seen = '';
  let many = 0; // how many are asked: a standard pad's directions are known

  const end = () => ((got = null), (wait = true));
  function take(n: number) {
    got!.push(n);
    if (got!.length === many) {
      setOwn(id, got!);
      sfx.confirm();
      end();
    } else sfx.tick();
  }
  return {
    get setting() {
      return !!got;
    },
    ready: () => !!current(),
    changed: () => !!own(current()?.id ?? ''),
    start() {
      const p = current();
      if (!p) return;
      (got = []), (id = p.id), (many = KEYS.length + (p.mapping === 'standard' ? 0 : WAYS.length));
      settle(p);
      down = heldNow(p);
    },
    /** keeps the button as it was, or none where that one is taken by now */
    skip() {
      const p = current();
      if (!got || p?.id !== id || settling(p)) return sfx.cancel();
      const was = buttons(p)[got.length];
      take(got.includes(was) ? -1 : was);
    },
    /** asks the browser for a USB device to read as a controller */
    add: () => void addUsb().then((ok) => (sfx[ok ? 'confirm' : 'cancel'](), paint())),
    stop: end,
    reset: () => setOwn(current()!.id),
    /** each frame while the page is open; true when the press is spent here. A standard pad's 12 to 15 are its d-pad, which skips */
    frame(p: Gamepad | undefined): boolean {
      const now = p ? heldNow(p) : [], still = settling(p);
      if (got && p?.id !== id) end();
      const fresh = still ? undefined : now.find((i) => !down.includes(i) && !got?.includes(i) && !(p!.mapping === 'standard' && i > 11 && i < 16));
      const mine = !!got || wait;
      if (got && fresh !== undefined) take(fresh);
      else if (wait && !now.length) wait = false;
      down = now;
      const state = `${p?.id}|${now}|${got?.length}|${still}`;
      if (state !== seen) (seen = state), paint();
      return mine;
    },
    lines(): HTMLElement[] {
      const p = current();
      const text = (s: string) => li(ink$('p', s));
      if (!p) return [text(S.noPad)];
      const at = buttons(p), pairs = NAME.map((n, i) => `${n} ${numbered(at[i])}`);
      if (got && settling(p)) return [text(S.letGo)];
      if (got) return [text(`${S.pressKey} ${NAME[got.length]}`)];
      return [
        text(p.id.replace(/\s*\(.*/, '').slice(0, 32) || S.controller),
        text(pairs.slice(0, 4).join('   ')),
        text(pairs.slice(4, 8).join('   ')),
        text(pairs.slice(8, 10).join('   ')),
        ...(at.slice(10).some((n) => n >= 0) ? [text(pairs.slice(10, 12).join('   ')), text(pairs.slice(12).join('   '))] : []),
        text(`${S.pressed} ${down.slice(0, 8).map(numbered).join(' ') || '-'}`),
      ];
    },
  };
}
