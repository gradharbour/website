// Operations > Jobs found > Requests: what Scrape Studio reads and how long it is kept (server/studio-set.mjs, docs/SCRAPE-STUDIO.md, "What is kept").
// The countries, the age of the adverts and the storage time are saved by themselves, shortly after the last press. What they take away goes with the next
// clearing at night, so a wrong press can be taken back on the same day. How often every employer is read begins with "Start", because it reads them all.
import { api } from '/portal-shared.js';
import { COUNTRY_CODES } from '/staff-lists.js';
import { pick, splitList } from '/staff-pick.js';
import { el, say, when } from '/staff-crm-kit.js';
import { landName } from '/staff-jobs-search.js';
import { REPEATS } from '/staff-jobs-ask.js';
import { action, listed, number, words } from '/staff-jobs-rows.js';

const SOON = 700; // milliseconds after the last press, so that three countries are one question
const inMb = (bytes) => (bytes / 1048576).toLocaleString('en-IE', { maximumFractionDigits: 1 });
const names = (codes, last) => listed(codes.map(landName), last);

// store: { start, jobs }. asks: { send, stop, repeating } of the requests: reading every employer is one of them.
export function keepSettings({ store, asks }) {
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-keep-feedback', role: 'status', tabindex: '-1', hidden: true }), room = el('p', { class: 'crm-meta', id: 'jf-keep-room' });
  const lands = pick('Countries to read', 'countries', { many: true, wide: true, choices: COUNTRY_CODES.split(' ').map((code) => ({ value: code, label: landName(code) })).sort((a, b) => a.label.localeCompare(b.label)) });
  const age = el('select', { name: 'days' }), stay = el('select', { name: 'store' }), again = el('select', { name: 'repeat' }, Object.entries({ ...REPEATS, '': 'Only when asked' }).map(([value, text]) => el('option', { value, text })));
  const everyNow = action('Read every employer now', readNow), plan = el('span', {}), start = action('Start', () => turnTo(() => asks.send({ kind: 'project', repeat: wish }), 'Every employer is being read. Below you see how far it is.'), true);
  const starts = el('p', { class: 'jf-keep-start', id: 'jf-keep-start', hidden: true }, plan, start);
  const box = el('section', { class: 'jf-keep', id: 'jf-keep', 'aria-label': 'What is read and kept' }, el('div', { class: 'jf-grid' }, lands, el('label', {}, 'Adverts posted', age), el('label', {}, 'Delete jobs not shown for', stay), el('label', {}, 'Read every employer', again)),
    starts, el('div', { class: 'jf-keep-foot' }, room, everyNow), feedback);

  // ---------- Countries, age and storage time ----------
  // chosen: what is not saved yet. One question at a time: what is chosen meanwhile goes with the next one, and no answer takes it back.
  let chosen = null, soon = 0, saving = null;
  function fill() {
    const { keep } = store.start;
    if (!age.options.length) {
      age.append(...keep.choices.days.map((days) => el('option', { value: days, text: days ? 'in the last ' + days + ' days' : 'at any time' })));
      stay.append(...keep.choices.store.map((days) => el('option', { value: days, text: days + ' days' })));
    }
    room.textContent = words(store.jobs.length, 'open job is', 'open jobs are') + ' stored. The database holds ' + inMb(keep.space.used) + ' of ' + number(keep.space.most / 1048576) + ' MB. Next clearing: ' + when(keep.clears) + '.';
    if (chosen || saving) return;
    lands.fill(keep.countries.join(', '));
    lands.again();
    [age.value, stay.value] = [String(keep.days), String(keep.store)];
  }
  function change(part) {
    chosen = { ...chosen, ...part };
    clearTimeout(soon);
    soon = setTimeout(save, SOON);
  }
  function save() {
    clearTimeout(soon);
    soon = 0;
    saving ??= (async () => { while (chosen && !soon) { const part = chosen; chosen = null; await send(part); } })().finally(() => { saving = null; fill(); });
    return saving;
  }
  async function send(part) {
    const { keep: had } = store.start, same = (key, value) => (key === 'countries' ? value.length === had.countries.length && value.every((code) => had.countries.includes(code)) : value === had[key]);
    const data = Object.fromEntries(Object.entries(part).filter(([key, value]) => !same(key, value)));
    if (!Object.keys(data).length) return;
    try {
      const { keep, goes, clears } = await api('/api/staff/scrape-keep', { method: 'POST', data }), more = keep.countries.filter((code) => !had.countries.includes(code));
      store.start.keep = { ...store.start.keep, ...keep, clears };
      say(feedback, 'Saved. ' + (more.length ? names(more) + (more.length === 1 ? ' comes' : ' come') + ' with the next reading. ' : '')
        + (goes ? 'The next clearing, ' + when(clears) + ', deletes ' + words(goes, 'job', 'jobs') + '. Until then you can change it back.' : ''));
      if (more.length) feedback.append(action('Read every employer now', readNow));
    } catch (error) { say(feedback, error.message, true); }
  }
  lands.field.addEventListener('change', () => change({ countries: splitList(lands.field.value) }));
  age.addEventListener('change', () => change({ days: Number(age.value) }));
  stay.addEventListener('change', () => change({ store: Number(stay.value) }));

  // ---------- Reading every employer ----------
  let wish = null; // how often, chosen and not begun
  // The request that repeats says how often, when there is one.
  function paint() {
    const now = asks.repeating()?.repeat || '';
    if (wish === now) wish = null;
    again.value = wish ?? now;
    starts.hidden = !wish;
    if (wish) plan.textContent = 'Every employer is read now, and then on ' + REPEATS[wish].replace(/^W/, 'w') + ', Irish time.';
  }
  async function turnTo(run, text) {
    again.disabled = start.disabled = true;
    try {
      await run();
      say(feedback, 'Saved. ' + text);
    } catch (error) {
      wish ||= null; // what repeats goes on
      say(feedback, error.message, true);
    }
    again.disabled = start.disabled = false;
    paint();
    feedback.focus();
  }
  again.addEventListener('change', () => {
    const now = asks.repeating();
    wish = again.value;
    if (now && !wish) turnTo(() => asks.stop(now), 'Every employer is read only when somebody asks.'); else paint();
  });
  async function readNow() {
    everyNow.disabled = true;
    try {
      const { state } = await asks.send({ kind: 'project' });
      say(feedback, state === 'taken' ? 'Every employer is being read already.' : 'Asked. Below you see how far it is.');
    } catch (error) { say(feedback, error.message, true); }
    everyNow.disabled = false;
    feedback.focus();
  }
  return {
    box, fill, paint,
    // Countries that a search needs too, with those that are chosen now.
    async add(codes) {
      change({ countries: [...new Set([...(chosen?.countries || store.start.keep.countries), ...codes])] });
      lands.fill(chosen.countries.join(', '));
      await save();
      feedback.focus();
    },
    choose() { lands.opener.focus(); },
  };
}
