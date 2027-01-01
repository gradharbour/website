// "Live" in the ApplyJet app: what the computers do at this moment. Every form that is open now with its picture, and the customer whose CVs are being written.
// The forms and their pictures come from the host: in the window on a computer from its own Chrome, on the website from the computers of the team (staff-app-web.js).
import { chip, el, empty, face, icon, meter, place, STANDS, stands } from '/staff-app-kit.js';
import { doing } from '/staff-app-board.js';

export const FORM = { new: ['Not started', ''], queue: ['In line', ''], work: ['Filling in', 'work'], ask: ['A question', 'warn'], you: ['Your hand', 'warn'], ready: ['Submit it', 'warn'], paused: ['Stopped', ''], stop: ['Look here', 'warn'], sent: ['Sent', 'good'] };
const OPEN = ['queue', 'work', 'ask', 'you', 'ready', 'paused', 'stop'], FIRST = ['you', 'ready', 'ask', 'stop', 'work', 'queue', 'paused'];

export function live(app) {
  const box = el('section', { class: 'card', 'aria-label': 'Live' }), node = el('div', { class: 'part', 'data-part': 'live' }, box), tiles = new Map();
  const forms = () => app.forms.list().filter((form) => OPEN.includes(form.state)).sort((a, b) => FIRST.indexOf(a.state) - FIRST.indexOf(b.state));
  const count = () => forms().length;

  function tile(form) {
    if (!tiles.has(form.id)) tiles.set(form.id, { node: el('button', { type: 'button', class: 'tile', on: () => app.form(tiles.get(form.id).form) }), screen: el('span', { class: 'screen' }, icon('live')) });
    const one = tiles.get(form.id), [text, tone] = FORM[form.state], name = form.person || app.customer(form.customer)?.name || '';
    one.form = form;
    place(one.node, [form.state, form.company, form.role, name, form.practice], () => [one.screen, el('span', {}, el('b', { text: form.company }), el('span', { class: 'small', text: [form.practice ? 'Practice' : '', name].filter(Boolean).join(' · ') }))]);
    one.screen.querySelector('.chip')?.remove(); one.screen.append(chip(text, tone));
    one.node.setAttribute('aria-label', form.company + ', ' + name + ': ' + text + '. Open it');
    return one.node;
  }
  // The pictures: a few times a minute, only while somebody can see them.
  async function pictures() {
    if (!app.forms.picture || document.hidden || !box.checkVisibility()) return;
    for (const form of forms()) {
      const one = tiles.get(form.id), picture = one && await app.forms.picture(form).catch(() => null);
      if (!picture) continue;
      const old = one.screen.querySelector('img'), image = old || el('img', { alt: '' });
      if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
      image.src = picture; if (!old) one.screen.prepend(image);
    }
  }
  setInterval(pictures, 4000);

  function draw() {
    if (!app.data) return;
    const open = forms(), runs = app.data.customers.filter((one) => one.jobs.now), on = app.data.computers.some((one) => one.on), how = app.data.computers.map(stands), rest = ['on', 'rests', 'needs', 'paused'].find((one) => how.includes(one));
    for (const id of tiles.keys()) if (!open.some((form) => form.id === id)) tiles.delete(id);
    const nodes = open.map(tile);
    place(box, [open.map((form) => form.id), runs.map((one) => [one.id, one.jobs.now]), rest], () => [
      el('div', { class: 'card-head' }, el('h2', { class: 'grow', text: 'Live' }), on && (runs.length || open.length) ? chip('At work', 'work') : !on ? chip('No computer on') : rest === 'on' ? chip('Ready', 'good') : chip(...STANDS[rest])),
      runs.map((one) => el('button', { type: 'button', class: 'line run', on: () => app.go(one.id, 'jobs') }, face(one.name, 'little'), el('span', { class: 'grow' }, el('b', { text: one.name }), el('span', { class: 'small', text: doing(one.jobs.now) + (one.jobs.now.note ? ': ' + one.jobs.now.note : '') }),
        one.jobs.now.total ? meter(one.jobs.now.done / one.jobs.now.total, one.jobs.now.done + ' of ' + one.jobs.now.total) : null))),
      open.length ? el('div', { class: 'wall' }, nodes) : runs.length ? el('p', { class: 'small', text: 'No form is open now. The form of an approved job opens by itself.' }) : empty('No form is open now', on ? 'The form of an approved job opens by itself, and you see it here.' : 'As soon as a computer of the team is on, you see its forms here.')]);
    pictures();
  }
  return { node, draw, count };
}
