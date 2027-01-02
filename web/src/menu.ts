// the command list: a design's commands, the front page's options and the questions they lead to; main.ts hands it the keys while it is open
import theme, { look as themeLook, looks, still, toggleStill } from './theme';
import * as sfx from './sound';
import { padSetter } from './padset';
import { canUsb } from './usb';
import { button, ink$, li, type Press } from './glyph';

const S = theme.strings;

/** '' shut, list a design's commands, order Export or Order, sure the question before Delete, busy an export or Engrave's start under way, options the front page's, pad its Controller page */
type Level = '' | 'list' | 'order' | 'sure' | 'busy' | 'options' | 'pad';
/** what main.ts does for a row; the others are done here */
type Act = 'new' | 'edit' | 'engrave' | 'copy' | 'delete' | 'cases' | 'export' | 'order' | 'arrange';
type Row = [id: Act | 'print' | 'motion' | 'sound' | 'pad' | 'set' | 'reset' | 'usb' | (typeof looks)[number], label: string, ok: boolean];
type Deps = {
  paint: () => void;
  /** true on the detail page, where the list is the page itself and works on the worn design; the cases page's works on the picked one */
  detail: () => boolean;
  /** the open phone: worn, it wears a design; made, how many designs it has; some, the ring has any; starts, it has a case to start from; stock, it has a plain one; editable, edit has something to change */
  has: () => { worn: boolean; made: number; some: boolean; starts: boolean; stock: boolean; editable: boolean };
  /** B on the detail page's list */
  leave: () => void;
  act: Record<Act, () => void>;
};

export function menus({ paint, detail, has, leave, act }: Deps) {
  let at: Level = '';
  let cmd = 0;
  let yes = false;
  let work = ''; // the heading over a held list
  const pads = padSetter(paint);
  let opener = 0; // the row that opened the list's second level, where B puts the cursor back

  /** what can be done to a design; more: the phone has others to go to */
  const designRows = (ok: boolean, more: boolean, editable: boolean): Row[] => [
    ...(editable ? [['edit', S.edit, ok] as Row] : []),
    ['engrave', S.engrave, ok],
    ['copy', S.copy, ok],
    ['print', theme.order ? S.print : S.exportStl, ok],
    ...(more ? [['cases', S.myCases, true] as Row] : []),
    ['delete', S.delete, ok],
  ];
  /** the open level's rows and whether each can be picked */
  function rows(): Row[] {
    if (at === 'list') {
      const h = has();
      if (!detail()) return designRows(h.some, false, h.editable);
      return h.worn
        ? designRows(true, h.made > 1, h.editable)
        : [['new', S.new, h.starts], ['export', S.exportStl, h.stock], ...(h.some ? [['cases', S.myCases, true] as Row] : [])];
    }
    if (at === 'order') return [['export', S.export, true], ['order', S.order, !!theme.order]];
    if (at === 'options') return [...looks.map((l): Row => [l, S[l], true]), ['motion', `${S.motion} ${still.matches ? S.reduced : S.full}`, true], ['sound', `${S.sound} ${sfx.silent() ? S.off : S.on}`, true], ['pad', S.controller, true], ['arrange', S.arrange, true]];
    if (at === 'pad') return pads.setting ? [] : [['set', S.setButtons, pads.ready()], ['reset', S.reset, pads.changed()], ...(canUsb ? [['usb', S.addUsb, true] as Row] : [])];
    return [];
  }

  /** opens a level with the cursor on row; options starts on the look in use */
  function open(level: Level, row = level === 'options' ? looks.indexOf(themeLook as (typeof looks)[number]) : 0) {
    at = level;
    cmd = row;
  }

  /** A on a row */
  function pick([id]: Row) {
    // a look is read once at load: keep it, drop any ?theme=, reload
    if ((looks as readonly string[]).includes(id) && id !== themeLook) {
      localStorage.setItem('case.theme', id);
      location.replace(location.pathname);
      return;
    }
    if (id === 'motion') toggleStill();
    else if (id === 'sound') sfx.toggleMute();
    else if (id === themeLook) at = '';
    else if (id === 'set') pads.start();
    else if (id === 'usb') pads.add();
    else if (id === 'reset') pads.reset(), (cmd = 0);
    else if (id === 'pad') (opener = cmd), open('pad');
    else if (id === 'arrange') {
      at = '';
      paint();
      return act.arrange();
    } else if (id === 'delete' || (id === 'print' && theme.order)) {
      opener = cmd;
      yes = false;
      open(id === 'delete' ? 'sure' : 'order');
    } else act[id === 'print' ? 'export' : (id as Act)]();
    // engrave fades out first and paints once it is in
    if (id !== 'engrave') paint();
  }

  return {
    get at() {
      return at;
    },
    open,
    shut: () => void (at = ''),
    /** work under way holds the list, its name as the heading; done, the cursor is where it was */
    hold(on: boolean, name = theme.order ? S.print : S.exportStl) {
      work = name;
      at = on ? 'busy' : detail() ? 'list' : '';
    },
    /** the bar: A names the picked row's act and is left off a row it cannot do; B closes the list, or leaves the page when the list is the page, as detail's is */
    bar(): [Press, string][] {
      if (at === 'busy' || pads.setting) return [];
      const r = rows()[cmd];
      const a = at === 'sure' ? (yes ? S.yes : S.no) : at === 'options' ? S.enter : r?.[2] ? r[1] : '';
      return [...(a ? [['a', a] as [Press, string]] : []), ['b', detail() && at === 'list' ? S.back : S.close]];
    },
    /** the console's flow: the chosen option stays as the heading, then a question or the work */
    items(): HTMLElement[] {
      const row = ([id, s, ok]: Row, i: number) => {
        const l = button(s, ok && i === cmd, () => (!ok ? sfx.cancel() : cmd === i ? press('a') : (sfx.tick(), (cmd = i), paint())), [ok ? '' : 'off', id === 'delete' ? 'del' : ''].filter(Boolean).join(' '));
        // still focusable, so a screen reader finds the row and hears why nothing happens
        if (!ok) l.firstElementChild!.ariaDisabled = 'true';
        return l;
      };
      if (at === 'sure')
        return [
          li(ink$('p', S.delete, 'del')),
          li(ink$('p', S.sure)),
          button(S.yes, yes, () => (yes ? press('a') : (sfx.tick(), (yes = true), paint()))),
          button(S.no, !yes, () => (!yes ? press('a') : (sfx.tick(), (yes = false), paint()))),
        ];
      if (at === 'busy') return [work, work === S.print ? S.printing : S.loading, S.keep].map((t) => li(ink$('p', t)));
      if (at === 'pad') {
        const tap = (s: string, run: () => void) => button(s, true, () => (run(), paint()));
        return [li(ink$('p', S.controller)), ...pads.lines(), ...(pads.setting ? [tap(S.skip, pads.skip), tap(S.stop, () => (sfx.cancel(), pads.stop()))] : rows().map(row))];
      }
      const head = at === 'order' ? S.print : at === 'options' ? S.options : '';
      return [...(head ? [li(ink$('p', head))] : []), ...rows().map(row)];
    },
    /** up and down step over the rows that cannot be picked; false when the cursor stays */
    step(dy: number): boolean {
      if (at === 'busy') return false;
      if (at === 'sure') return (yes = !yes), true;
      if (pads.setting) return dy > 0 && pads.skip(), false;
      const r = rows();
      if (!dy) return false;
      let n = cmd;
      do n = (n + dy + r.length) % r.length;
      while (!r[n][2] && n !== cmd);
      if (n === cmd) return false;
      cmd = n;
      return true;
    },
    press: (k: Press) => press(k),
    /** the controller each frame; true when the Controller page spends its buttons */
    pad: (p: Gamepad | undefined) => at === 'pad' && pads.frame(p),
  };

  function press(k: Press) {
    if (at === 'busy') return;
    if (k === 'b') {
      sfx.cancel();
      if (pads.setting) return pads.stop(), paint();
      if (at === 'pad') return open('options', opener), paint();
      // back one level, the cursor on the row that opened it
      const top = at === 'list' || at === 'options';
      open(top ? '' : 'list', top ? 0 : opener);
      if (top && detail()) leave();
      return paint();
    }
    if (k !== 'a') return;
    if (at === 'sure') {
      if (yes) {
        sfx.confirm();
        at = '';
        act.delete();
        open(detail() ? 'list' : '');
      } else {
        sfx.cancel();
        open('list', opener);
      }
      return paint();
    }
    const r = rows()[cmd];
    if (!r?.[2]) return sfx.cancel();
    sfx.confirm();
    pick(r);
  }
}
