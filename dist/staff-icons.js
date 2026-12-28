// The small pictures of Operations in one place: the coloured tile beside a number or a line, and the round face with somebody's initials.
// A new picture is one line in DRAWINGS: the path of a 24 by 24 drawing with round lines. tone: the colour of the day as it is, or violet, good, warn, rose, teal, muted
// (part 4 of staff-look.css has the colours). Presentation only: a screen reader hears the words beside them.
import { el } from '/staff-crm-kit.js';

const DRAWINGS = {
  sent: 'M8 8h8M8 12h8M8 16h5M7 3.5h10a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z',
  reply: 'm9.5 6-5.5 5.5L9.5 17M4 11.5h10.5a5.5 5.5 0 0 1 5.5 5.5v1.5',
  calendar: 'M6.5 5h11a3 3 0 0 1 3 3v9.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM8 3v4M16 3v4M3.5 10.5h17',
  star: 'm12 4 2.5 5.1 5.5.8-4 3.9.9 5.6L12 16.8 7.1 19.4l.9-5.6-4-3.9 5.5-.8z',
  people: 'm2.5 9.5 9.5-4.5 9.5 4.5-9.5 4.5zM6.5 11.5v4.2c1.6 1.5 3.4 2.3 5.5 2.3s3.9-.8 5.5-2.3v-4.2',
  growth: 'm3.5 16.5 5.5-5.5 4 4 7.5-7.5M15 7.5h5.5V13',
  clock: 'M12 7.5V12l3 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z',
  alert: 'M12 4 2.8 19.5h18.4zM12 10v4M12 17h.01',
  task: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zm1.5 8.2 2.4 2.4 4.6-5',
  mail: 'M6.5 5h11a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM4 7l8 6 8-6',
};
const make = (name) => document.createElementNS('http://www.w3.org/2000/svg', name);
export function icon(name, tone = null) {
  const svg = make('svg'), path = make('path');
  svg.setAttribute('viewBox', '0 0 24 24');
  path.setAttribute('d', DRAWINGS[name]);
  svg.append(path);
  return el('span', { class: 'cp-ico', 'data-tone': tone, 'aria-hidden': 'true' }, svg);
}
// The same person has the same colour on every page.
const TONES = [null, 'violet', 'teal', 'rose'];
export function face(name) {
  const words = String(name || '?').split(/[\s@.]+/).filter(Boolean), sum = [...String(name || '')].reduce((total, letter) => total + letter.codePointAt(0), 0);
  return el('span', { class: 'cp-ico lk-face', 'data-tone': TONES[sum % TONES.length], 'aria-hidden': 'true', text: words.slice(0, 2).map((word) => word[0].toUpperCase()).join('') || '?' });
}
