// Where one customer lives and looks for work, in the ApplyJet app: a line for each country with the places, the permission and the pay that count there alone, and the window that
// changes them. The rows are those of the customer's own form (land-rows.js), and they are saved where the team's form in Operations saves them (PUT candidates/:id/details).
import { button, chip, el, field, firstName, line, many, note, place, select, sheet, toast } from '/staff-app-kit.js';
import { LAND_ANSWERS, landName, landOf, landsOf } from '/countries.js';
import { DATELESS, fillLands, landRows, moneyWords, statusWords } from '/land-rows.js';

const HOW = { 'whatsapp-call': 'WhatsApp call', whatsapp: 'WhatsApp message', phone: 'Phone call', email: 'Email', 'in-person': 'In person' }; // SETUP_CHANNELS in server/customer-setup.mjs
// How somebody calls the boxes of a country by voice (staff-app-voice.js): "the places", "the pay in Germany", "the second country".
const CALLED = { locations: 'places|cities|towns', authorised: 'authorised|right to work|allowed to work', visaType: 'permission|visa|status', visaExpiry: 'valid until|permission until|end of the permission', workRight: 'permit', sponsorship: 'sponsorship',
  expectedPay: 'pay|salary|expected pay|expected salary', minimumPay: 'minimum pay|minimum salary|lowest pay' }, NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
function called(rows) {
  for (const [n, row] of [...rows.children].entries()) for (const box of row.querySelectorAll('[data-key]')) {
    const land = landName(row.querySelector('[data-key=country]').value), names = CALLED[box.dataset.key]?.split('|') || ['country ' + (n + 1)];
    box.dataset.also = (box.dataset.key === 'country' ? [NTH[n] + ' country', ...names] : [...names, ...(land ? names.flatMap((name) => [name + ' in ' + land, name + ' for ' + land]) : [])]).join('|');
    if (box.dataset.key === 'locations') box.dataset.list = 'commas';
  }
}
const known = new Map(), KEYS = ['country', ...LAND_ANSWERS], text = (value) => String(value ?? '').trim();
const until = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const homeOf = (answers) => ({ ...landOf(answers, ''), country: answers.country || 'IE' });
// What is still open in the first country, by the lines of the list of details. The other countries have a line of their own there.
function openAtHome(items) {
  const open = items.filter((item) => LAND_ANSWERS.includes(item.key.replace(/-./g, (at) => at[1].toUpperCase())) && item.key !== 'minimum-pay' && item.status !== 'done'), missing = open.filter((item) => item.status === 'missing');
  return missing.length ? 'Not answered yet: ' + missing.map((item) => item.label.toLowerCase().replace(/ \([a-z]{3} per year\)/, '')).join(', ') + '.' : open[0]?.why || '';
}
function openIn(items, code, first) {
  if (first) return openAtHome(items);
  const item = items.find((one) => one.key === 'country-' + code.toLowerCase());
  return item && item.status !== 'done' ? item.why : '';
}

// How old a job may be for a customer (gh.job_days in server/engine-settings.mjs), chosen in the same places as the countries.
export const AGES = { 1: 'Since yesterday', 2: 'Last 2 days', 3: 'Last 3 days', 5: 'Last 5 days', 7: 'Last 7 days', 14: 'Last 14 days', 30: 'Last 30 days' };
export const agePick = (one, days, change) => select(days ? AGES : { '': 'Not the same', ...AGES }, days, (value) => change(Number(value)), { class: 'pick', 'aria-label': 'Jobs from, for ' + one.name, 'data-also': 'job age|jobs from|age of the jobs' });

// The job filter of one customer, or of all at once (roomsSet in server/app-rooms.mjs): how old a job may be, how well it has to fit, the words of its title, and where. It counts for what is looked for and for what
// the rooms show. people: [{ id, name, days, fit, only, never, old, places }], id: whose filter opens, '' for all. Only what was changed is saved, so for all of them the rest of each stays as it is.
const FITS = { 60: '60 or more', 70: '70 or more', 80: '80 or more', 90: '90 or more' }, NOT_SAME = { '': 'Not the same' };
export function jobFilter(app, people, id, saved) {
  const box = el('div', { class: 'job-filter' }), all = people.length > 1, whose = el('div'), window = sheet('Job filter', whose, box);
  let chosen = id || (all ? '' : people[0].id);
  const some = () => (chosen ? people.filter((one) => one.id === chosen) : people), same = (key) => { const values = new Set(some().map((one) => one[key])); return values.size === 1 ? [...values][0] : ''; }, mixed = (key) => new Set(some().map((one) => one[key])).size > 1;
  const show = () => {
    const was = Object.fromEntries(['days', 'fit', 'only', 'never'].map((key) => [key, same(key)])), now = { ...was }, one = chosen && some()[0], out = some().reduce((sum, each) => sum + (each.old || 0), 0);
    const pick = (key, choices, label) => field(label, select(mixed(key) ? { ...NOT_SAME, ...choices } : choices, was[key], (value) => { now[key] = value && Number(value); }));
    const words = (key, label) => field(label, el('input', { type: 'text', maxlength: '300', autocomplete: 'off', value: was[key], placeholder: mixed(key) ? NOT_SAME[''] : null, 'data-list': 'commas', oninput: (event) => { now[key] = event.currentTarget.value; } }));
    whose.replaceChildren(...all ? [field('For', select({ '': 'All ' + people.length + ' customers', ...Object.fromEntries(people.map((each) => [each.id, each.name])) }, chosen, (value) => { chosen = value; show(); }))] : []);
    box.replaceChildren(el('div', { class: 'pair' }, pick('days', AGES, 'Jobs from'), pick('fit', FITS, 'Fit')), words('only', 'Only titles with'), words('never', 'Never titles with'),
      el('p', { class: 'small', text: 'Put commas between words.' + (out ? ' Left out now: ' + many(out, 'job') + '.' : '') }),
      el('div', { class: 'acts' }, button('Save', 'main', async () => {
        const change = Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== was[key]));
        if (!Object.keys(change).length) { window.close(); return; }
        const { refused } = await app.api('PUT', 'app/rooms', { customers: some().map((each) => each.id), ...change }), no = refused.find((each) => each.code !== 'same');
        window.close(); toast(no ? people.find((each) => each.id === no.id)?.name + ': ' + no.why : one ? 'Filter saved for ' + firstName(one.name) + '.' : 'Filter saved for all.', no ? 'stop' : ''); await saved();
      }), one ? button('Places', 'soft', () => changeLands(app, one), { 'aria-label': 'Change where ' + one.name + ' looks for work' }) : null));
  };
  show();
}

// The card in the tab "Jobs". It gives back the countries and places in one line. key: it is asked for again when something of this customer changed.
export async function lands(app, one, box, key) {
  const mine = known.get(one.id) || {}, address = `candidates/${encodeURIComponent(one.id)}/`;
  known.set(one.id, mine);
  if (mine.key !== key) { mine.list = await app.api('GET', address + 'details-checklist'); mine.key = key; }
  const { answers, items, twins } = mine.list, codes = landsOf(answers);
  if (box.isConnected) show();
  return codes.map((code, n) => landName(code) + (text((n ? landOf(answers, code) : answers).locations) ? ': ' + text((n ? landOf(answers, code) : answers).locations) : '')).join(' · ');

  function show() {
    place(box, [answers, items, twins], () => [
      el('div', { class: 'card-head' }, el('h3', { class: 'grow', text: 'Where ' + firstName(one.name) + ' looks for work' }), button('Change', 'soft', () => changeLands(app, one), { 'aria-label': 'Change the countries of ' + one.name })),
      codes.map((code, n) => {
        const row = n ? landOf(answers, code) : homeOf(answers), why = openIn(items, code, !n), late = /in the past|within \d+ days/.test(why);
        const words = [text(row.locations) || 'Any place there', statusWords(row) + (row.visaExpiry && !DATELESS.includes(row.visaType) ? ' until ' + until(row.visaExpiry) : ''), row.expectedPay ? moneyWords(row.expectedPay, code) : ''].filter(Boolean).join(' · ');
        return line(landName(code), el('span', { class: 'small' }, words, why ? el('span', { class: 'land-open', text: why }) : null), why ? chip(late ? 'Out of date' : 'Answers missing', 'warn') : null);
      }),
      line('Lives in ' + (landName(answers.lives) || 'a country nobody wrote down yet'), text(answers.phone) || 'No phone number yet', twins?.length ? chip('Same phone', 'warn') : null),
      twins?.length ? note(`${twins.length > 2 ? twins.slice(0, 2).join(', ') + ' and ' + (twins.length - 2) + ' more' : twins.join(' and ')} ${twins.length > 1 ? 'have' : 'has'} the same phone number. Check whose it is before the next form.`, 'warn') : null]);
  }
}

// The window that changes them, from that card, from the line "Job search" and from the rules of Rooms.
export async function changeLands(app, one) {
  const address = `candidates/${encodeURIComponent(one.id)}/`, mine = known.get(one.id) || {};
  known.set(one.id, mine);
  // As it is now: somebody else, or the customer, may have saved something since this page was opened.
  const { answers, items } = await app.api('GET', address + 'details-checklist'), home = homeOf(answers), how = select(HOW, 'whatsapp-call', () => {}, { class: 'pick' });
  const lives = fillLands(el('select', {}, el('option', { value: '', text: 'Not known yet' }))), phone = el('input', { type: 'tel', autocomplete: 'off', maxlength: '40', value: answers.phone || '' });
  lives.value = answers.lives || '';
  const rows = landRows({ fields: 'land-fields', button: 'btn link', first: true });
  rows.fill([home, ...(answers.more || [])], [{ key: 'country-' + home.country.toLowerCase(), status: openAtHome(items) ? 'missing' : 'done', why: openAtHome(items) }, ...items]);
  called(rows.rows); rows.rows.addEventListener('input', () => called(rows.rows));
  const was = JSON.stringify(rows.read()), wrong = el('div');
  const box = sheet('Where ' + firstName(one.name) + ' lives and looks for work',
    el('div', { class: 'land-top' }, field('Lives in', lives), field('Phone, with its country code', phone), field('We know it by', how)),
    rows.rows, wrong,
    el('div', { class: 'acts' }, button('Save', 'main', save), button('Add a country', 'soft', () => rows.add()?.focus(), { sign: 'plus', 'data-add': '' }), button('Cancel', 'link', () => box.close())));
  box.classList.add('tall-sheet', 'land-sheet');

  async function save() {
    const bad = box.querySelector(':invalid');
    if (bad) { const row = bad.closest('details'); if (row) row.open = true; return void bad.reportValidity(); }
    const [first, ...more] = rows.read(), before = JSON.parse(was), values = {};
    for (const name of KEYS) if (first[name] !== before[0][name]) values[name] = first[name];
    if (JSON.stringify(more) !== JSON.stringify(before.slice(1))) values.more = more;
    if (lives.value !== (answers.lives || '')) values.lives = lives.value;
    if (phone.value.trim() !== text(answers.phone)) values.phone = phone.value.trim();
    if (!Object.keys(values).length) return void box.close();
    try { await app.api('PUT', address + 'details', { values, channel: how.value, note: '' }); } catch (error) { wrong.replaceChildren(note(error.message, 'stop')); return; }
    mine.key = ''; box.close(); toast('Saved. Forms and jobs go by it from now on.'); app.changed();
  }
}
