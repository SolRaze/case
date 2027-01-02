// any USB or Bluetooth input device as a controller, over WebHID: each bit of what it sends is a button. Chromium on a computer only, over https.
// The browser itself holds back keyboards, mice and security keys
type Hid = EventTarget & { opened: boolean; vendorId: number; productId: number; productName: string; open(): Promise<void> };
type Report = Event & { device: Hid; reportId: number; data: DataView };
type HidList = EventTarget & { getDevices(): Promise<Hid[]>; requestDevice(o: { filters: object[] }): Promise<Hid[]> };
const hid = (navigator as { hid?: HidList }).hid;
export const canUsb = !!hid;

/** what a device sends with nothing held, by report, and the bits that move by themselves: counters, clocks, a stick's noise. Kept in localStorage case.usb by id */
type Rest = { rest: Record<number, number[]>; noise: number[] };
const KEPT = 'case.usb', SETTLE = 800; // ms
const BITS = 512; // button numbers a report: 64 bytes, a USB report's most at full speed
function kept(): Record<string, Rest> {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
type Usb = Rest & { pad: Gamepad; last: Record<number, number[]>; until: number };
const on = new Map<Hid, Usb>();

export const usbPads = () => [...on.values()].map((u) => u.pad);
const of = (p?: Gamepad) => [...on.values()].find((u) => u.pad === p);
export const isUsb = (p?: Gamepad) => !!of(p);
/** learns the device at rest: nothing may be held until settling() is over */
export function settle(p: Gamepad) {
  const u = of(p);
  if (!u) return;
  Object.assign(u, { rest: { ...u.last }, noise: [], until: performance.now() + SETTLE });
  (u.pad.buttons as GamepadButton[]).length = 0;
}
export function settling(p?: Gamepad) {
  const u = of(p);
  if (!u?.until) return false;
  if (performance.now() < u.until) return true;
  u.until = 0;
  // two bits of a byte moving at rest: a counter or a stick, whose slower bits move later, so the whole byte goes
  const bytes = new Set(u.noise.map((n) => n >> 3).filter((b) => new Set(u.noise.filter((n) => n >> 3 === b)).size > 1));
  u.noise = [...new Set([...u.noise, ...[...bytes].flatMap((b) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => b * 8 + i))])];
  localStorage.setItem(KEPT, JSON.stringify({ ...kept(), [u.pad.id]: { rest: u.rest, noise: u.noise } }));
  return false;
}
function read(e: Event) {
  const { device, reportId, data } = e as Report, u = on.get(device);
  if (!u) return;
  settling(u.pad);
  const now = Array.from({ length: Math.min(data.byteLength, BITS / 8) }, (_, i) => data.getUint8(i)), rest = (u.rest[reportId] ??= now);
  u.last[reportId] = now;
  const quiet = new Set(u.noise), held = u.pad.buttons as GamepadButton[];
  now.forEach((v, i) => {
    for (let b = 0; b < 8; b++) {
      const n = reportId * BITS + i * 8 + b, is = !!(((v ^ (rest[i] ?? 0)) >> b) & 1);
      if (is && u.until) u.noise.includes(n) || u.noise.push(n);
      else if (is === !!held[n] || quiet.has(n)) continue;
      else if (is) held[n] = { pressed: true, touched: true, value: 1 };
      else delete held[n];
      if (!u.until) (u.pad as { timestamp: number }).timestamp = performance.now();
    }
  });
}
async function open(d: Hid) {
  if (on.has(d)) return;
  const hex = (n: number) => n.toString(16).padStart(4, '0');
  const id = `${d.productName || 'USB device'} (Vendor: ${hex(d.vendorId)} Product: ${hex(d.productId)})`, was = kept()[id];
  // sparse: only held bits are in it
  const pad = { id, index: -1, connected: true, mapping: '', axes: [], buttons: [], timestamp: performance.now() } as unknown as Gamepad;
  if (!d.opened) await d.open();
  on.set(d, { pad, rest: was?.rest ?? {}, noise: was?.noise ?? [], last: {}, until: was ? 0 : performance.now() + SETTLE });
  d.addEventListener('inputreport', read);
}
/** the browser's own list to pick a device from; it wants a click or key just before. True once one is open */
export async function addUsb(): Promise<boolean> {
  try {
    const got = await hid!.requestDevice({ filters: [] });
    // one thing can list several times, a part each; those that refuse to open stay out
    await Promise.allSettled(got.map(open));
    return got.some((d) => on.has(d));
  } catch {
    return false;
  }
}
// the ones picked before come back by themselves
const again = () => hid?.getDevices().then((l) => Promise.allSettled(l.map(open))).catch(() => {});
again();
hid?.addEventListener('connect', again);
hid?.addEventListener('disconnect', (e) => on.delete((e as Report).device));
