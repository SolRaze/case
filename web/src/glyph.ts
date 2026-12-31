// the bar's button discs and the more-this-way markers, shared with the Solder page (draw/pin/shelf.js)
import * as THREE from 'three';
import theme from './theme';

const C = theme.colors;
/** a button: its letter drawn in strokes, in its theme grey, inside a black disc */
export const disc = (mark: string, color: string) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#000" stroke="${theme.sheet?.edge ?? 'none'}" stroke-width="1"/>` +
      `<g fill="none" stroke="${color}" stroke-width="2.6">${mark}</g></svg>`,
  );
export const glyph = {
  a: disc('<path d="M7 18 12 6 17 18M8.7 14H15.3"/>', theme.buttons.a),
  b: disc('<path d="M8 12H13A3 3 0 0 0 13 6H8V18H13.4A3 3 0 0 0 13.4 12"/>', theme.buttons.b),
  x: disc('<path d="M7.5 6 16.5 18M16.5 6 7.5 18"/>', theme.buttons.x),
  y: disc('<path d="M7.2 6 12 12.4 16.8 6M12 12.4V18"/>', theme.buttons.y),
  l: disc('<path d="M9 6V18H16"/>', theme.buttons.y),
  r: disc('<path d="M8 18V6H13A3.2 3.2 0 0 1 13 12.4H8M12.6 12.4 16.4 18"/>', theme.buttons.y),
  zl: disc('<path stroke-width="2" d="M4 7H10L4 17H10M13.5 7V17H19.5"/>', theme.buttons.y),
  zr: disc('<path stroke-width="2" d="M4 7H10L4 17H10M13.5 17V7H17.3A2.7 2.7 0 0 1 17.3 12.4H13.5M17 12.4 20 17"/>', theme.buttons.y),
  // + or Start: the playground's menu
  plus: disc('<path d="M12 6.5V17.5M6.5 12H17.5"/>', theme.buttons.y),
  // R3, the right stick pressed in: what the right stick does in the playground
  r3: disc(`<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6" fill="${theme.buttons.y}"/>`, theme.buttons.y),
  // the d-pad, drawn as chevrons
  left: disc('<path d="M14.5 7 9.5 12 14.5 17"/>', theme.buttons.y),
  right: disc('<path d="M9.5 7 14.5 12 9.5 17"/>', theme.buttons.y),
  up: disc('<path d="M7 14.5 12 9.5 17 14.5"/>', theme.buttons.y),
  down: disc('<path d="M7 9.5 12 14.5 17 9.5"/>', theme.buttons.y),
};
export type Press = Exclude<keyof typeof glyph, 'left' | 'right' | 'up' | 'down'>;
/** the console's more-this-way marker: a flat borderless blue triangle, faded at its base and darkening to the tip */
export const arrow = (d: string, base: 0 | 1) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 12"><linearGradient id="g" x1="0" y1="${base}" x2="0" y2="${1 - base}">` +
      `<stop offset="0" stop-color="${C.more}" stop-opacity="0"/><stop offset=".4" stop-color="${C.more}"/>` +
      `<stop offset="1" stop-color="#${new THREE.Color(C.more).multiplyScalar(0.45).getHexString()}"/></linearGradient><path d="${d}" fill="url(#g)"/></svg>`,
  );
export const mark = (k: keyof typeof glyph) => Object.assign(document.createElement('img'), { className: 'px', src: glyph[k], alt: '' });
/** L or R beside what it steps, a button like the bar's */
export function shoulder(k: 'l' | 'r', name: string, press: (k: 'l' | 'r') => void) {
  const b = document.createElement('button');
  b.append(mark(k));
  b.ariaLabel = `${name} ${k === 'l' ? theme.strings.left : theme.strings.right}`;
  b.onclick = () => press(k);
  return b;
}
/** an element whose words ink.ts draws */
export const ink$ = (tag: string, s: string, cls = '') => {
  const e = document.createElement(tag);
  e.className = 'ink' + (cls && ' ' + cls);
  e.textContent = s;
  // the step arrows read as quotation marks to a screen reader
  if (s === '‹' || s === '›') e.ariaLabel = s === '‹' ? 'Previous' : 'Next';
  return e;
};
export const li = (e: HTMLElement) => {
  const l = document.createElement('li');
  l.append(e);
  return l;
};
/** a list row that is one button; on: the picked row */
export const button = (s: string, on: boolean, click: () => void, cls = '') => {
  const b = ink$('button', s, [on ? 'on' : '', cls].filter(Boolean).join(' '));
  b.onclick = click;
  return li(b);
};
