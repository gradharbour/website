// Customer's window > Pipeline > "Add several": applications from before, as rows from Excel or a CSV file. The rows are read here with the readers of the uploads
// (staff-csv.js, staff-outreach-upload.js). The server checks every row twice, for the list that shows what will happen and when it is saved (server/role-lists.mjs).
import { api, dateLabel, refocus } from '/portal-shared.js';
import { csvText } from '/staff-csv.js';
import { readPasted } from '/staff-outreach-upload.js';
import { act, chip, el, fold, line, note, plural, shortList, STAGE } from '/staff-customer-kit.js';

const MOST = 200;
// The columns, each found by its name. The first that fits takes it, so "Job link" is a link and "Application status" a state.
const FIELDS = [['url', 'Link', /link|url|advert|posting/i], ['state', 'State', /state|status|stage|outcome|result|answer|response/i], ['day', 'Day sent', /day|date|sent|applied|when/i], ['company', 'Company', /company|employer|organi[sz]ation|firm/i], ['role', 'Job title', /title|role|position|job|vacancy/i]];
const SHOWN = ['company', 'role', 'url', 'day', 'state'];
// A first line is one of names when two of its cells hold nothing but such words. Else it is a row, and the cells say what a column is.
const NAME = /^(?:(?:the|of|to|a|company|employer|organi[sz]ation|firm|name|job|title|role|position|vacancy|link|url|advert|ad|posting|day|date|sent|applied|submitted|application|on|when|current|state|status|stage|outcome|result|answer|response)\s*)+$/i;
const HOLDS = [['url', /^(?:https?:\/\/|www\.)\S+$/i], ['day', /^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/. -](?:\d{1,2}|[a-z]{3,9})[/. -]\d{2,4})(?:\D.*)?$/i], ['state', /^(?:sent|submitted|applied|pending|waiting|no reply|no response|interview(?:ing|ed)?|offer(?:ed)?|refused|rejected|rejection|declined|unsuccessful|withdrawn|withdrew)$/i]];
function columns(rows) {
  const wide = Math.max(...rows.map((row) => row.length)), places = {}, taken = new Set();
  const take = (key, index) => { if (index >= 0) { places[key] = index; taken.add(index); } };
  const free = (fits) => Array.from({ length: wide }, (_, index) => index).findIndex((index) => !taken.has(index) && fits(index));
  const named = rows[0].filter((cell) => NAME.test(cell)).length > 1;
  if (named) for (const [key, , words] of FIELDS) take(key, free((index) => words.test(rows[0][index] || '')));
  else {
    for (const [key, words] of HOLDS) take(key, free((index) => { const filled = rows.slice(0, 20).map((row) => row[index]).filter(Boolean); return filled.filter((cell) => words.test(cell)).length * 2 > filled.length; }));
    for (const key of ['company', 'role']) take(key, free(() => true));
  }
  return { places, names: Array.from({ length: wide }, (_, index) => (named && rows[0][index]) || 'Column ' + (index + 1)), rows: named ? rows.slice(1) : rows };
}

export function listForm(pane) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), result = el('div', { class: 'cd-form', tabindex: '-1' });
  const pasted = el('textarea', { rows: '4', name: 'pasted' }), file = el('input', { type: 'file', name: 'file', accept: '.csv,text/csv' });
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
  let turn = 0; // the last thing asked for: an answer for rows that are not on the screen any more is not shown

  function read(rows) {
    turn += 1;
    result.replaceChildren();
    tell('');
    if (!rows.length) { tell('There are no rows.', true); return; }
    const found = columns(rows);
    if (!found.rows.length) { tell('There is only a line of names.', true); return; }
    if (found.rows.length > MOST) { tell(found.rows.length.toLocaleString('en-IE') + ' rows are too many. Take at most ' + MOST + ' at once.', true); return; }
    const choices = [['', 'None'], ...found.names.map((name, index) => [String(index), name])];
    const picks = Object.fromEntries(SHOWN.map((key) => [key, el('select', { name: 'column-' + key, onchange: () => look() }, choices.map(([value, text]) => el('option', { value, text })))]));
    for (const key of SHOWN) picks[key].value = String(found.places[key] ?? '');
    const list = el('div', { class: 'cd-form' });
    const missing = () => ['company', 'role', 'day'].some((key) => !picks[key].value);
    result.replaceChildren(fold('Columns', SHOWN.filter((key) => picks[key].value).length + ' of ' + SHOWN.length + ' found', el('div', { class: 'cd-fields' }, SHOWN.map((key) => el('label', {}, FIELDS.find(([id]) => id === key)[1], picks[key]))), { open: missing() }), list);
    const sent = (preview) => api('/api/staff/matches/list', { method: 'POST', timeout: 60000, data: { candidateId: pane.id, preview,
      rows: found.rows.map((cells) => Object.fromEntries(SHOWN.map((key) => [key, picks[key].value ? (cells[picks[key].value] ?? '').slice(0, 2100) : '']))) } });

    async function look() {
      const mine = turn += 1;
      list.replaceChildren();
      tell('Checking ' + plural(found.rows.length, 'row') + '…');
      let answer;
      try { answer = await sent(true); } catch (error) {
        if (mine === turn) { tell('Not checked: ' + error.message, true); list.replaceChildren(act('Try again', look)); }
        return;
      }
      if (mine === turn) show(answer.rows);
    }
    function show(checked) {
      const pile = (name) => checked.map((row, index) => ({ ...row, at: index + 1 })).filter((row) => row.pile === name), fresh = pile('new');
      const what = (row) => [row.role, row.company].filter(Boolean).join(' at ') || 'Row ' + row.at;
      const part = (title, rows, print, side = () => null) => (rows.length ? el('section', {}, el('h4', { text: title + ': ' + rows.length }), shortList(rows.map((row) => line(what(row), print(row), side(row))), '')) : null);
      const save = el('button', { type: 'button', class: 'button primary compact', text: 'Add ' + plural(fresh.length, 'application'), hidden: !fresh.length, onclick: async () => {
        const mine = turn += 1, controls = [save, pasted, file, readIt, ...Object.values(picks)];
        for (const control of controls) control.disabled = true;
        tell('Adding…');
        try {
          const { added, rows: now } = await sent(false), here = now.filter((row) => row.pile === 'here').length;
          await pane.again('progress').catch(() => {});
          pane.changed();
          if (mine !== turn) return;
          pane.go('jobs', { filter: 'applied' });
          pane.say(plural(added, 'application') + ' added.' + (here ? ' ' + here + (here === 1 ? ' was' : ' were') + ' on the list already.' : ''));
        } catch (error) {
          for (const control of controls) control.disabled = false;
          tell('Not added: ' + error.message + ' You can press again: nothing is added twice.', true);
          refocus(save, said, true);
        }
      } });
      tell(fresh.length ? '' : 'There is nothing new in these rows.');
      list.replaceChildren(...[part('Will be added', fresh, (row) => dateLabel(row.day), (row) => chip(...STAGE[row.status])), part('There already', pile('here'), (row) => row.why),
        part('Not added', pile('refused'), (row) => ['Row ' + row.at + '. ' + row.why]), fresh.length ? note('The customer sees them as applications that were sent. Nobody gets an email.') : null, el('div', { class: 'cd-actions' }, save)].filter(Boolean));
    }
    if (missing()) tell('Choose the columns for the company, the job title and the day.', true); else look();
  }
  const paste = () => read(readPasted(pasted.value));
  const readIt = act('Read the rows', paste);
  pasted.addEventListener('paste', () => setTimeout(() => { if (pasted.value.trim()) paste(); }));
  file.addEventListener('change', async () => {
    const [chosen] = file.files;
    if (!chosen) return;
    if (chosen.size > 2 * 1024 * 1024) { tell('The file is larger than 2 MB.', true); return; }
    try { read(readPasted(csvText(await chosen.arrayBuffer()))); } catch { tell('This file could not be read. Save it as CSV.', true); }
  });
  return el('div', { class: 'cd-form cd-list-form' }, note('Applications from before: company, job title, link, day sent and state. At most ' + MOST + ' rows.'),
    el('div', { class: 'cd-fields' }, el('label', { class: 'is-wide' }, 'Paste rows from Excel', pasted), el('label', {}, 'Or choose a CSV file', file)), el('div', { class: 'cd-actions' }, readIt), said, result);
}
