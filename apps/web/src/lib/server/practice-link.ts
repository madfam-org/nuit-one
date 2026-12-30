import { readAir, readEffort, readMix, readShift, readSweep } from '../synesthesia/gesture.js';

// Carry only the public instrument selection through sign-in. The destination
// is fixed here and the query is rebuilt from known controls on both sides.
const path = '/practice/synesthesia';

function selection(input: URLSearchParams) {
  const fields = new URLSearchParams();
  const instrument = input.get('instrument');
  const port = input.get('port');
  if (instrument && /^[a-z][a-z0-9-]{1,55}$/.test(instrument)) {
    fields.set('instrument', instrument);
    const air = readAir(input.get('air'));
    if (port && /^\d{1,4}$/.test(port)) fields.set('port', String(Number(port)));
    if (air) fields.set('air', String(air));
    if (instrument === 'electric-guitar' && input.get('signal') === 'clean') fields.set('signal', 'clean');
    const effort = readEffort(instrument, input.get('effort'));
    if (effort) fields.set('effort', String(effort));
    const sweep = readSweep(instrument, input);
    if (sweep) {
      fields.set('to', String(sweep.to));
      fields.set('sweep', String(sweep.ms));
    }
    const shift = readShift(instrument, input);
    if (shift) fields.set('shift', String(shift));
    const mix = readMix(instrument, input.get('mix'));
    if (mix !== null) fields.set('mix', String(mix));
    if (instrument === 'reed-organ' && input.get('register') === 'main') fields.set('register', 'main');
  }
  if (input.get('view') === 'inspect') fields.set('view', 'inspect');
  if (input.get('lang') === 'es') fields.set('lang', 'es');
  return fields;
}

export function loginFor(url: URL) {
  if (url.pathname !== path && url.pathname !== path + '/') return '/auth/login';
  const fields = selection(url.searchParams);
  fields.set('practice', 'synesthesia');
  return '/auth/login?' + fields.toString();
}

export function practiceSelection(query: URLSearchParams) {
  return query.get('practice') === 'synesthesia' ? selection(query).toString() : undefined;
}

export function afterLogin(saved: unknown) {
  if (typeof saved !== 'string') return '/dashboard';
  const query = selection(new URLSearchParams(saved)).toString();
  return query ? path + '?' + query : path;
}
