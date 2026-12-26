// One drawing for every graph of Operations: columns over weeks or days, and lying bars for steps, people or a ranking. Plain SVG by DOM calls.
// Each bar counts one thing and is a button that opens the list of exactly those things (open), so a number can always be checked. A bar at
// zero, or one without a list, is no button. Nothing is stacked: two bars that open two lists stand beside each other. Under each graph the
// same numbers stand as a table ("Show as a list"). With fewer than three points a sentence says it better than a graph.
// All sizes are shares of the place there is, so nothing is measured: a graph that is drawn while its page is hidden is right when it opens.
import { bindTips } from '/dash-detail.js';
import { el } from '/staff-crm-kit.js';

const LABELS_TO = 12; // with more columns than this only the highest number is written
const listsOpen = new Set(); // graphs whose list somebody opened: they stay open when newer numbers come
const number = (value) => value.toLocaleString('en-IE');

function bar(share, lying, tone) {
  const make = (tag, attrs) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); return node; };
  // The end is round and the foot is flat: the bar goes a little further than its box, and the box cuts it off there.
  const size = Math.max(share * 100, 1.5);
  const shape = lying ? { x: '-10%', y: 0, width: size + 10 + '%', height: '100%' } : { x: 0, y: 100 - size + '%', width: '100%', height: size + 10 + '%' };
  const svg = make('svg', { class: 'ch-bar', 'data-tone': tone, 'aria-hidden': 'true', focusable: 'false' });
  svg.append(make('rect', { ...shape, rx: 4 }));
  return svg;
}

// title: what is counted. note: the time it is about. parts: [{ name, tone }], one or two things counted for each row; the first tone is 'main'
// (the blue) or 'rest' (grey). rows: [{ name, label, n: [number of each part] }]. open(row, part): opens that list; opens(row, part) says no when
// there is none. empty: the words when there is nothing. lying: bars from left to right. zeros: false leaves out what is 0, and a row of which nothing is left.
export function chart({ id, title, note = '', parts, rows, open = null, opens = () => true, lying = false, zeros = true, empty = 'Nothing yet.', level = 'h3' }) {
  bindTips();
  if (!zeros) rows = rows.filter(({ n }) => n.some(Boolean));
  const most = Math.max(1, ...rows.flatMap(({ n }) => n)), sums = parts.map((_, at) => rows.reduce((sum, { n }) => sum + n[at], 0));
  const some = ({ n }) => n.some(Boolean), firstOne = rows.findIndex(some), points = lying ? rows.filter(some).length : firstOne < 0 ? 0 : rows.length - firstOne;
  const says = (row, at) => row.name + ': ' + number(row.n[at]) + ' ' + parts[at].name.toLowerCase();
  const press = (row, at, attrs, ...kids) => (open && row.n[at] && opens(row, at)
    ? el('button', { type: 'button', ...attrs, class: attrs.class + ' is-open', 'aria-label': says(row, at) + '. Open the list', onclick: () => open(row, at) }, ...kids)
    : el('span', { ...attrs, role: 'img', 'aria-label': says(row, at) }, ...kids));
  const key = (at) => el('span', { class: 'ch-key', 'data-tone': parts[at].tone }, number(sums[at]) + ' ' + parts[at].name.toLowerCase());
  const head = el('div', { class: 'ch-head' }, el(level, { id: 'ch-' + id, text: title }), note ? el('span', { class: 'ch-note', text: note }) : null);
  const box = (...kids) => el('figure', { class: 'ch' + (lying ? ' is-lying' : ''), 'aria-labelledby': 'ch-' + id }, head, ...kids);
  if (!points) return box(el('p', { class: 'ch-few', text: empty }));
  if (points < 3) return box(el('p', { class: 'ch-few' }, 'Too little for a graph yet. ', rows.filter(some).flatMap((row, index) => [index ? ' · ' : '', row.name + ': ',
    ...parts.flatMap((_, at) => (row.n[at] || !at ? [at ? ', ' : '', press(row, at, { class: 'ch-word' }, number(row.n[at]) + ' ' + parts[at].name.toLowerCase())] : []))])));

  const shows = (row, at) => zeros || row.n[at] > 0;
  const cell = (row, at) => shows(row, at) && press(row, at, { class: 'ch-cell', 'data-tip': says(row, at) }, lying ? null : rows.length <= LABELS_TO || row.n[at] === most ? el('b', { text: row.n[at] ? number(row.n[at]) : '' }) : null,
    el('span', { class: 'ch-room' }, row.n[at] ? bar(row.n[at] / most, lying, parts[at].tone) : null), lying ? el('b', { text: number(row.n[at]) }) : null);
  const plot = el('ol', { class: 'ch-plot' + (rows.length > LABELS_TO ? ' is-dense' : '') }, rows.map((row, index) => el('li', {}, el('span', { class: 'ch-label', 'aria-hidden': 'true', text: rows.length > LABELS_TO && index % Math.ceil(rows.length / 6) ? '' : row.label ?? row.name }),
    el('span', { class: 'ch-cells' }, parts.map((_, at) => cell(row, at))))));
  plot.style.setProperty('--n', String(rows.length));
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
  const list = el('details', { class: 'ch-list', open: listsOpen.has(id) }, el('summary', { text: 'Show as a list' }), el('div', { class: 'ch-scroll' }, el('table', { class: 'd-table' }, el('caption', { class: 'c-sr', text: title }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: lying ? 'What' : 'When' }), parts.map(({ name }) => el('th', { scope: 'col', text: name })))),
    el('tbody', {}, rows.map((row) => el('tr', {}, el('th', { scope: 'row', text: row.name }), parts.map((_, at) => el('td', {}, shows(row, at) && press(row, at, { class: 'ch-word' }, number(row.n[at]))))))))));
  list.addEventListener('toggle', () => { if (list.open) listsOpen.add(id); else listsOpen.delete(id); });
  return box(parts.length > 1 ? el('p', { class: 'ch-keys' }, parts.map((_, at) => key(at))) : null, plot, list);
}
