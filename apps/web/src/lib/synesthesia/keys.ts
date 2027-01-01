import type { Network, Port } from './contract.js';

export const pianoNames = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export function note(n: number) {
  const key = Math.round(n);
  return pianoNames[((key % 12) + 12) % 12] + (Math.floor(key / 12) - 1);
}
export const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
export const eventKeys = ['drum-kit', 'tambourine', 'tabla', 'bell', 'cymbal', 'gong', 'jaw-harp'];
export const isEvent = (net: Network) => eventKeys.includes(net.origin.slug);
export function grid(net: Network) {
  const rows = new Map<number, number[]>();
  for (const [i, p] of net.ports.entries()) {
    const k = p.controls.course;
    if (k === undefined || p.controls.position === undefined) return [];
    let row = rows.get(k);
    if (!row) {
      row = [];
      rows.set(k, row);
    }
    row.push(i);
  }
  const result = Array.from(rows.entries(), ([course, keys]) => ({ course, keys }));
  return result.length <= 12 && result.some((row) => row.keys.length > 1) ? result : [];
}
export const letterKeys = 'asdfghjkl;';
export const rowKeys = ['qwertyuiop', 'asdfghjkl;', 'zxcvbnm,./'];
export function initial(net: Network) {
  if (net.origin.slug === 'classical-guitar') return 0;
  if (isEvent(net)) return net.origin.slug === 'drum-kit' ? 2 : 0;
  const rows = grid(net);
  if (rows.length) return rows[Math.floor((rows.length - 1) / 2)].keys[0];
  const nearMiddle = net.ports.map((p, i) => ({ i, dist: Math.abs(p.note - 60) })).sort((a, b) => a.dist - b.dist);
  return nearMiddle[0].i;
}
export function playableName(p: Port, lang: 'en' | 'es') {
  return p.label[lang].replaceAll(' · ', ', ');
}
export function shortName(net: Network, i: number, lang: 'en' | 'es') {
  const p = net.ports[i];
  return isEvent(net) ? p.label[lang] : p.label[lang].split(' · ')[0];
}
export const pretty = (name: string) => name.replaceAll('_', ' ').replaceAll('-', ' ');
export function actionFor(net: Network, technique?: string, port?: number) {
  if (port !== undefined && net.ports[port].controls.shake) return 'shake';
  if (net.family === 'bowed' && technique === 'pizzicato') return 'pluck';
  const kind = net.actuator.kind;
  if (kind === 'bow') return 'bow';
  if (['pluck', 'pick', 'plectrum'].includes(kind)) return 'pluck';
  if (kind === 'mallet' || isEvent(net)) return 'strike';
  return 'play';
}

// A stopped note replaces the previous sound on the same course. Independent
// notes on keys can overlap. Closing the hi-hat cuts off the ringing pair.
export function chokeGroup(net: Network, i: number) {
  const p = net.ports[i],
    s = net.systems[p.sources[0]];
  if (p.controls.course !== undefined) return `course-${p.controls.course}`;
  if (net.origin.slug === 'drum-kit' && s.colour === 'hat') return 'hats';
  if (net.origin.slug === 'theremin' || net.family === 'woodwind' || net.family === 'brass') return 'solo';
  return `port-${i}`;
}

const esFamilies: Record<string, string> = {
  beam: 'Láminas',
  board: 'Cítaras',
  bowed: 'Cuerda frotada',
  brass: 'Viento metal',
  electric: 'Cuerda eléctrica',
  electronic: 'Electrónicos',
  frame: 'Arpas y liras',
  'free-reed': 'Lengüeta libre',
  hammered: 'Cuerda percutida',
  idiophone: 'Idiófonos',
  keyboard: 'Teclado',
  lute: 'Laúdes y guitarras',
  percussion: 'Percusión',
  pipe: 'Tubos',
  woodwind: 'Viento madera',
};
const enFamilies: Record<string, string> = {
  beam: 'Tuned bars',
  board: 'Zithers',
  bowed: 'Bowed strings',
  brass: 'Brass',
  electric: 'Electric strings',
  electronic: 'Electronic',
  frame: 'Harps and lyres',
  'free-reed': 'Free reeds',
  hammered: 'Struck strings',
  idiophone: 'Idiophones',
  keyboard: 'Keyboards',
  lute: 'Lutes and guitars',
  percussion: 'Percussion',
  pipe: 'Pipes',
  woodwind: 'Woodwinds',
};
export const familyName = (name: string, lang: 'en' | 'es') =>
  (lang === 'es' ? esFamilies : enFamilies)[name] ?? pretty(name);

// A linked position and the first playable middle key should be in view even
// for very long necks, without fighting the player's manual range selection.
export function pageFor(net: Network, i: number, count: number) {
  const rows = grid(net);
  const at = rows.length ? (rows.find((r) => r.keys.includes(i))?.keys.indexOf(i) ?? 0) - 1 : i;
  return Math.max(0, at - Math.floor(count / 2));
}
