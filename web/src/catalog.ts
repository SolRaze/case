import type { PhoneSpec } from './phone';

/** models whose case is finished against a full drawing; the rest show greyed and do not open */
export const READY = new Set(['6', '6-plus', '6s', '6s-plus', '7', '7-plus', '8', '8-plus', 'x', 'xr', 'xs', 'xs-max', '11', '11-pro', '11-pro-max', 'se-2-3', '12-mini', '12', '12-pro', '12-pro-max', '13-mini', '13', '13-pro', '13-pro-max', '14', '14-plus', '14-pro', '14-pro-max', '15', '15-plus', '15-pro', '15-pro-max', '16', '16-plus', '16e', '16-pro', '16-pro-max', '17', '17e', 'air', '17-pro', '17-pro-max', '18-pro', '18-pro-max']);

/** launch month per model; se-2-3 takes the SE 3's */
const RELEASED: Record<string, string> = {
  '6': '2014-09', '6-plus': '2014-09', '6s': '2015-09', '6s-plus': '2015-09',
  '7': '2016-09', '7-plus': '2016-09', '8': '2017-09', '8-plus': '2017-09', 'x': '2017-11',
  'xs': '2018-09', 'xs-max': '2018-09', 'xr': '2018-10',
  '11': '2019-09', '11-pro': '2019-09', '11-pro-max': '2019-09',
  'se-2-3': '2022-03',
  '12': '2020-10', '12-pro': '2020-10', '12-mini': '2020-11', '12-pro-max': '2020-11',
  '13-mini': '2021-09', '13': '2021-09', '13-pro': '2021-09', '13-pro-max': '2021-09',
  '14': '2022-09', '14-pro': '2022-09', '14-pro-max': '2022-09', '14-plus': '2022-10',
  '15': '2023-09', '15-plus': '2023-09', '15-pro': '2023-09', '15-pro-max': '2023-09',
  '16': '2024-09', '16-plus': '2024-09', '16-pro': '2024-09', '16-pro-max': '2024-09',
  '16e': '2025-02',
  '17': '2025-09', 'air': '2025-09', '17-pro': '2025-09', '17-pro-max': '2025-09',
  '17e': '2026-03',
  '18-pro': '2026-09', '18-pro-max': '2026-09',
};

/** the browser's order: newest to oldest by release, a family biggest first */
export function order(phones: PhoneSpec[]) {
  return phones
    .map((p, i) => ({ p, i }))
    .sort((a, b) =>
      (RELEASED[b.p.id] ?? '').localeCompare(RELEASED[a.p.id] ?? '') ||
      b.i - a.i,
    )
    .map((x) => x.p);
}

export const year = (id: string) => RELEASED[id]?.slice(0, 4) ?? '';
/** what each style in styles.json is called on screen */
const NAMES: Record<string, string> = {
  base: 'Core', case: 'Full', slot: 'Slot', magsafe: 'Magnet', sides: 'Open Ends', corners: 'Corners',
  frame: 'Window', edge: 'Bumper', plateframe: 'Plate Frame', plate: 'Back Plate', spine: 'Spine',
  slider: 'Lens Slide', leather: 'Leather', cig: 'Smoker', money: 'Money Clip', corner: 'Fit Test', ribs: 'Ribbed',
  ribcorner: 'Rib Test', flip: 'Flip', cover: 'Flip Cover',
};
export const styleName = (id: string) => NAMES[id] ?? id[0].toUpperCase() + id.slice(1);
