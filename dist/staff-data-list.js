// Operations > Database: the rows of its lists, the list of one kind, and what is done with records: archive, delete, put back, delete for good
// (docs/DATABASE-PAGE.md). staff-data.js is the page around it, staff-data-one.js one record, opened. The server says again what may be done.
import { api } from '/portal-shared.js';
import { chip, el } from '/staff-crm-kit.js';
import { redraw, time } from '/staff-desk.js';
import { filterRow } from '/staff-filter-row.js';
import { workToast } from '/staff-give.js';
import { action, number } from '/staff-jobs-rows.js';

const PART = 100; // records of one question
export const PLACES = { use: 'In use', archived: 'Archived', deleted: 'Deleted', all: 'All' };
export const MARKS = { archived: ['Archived', 'muted'], deleted: ['Deleted', 'bad'] };
// What it is called, and the word for what happened.
export const ACTS = { archive: ['Archive', 'archived'], delete: ['Delete', 'deleted'], restore: ['Put back', 'put back'], erase: ['Delete for good', 'deleted for good'] };
export const FOR = { use: ['archive', 'delete'], archived: ['restore', 'delete'], deleted: ['restore', 'erase'] }; // what there is to do in each place
const AFTER = { archive: 'archived', delete: 'deleted', restore: null, erase: 'gone' }; // where a record stands then
// What takes an act back, for records that stood there.
const BACK = { use: { archive: ['restore'], delete: ['restore'] }, archived: { restore: ['archive'], delete: ['restore', 'archive'] }, deleted: { restore: ['delete'] } };

export const keyOf = ({ kind, id }) => kind + ':' + id;
// Its state, and where it stands when it is not in use. A state that says how it was deleted says that too.
export const chipsOf = (kind, row) => {
  const state = kind.states.find(([code]) => code === row.state), mark = MARKS[row.place];
  return [state && chip(state[1], state[2]), mark && !(kind.leave && state?.[2] === mark[1]) && chip(...mark)].filter(Boolean);
};
const cut = (text, most = 60) => (text.length > most ? text.slice(0, most - 1).trimEnd() + '…' : text);
export const records = (n) => number(n) + (n === 1 ? ' record' : ' records');
const many = (n, one, more) => (n === 1 ? one : more);
// kind.shelf: true, one act only ('archive' or 'delete'), or none. Only an owner deletes (server/data-kinds.mjs, staff.mjs).
export const mayPut = ({ shelf }, act, owner) => (owner || !['delete', 'erase'].includes(act)) && (shelf === true || (['archive', 'delete'].includes(shelf) && (act === 'restore' || act === shelf)));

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

// Does an act and says what came of it, with the way back. moved(rows, to): they stand somewhere else now ('archived', 'deleted', null for in use, 'gone').
export function mover({ owner, kinds, moved }) {
  async function send(act, rows) {
    const done = [], left = [];
    for (let at = 0; at < rows.length; at += PART) {
      const some = rows.slice(at, at + PART);
      try {
        const answer = await api('/api/staff/data/' + act, { method: 'POST', data: { items: some.map(({ kind, id }) => ({ kind, id })) } }), stay = new Set(answer.left.map(keyOf));
        done.push(...some.filter((row) => !stay.has(keyOf(row))));
        left.push(...answer.left);
      } catch (error) {
        if (!done.length) throw error;
        left.push(...rows.slice(at).map(({ kind, id }) => ({ kind, id, why: error.message })));
        break;
      }
    }
    if (done.length) moved(done, AFTER[act]);
    return { done: done.map((row) => ({ ...row, place: AFTER[act] })), left };
  }
  // Why some stay: "2 stay: …". Three reasons are enough.
  function whyNot(left) {
    const why = new Map();
    for (const one of left) why.set(one.why, (why.get(one.why) || 0) + 1);
    return [...why].slice(0, 3).map(([text, n]) => (left.length === 1 ? text : number(n) + (n === 1 ? ' stays: ' : ' stay: ') + text)).join(' ');
  }
  // rows: records of one place. said: an answer that changed nothing is told by who asked. Answers { done, left, why }, or null when the person said no.
  return async function put(act, rows, { said = false } = {}) {
    const from = rows[0].place || 'use', what = (some) => (some.length === 1 ? '“' + cut(some[0].title) + '”' : records(some.length));
    if (act === 'erase' && !window.confirm('Delete ' + what(rows) + ' for good? Nobody can bring ' + (rows.length === 1 ? 'it' : 'them') + ' back.')) return null;
    const { done, left } = await send(act, rows), why = whyNot(left), steps = BACK[from]?.[act];
    const undo = done.length && steps && (owner || !steps.includes('delete')) ? async () => {
      let still = done, stay = [];
      for (const step of steps) {
        const answer = await send(step, still);
        still = answer.done;
        stay = [...stay, ...answer.left];
        if (!still.length) break;
      }
      if (stay.length) throw new Error(whyNot(stay));
    } : null;
    const { shelf, leave, days } = kinds.get(rows[0].kind);
    if (done.length || !said) workToast([done.length ? what(done) + ' ' + ACTS[act][1] + '.' : 'Nothing was changed.', done.length && act === 'delete' && (shelf === true || leave) ? many(done.length, 'It', 'They') + ' can be put back for ' + days + ' days.' : '', why].filter(Boolean).join(' '), { undo, bad: !done.length });
    return { done, left, why };
  };
}

// The order of every list: the newest first, and of the same moment the larger number.
const later = (a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : /^\d+$/.test(a.id) && /^\d+$/.test(b.id) ? b.id - a.id : a.id < b.id ? 1 : -1);

// A setting that belongs to the list of accounts: after how long one that nobody uses goes (server/accounts.mjs). An owner chooses, the others read it. renew(): the lists are read again.
function unusedRule({ owner, renew }) {
  let rule = null;
  const name = ({ months, n }) => (months ? 'after ' + months + ' months' : 'never') + (n ? ' (' + number(n) + ')' : '');
  const pick = el('select', { disabled: true, title: 'In brackets: how many accounts that is today.', onchange: () => choose(Number(pick.value)) }, el('option', { text: '…' })), told = el('span', { text: '…' });
  const node = el(owner ? 'label' : 'p', { class: 'dp-rule', hidden: true }, el('span', { text: 'Unused ones go' }), owner ? pick : told);
  function paint(next) {
    if (!next) return;
    rule = next;
    told.textContent = name({ months: rule.months }) + '.';
    if (document.activeElement !== pick || pick.disabled || pick.value !== String(rule.months)) {
      pick.replaceChildren(...rule.choices.map((one) => el('option', { value: String(one.months), text: name(one) })));
      pick.value = String(rule.months);
    }
    pick.disabled = false;
  }
  async function set(months) {
    const answer = await api('/api/staff/data/unused', { method: 'POST', data: { months } });
    paint(answer.rule);
    renew();
    return { stay: answer.stay, n: answer.rule.choices.find((one) => one.months === months).n };
  }
  async function choose(months) {
    const was = rule.months;
    pick.disabled = true;
    try {
      const { stay, n } = await set(months);
      workToast([months ? 'Unused accounts go after ' + months + ' months.' : 'Unused accounts stay.', n && months ? number(n) + many(n, ' gets', ' get') + ' the email ' + (n > rule.aNight ? 'in the next nights.' : 'tonight.') : '',
        stay ? number(stay) + many(stay, ' that was to go stays.', ' that were to go stay.') : ''].filter(Boolean).join(' '), { undo: () => set(was) });
    } catch (error) { pick.value = String(was); workToast(error.message, { bad: true }); }
    pick.disabled = false;
    if (document.activeElement === document.body) pick.focus({ preventScroll: true });
  }
  return { node, paint };
}

// The list of one kind: what is said about it, its states, its rows with ticks and the bar for those that are ticked.
//   show(at, data)   at: what the address says ({ kind, place, state, q, of, with }); data: { rows, next, states } or null while it is on its way
//   more(data)       asks for the next part of it and puts it into data
export function kindList({ kinds, owner, go, open, near, put, more, renew, say }) {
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
  const buttons = Object.entries(ACTS).map(([act, [name]]) => Object.assign(action(name, () => run(act)), { act, name }));
  const bar = el('div', { class: 'dp-bar g-float', role: 'group', 'aria-label': 'What is ticked', hidden: true }, el('label', { class: 'crm-check' }, every, el('span', { text: 'All shown' })), buttons);
  const rule = unusedRule({ owner, renew });
  const box = el('div', { class: 'dp-kind-list' }, el('div', { class: 'dp-about' }, filters, rule.node, note), list, nothing, el('div', { class: 'dp-further' }, further), bar);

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
    for (const button of buttons) {
      button.hidden = !acts.includes(button.act);
      button.textContent = button.act === 'erase' ? 'Delete ' + number(n) + ' for good' : button.name + ' ' + number(n);
      button.setAttribute('aria-label', button.name + ': ' + (one ? '1 record' : number(n) + ' records'));
    }
  }
  const EMPTY = { use: 'Nothing here yet. What comes in stands here by itself.', archived: 'Nothing is archived here. Under In use, tick what is done with and press Archive.', deleted: 'Nothing is deleted here. What somebody deletes waits here before it goes for good.', all: 'Nothing here yet. What comes in stands here by itself.' };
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
    rule.node.hidden = !kind.rule;
    if (kind.rule) rule.paint(data?.rule);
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
    nothing.textContent = at.q || at.of || at.with || at.state ? 'Nothing fits. Take a filter off, or look under All.' : EMPTY[at.place];
    list.hidden = !data.rows.length;
    further.hidden = !data.next;
    paintBar();
  }
  function show(next, answer) {
    const kind = kinds.get(next.kind), { open: _open, ...rest } = next, other = JSON.stringify(rest);
    if (other !== key) { ticked.clear(); drawn.clear(); key = other; }
    [at, data] = [next, answer];
    acts = (FOR[at.place] || []).filter((act) => mayPut(kind, act, owner));
    note.textContent = [kind.rule ? '' : kind.fixed, kind.keeps].filter(Boolean).join(' ');
    note.hidden = !note.textContent;
    if (!data) list.hidden = false;
    paint();
  }
  return { box, show, paint, rowOf: (id) => drawn.get(id)?.node.querySelector('.dp-title') || null };
}

// Some records stand somewhere else now: a list that is kept leaves them out, or has them back where they were. at: what it lists.
export function shift(at, data, rows, to) {
  data.taken ??= new Map(); // what this list left out
  const count = (row, n) => { if (data.states && row.state in data.states) data.states[row.state] += n; if (data.total != null) data.total += n; };
  for (const row of rows) {
    const id = keyOf(row), index = data.rows.findIndex((one) => keyOf(one) === id), fits = to !== 'gone' && (at.place === 'all' || (to || 'use') === at.place);
    if (index >= 0 && fits) data.rows[index] = { ...data.rows[index], place: to };
    else if (index >= 0) { const [gone] = data.rows.splice(index, 1); data.taken.set(id, gone); count(gone, -1); }
    else if (fits && data.taken.has(id)) { const back = { ...data.taken.get(id), place: to }; data.taken.delete(id); data.rows.push(back); count(back, 1); }
  }
  data.rows.sort(later);
}
