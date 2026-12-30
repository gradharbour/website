// Operations > Database: one record, opened in the sheet at the side (docs/DATABASE-PAGE.md). First what its line knows, at once; then its facts, its text, the
// messages under it and what hangs on it. From here it is changed, archived, deleted, put back, or opened where the work with it is done.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { el, openCustomer, roleAddress, say, whatStays, whatsappLink, when } from '/staff-crm-kit.js';
import { act, copyButton, facts, labelled, miniForm, note, outLink } from '/staff-customer-kit.js';
import { openLarge } from '/staff-cv-view.js';
import { longText, pause, time } from '/staff-desk.js';
import { workName, workToast } from '/staff-give.js';
import { landName, tongueName } from '/staff-jobs-search.js';
import { onDay } from '/staff-jobs-rows.js';
import { openWork } from '/staff-my-work.js';
import { showViewFor } from '/staff-views.js';
import { actsFor, chipsOf, churns, keyOf, recordRow, wordsOf } from '/staff-data-list.js';

const page = (hash) => () => { location.hash = hash; };
const file = ({ id, customer, title }) => openLarge('/api/staff/candidates/' + encodeURIComponent(customer) + '/cv/' + encodeURIComponent(id), title);
// Where the work with a record is done: [the words of the button, what it does, true: it opens over the record, which stays].
const WHERE = {
  customer: ['Open customer', ({ id }) => openCustomer({ id })],
  account: ['Open account', ({ id }) => openCustomer({ id })],
  lead: ['Open in Growth', page('#leads')],
  contact: ['Open in Contacts', ({ email }) => { showViewFor(document.getElementById('contacts-root')); location.hash = '#contacts'; document.dispatchEvent(new CustomEvent('gh:open-contact', { detail: { email } })); }],
  hr: ['Open in Hiring contacts', page('#hiring-contacts?view=people')],
  hrmail: ['Open in Hiring contacts', ({ id, answered }) => { location.hash = answered ? '#hiring-contacts?answer=' + encodeURIComponent(id) : '#hiring-contacts?view=rounds'; }],
  call: ['Open in Messages', ({ title }) => openWork({ kind: 'call', who: title })],
  website: ['Open in Messages', ({ id, title }) => openWork({ kind: 'website', id, who: title })],
  support: ['Open in Messages', ({ id }) => openWork({ kind: 'support', id })],
  reply: ['Open in Messages', ({ id }) => { location.hash = '#messages?email=' + encodeURIComponent(id); }],
  offer: ['Open in Growth', page('#mailings')],
  chat: ['Open in WhatsApp', ({ id }) => openWork({ kind: 'chat', id })],
  draft: ['Open in Messages', ({ id }) => openWork({ kind: 'draft', id })],
  report: ['Open customer', ({ customer }) => openCustomer({ id: customer, tab: 'emails' })],
  job: ['Open in Jobs found', ({ id }) => { location.hash = '#jobs-found?job=' + encodeURIComponent(id); }],
  role: ['Open the role', ({ customer, id }) => { location.hash = roleAddress(customer, id); }],
  application: ['Open the role', ({ customer, id }) => { location.hash = roleAddress(customer, id); }],
  cv: ['Open the file', file, true],
  version: ['Open the file', file, true],
  task: ['Open the task', ({ id }) => openWork({ kind: 'task', id })],
  log: ['Open the log', page('#activity')],
};
const bytes = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const host = (href) => { try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return href; } };
// A value as a person reads it. The kinds of values stand in data-kinds.mjs.
const SHOWN = {
  when, day: (value) => (/^\d{4}-\d{2}-\d{2}/.test(value) ? onDay(value.slice(0, 10)) : value), staff: (value) => (String(value).includes('@') ? workName(value) : value), bytes,
  email: (value) => [value + ' ', copyButton('Copy', value)], phone: (value) => (whatsappLink(value) ? [value + ' ', outLink(whatsappLink(value), 'WhatsApp')] : value),
  link: (value) => (/^https?:\/\//i.test(value) ? outLink(value, host(value)) : value), site: (value) => outLink('https://' + value, value),
  countries: (value) => value.map(landName).join(', '), languages: (value) => value.map(tongueName).join(', '),
};
const shown = ({ label, kind, value }) => [label, SHOWN[kind] ? SHOWN[kind](value) : String(value)];
const lower = (name) => (/^.\S*[A-Z]/.test(name) ? name : name[0].toLowerCase() + name.slice(1)); // "Leads" within a sentence, but "HR contacts"
// How an account came to be churned or deleted (server/accounts.mjs), when nobody of the team did it.
const LEFT = { self: (day) => 'They deleted the account themselves on ' + day + '.', left: (day) => 'They left for now on ' + day + '.', asked: (day) => 'They asked us to delete their data on ' + day + '.' };
const FIELD = { line: 'text', text: 'textarea', phone: 'tel', email: 'email', day: 'date' };

// store: { kinds }. read(key): the answer for one record. put(act, rows, { said }): does an act. opened(key): this one stands open now. shut(run): the person closed it,
// or goes on somewhere else: run comes when the page stands without it. edited(record), left(row): the lists follow. all(key), hanging(kind, key): the lists with them.
export function openedRecord({ store, owner, read, put, opened, shut, edited, left, all, hanging }) {
  let turn = 0, now = '', back = null, inSheet = null, trail = [], typing = null, onward = null;

  const unsaved = () => Boolean(typing?.());
  function over() { turn++; [now, inSheet, trail, typing] = ['', null, [], null]; }
  // It goes away: the person closed it, or another page is opened (onward).
  function closed() {
    const run = onward;
    onward = null;
    over();
    shut(run);
  }
  const goOn = (run) => { onward = run; closeSheet(); };
  // The page went on by itself: nothing is written into the address.
  function leave() {
    if (!now) return;
    const mine = inSheet?.isConnected;
    over();
    if (mine) { back = null; closeSheet(); }
  }

  function draw(row) {
    const kind = store.kinds.get(row.kind);
    const box = { row, kind, chips: el('span', { class: 'dp-chips' }), acts: el('div', { class: 'portal-actions dp-acts' }), line: el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true }), rest: el('div', { class: 'dp-rest' }) };
    const from = trail.at(-1);
    box.chips.append(...chipsOf(kind, row));
    inSheet = box.rest;
    openSheet({ kicker: [kind.one[0].toUpperCase() + kind.one.slice(1), box.chips], title: row.title, opener: back, leave: () => !unsaved() || window.confirm('What you typed is not saved. Close anyway?'), closed,
      body: [from ? el('button', { type: 'button', class: 'd-link dp-from', text: '‹ ' + from.title, onclick: () => { trail.pop(); show(keyOf(from), { row: from }); } }) : null, box.acts, box.line, box.rest] });
    return box;
  }

  // What the server knows about it.
  function fill(box, record) {
    const { kind, line } = box, place = record.place || 'use', mine = turn;
    typing = null;
    box.row = record;
    const doIt = (name) => {
      const button = act(wordsOf(kind, name)[0], async () => {
        const free = pause(...box.acts.querySelectorAll('button'));
        say(line, '');
        try {
          const answer = await put(name, [record], { said: true });
          if (mine !== turn) return;
          if (answer?.done.length) { closeSheet(); return; }
          if (answer) say(line, answer.why, true);
        } catch (error) { if (mine === turn) say(line, error.message, true); }
        free(line.hidden ? null : line);
      });
      if (['delete', 'erase'].includes(name)) button.classList.replace('secondary', 'danger');
      return button;
    };
    const can = actsFor(kind, place, owner).filter((name) => record.acts[name] === true), where = (place === 'use' || churns(kind)) && WHERE[record.kind];
    const go = where && (() => where[1]({ ...record, email: value(record, 'email'), answered: record.fields.some(({ label }) => label === 'Answered') })), open = where ? act(where[0], () => (where[2] ? go() : goOn(go))) : null;
    open?.classList.replace('secondary', 'primary');
    box.acts.replaceChildren(...[open, record.kind === 'version' && record.fields.some(({ label }) => label === 'Word file') ? el('a', { class: 'button secondary compact', href: '/api/staff/cvs/' + encodeURIComponent(record.id) + '/word', download: true, text: 'Word file' }) : null,
      record.edit ? act('Edit', () => change(box, record)) : null, ...can.map(doIt),
      owner && kind.leave && (kind.shelf === 'leave' || place === 'deleted') ? Object.assign(act('Delete ' + kind.one + (kind.shelf === 'leave' ? '…' : ' for good…'), () => leaving(box, record)), { className: 'button danger compact' }) : null].filter(Boolean));

    const { put: mark } = record, notes = [...new Set([record.editWhy, ...(place === 'use' ? ['archive', 'delete'] : [churns(kind) ? 'keep' : 'restore']).filter((name) => owner || name !== 'delete').map((name) => record.acts[name])].filter((why) => typeof why === 'string' && why))];
    const words = el('section', { class: 'dp-part' }, el('h3', { text: 'Text' }), longText(record.text));
    box.rest.replaceChildren(...[
      mark ? note((LEFT[mark.how]?.(when(mark.at)) || (place === 'deleted' ? 'Deleted' : wordsOf(kind, 'archive')[1].replace(/^./, (letter) => letter.toUpperCase())) + ' by ' + (mark.by.includes('@') ? workName(mark.by) : mark.by) + ' on ' + when(mark.at) + '.')
        + (mark.until ? ' It goes for good on ' + onDay(mark.until.slice(0, 10)) + (mark.how === 'team' ? ', unless they log in before.' : '.') : '')) : null,
      facts(record.fields.map(shown)), record.text ? words : null,
      record.thread.length ? el('section', { class: 'dp-part' }, el('h3', { text: 'What was written' }), el('ol', { class: 'dp-thread' }, record.thread.map(({ at, who, text }) => el('li', { 'data-own': who ? true : null },
        el('p', { class: 'dp-said' }, el('strong', { text: !who ? record.title : who.includes('@') ? workName(who) : who[0].toUpperCase() + who.slice(1) }), ' ', time(at)), longText(text || ''))))) : null,
      record.links.length ? el('section', { class: 'dp-part' }, el('h3', { text: 'Connected with' }), record.links.map((link) => {
        const other = store.kinds.get(link.kind);
        return [el('ul', { class: 'portal-list dp-list' }, link.rows.map((row) => recordRow(row, other, { named: true, near: (one) => { read(keyOf(one)).catch(() => {}); }, open: (one) => { trail.push(record); show(keyOf(one), { row: one }); } }))),
          link.total > link.rows.length ? act('Show all ' + link.total + ' ' + lower(other.name), () => goOn(() => hanging(link.kind, keyOf(record)))) : null];
      }).flat()) : null,
      record.about ? act('Everything about ' + (record.person || (kind.person ? record.title : 'this person')), () => goOn(() => all(keyOf(record)))) : null,
      ...notes.map(note)].filter(Boolean));
  }
  const value = (record, kind) => record.fields.find((field) => field.kind === kind)?.value || '';

  // Puts a form in the place of what the record says. Its first box has the keyboard.
  function form(box, record, node) {
    box.acts.hidden = true;
    say(box.line, '');
    box.rest.replaceChildren(node);
    node.querySelector('input, textarea, select')?.focus();
    return () => { box.acts.hidden = false; fill(box, record); box.acts.querySelector('button')?.focus({ preventScroll: true }); };
  }
  function change(box, record) {
    const was = Object.fromEntries(record.edit.map(({ name, value: said }) => [name, said]));
    const boxes = record.edit.map(({ name, label, as, most, needed, value: said }) => labelled(label, name, { kind: FIELD[as], value: said, wide: as === 'text', maxlength: most, required: needed, ...(as === 'text' ? { rows: String(Math.min(14, Math.max(4, String(said).split('\n').length + 1))) } : {}) }));
    const typed = (node) => Object.fromEntries(Object.keys(was).map((name) => [name, node.elements[name].value.trim()]));
    const node = miniForm('Change this record', boxes, 'Save', async (filled) => {
      const mine = turn, next = typed(filled), set = Object.fromEntries(Object.entries(next).filter(([name, text]) => text !== String(was[name]).trim()));
      if (!Object.keys(set).length) { close(); return ''; }
      try {
        const { record: fresh } = await api('/api/staff/data/one', { method: 'PATCH', data: { kind: record.kind, id: record.id, was, change: set } });
        edited(fresh);
        if (mine !== turn) return '';
        typing = null;
        box.acts.hidden = false;
        if (fresh.title !== record.title) document.getElementById('d-sheet-title').textContent = fresh.title;
        fill(box, fresh);
        say(box.line, 'Saved.');
        box.line.focus({ preventScroll: true });
        return '';
      } catch (error) {
        // A colleague was quicker: what they wrote is looked at first.
        if (error.status === 409 && mine === turn) filled.querySelector('.cd-actions').append(act('Show what is there now', () => { typing = null; show(keyOf(record), { row: record, fresh: true }); }));
        throw error;
      }
    }, { onCancel: () => close() });
    const close = form(box, record, node);
    typing = () => Object.entries(typed(node)).some(([name, text]) => text !== String(was[name]).trim());
  }
  // An account goes with everything of theirs. Their address is typed, so nobody goes by a slip.
  function leaving(box, record) {
    const email = value(record, 'email');
    const node = miniForm('Delete this ' + box.kind.one, [note('Everything of theirs goes: the account, their CVs, their roles and applications, messages and emails. This cannot be undone. To go on, type ' + email + '.'),
      labelled('Email address of the account', 'email', { kind: 'email', wide: true, required: true, spellcheck: 'false' })], 'Delete for good', async (filled) => {
      const answer = await api('/api/staff/data/leave', { method: 'POST', data: { id: record.id, email: filled.elements.email.value.trim() } });
      typing = null;
      left(record);
      if (now === keyOf(record)) closeSheet();
      workToast('The account of ' + record.title + ' is deleted, with everything of theirs.' + whatStays(answer || {}), { seconds: 30 });
      return '';
    }, { tone: 'danger', onCancel: () => close() });
    const close = form(box, record, node);
  }

  // key: "<kind>:<id>". row: what its line says, so the sheet stands at once. opener: what was pressed.
  async function show(key, { row = null, opener = null, fresh = false } = {}) {
    const mine = ++turn;
    now = key;
    if (opener) { back = opener; trail = []; }
    opened(key);
    let box = row ? draw(row) : null;
    const slow = setTimeout(() => { if (mine === turn && box) box.rest.replaceChildren(note('Loading…')); }, 400);
    try {
      const { record } = await read(key, { fresh });
      if (mine !== turn) return;
      box ??= draw(record);
      if (row && record.title !== row.title) document.getElementById('d-sheet-title').textContent = record.title;
      if (row && ['title', 'sub', 'state', 'place'].some((name) => record[name] !== row[name])) edited(record); // it changed since its line was read
      fill(box, record);
    } catch (error) {
      if (mine !== turn) return;
      if (!box) { over(); shut(null); throw error; }
      box.rest.replaceChildren();
      say(box.line, error.message, true);
      box.acts.replaceChildren(act('Try again', () => show(key, { row, fresh: true })));
    } finally { clearTimeout(slow); }
  }
  return { show, leave, close: () => { if (now) closeSheet(); }, get open() { return now; } };
}
