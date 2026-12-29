// One drawing for every graph of Operations: columns over weeks or days, and lying bars for steps, people or a ranking. Plain boxes by DOM calls.
// A column or a row is one button that opens the list of exactly the things it counts (open), so a number can always be checked. One at zero, or
// one without a list, is no button. Of two parts the second is a part of the first ("Answered" of "Sent"): in columns it stands beside the first,
// in a lying bar it lies in it. Only two things that hold nothing of each other (apart) are two bars, each with its own list. The colours are
// --lk-first and --lk-second in staff-look.css. The round buttons in the head: one
// shows the same numbers as a table, where each number of each part is a button too, the other shows the graph large (staff-large.js).
// All sizes are shares of the place there is, so nothing is measured: a graph that is drawn while its page is hidden is right when it opens.
import { bindTips, hideTip, showTip } from '/dash-detail.js';
import { dublinDay, el } from '/staff-crm-kit.js';
import { largeButton } from '/staff-large.js';

const LABELS_TO = 12; // with more columns than this only the highest number is written
const listsOpen = new Set(); // graphs whose list somebody opened: they stay open when newer numbers come
const grown = new Set(); // graphs whose bars have grown in once: a refresh draws them at their full size
const number = (value) => value.toLocaleString('en-IE');
const percent = (part, whole) => Math.round(part / whole * 100) + '%';
const words = (value, { name }) => number(value) + ' ' + (value === 1 ? name.replace(/ies$/, 'y').replace(/s$/, '') : name).toLowerCase();
const share = (name, value, node) => { node.style.setProperty(name, String(value)); return node; };

// The small card over a bar. A mouse sees it at once and the keyboard with the focus (bindTips); a finger opens the list without it.
let tipped = null;
function tip(node, text) {
  node.dataset.tip = text;
  node.addEventListener('pointerenter', ({ pointerType }) => { if (pointerType !== 'touch') { tipped = node; showTip(node, true); } });
  node.addEventListener('pointerdown', ({ pointerType }) => { if (pointerType === 'touch') delete node.dataset.tip; });
  return node;
}

// Two or three light lines at whole numbers, the highest one at or over the tallest column.
function linesTo(most) {
  let step = 1;
  for (let ten = 1; Math.ceil(most / step) > 3; ten *= 10) step = [ten, 2 * ten, 5 * ten, 10 * ten].find((size) => Math.ceil(most / size) <= 3) || step;
  return Array.from({ length: Math.ceil(most / step) }, (_, index) => step * (index + 1));
}

// The bars grow in once, when somebody first sees them.
function growIn(id, plot) {
  if (grown.has(id) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  plot.classList.add('is-waiting');
  new IntersectionObserver((seen, watch) => {
    if (!seen.some(({ isIntersecting }) => isIntersecting)) return;
    watch.disconnect();
    grown.add(id);
    plot.classList.replace('is-waiting', 'is-growing');
  }).observe(plot);
}

const some = ({ n }) => n.some(Boolean);
const isNow = ({ from, to }) => Boolean(from) && from <= dublinDay() && dublinDay() <= to;
const says = (row, parts, at) => [row.name, ...parts.flatMap((part, index) => (at === undefined || at === index ? [words(row.n[index], part)] : [])), at === undefined && parts[1] && row.n[0] ? percent(row.n[1], row.n[0]) : ''].filter(Boolean).join(' · ');
const press = (label, run, attrs, ...kids) => (run ? el('button', { type: 'button', ...attrs, class: attrs.class + ' is-open', 'aria-label': label + '. Open the list', onclick: run }, ...kids) : el('span', { ...attrs, role: 'img', 'aria-label': label }, ...kids));

// The bars alone, without a head: the last seven days on the card Today are one too. goal: a dashed line at this number.
export function plotOf({ id, label = null, parts, rows, open = null, lying = false, apart = false, zeros = true, goal = 0, side = null }) {
  bindTips();
  queueMicrotask(() => { if (tipped && !tipped.isConnected) { tipped = null; hideTip(); } }); // newer numbers took the bar away from under the mouse
  const dense = !lying && rows.length > LABELS_TO, most = Math.max(1, goal, ...rows.flatMap(({ n }) => n)), lines = lying || goal ? [] : linesTo(most), top = lines.at(-1) || most; // the line of a goal stands alone
  const bar = (row, at) => {
    const all = row.n[at];
    if (!all) return lying ? null : el('span', { class: 'ch-none' });
    const inside = parts[1] && !apart ? row.n[1] / all : 0;
    const tall = (side) => share('--h', all / top, el('span', { class: 'ch-bar', 'data-tone': apart && at ? 'rest' : parts[1] && !apart ? 'soft' : 'main' }, side));
    if (lying) return tall(inside ? share('--p', inside, el('span', { class: 'ch-part' })) : null);
    return tall(null);
  };
  const beside = (row) => (!lying && parts[1] && !apart && row.n[1] ? share('--h', row.n[1] / top, el('span', { class: 'ch-part' }, dense ? null : el('i', { text: number(row.n[1]) }))) : null);
  const part = side || ((row) => (parts[1] && !apart && row.n[0] ? row.n[1] ? percent(row.n[1], row.n[0]) + ' ' + parts[1].name.toLowerCase() : 'none ' + parts[1].name.toLowerCase() : ''));
  const name = (row, index) => el('span', { class: 'ch-label', 'aria-hidden': 'true', text: dense && index % Math.ceil(rows.length / 6) ? '' : isNow(row) && !lying ? row.from === row.to ? 'Today' : 'This week' : row.label ?? row.name });
  const cell = (row, index, at) => {
    const text = says(row, parts, apart ? at : undefined), room = share('--h', row.n[at] / top, el('span', { class: 'ch-room' + (!lying && parts[1] && !apart ? ' is-pair' : '') }, !lying && row.n[at] && (!dense || row.n[at] === most) ? el('b', { text: number(row.n[at]) }) : null, bar(row, at), beside(row)));
    return tip(press(text, open && row.n[at] ? () => open(row, apart ? at : 0) : null, { class: 'ch-cell' }, lying ? [apart ? null : name(row, index), room, el('span', { class: 'ch-side' }, el('b', { text: number(row.n[at]) }), part(row) ? el('span', { class: 'ch-share', text: part(row) }) : null)] : [room, name(row, index)]), text);
  };
  const plot = el('ol', { class: 'ch-plot' + (dense ? ' is-dense' : '') + (!dense && rows.length > 7 ? ' is-many' : '') + (apart ? ' is-apart' : '') + (side ? ' has-share has-side' : parts[1] && !apart ? ' has-share' : ''), 'aria-label': label }, rows.map((row, index) => el('li', { class: isNow(row) ? 'is-now' : null },
    apart ? [name(row, index), el('span', { class: 'ch-cells' }, parts.map((_, at) => (zeros || row.n[at] ? cell(row, index, at) : null)))] : cell(row, index, 0))));
  share('--n', rows.length, plot);
  // One stop of the Tab key for a graph; the arrow keys go from bar to bar, Home and End to the first and the last.
  const stops = [...plot.querySelectorAll('button')];
  stops.forEach((stop, index) => { stop.tabIndex = index ? -1 : 0; });
  plot.addEventListener('keydown', (event) => {
    const at = stops.indexOf(document.activeElement), to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: stops.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    if (!stops[to]) return;
    stops[at].tabIndex = -1;
    stops[to].tabIndex = 0;
    stops[to].focus();
  });
  growIn(id, plot);
  if (lying) return plot;
  const scale = el('div', { class: 'ch-lines', 'aria-hidden': 'true' }, lines.map((value) => share('--at', value / top, el('span', { text: number(value) }))), goal ? share('--at', goal / top, el('i', { class: 'ch-goal' })) : null);
  return share('--digits', number(top).length, el('div', { class: 'ch-stage' + (goal ? ' has-goal' : '') }, scale, plot));
}

// The one thing worth knowing, in words and from the numbers only. Nothing when there is nothing to say.
function headline(rows, parts, lying, apart) {
  const sum = (at) => rows.reduce((total, { n }) => total + n[at], 0), now = rows.findIndex(isNow);
  if (apart) return '';
  if (lying) return parts[1] && rows.length > 1 ? sum(1) ? number(sum(1)) + ' of ' + number(sum(0)) + ' ' + parts[1].name.toLowerCase() + ' (' + percent(sum(1), sum(0)) + ')' : 'None of ' + number(sum(0)) + ' ' + parts[1].name.toLowerCase() + ' yet' : '';
  if (now > 0) {
    const [before, here] = [rows[now - 1].n[0], rows[now].n[0]], what = ' ' + parts[0].name.toLowerCase();
    if (!before && !here) return '';
    return (here ? number(here) + what : 'None' + what) + ' this week, ' + (here > before ? number(here - before) + ' more than last week' : here === before ? 'as many as last week' : number(before) + ' last week');
  }
  const most = Math.max(...rows.map(({ n }) => n[0])), best = rows.filter(({ n }) => n[0] === most);
  return parts[1] ? '' : words(sum(0), parts[0]) + ' in all' + (best.length === 1 && sum(0) > most ? ', most on ' + best[0].name + ' (' + number(most) + ')' : '');
}

const PICTURES = { list: 'M3 4.5h10M3 8h10M3 11.5h10', graph: 'M4 13V8M8 13V3M12 13V6' };
function picture(name) {
  const make = (tag, attrs) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); return node; };
  const svg = make('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(make('path', { d: PICTURES[name] }));
  return svg;
}

// title: what is counted. note: the time it is about. parts: [{ name }], one or two things counted for each row; the second is a part of the first,
// or stands beside it (apart, lying bars only). rows: [{ name, label, n: [number of each part], from, to }]; from and to are the days of a column:
// the one with today in it is marked as now. open(row, part): opens that list. all: what stands for a row when the legend opens a part over all of
// it; weeks have it by themselves. says: the sentence under the title, when the graph cannot find its own. side(row): the words beside the number of
// a lying bar. empty: the words when there is nothing. zeros: false leaves out what is 0, and a row of which nothing is left.
export function chart({ id, title, note = '', parts, rows, open = null, all = null, says: told = null, lying = false, apart = false, zeros = true, side = null, empty = 'Nothing yet.', level = 'h3' }) {
  if (!zeros) rows = rows.filter(some);
  const any = rows.some(some), sums = parts.map((_, at) => rows.reduce((sum, { n }) => sum + n[at], 0)), named = 'ch-' + id;
  const heading = el('div', { class: 'ch-title' }, el(level, { id: named, text: title }), note ? el('span', { class: 'ch-note', text: note }) : null);
  const box = (...kids) => el('figure', { class: 'ch' + (lying ? ' is-lying' : ''), 'aria-labelledby': named }, ...kids);
  if (!any) return box(heading, el('p', { class: 'ch-few', text: empty }));

  if (!all && rows[0].from) all = { from: rows[0].from, to: rows.at(-1).to };
  const key = (part, at) => {
    const text = lying ? part.name : words(sums[at], part), attrs = { class: 'ch-key', 'data-tone': apart ? at ? 'rest' : 'main' : at ? 'main' : 'soft' };
    return open && all && sums[at] ? el('button', { type: 'button', ...attrs, class: 'ch-key is-open', 'aria-label': words(sums[at], part) + ' in all. Open the list', onclick: () => open(all, at) }, text) : el('span', attrs, text);
  };
  const plot = plotOf({ id, parts, rows, open, lying, apart, zeros, side });
  const list = el('div', { class: 'ch-scroll' }, el('table', { class: 'd-table' }, el('caption', { class: 'c-sr', text: title }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: lying ? 'What' : 'When' }), parts.map(({ name }) => el('th', { scope: 'col', text: name })))),
    el('tbody', {}, rows.map((row) => el('tr', {}, el('th', { scope: 'row', text: row.name }), parts.map((_, at) => el('td', {}, zeros || row.n[at] ? press(says(row, parts, at), open && row.n[at] ? () => open(row, at) : null, { class: 'ch-word' }, number(row.n[at])) : null)))))));
  const change = el('button', { type: 'button', class: 'ch-switch', onclick: () => { if (!listsOpen.delete(id)) listsOpen.add(id); turn(); } });
  const turn = () => {
    const shown = listsOpen.has(id);
    plot.hidden = shown;
    list.hidden = !shown;
    change.replaceChildren(picture(shown ? 'graph' : 'list'));
    change.setAttribute('aria-label', (shown ? 'Show as a graph: ' : 'Show as a list: ') + title);
  };
  turn();
  const line = told ?? headline(rows, parts, lying, apart);
  const whole = box(el('div', { class: 'ch-head' }, heading, el('div', { class: 'ch-tools' }, change, largeButton(title, () => whole))), line ? el('p', { class: 'ch-says', text: line }) : null, parts[1] ? el('div', { class: 'ch-keys' }, parts.map(key)) : null, plot, list);
  return whole;
}
