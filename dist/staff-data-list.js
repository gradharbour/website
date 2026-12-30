// Operations > Database: the rows of its lists, the list of one kind, and what is done with records: archive, delete, put back, delete for good, and for accounts without
// a service keep, churn, delete (docs/DATABASE-PAGE.md). staff-data.js is the page around it, staff-data-one.js one record, opened. The server says again what may be done.
import { api } from '/portal-shared.js';
import { chip, el } from '/staff-crm-kit.js';
import { redraw, time } from '/staff-desk.js';
import { filterRow } from '/staff-filter-row.js';
import { workToast } from '/staff-give.js';
import { action, number } from '/staff-jobs-rows.js';

const PART = 100; // records of one question
export const PLACES = { use: 'In use', archived: 'Archived', deleted: 'Deleted', all: 'All' };
const MARKS = { archived: ['Archived', 'muted'], deleted: ['Deleted', 'bad'] };
// What it is called, and the word for what happened.
const ACTS = { keep: ['Keep', 'kept'], archive: ['Archive', 'archived'], delete: ['Delete', 'deleted'], restore: ['Put back', 'put back'], erase: ['Delete for good', 'deleted for good'] };
// What there is to do in each place, and what takes it back for a record that stood there.
const FOR = { use: { archive: ['restore'], delete: ['restore'] }, archived: { restore: ['archive'], delete: ['restore', 'archive'] }, deleted: { restore: ['delete'], erase: null } };
// An account without a service is kept, churned or deleted. "restore" gives it what it had before.
const CHURN = { use: { keep: ['restore'], archive: ['restore'], delete: ['restore'] }, archived: { keep: ['archive'], delete: ['restore'] }, deleted: { keep: ['delete'] } };
const AFTER = { keep: null, archive: 'archived', delete: 'deleted', restore: null, erase: 'gone' }; // where a record stands then

export const churns = (kind) => kind?.shelf === 'churn';
export const wordsOf = (kind, act) => (act === 'archive' && churns(kind) ? ['Churn', 'churned'] : ACTS[act]);
export const placeOf = (kind, place) => (place === 'archived' && churns(kind) ? 'Churned' : PLACES[place]);
const doesFor = (kind) => (churns(kind) ? CHURN : FOR);
export const keyOf = ({ kind, id }) => kind + ':' + id;
// What a line knows of a record.
export const lineOf = (record) => Object.fromEntries(['kind', 'id', 'at', 'title', 'sub', 'state', 'place', 'customer', 'person'].map((name) => [name, record[name]]));
// Its state, and where it stands when it is not in use. The state of an account says that too.
export const chipsOf = (kind, row) => {
  const state = kind.states.find(([code]) => code === row.state), mark = MARKS[row.place];
  return [state && chip(state[1], state[2]), mark && !churns(kind) && chip(...mark)].filter(Boolean);
};
const cut = (text, most = 60) => (text.length > most ? text.slice(0, most - 1).trimEnd() + '…' : text);
export const records = (n) => number(n) + (n === 1 ? ' record' : ' records');
const many = (n, one, more) => (n === 1 ? one : more);
// kind.shelf: true, 'churn', one act only ('archive' or 'delete'), or none. Only an owner deletes (server/data-kinds.mjs, staff.mjs).
export const actsFor = (kind, place, owner) => Object.keys(doesFor(kind)[place] || {}).filter((act) => (owner || !['delete', 'erase'].includes(act))
  && (kind.shelf === true || churns(kind) || (['archive', 'delete'].includes(kind.shelf) && (act === 'restore' || act === kind.shelf))));

// One record as a line. open(row, link): its title was pressed. near(row): somebody is about to press it. named: its kind stands in front of what is said about it.
export function recordRow(row, kind, { open, near = () => {}, tick = null, named = false }) {
  const about = [named ? kind.one[0].toUpperCase() + kind.one.slice(1) : '', row.sub].filter(Boolean).join(' · ');
  const title = el('a', { class: 'dp-title', href: '#database?open=' + encodeURIComponent(keyOf(row)), text: row.title, onpointerdown: () => near(row), onclick: (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return; // it opens in a tab of its own
    event.preventDefault();
    open(row, title);
  } });
  return el('li', { class: 'dp-row' + (tick ? ' has-tick' : ''), 'data-id': keyOf(row) }, tick, el('div', { class: 'dp-main' },
    el('p', { class: 'dp-line' }, title, el('span', { class: 'dp-marks' }, chipsOf(kind, row))), about ? el('p', { class: 'dp-sub', text: about, title: about }) : null), time(row.at));
}

// Does an act and says what came of it, with the way back. moved([{ was, now }]): records stand somewhere else now, as now says (place: 'archived', 'deleted', null for in use, 'gone').
export function mover({ owner, kinds, moved }) {
  async function send(act, rows) {
    const done = [], left = [];
    for (let at = 0; at < rows.length; at += PART) {
      const some = rows.slice(at, at + PART);
      try {
        const answer = await api('/api/staff/data/' + act, { method: 'POST', data: { items: some.map(({ kind, id }) => ({ kind, id })) } }), stay = new Set(answer.left.map(keyOf)), told = new Map((answer.rows || []).map((row) => [keyOf(row), row]));
        done.push(...some.filter((row) => !stay.has(keyOf(row))).map((row) => ({ was: row, now: told.get(keyOf(row)) || { ...lineOf(row), place: AFTER[act] } })));
        left.push(...answer.left);
      } catch (error) {
        if (!done.length) throw error;
        left.push(...rows.slice(at).map(({ kind, id }) => ({ kind, id, why: error.message })));
        break;
      }
    }
    if (done.length) moved(done);
    return { done, left };
  }
  // Why some stay: "2 stay: …". Three reasons are enough.
  function whyNot(left) {
    const why = new Map();
    for (const one of left) why.set(one.why, (why.get(one.why) || 0) + 1);
    return [...why].slice(0, 3).map(([text, n]) => (left.length === 1 ? text : number(n) + (n === 1 ? ' stays: ' : ' stay: ') + text)).join(' ');
  }
  // rows: records of one kind and one place. said: an answer that changed nothing is told by who asked. Answers { done, left, why }, or null when the person said no.
  return async function put(act, rows, { said = false } = {}) {
    const kind = kinds.get(rows[0].kind), steps = doesFor(kind)[rows[0].place || 'use']?.[act], what = (some) => (some.length === 1 ? '“' + cut(some[0].title) + '”' : records(some.length));
    if (act === 'erase' && !window.confirm('Delete ' + what(rows) + ' for good? Nobody can bring ' + (rows.length === 1 ? 'it' : 'them') + ' back.')) return null;
    const answer = await send(act, rows), done = answer.done.map(({ now }) => now), { left } = answer, n = done.length, why = whyNot(left);
    // An account that somebody had decided to keep is kept again.
    const kept = new Set(act === 'archive' && churns(kind) ? answer.done.filter(({ was }) => was.state === 'kept').map(({ now }) => keyOf(now)) : []);
    const undo = n && steps && (owner || !steps.includes('delete')) ? async () => {
      const stay = [];
      for (const [way, some] of [[steps, done.filter((row) => !kept.has(keyOf(row)))], [['keep'], done.filter((row) => kept.has(keyOf(row)))]]) {
        let still = some;
        for (const step of way) {
          if (!still.length) break;
          const back = await send(step, still);
          still = back.done.map(({ now }) => now);
          stay.push(...back.left);
        }
      }
      if (stay.length) throw new Error(whyNot(stay));
    } : null;
    const after = !n || act !== 'delete' ? '' : churns(kind) ? many(n, 'It goes in ' + kind.days + ' days, and they get an email.', 'They go in ' + kind.days + ' days, and each gets an email.')
      : kind.shelf === true ? many(n, 'It', 'They') + ' can be put back for ' + kind.days + ' days.' : '';
    if (n || !said) workToast([n ? what(done) + ' ' + wordsOf(kind, act)[1] + '.' : 'Nothing was changed.', after, why].filter(Boolean).join(' '), { undo, bad: !n });
    return { done, left, why };
  };
}

// The order of every list: the newest first, and of the same moment the larger number.
const later = (a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : /^\d+$/.test(a.id) && /^\d+$/.test(b.id) ? b.id - a.id : a.id < b.id ? 1 : -1);

// The list of one kind: what is said about it, its states, its rows with ticks and the bar for those that are ticked.
//   show(at, data)   at: what the address says ({ kind, place, state, q, of, with }); data: { rows, next, states } or null while it is on its way
//   more(data)       asks for the next part of it and puts it into data
export function kindList({ kinds, owner, go, open, near, put, more, say }) {
  let at = null, data = null, key = '', acts = [];
  const ticked = new Set(), drawn = new Map(), pills = new Map();
  const note = el('p', { class: 'dp-note', hidden: true }), filters = el('div', { class: 'dp-filters', hidden: true }), list = el('ul', { class: 'portal-list dp-list' }), nothing = el('p', { class: 'dp-nothing', hidden: true });
  const further = action('Show more', async () => {
    const had = data, first = had.rows.length;
    further.disabled = true;
    try {
      await more(had);
      if (data !== had) return;
      paint();
      list.children[first]?.querySelector('.dp-title').focus({ preventScroll: true });
    } catch (error) { say(error.message, true); } finally { further.disabled = false; }
  });
  const every = el('input', { type: 'checkbox', onchange: () => { for (const row of data.rows) if (every.checked) ticked.add(keyOf(row)); else ticked.delete(keyOf(row)); paint(); } });
  const buttons = Object.entries(ACTS).map(([act, [name]]) => Object.assign(action(name, () => run(act)), { act }));
  // A marketing email to the accounts that are ticked: those of them who agreed get it (staff-mailing-write.js).
  const mail = action('Email', async () => {
    const accounts = data.rows.filter((row) => ticked.has(keyOf(row))).map(({ id }) => id);
    mail.disabled = true;
    try { (await import('/staff-mailing-write.js')).writeMailing({ opener: mail, accounts }); } catch { workToast('This part did not open. Reload the page.', { bad: true }); }
    mail.disabled = false;
  });
  const bar = el('div', { class: 'dp-bar g-float', role: 'group', 'aria-label': 'What is ticked', hidden: true }, el('label', { class: 'crm-check' }, every, el('span', { text: 'All shown' })), mail, buttons);
  const box = el('div', { class: 'dp-kind-list' }, el('div', { class: 'dp-about' }, filters, note), list, nothing, el('div', { class: 'dp-further' }, further), bar);

  async function run(act) {
    const rows = data.rows.filter((row) => ticked.has(keyOf(row)));
    if (!rows.length) return;
    for (const button of buttons) button.disabled = true;
    try {
      const answer = await put(act, rows);
      if (answer) for (const row of answer.done) ticked.delete(keyOf(row));
    } catch (error) { workToast(error.message, { bad: true }); }
    for (const button of buttons) button.disabled = false;
    paint();
    if (document.activeElement === document.body) (bar.hidden ? list.querySelector('.dp-title') || further : buttons.find((button) => !button.hidden))?.focus({ preventScroll: true });
  }

  function tickOf(row) {
    const id = keyOf(row), input = el('input', { type: 'checkbox', checked: ticked.has(id), 'aria-label': 'Choose ' + row.title, onchange: () => { if (input.checked) ticked.add(id); else ticked.delete(id); paintBar(); } });
    return el('label', { class: 'dp-tick' }, input);
  }
  function pillsOf(kind) {
    if (!pills.has(kind.kind)) pills.set(kind.kind, filterRow(kind.states.map(([code, words]) => ({ name: words, press: () => go({ state: at.state === code ? '' : code }), on: () => at.state === code, count: () => data?.states?.[code] || 0 })),
      { label: 'Which ones', show: () => '', any: () => Boolean(at.state), reset: () => go({ state: '' }) }));
    return pills.get(kind.kind);
  }
  function paintBar() {
    const n = ticked.size, one = n === 1;
    bar.hidden = !n;
    every.checked = n > 0 && n >= data.rows.length;
    every.indeterminate = n > 0 && n < data.rows.length;
    mail.hidden = !churns(kinds.get(at.kind)) || at.place === 'deleted';
    const does = buttons.filter((button) => acts.includes(button.act)).length + (mail.hidden ? 0 : 1);
    bar.classList.toggle('is-full', does === 3);
    bar.classList.toggle('is-two', does > 3);
    mail.textContent = 'Email ' + number(n);
    mail.setAttribute('aria-label', 'Write a marketing email to ' + (one ? '1 account' : number(n) + ' accounts'));
    for (const button of buttons) {
      const [name] = wordsOf(kinds.get(at.kind), button.act);
      button.hidden = !acts.includes(button.act);
      button.textContent = button.act === 'erase' ? 'Delete ' + number(n) + ' for good' : name + ' ' + number(n);
      button.setAttribute('aria-label', name + ': ' + (one ? '1 record' : number(n) + ' records'));
    }
  }
  const EMPTY = { use: 'Nothing here yet. What comes in stands here by itself.', churned: 'Nobody is churned. Under In use, tick accounts and press Churn.', archived: 'Nothing is archived here. Under In use, tick what is done with and press Archive.', deleted: 'Nothing is deleted here. What somebody deletes waits here before it goes for good.', all: 'Nothing here yet. What comes in stands here by itself.' };
  function paint() {
    const kind = kinds.get(at.kind), row = kind.states.length ? pillsOf(kind) : null;
    if (row) {
      if (filters.firstChild !== row.node) filters.replaceChildren(row.node);
      row.paint();
      // A state that nothing stands at is no choice.
      const buttons = [...row.node.querySelectorAll('.ff-button')];
      kind.states.forEach(([code], index) => { buttons[index].hidden = !data?.states?.[code] && at.state !== code; });
      filters.hidden = Boolean(data) && !at.state && buttons.filter((button) => !button.hidden).length < 2;
    } else filters.hidden = true;
    list.classList.toggle('is-ghost', !data);
    if (!data) { // the page stands at once, its rows come in a moment
      list.setAttribute('aria-hidden', 'true');
      list.replaceChildren(...Array.from({ length: 8 }, () => el('li', { class: 'dp-row' }, el('span', { class: 'dp-ghost' }))));
      nothing.hidden = bar.hidden = true;
      further.hidden = true;
      return;
    }
    list.removeAttribute('aria-hidden');
    const now = new Set(data.rows.map(keyOf));
    for (const id of [...ticked]) if (!now.has(id)) ticked.delete(id);
    for (const id of [...drawn.keys()]) if (!now.has(id)) drawn.delete(id);
    redraw(list, ...data.rows.map((one) => {
      const id = keyOf(one), text = JSON.stringify(one), had = drawn.get(id);
      if (had?.text === text) { const box = had.node.querySelector('.dp-tick input'); if (box) box.checked = ticked.has(id); return had.node; }
      const node = recordRow(one, kind, { open, near, tick: acts.length ? tickOf(one) : null });
      drawn.set(id, { text, node });
      return node;
    }));
    nothing.hidden = data.rows.length > 0;
    nothing.textContent = at.q || at.of || at.with || at.state ? 'Nothing fits. Take a filter off, or look under All.' : EMPTY[at.place === 'archived' && churns(kind) ? 'churned' : at.place];
    list.hidden = !data.rows.length;
    further.hidden = !data.next;
    paintBar();
  }
  function show(next, answer) {
    const kind = kinds.get(next.kind), { open: _open, ...rest } = next, other = JSON.stringify(rest);
    if (other !== key) { ticked.clear(); drawn.clear(); key = other; }
    [at, data] = [next, answer];
    acts = actsFor(kind, at.place, owner);
    note.textContent = churns(kind) ? kind.keeps[at.place] || '' : [kind.fixed, kind.keeps].filter(Boolean).join(' ');
    note.hidden = !note.textContent;
    if (!data) list.hidden = false;
    paint();
  }
  return { box, show, paint, rowOf: (id) => drawn.get(id)?.node.querySelector('.dp-title') || null };
}

// Some records stand somewhere else now ({ was, now }): a list that is kept follows at once. at: what it lists.
export function shift(at, data, moves) {
  data.left ??= new Set(); // what was taken out of it
  const plain = !at.q && !at.of && !at.with; // it lists everything of its place. With words, a person or a record only the server knows what belongs there
  const here = (row) => row.place !== 'gone' && (at.place === 'all' || (row.place || 'use') === at.place), whole = !data.next && !at.state;
  const count = (row, n) => { if (data.states && row.state) data.states[row.state] = Math.max(0, (data.states[row.state] || 0) + n); if (data.total != null && (!at.state || at.state === row.state)) data.total += n; };
  for (const { was, now } of moves) {
    const id = keyOf(now), index = data.rows.findIndex((one) => keyOf(one) === id), had = data.rows[index], known = Boolean(had) || data.left.has(id);
    if (!plain && !known) continue;
    if (had ? here(had) : here(was) && !whole) count(had || was, -1); // a list without it is newer than the act
    if (had) { data.rows.splice(index, 1); data.left.add(id); }
    if (!here(now)) continue;
    count(now, 1);
    if ((!at.state || at.state === now.state) && (known || !data.next || later(now, data.rows.at(-1)) < 0)) data.rows.push(now);
  }
  data.rows.sort(later);
}
