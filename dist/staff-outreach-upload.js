// Operations > Hiring contacts > People > Upload. A CSV file or pasted rows are read here in the browser and sent 50 at a time: first only to look, then to save. The server checks
// every row both times (server/outreach-people.mjs). Closing the page loses nothing: the same file goes on where it stopped.
import { api, refocus } from '/portal-shared.js';
import { dublinDay, el, say } from '/staff-crm-kit.js';
import { csvText, parseCsv } from '/staff-csv.js';
import { openSheet } from '/dash-detail.js';

const PART = 50, MOST = 2000;
const FIELDS = { '': 'Not taken', email: 'Email', first: 'First name', last: 'Last name', name: 'Name', title: 'Job title', company: 'Company', website: 'Website', country: 'Country', field: 'Field', tag: 'Tag', note: 'Note', sourceUrl: 'Source link', sourceOn: 'Source day', invites: 'Asks for applications' };
const GUESS = [[/source.*(day|date|on)|found on|day of the source/i, 'sourceOn'], [/source|found at|profile|page link/i, 'sourceUrl'], [/asks for|invites|applications/i, 'invites'], [/e-?mail/i, 'email'], [/^(first|given|fore)/i, 'first'], [/^(last|sur|family)/i, 'last'], [/title|position|role/i, 'title'],
  [/web|domain|url/i, 'website'], [/company|organi[sz]ation|employer|firm/i, 'company'], [/^(full ?)?name$|contact/i, 'name'], [/country/i, 'country'], [/field|function|department|team/i, 'field'], [/tag|label/i, 'tag'], [/note|comment/i, 'note']];
const PILES = [['new', 'New'], ['here', 'Already here'], ['parked', 'Saved, but not written to yet'], ['refused', 'Refused']];
const hasAddress = (text) => /[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i.test(text || '');
const isWebsite = (text) => /^\s*(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:\/\S*)?\s*$/iu.test(text || '');

export function uploadSheet({ opener, done }) {
  const said = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true }), area = el('div');
  const kind = el('select', {}, el('option', { value: 'people', text: 'People to write to' }), el('option', { value: 'never', text: 'People never to write to' }));
  const file = el('input', { type: 'file', accept: '.csv,text/csv' }), pasted = el('textarea', { rows: '4' });
  const read = el('button', { type: 'button', class: 'button secondary', text: 'Read the pasted rows', onclick: () => open(pasted.value, 'Pasted ' + dublinDay()) });
  const stop = (text) => { say(said, text, true); said.focus(); };
  openSheet({ title: 'Upload people', opener, body: [el('div', { class: 'portal-form or-form' }, el('label', {}, 'This list holds', kind), el('label', {}, 'CSV file', file, el('small', { class: 'crm-meta', text: 'At most ' + MOST.toLocaleString('en-IE') + ' rows. Save an Excel sheet as CSV first.' })), el('label', {}, 'Or paste rows', pasted), read), said, area] });
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 5 * 1024 * 1024) { stop('The file is larger than 5 MB. Split the file.'); return; }
    try { open(csvText(await chosen.arrayBuffer()), chosen.name.slice(0, 100) + ', ' + dublinDay()); } catch { stop('This file could not be read. Save it as CSV.'); }
  });
  kind.addEventListener('change', () => area.replaceChildren());

  function open(text, name) {
    say(said, '');
    let rows = parseCsv(text);
    if (!rows.length) { stop('There are no rows.'); return; }
    // Without a first line of names the columns are found by what stands in them. A list of websites only is such a list too: its first company must not get lost.
    const heads = rows[0].some((text) => hasAddress(text) || isWebsite(text)) ? rows[0].map((_, index) => 'Column ' + (index + 1)) : rows.shift();
    if (rows.length > MOST) { stop(rows.length.toLocaleString('en-IE') + ' rows are too many. Split the file into parts of ' + MOST.toLocaleString('en-IE') + '.'); return; }
    if (!rows.length) { stop('There is only a line of names.'); return; }
    const taken = new Set(), selects = heads.map((head, index) => {
      let guess = GUESS.find(([pattern, key]) => pattern.test(head) && !taken.has(key))?.[1] || '';
      if (!taken.has('email') && !guess && rows.slice(0, 20).filter((row) => hasAddress(row[index])).length > 10 * Math.min(1, rows.length / 20)) guess = 'email';
      if (!taken.has('website') && !guess && rows.slice(0, 20).filter((row) => isWebsite(row[index])).length > 10 * Math.min(1, rows.length / 20)) guess = 'website';
      if (guess) taken.add(guess);
      return el('select', { 'aria-label': 'Column ' + (index + 1) + ', ' + head }, Object.entries(FIELDS).map(([value, label]) => el('option', { value, text: label, selected: value === guess || null })));
    });
    selects.forEach((select) => { select.value = [...select.options].find((option) => option.selected)?.value || ''; });
    const people = kind.value === 'people', box = (label, control) => el('label', {}, label, control);
    const boxes = { country: el('select', {}, el('option', { value: '', text: 'Not said' }), el('option', { value: 'Ireland', text: 'Ireland' })), tag: el('input', { maxlength: '60' }), sourceUrl: el('input', { maxlength: '500', inputmode: 'url' }), sourceOn: el('input', { type: 'date', max: dublinDay() }) };
    const result = el('div', { tabindex: '-1' }), look = el('button', { type: 'button', class: 'button secondary', text: 'Check the rows' }), save = el('button', { type: 'button', class: 'button primary', text: 'Save', hidden: true });
    const mapped = () => rows.map((cells) => Object.fromEntries(selects.map((select, index) => [select.value, cells[index] ?? '']).filter(([key]) => key)));
    async function send(preview, button) {
      if (![...selects].some((select) => select.value === 'email' || (!people && select.value === 'website'))) { stop(people ? 'Choose the column with the email address.' : 'Choose the column with the email address or the website.'); return; }
      const all = [], seen = new Set(), sent = mapped().filter((row) => { const key = String(row.email || '').trim().toLowerCase(); if (key && seen.has(key)) { all.push({ pile: 'refused', why: 'The same address twice in the file', email: key }); return false; } seen.add(key); return true; });
      const above = Object.fromEntries(Object.entries(boxes).map(([key, control]) => [key, control.value.trim()]));
      for (const control of [look, save, ...selects]) control.disabled = true;
      let failed = '';
      try {
        for (let from = 0; from < sent.length; from += PART) {
          say(said, (preview ? 'Checking ' : 'Saving ') + Math.min(from + PART, sent.length) + ' of ' + sent.length + '…');
          all.push(...(await api('/api/staff/outreach/uploads', { method: 'POST', timeout: 60000, data: { upload: name, kind: kind.value, boxes: above, rows: sent.slice(from, from + PART), preview } })).rows);
        }
      } catch (error) { failed = error.message + (preview ? '' : ' What was sent before this is saved. Press Save again: nothing is saved twice.'); }
      for (const control of [look, save, ...selects]) control.disabled = false;
      say(said, failed || (preview ? '' : 'Saved.'), Boolean(failed));
      if (preview) save.hidden = Boolean(failed) || !all.some((row) => row.pile !== 'refused');
      result.replaceChildren(...PILES.map(([pile, title]) => [title, all.filter((row) => row.pile === pile)]).filter(([, list]) => list.length).map(([title, list]) => {
        const why = new Map();
        for (const row of list) why.set(row.why, [...(why.get(row.why) || []), row.email || 'a row without an address']);
        return el('details', { class: 's-fold' }, el('summary', { text: list.length.toLocaleString('en-IE') + ' ' + title.toLowerCase() }), el('ul', { class: 'or-names' }, [...why].map(([reason, emails]) => el('li', {}, el('strong', { text: (reason || 'Good') + ': ' + emails.length }), ' ' + emails.slice(0, 5).join(', ') + (emails.length > 5 ? ' and ' + (emails.length - 5) + ' more' : '')))));
      }));
      if (!failed && !preview) { save.hidden = true; done(); }
      if (failed) refocus(button, said, true); else result.focus({ preventScroll: true });
    }
    look.addEventListener('click', () => send(true, look));
    save.addEventListener('click', () => send(false, save));
    for (const control of [...selects, ...Object.values(boxes)]) control.addEventListener('change', () => { save.hidden = true; });
    area.replaceChildren(el('h3', { text: name + ': ' + rows.length.toLocaleString('en-IE') + (rows.length === 1 ? ' row' : ' rows') }),
      ...(people ? [el('p', { class: 'crm-meta', text: 'For rows without their own:' }), el('div', { class: 'portal-form or-grid' }, box('Country', boxes.country), box('Tag', boxes.tag), box('Source link', boxes.sourceUrl), box('Source day', boxes.sourceOn))] : []),
      el('ul', { class: 'or-columns' }, heads.map((head, index) => el('li', {}, el('span', {}, el('strong', { text: head }), el('small', { class: 'crm-meta', text: rows[0][index] || '' })), selects[index]))),
      ...(people ? [el('p', { class: 'crm-meta', text: 'A named person to whom nobody writes goes away again after 30 days. Upload a list when the mailboxes can already send.' })] : []), el('div', { class: 'portal-actions' }, look, save), result);
  }
}
