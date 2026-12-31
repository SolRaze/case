import concrete from '../themes/concrete.json';
import memcard from '../themes/memcard.json';
import mono from '../themes/mono.json';

/** the creases every model gets drawn with; a body turns the model that one colour, none keeps its own finish; grey turns every model colour to its own lightness */
export type Sheet = { body?: string; edge: string; grey?: boolean };
/** sky: the field and key light follow the hour and the device's tilt, sky.ts */
type Theme = Omit<typeof memcard, 'sky'> & { sheet?: Sheet; sky?: boolean };

/** the looks the front page's Theme menu offers: memcard lit by the hour, memcard's still gradient, mono, concrete blocks over blue cloud */
export const looks = ['sky', 'gradient', 'mono', 'concrete'] as const;
const themes: Record<string, Theme> = { sky: memcard, gradient: { ...memcard, sky: false }, mono, memcard, concrete };
/** ?theme= wins over the look picked in the menu, case.theme in localStorage; sky otherwise */
const pick = new URLSearchParams(location.search).get('theme') ?? localStorage.getItem('case.theme') ?? '';
export const look = pick === 'memcard' || !themes[pick] ? 'sky' : pick;
export default themes[look];
/** reduced motion, off unless picked in the Theme menu or with Q: case.still in localStorage. The OS setting is not read */
export const still = { matches: localStorage.getItem('case.still') === '1' };
export function toggleStill() {
  still.matches = !still.matches;
  still.matches ? localStorage.setItem('case.still', '1') : localStorage.removeItem('case.still');
}
