import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// One drawing for every timeline (dist/timeline.js): the strip of steps and the list. Tested here without a browser, on a page made of plain
// objects; the customer's page draws it in a real one (check-customer-dashboard).
class Thing {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.kids = []; this.dataset = {}; this.attributes = {}; this.handlers = {}; this.hidden = false; this.own = ''; }
  set textContent(value) { this.own = String(value); this.kids = []; }
  get textContent() { return this.own + this.kids.map((kid) => kid.textContent).join(' '); }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...kids) { this.kids.push(...kids); }
  addEventListener(name, run) { this.handlers[name] = run; }
  click() { this.handlers.click(); }
  focus() { focused = this; }
  all(name) { return this.kids.flatMap((kid) => [...(` ${kid.className || ''} `.includes(` ${name} `) || kid.tagName === name ? [kid] : []), ...kid.all(name)]); }
}
let focused = null;
globalThis.document = { createElement: (tag) => new Thing(tag) };
const { arrange, dublinDay, listState, strip, timeline, whenText } = await import('../dist/timeline.js');
const now = Date.parse('2026-12-25T12:00:00Z');
const titles = (box) => box.all('tl-title').map((title) => title.textContent);

// ---------- The strip ----------
const steps = [['Preparing', 'done'], ['Applied', 'now'], ['Reply', 'todo'], ['Interview', 'todo'], ['Offer', 'todo']].map(([label, state]) => ({ label, state }));
const drawn = strip(steps, { label: 'Where it stands' });
assert.deepEqual([drawn.tagName, drawn.attributes['aria-label'], drawn.kids.map((item) => item.dataset.state)], ['OL', 'Where it stands', ['done', 'now', 'todo', 'todo', 'todo']]);
assert.deepEqual(drawn.kids.map((item) => item.attributes['aria-current'] || ''), ['', 'step', '', '', ''], 'one step is the current one');
assert.match(drawn.textContent, /Preparing , done.*Applied , now.*Reply , not yet/, 'the state is told in words, not by colour alone');
// Ended: the steps it reached and one cross.
const ended = strip([{ label: 'Preparing', state: 'done' }, { label: 'Applied', state: 'done' }, { label: 'Reply', state: 'todo' }, { label: 'Unsuccessful', state: 'end' }, { label: 'Interview', state: 'todo' }]);
assert.deepEqual(ended.all('tl-name').map((name) => name.textContent), ['Preparing', 'Applied', 'Unsuccessful']);
assert.equal(ended.kids.filter((item) => item.dataset.state === 'end').length, 1);

// ---------- The days are Dublin days ----------
assert.equal(dublinDay('2026-07-01T23:30:00Z'), '2026-07-02', 'half past midnight in Dublin is the next day');
assert.equal(dublinDay('2026-12-01T23:30:00Z'), '2026-12-01');
assert.equal(dublinDay('2026-12-01'), '2026-12-01');
assert.equal(whenText({ at: '2026-07-01T23:30:00Z', timed: true }, now), '2 Jul, 00:30');
assert.equal(whenText({ at: '2026-12-01T10:00:00Z' }, now), '1 Dec', 'no time is made up');
assert.equal(whenText({ at: '2025-12-01' }, now), '1 Dec 2025', 'another year is named');
assert.match(whenText({ at: '2027-01-05T14:00:00Z', timed: true, next: true }, now), /^Tue,? 5 Jan, 14:00$/, 'the next 5 January needs no year');
assert.equal(whenText({ at: '2026-12-31' }, Date.parse('2027-01-01T00:10:00Z')), '31 Dec', 'nor does yesterday on New Year’s Day');
assert.deepEqual(['2027-06-24', '2027-06-27', '2026-06-27', '2026-06-20'].map((at) => whenText({ at }, now)), ['24 Jun', '27 Jun 2027', '27 Jun', '20 Jun 2026'], 'from half a year on it is named');

// ---------- The order ----------
const entry = (title, at, extra = {}) => ({ title, at, timed: at.length > 10, ...extra });
assert.deepEqual(arrange([entry('found', '2026-12-01T09:00:00Z'), entry('sent', '2026-12-03'), entry('invited', '2026-12-10T08:00:00Z'), entry('second call', '2027-01-09T10:00:00Z', { next: true }),
  entry('follow up', '2026-12-20T10:00:00Z', { next: true, late: true }), entry('call', '2027-01-05T14:00:00Z', { next: true }), entry('answered', '2026-12-10T11:00:00Z')]).map(({ title }) => title),
['follow up', 'call', 'second call', 'answered', 'invited', 'sent', 'found'], 'what comes next first, the soonest on top, then the newest first');
assert.deepEqual(arrange([entry('found', '2026-12-03T09:00:00Z'), entry('sent', '2026-12-03'), entry('received', '2026-12-03T10:00:00Z')]).map(({ title }) => title), ['received', 'sent', 'found'],
  'on a day where one time is not known, the order that was given stands');

// ---------- The list ----------
const many = Array.from({ length: 30 }, (_, index) => entry('step ' + index, '2026-11-' + String(index + 1).padStart(2, '0') + 'T10:00:00Z'));
const state = listState();
const long = 'The employer writes a lot. '.repeat(12).trim();
const box = timeline([...many, entry('call', '2027-01-05T14:00:00Z', { next: true, topic: 'Employer', who: 'Mary', ref: '/dashboard#book' }), entry('follow up', '2026-12-20T10:00:00Z', { next: true, late: true, text: long })], { state, now });
assert.deepEqual(titles(box), ['follow up', 'call', 'step 29', 'step 28', 'step 27', 'step 26'], 'six entries at first');
const [late, call, last] = box.all('LI');
assert.deepEqual([late.dataset, call.dataset, last.dataset], [{ next: '', late: '' }, { next: '' }, {}]);
assert.deepEqual([late, call].map((item) => item.all('tl-small')[0].textContent), ['Late', 'Next · Employer · Mary'], 'late is a word too, not only red');
assert.deepEqual(call.all('tl-title').map((title) => [title.tagName, title.href]), [['A', '/dashboard#book']], 'an entry with an address is a link to its record');
assert.equal(last.all('tl-title')[0].tagName, 'SPAN');
// A long text is folded, at a word, and opens.
const text = late.all('tl-text')[0];
const [fold] = late.all('tl-link');
assert.ok(text.textContent.length <= 141 && /\w…$|\.…$/.test(text.textContent), text.textContent);
assert.deepEqual([fold.textContent, fold.attributes['aria-expanded']], ['Show all', 'false']);
fold.click();
assert.deepEqual([text.textContent, fold.textContent, fold.attributes['aria-expanded']], [long, 'Show less', 'true']);
// Show more: 20 more, then the rest. The keyboard goes to the first new entry.
const [more] = box.all('tl-more');
more.click();
assert.deepEqual([titles(box).length, more.hidden], [26, false]);
assert.equal(focused.all('tl-title')[0].textContent, 'step 25');
more.click();
assert.deepEqual([titles(box).length, more.hidden], [32, true]);
// Drawn again with the same state: what the reader opened stays open.
const again = timeline([...many, entry('new', '2026-12-24T10:00:00Z'), entry('follow up', '2026-12-20T10:00:00Z', { next: true, late: true, text: long })], { state, now });
assert.deepEqual([titles(again).length, titles(again).slice(0, 2), again.all('tl-text')[0].textContent], [32, ['follow up', 'new'], long]);
// Two messages of one day with the same name: one is unfolded, the other stays as it is, also when the list is drawn again.
const both = listState();
const pair = ['One. ' + long, 'Two. ' + long].map((words) => entry('Employer update', '2026-12-20T12:00:00Z', { text: words }));
timeline(pair, { state: both, now }).all('tl-link')[0].click();
assert.deepEqual(timeline(pair, { state: both, now }).all('tl-link').slice(0, 2).map((button) => button.textContent), ['Show less', 'Show all']);
// Few entries need no button, and none at all says so.
assert.equal(timeline(many.slice(0, 6), { now }).all('tl-more')[0].hidden, true);
assert.equal(timeline([], { empty: 'No steps yet.' }).textContent, 'No steps yet.');

// ---------- By day ----------
{
  const lines = [entry('a day', '2026-12-23'), entry('late', '2026-12-23T23:30:00Z', { timed: true }), entry('summer', '2026-07-01T23:30:00Z', { timed: true }), entry('early', '2026-12-24T08:00:00Z', { timed: true }), entry('now', '2026-12-25T09:05:00Z', { timed: true }),
    entry('last year', '2025-12-24T10:00:00Z', { timed: true })];
  const kept = Object.assign(listState(), { shown: 3 });
  const list = timeline(lines, { days: true, now, state: kept });
  const seen = () => list.all('LI').map((item) => (item.className === 'tl-day' ? '# ' + item.textContent : item.all('tl-title')[0].textContent + ' ' + item.all('TIME')[0].textContent));
  assert.deepEqual(seen(), ['# Today', 'now 09:05', '# Yesterday', 'early 08:00', '# Wed 23 Dec', 'late 23:30'], 'each day has its name once');
  list.all('tl-more')[0].click();
  assert.deepEqual(seen().slice(6), ['a day 23 Dec', '# Thu 2 Jul', 'summer 00:30', '# Wed 24 Dec 2025', 'last year 10:00'], 'more of the same day comes under the same name, and a day alone is still said');
  assert.equal(focused.all('tl-title')[0].textContent, 'a day', 'the keyboard goes to an entry, not to the name of a day');
}

// ---------- A button of an entry, and older entries on request ----------
{
  let pressed = 0, asked = 0;
  const kept = listState();
  const older = async () => { asked++; };
  const list = timeline([entry('one', '2026-12-01', { action: { text: 'Take away', label: 'Take away the note one', run: () => { pressed++; } } }), entry('two', '2026-12-02')], { state: kept, now, older });
  const button = list.all('BUTTON').find((item) => item.textContent === 'Take away');
  assert.equal(button.attributes['aria-label'], 'Take away the note one');
  button.click();
  assert.equal(pressed, 1);
  const [next] = list.all('tl-more');
  assert.equal(next.hidden, false, 'the page has older ones, though all entries here are shown');
  await next.click();
  assert.equal(asked, 1);
}

// ---------- Both pages use the files, so they name no tool and load nothing of the team ----------
for (const name of ['timeline.js', 'timeline.css']) {
  const file = await readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
  assert.doesNotMatch(file, /applyjet|apply desk|applydesk|scrape studio|ats hound|\bAI\b|robot|\/staff/i, name);
  assert.doesNotMatch(file, /^import /m, name + ' stands alone');
}
console.log('Passed: one drawing for every timeline. The strip with one cross at the end, the list with what comes next first, Dublin days, six entries, folded texts.');
