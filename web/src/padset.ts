// Options, Controller: shows what the connected controller sends and sets its buttons by pressing them, so any pad works
import theme from './theme';
import * as sfx from './sound';
import { KEYS, buttons, current, own, setOwn } from './pad';
import { ink$, li } from './glyph';

const S = theme.strings;
const NAME = ['A', 'B', 'X', 'Y', 'L', 'R', 'ZL', 'ZR', '+', 'R3'];

export function padSetter(paint: () => void) {
  let got: number[] | null = null; // the buttons pressed so far while setting, in KEYS order
  let id = ''; // the pad being set
  let down: number[] = []; // held at the last frame
  let wait = false; // set or stopped: nothing counts until every button is let go
  let seen = '';

  const end = () => ((got = null), (wait = true));
  function take(n: number) {
    got!.push(n);
    if (got!.length === KEYS.length) {
      setOwn(id, got!);
      sfx.confirm();
      end();
    } else sfx.tick();
  }
  return {
    get setting() {
      return !!got;
    },
    get skips() {
      return !!got && got.length > 1;
    },
    ready: () => !!current(),
    changed: () => !!own(current()?.id ?? ''),
    start() {
      const p = current();
      if (!p) return;
      (got = []), (id = p.id);
      down = p.buttons.flatMap((b, i) => (b.pressed ? [i] : []));
    },
    /** A and B cannot be skipped: without them no page can be worked */
    skip: () => (got && got.length > 1 ? take(-1) : sfx.cancel()),
    stop: end,
    reset: () => setOwn(current()!.id),
    /** each frame while the page is open; true when the press is spent here. A standard pad's 12 to 15 are its d-pad, which skips */
    frame(p: Gamepad | undefined): boolean {
      const now = p ? p.buttons.flatMap((b, i) => (b.pressed ? [i] : [])) : [];
      if (got && p?.id !== id) end();
      const fresh = now.find((i) => !down.includes(i) && !got?.includes(i) && !(p!.mapping === 'standard' && i > 11 && i < 16));
      const mine = !!got || wait;
      if (got && fresh !== undefined) take(fresh);
      else if (wait && !now.length) wait = false;
      down = now;
      const state = `${p?.id}|${now}|${got?.length}`;
      if (state !== seen) (seen = state), paint();
      return mine;
    },
    lines(): HTMLElement[] {
      const p = current();
      const text = (s: string) => li(ink$('p', s));
      if (!p) return [text(S.noPad)];
      const at = buttons(p), pairs = NAME.map((n, i) => `${n} ${at[i] < 0 ? '-' : at[i]}`);
      if (got) return [text(`${S.pressKey} ${NAME[got.length]}`)];
      return [
        text(p.id.replace(/\s*\(.*/, '').slice(0, 32) || S.controller),
        text(pairs.slice(0, 4).join('   ')),
        text(pairs.slice(4, 8).join('   ')),
        text(pairs.slice(8).join('   ')),
        text(`${S.pressed} ${down.join(' ') || '-'}`),
      ];
    },
  };
}
