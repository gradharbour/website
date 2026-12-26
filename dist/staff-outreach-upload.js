// Operations > Hiring contacts > People > Upload, and the step People of Start outreach. A CSV file or pasted rows are read here in the browser and sent 50 at a time: first only to look, then to save.
// Pasted is enough: rows from Excel, a list of addresses, or "Name <address>, Company" (readPasted). The server checks every row both times (server/outreach-people.mjs). Closing the page loses nothing: the same file goes on where it stopped.
import { api, refocus } from '/portal-shared.js';
import { dublinDay, el, say } from '/staff-crm-kit.js';
import { csvText, parseCsv } from '/staff-csv.js';
import { openSheet } from '/dash-detail.js';

const PART = 50, MOST = 2000;
const FIELDS = { '': 'Not taken', email: 'Email', first: 'First name', last: 'Last name', name: 'Name', title: 'Job title', company: 'Company', website: 'Website', country: 'Country', field: 'Field', tag: 'Tag', note: 'Note', sourceUrl: 'Source link', sourceOn: 'Source day', invites: 'Asks for applications' };
const GUESS = [[/source.*(day|date|on)|found on|day of the source/i, 'sourceOn'], [/source|found at|profile|page link/i, 'sourceUrl'], [/asks for|invites|applications/i, 'invites'], [/e-?mail/i, 'email'], [/^(first|given|fore)/i, 'first'], [/^(last|sur|family)/i, 'last'], [/title|position|role/i, 'title'],
  [/web|domain|url/i, 'website'], [/company|organi[sz]ation|employer|firm/i, 'company'], [/^(full ?)?name$|contact/i, 'name'], [/country/i, 'country'], [/field|function|department|team/i, 'field'], [/tag|label/i, 'tag'], [/note|comment/i, 'note']];
const PILES = [['new', 'New'], ['here', 'Already here'], ['parked', 'Not written to yet'], ['refused', 'Refused']];
// No longer than an address may be, else a long text without a space (a picture, a page of a program) holds up the browser for half a minute.
const hasAddress = (text) => /[^\s@<>]{1,64}@[^\s@<>]{1,253}\.[a-z]{2,}/i.test(text || '');
const ADDRESS = /[^\s<>()"',;:]{1,64}@[^\s<>()"',;:]{1,253}\.[a-z]{2,}/i;
const TITLE = /\b(?:hr|human resources|talent|recruit\w*|people|manager|director|head|lead|founder|owner|officer|partner|specialist|coordinator|ceo|cto|coo)\b/i;
const siteOf = (text) => (ADDRESS.exec(text || '')?.[0].split('@')[1] || '').toLowerCase();
const plain = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// What somebody pasted, as rows. "Nora Byrne <nora@acme.ie>, Acme" and the list of an email program (with ; or , between people) get names for their columns; a list of bare addresses is one column.
export function readPasted(text) {
  const lines = String(text || '').split(/\r?\n/).map((one) => one.trim()).filter(Boolean);
  if (!text.includes('\t') && lines.length && lines.every((one) => /<\s*[^\s<>]+@[^\s<>]+\s*>/.test(one))) {
    const people = lines.flatMap((one) => ((one.match(/</g) || []).length > 1 ? one.split(/(?<=>)\s*[;,]\s*/) : [one])).filter((one) => one.includes('<'));
    return [['Name', 'Job title', 'Email', 'Company'], ...people.map((one) => {
      const [, before, email, after] = /^([^<]*)<\s*([^<>]+?)\s*>(.*)$/.exec(one) || [];
      let [name = '', ...title] = (before || '').replace(/"/g, '').split(',').map((part) => part.trim()).filter(Boolean);
      while (title.length && !TITLE.test(title[0])) name += ', ' + title.shift(); // "Byrne, Nora" is a name
      return [name, title.join(', '), email || '', (after || '').replace(/^[\s,;:-]+|[\s,;]+$/g, '').replace(/^"|"$/g, '')];
    })];
  }
  const words = String(text || '').split(/[\s,;]+/).filter(Boolean);
  if (words.length && words.every((one) => ADDRESS.test(one))) return words.map((one) => [one]);
  return parseCsv(text);
}
// What a column holds when no line of names says it: more than half of its first 20 filled cells decide. The person can choose another word.
const HOLDS = [['email', (cell) => hasAddress(cell)], ['sourceUrl', (cell) => /^https?:\/\/[^/\s]+\/\S/i.test(cell)], ['website', (cell) => isWebsite(cell)], ['sourceOn', (cell) => /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/.]\d{1,2}[/.]\d{4}$/.test(cell)], ['country', (cell) => /^(?:ie|irl|ireland|republic of ireland)$/i.test(cell)],
  ['title', (cell) => TITLE.test(cell)],
  ['company', (cell, row) => { const label = plain(siteOf(row.join(' ')).split('.')[0]), key = plain(cell); return /\b(?:ltd|limited|plc|inc|group|dac|llp|gmbh)\b\.?$/i.test(cell) || (key.length > 2 && label.length > 2 && (label.startsWith(key) || key.startsWith(label))); }],
  ['name', (cell) => /^\p{Lu}[\p{L}'\u2019-]+(?:\s+\p{Lu}[\p{L}'\u2019.-]*){1,3}$/u.test(cell)]];
const isWebsite = (text) => /^\s*(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:\/\S*)?\s*$/iu.test(text || '');

// only: the list is of people to write to, and it stands in the sheet of Start outreach. done(name, ids): what was saved, with the numbers of everybody in the list who may stand in a round.
export function uploadBox({ only = false, done }) {
  const said = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true }), area = el('div');
  const kind = el('select', {}, el('option', { value: 'people', text: 'People to write to' }), el('option', { value: 'never', text: 'People never to write to' }));
  const file = el('input', { type: 'file', accept: '.csv,text/csv' }), pasted = el('textarea', { rows: '4', name: 'pasted' });
  const read = el('button', { type: 'button', class: 'button secondary', text: 'Read the pasted rows', onclick: () => { const look = paste(); if (only) look?.click(); } });
  const paste = () => open(readPasted(pasted.value), 'Pasted ' + dublinDay() + ' ' + new Date().toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Dublin' }));
  const stop = (text) => { say(said, text, true); said.focus(); };
  const fromFile = el('label', {}, only ? 'Or choose a CSV file' : 'CSV file', file, el('small', { class: 'crm-meta', text: 'At most ' + MOST.toLocaleString('en-IE') + ' rows. Save an Excel sheet as CSV first.' })), fromPaste = el('label', {}, only ? 'Paste here' : 'Or paste rows', pasted, el('small', { class: 'crm-meta', text: 'Rows from Excel, a list of addresses, or lines with a name, an address and a company.' }));
  const box = el('div', { class: 'or-upload' }, el('div', { class: 'portal-form or-form' }, only ? [fromPaste, read, fromFile] : [el('label', {}, 'This list holds', kind), fromFile, fromPaste, read]), said, area);
  // Pasted is read and checked at once. Nothing is saved before somebody presses Save.
  pasted.addEventListener('paste', () => setTimeout(() => { if (pasted.value.trim()) paste()?.click(); }));
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 5 * 1024 * 1024) { stop('The file is larger than 5 MB. Split the file.'); return; }
    try { const look = open(parseCsv(csvText(await chosen.arrayBuffer())), chosen.name.slice(0, 100) + ', ' + dublinDay()); if (only) look?.click(); } catch { stop('This file could not be read. Save it as CSV.'); }
  });
  kind.addEventListener('change', () => area.replaceChildren());

  // Returns the button that checks the rows, when the column with the address was found.
  function open(rows, name) {
    say(said, '');
    if (!rows.length) { stop('There are no rows.'); return; }
    // Without a first line of names the columns are found by what stands in them. A list of websites only is such a list too: its first company must not get lost.
    const bare = rows[0].some((text) => hasAddress(text) || isWebsite(text)), wide = Math.max(...rows.map((row) => row.length)), heads = bare ? Array.from({ length: wide }, (_, index) => 'Column ' + (index + 1)) : rows.shift();
    if (rows.length > MOST) { stop(rows.length.toLocaleString('en-IE') + ' rows are too many. Split the file into parts of ' + MOST.toLocaleString('en-IE') + '.'); return; }
    if (!rows.length) { stop('There is only a line of names.'); return; }
    const taken = new Set(), selects = heads.map((head, index) => {
      let guess = GUESS.find(([pattern, key]) => pattern.test(head) && !taken.has(key))?.[1] || '';
      const filled = rows.slice(0, 20).filter((row) => row[index]);
      for (const [key, holds] of bare ? HOLDS : HOLDS.filter(([key]) => key === 'email' || key === 'website')) if (!guess && !taken.has(key) && filled.filter((row) => holds(row[index], row)).length * 2 > filled.length) guess = key;
      if (guess) taken.add(guess);
      return el('select', { 'aria-label': 'Column ' + (index + 1) + ', ' + head }, Object.entries(FIELDS).map(([value, label]) => el('option', { value, text: label, selected: value === guess || null })));
    });
    selects.forEach((select) => { select.value = [...select.options].find((option) => option.selected)?.value || ''; });
    const people = kind.value === 'people', box_ = (label, control) => el('label', {}, label, control);
    const boxes = { country: el('select', {}, el('option', { value: '', text: 'Not said' }), el('option', { value: 'Ireland', text: 'Ireland' })), tag: el('input', { maxlength: '60' }), sourceUrl: el('input', { maxlength: '500', inputmode: 'url' }), sourceOn: el('input', { type: 'date', max: dublinDay() }) };
    const result = el('div', { tabindex: '-1' }), look = el('button', { type: 'button', class: 'button secondary', text: 'Check the rows' }), save = el('button', { type: 'button', class: 'button primary', text: 'Save', hidden: true });
    // Companies that somebody writes for addresses without one, by website.
    const firms = new Map();
    const mapped = () => rows.map((cells) => { const row = Object.fromEntries(selects.map((select, index) => [select.value, cells[index] ?? '']).filter(([key]) => key)); return row.company || !firms.get(siteOf(row.email)) ? row : { ...row, company: firms.get(siteOf(row.email)) }; });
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
        return el('details', { class: 's-fold', open: only && ['Refused', 'Not written to yet'].includes(title) || null }, el('summary', { text: list.length.toLocaleString('en-IE') + ' ' + title.toLowerCase() }), el('ul', { class: 'or-names' }, [...why].map(([reason, emails]) => el('li', {}, el('strong', { text: (reason || 'Good') + ': ' + emails.length }), ' ' + emails.slice(0, 5).join(', ') + (emails.length > 5 ? ' and ' + (emails.length - 5) + ' more' : '')))));
      }));
      const nameless = [...new Set(all.filter((row) => row.why === 'The company has no name').map((row) => siteOf(row.email)).filter(Boolean))];
      if (preview && nameless.length) result.append(el('div', { class: 'portal-form or-grid or-firms' }, el('p', { class: 'crm-meta', text: 'Write the company, then check again:' }), nameless.slice(0, 20).map((site) => box_(site, el('input', { maxlength: '160', value: firms.get(site) || '', onchange: ({ target }) => { firms.set(site, target.value.trim()); save.hidden = true; } })))));
      if (!failed && !preview) { save.hidden = true; done(name, all.map((row) => row.id).filter(Boolean)); }
      if (failed) refocus(button, said, true); else result.focus({ preventScroll: true });
    }
    look.addEventListener('click', () => send(true, look));
    save.addEventListener('click', () => send(false, save));
    for (const control of [...selects, ...Object.values(boxes)]) control.addEventListener('change', () => { save.hidden = true; });
    area.replaceChildren(el('h3', { text: name + ': ' + rows.length.toLocaleString('en-IE') + (rows.length === 1 ? ' row' : ' rows') }),
      ...(people ? [el('p', { class: 'crm-meta', text: 'For rows without their own:' }), el('div', { class: 'portal-form or-grid' }, box_('Country', boxes.country), box_('Tag', boxes.tag), box_('Source link', boxes.sourceUrl), box_('Source day', boxes.sourceOn))] : []),
      el('details', { class: 's-fold or-cols', open: !only || !taken.has('email') || null }, el('summary', { text: 'Columns: ' + (selects.filter((select) => select.value).map((select) => FIELDS[select.value]).join(', ') || 'none found') }), el('ul', { class: 'or-columns' }, heads.map((head, index) => el('li', {}, el('span', {}, el('strong', { text: head }), el('small', { class: 'crm-meta', text: rows[0][index] || '' })), selects[index])))),
      ...(people ? [el('p', { class: 'crm-meta', text: 'A named person to whom nobody writes goes away again after 30 days. Upload a list when the mailboxes can already send.' })] : []), el('div', { class: 'portal-actions' }, look, save), result);
    return taken.has('email') ? look : null;
  }
  return box;
}
export const uploadSheet = ({ opener, done }) => openSheet({ title: 'Upload people', opener, body: [uploadBox({ done })] });
