// Operations > Jobs found > Requests: what Scrape Studio reads and how long it is kept (server/studio-set.mjs, docs/SCRAPE-STUDIO.md, "What is kept").
// Every choice is saved at once. What it takes away goes with the next clearing at night, so a wrong press can be taken back on the same day.
import { api } from '/portal-shared.js';
import { COUNTRY_CODES } from '/staff-lists.js';
import { pick, splitList } from '/staff-pick.js';
import { el, say, when } from '/staff-crm-kit.js';
import { landName } from '/staff-jobs-search.js';
import { REPEATS } from '/staff-jobs-ask.js';
import { action, listed, number, words } from '/staff-jobs-rows.js';

const SOON = 700; // milliseconds after the last country, so that three countries are one question
const inMb = (bytes) => (bytes / 1048576).toLocaleString('en-IE', { maximumFractionDigits: 1 });
const names = (codes, last) => listed(codes.map(landName), last);

// store: { start, jobs }. asks: { send, stop, repeating } of the requests: reading every employer is one of them.
export function keepSettings({ store, asks }) {
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-keep-feedback', role: 'status', tabindex: '-1', hidden: true }), room = el('p', { class: 'crm-meta', id: 'jf-keep-room' });
  const lands = pick('Countries to read', 'countries', { many: true, wide: true, choices: COUNTRY_CODES.split(' ').map((code) => ({ value: code, label: landName(code) })).sort((a, b) => a.label.localeCompare(b.label)) });
  const age = el('select', { name: 'days' }), stay = el('select', { name: 'store' }), again = el('select', { name: 'repeat' }, Object.entries({ ...REPEATS, '': 'Only when asked' }).map(([value, text]) => el('option', { value, text })));
  const everyNow = action('Read every employer now', readNow);
  const box = el('section', { class: 'jf-keep', id: 'jf-keep', 'aria-label': 'What is read and kept' }, el('div', { class: 'jf-grid' }, lands, el('label', {}, 'Adverts posted', age), el('label', {}, 'Delete a job', stay), el('label', {}, 'Read every employer', again)),
    el('div', { class: 'jf-keep-foot' }, room, everyNow), feedback);

  function fill() {
    const { keep } = store.start;
    if (!age.options.length) {
      age.append(...keep.choices.days.map((days) => el('option', { value: days, text: days ? 'in the last ' + days + ' days' : 'at any time' })));
      stay.append(...keep.choices.store.map((days) => el('option', { value: days, text: days + ' days after it was last shown' })));
    }
    lands.fill(keep.countries.join(', '));
    lands.again();
    [age.value, stay.value] = [String(keep.days), String(keep.store)];
    room.textContent = words(store.jobs.length, 'open job is', 'open jobs are') + ' stored. The database holds ' + inMb(keep.space.used) + ' of ' + number(keep.space.most / 1048576) + ' MB. Next clearing: ' + when(keep.clears) + '.';
  }
  // The request that repeats, when there is one.
  function paint() { again.value = asks.repeating()?.repeat || ''; }

  // One after the other, so the answer to an older press never stands over a newer one.
  let turn = Promise.resolve(), waits = 0;
  const save = (what) => (turn = turn.then(async () => {
    const part = what(), had = store.start.keep;
    if (!part) return;
    try {
      const { keep, goes, clears } = await api('/api/staff/scrape-keep', { method: 'POST', data: part });
      store.start.keep = { ...had, ...keep, clears };
      const more = keep.countries.filter((code) => !had.countries.includes(code));
      say(feedback, 'Saved. ' + (more.length ? names(more) + (more.length === 1 ? ' comes' : ' come') + ' with the next reading. ' : '')
        + (goes ? 'The next clearing, ' + when(clears) + ', deletes ' + words(goes, 'job', 'jobs') + '. Until then you can change it back.' : ''));
      if (more.length) feedback.append(action('Read every employer now', readNow));
    } catch (error) { say(feedback, error.message, true); }
    if (!waits) fill();
  }));
  lands.field.addEventListener('change', () => {
    clearTimeout(waits);
    waits = setTimeout(() => {
      waits = 0;
      save(() => { const codes = splitList(lands.field.value), { countries } = store.start.keep; return codes.length === countries.length && codes.every((code) => countries.includes(code)) ? null : { countries: codes }; });
    }, SOON);
  });
  age.addEventListener('change', () => save(() => ({ days: Number(age.value) })));
  stay.addEventListener('change', () => save(() => ({ store: Number(stay.value) })));

  async function readNow() {
    everyNow.disabled = true;
    try {
      const { state } = await asks.send({ kind: 'project' });
      say(feedback, state === 'taken' ? 'Every employer is being read already.' : 'Asked. Below you see how far it is.');
    } catch (error) { say(feedback, error.message, true); }
    everyNow.disabled = false;
    feedback.focus();
  }
  again.addEventListener('change', async () => {
    const wanted = again.value, now = asks.repeating();
    again.disabled = true;
    try {
      if (wanted) await asks.send({ kind: 'project', repeat: wanted }); else if (now) await asks.stop(now);
      say(feedback, wanted ? 'Saved. Every employer is read now, and then on ' + REPEATS[wanted].replace(/^W/, 'w') + ', Irish time.' : 'Saved. Every employer is read only when somebody asks.');
    } catch (error) { say(feedback, error.message, true); }
    again.disabled = false;
    paint();
    feedback.focus();
  });
  return {
    box, fill, paint,
    // Countries that a search needs too.
    async add(codes) {
      await save(() => ({ countries: [...new Set([...store.start.keep.countries, ...codes])] }));
      feedback.focus();
    },
    choose() { lands.opener.focus(); },
  };
}
