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
  person: 'M12 4.5a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6zM4.8 20c.7-3.6 3.6-5.6 7.2-5.6s6.5 2 7.2 5.6z',
  persons: 'M9 5.5a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6zM2.8 19.5c.6-3.2 3.1-5 6.2-5s5.6 1.8 6.2 5zM15.8 5.8a3.3 3.3 0 0 1 0 6.1M17.7 14.9c1.9.7 3.1 2.3 3.5 4.6',
  building: 'M6.5 4h8a1.5 1.5 0 0 1 1.5 1.5V20H5V5.5A1.5 1.5 0 0 1 6.5 4zM16 10h2.5A1.5 1.5 0 0 1 20 11.5V20h-4M8.5 8h4M8.5 12h4M8.5 16h4',
  phone: 'M7.5 4h2l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v2a2.5 2.5 0 0 1-2.7 2.5A14.5 14.5 0 0 1 5 6.7 2.5 2.5 0 0 1 7.5 4z',
  globe: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM3.8 12h16.4M12 3.5c2.5 2.3 3.8 5.2 3.8 8.5s-1.3 6.2-3.8 8.5c-2.5-2.3-3.8-5.2-3.8-8.5s1.3-6.2 3.8-8.5',
  chat: 'M7 5h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-5l-4.5 3.5V17H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM8.5 9.5h7M8.5 12.7h4.5',
  phonechat: 'M12 4a8 8 0 0 0-6.9 12L4 20l4-1.1A8 8 0 1 0 12 4zM9.3 9.3c0 3 2.4 5.4 5.4 5.4',
  pen: 'M14.5 5.5 18.5 9.5 9 19H5v-4zM12.5 7.5l4 4',
  plane: 'M20.5 3.5 3.5 10l6.8 3.7L14 20.5zM20.5 3.5 10.3 13.7',
  briefcase: 'M6 7.5h12a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17v-7A2.5 2.5 0 0 1 6 7.5zM9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5M3.5 12.5h17',
  bell: 'M12 4a5.5 5.5 0 0 0-5.5 5.5c0 4.5-2 6-2 6h15s-2-1.5-2-6A5.5 5.5 0 0 0 12 4zM10 18.5a2.2 2.2 0 0 0 4 0',
  file: 'M8 3.5h6l5 5V18a2.5 2.5 0 0 1-2.5 2.5h-8.5A2.5 2.5 0 0 1 5.5 18V6A2.5 2.5 0 0 1 8 3.5zM14 3.5V8.5h5M9 13h6M9 16.5h4',
  list: 'M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01',
  database: 'M12 4c4.1 0 7.5 1.2 7.5 2.8v10.4C19.5 18.8 16.1 20 12 20s-7.5-1.2-7.5-2.8V6.8C4.5 5.2 7.9 4 12 4zM4.5 6.8c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8M4.5 12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8',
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
