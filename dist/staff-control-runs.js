// Operations > Control > Runs: what the tool that finds roles and writes CVs did for the customers, and the sheet of one run
// (GET /api/staff/engine/runs, server/engine-staff.mjs). A run is asked for with an order; nothing here applies or sends anything.
import { api, plainText } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { roleAddress, say } from '/staff-crm-kit.js';
import { dayAndTime, keepFocus, shortWhen } from '/staff-desk.js';
import { act, chip, el, note, plural, scoreChip, scoreText, shortList } from '/staff-customer-kit.js';
import { timeline } from '/timeline.js';

const RUNS = '/api/staff/engine/runs';
const STEPS = { find: 'Finds jobs', shortlist: 'Picks jobs', 'open-check': 'Checks the adverts', read: 'Reads the adverts', evaluate: 'Rates the fit', write: 'Writes CVs', build: 'Makes the files', check: 'Checks the CVs', letter: 'Writes letters', push: 'Hands them to us' };
const LEFT = { fit: 'fit too low', ats: 'CV score too low', closed: 'advert closed', 'job-board': 'only on a job board', duplicate: 'already known', language: 'language', 'right-to-work': 'right to work' };
const WAITS = { fact: 'A fact to confirm', form: 'A form to fill in', cv: 'A CV to look at', status: 'A status to set', login: 'A log-in', other: 'Something else' };
const ORDERS = { run: 'Full run', find: 'Look for jobs', cv: 'Write the CV', letter: 'Write the letter', 'open-check': 'Check the adverts again', score: 'Score a link', edit: 'Check the changed CV', prepare: 'Prepare the interview' };
const STATES = [['', 'All results'], ['working', 'Working'], ['done', 'Done'], ['failed', 'Failed'], ['stopped', 'Stopped']];
export const orderName = (kind) => ORDERS[kind] || kind;

// A run at work that gave no sign for 20 minutes has stopped somewhere (ENGINE_SILENT_MINUTES, server/engine-link.mjs). Nothing new comes
// from the server then, so the page counts it itself. True when that changed.
export function quiet(run) {
  const silent = run.state === 'working' && Date.now() - Date.parse(run.beatAt) > 20 * 60000;
  if (Boolean(run.silent) === silent) return false;
  run.silent = silent;
  return true;
}
// What a run does now: "Writes CVs 3 of 6".
export const stepText = (run) => [STEPS[run.step] || 'Working', run.total ? (run.done || 0) + ' of ' + run.total : ''].filter(Boolean).join(' ');
export const runChip = (run) => (run.silent ? chip('No sign since ' + shortWhen(run.beatAt), 'warn')
  : chip(...{ working: ['Working', 'info'], done: ['Done', 'good'], failed: ['Failed', 'bad'], stopped: ['Stopped', 'muted'] }[run.state] || [run.state, 'muted']));
const span = (seconds) => (seconds == null ? '' : seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ':' + String(Math.round(seconds % 60)).padStart(2, '0'));
const minutes = (run) => { const all = Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 60000); return all >= 0 ? plural(Math.max(1, all), 'minute') : ''; };
const figures = (run) => [run.found == null ? '' : run.found + ' found', run.built == null ? '' : plural(run.built, 'CV'), run.avgAts == null ? '' : 'average ' + scoreText(run.avgAts, 'ats-hound'), run.waits ? plural(run.waits, 'thing') + (run.waits === 1 ? ' waits' : ' wait') : ''].filter(Boolean).join(' · ');

// The same order once more. Without one it is a full run. Answers what happened, in words, or throws the reason.
async function again(run, order = undefined) {
  const asked = order === undefined && run.orderId ? (await api(RUNS + '/' + encodeURIComponent(run.id))).order : order;
  const { asked: [made], refused: [no] } = await api('/api/staff/engine/orders', { method: 'POST', data: { kind: asked?.kind || 'run', customers: [run.customer], ...(asked?.matchId ? { matchId: asked.matchId } : {}) } });
  if (!made) throw new Error(no?.why || 'This could not be asked for.');
  return 'Asked for ' + run.name + '. The tool takes it with its next look.';
}
function againButton(run, order, tell) {
  const press = act('Run again', async () => {
    press.disabled = true;
    try { tell(await again(run, order)); } catch (error) { press.disabled = false; tell(error.message, true); }
  }, { 'aria-label': 'Run again for ' + run.name });
  return press;
}

// ---------- One run ----------
// Its steps in the drawing of every timeline: the newest first.
function stepList(run) {
  const last = run.steps.length - 1;
  return timeline(run.steps.map((item, index) => ({ at: item.at || run.startedAt, timed: Boolean(item.at), kind: index < last || run.state === 'done' ? 'good' : run.state === 'failed' ? 'bad' : '',
    title: STEPS[item.step] || item.step, text: [span(item.seconds), item.count == null ? '' : plural(item.count, 'item')].filter(Boolean).join(' · ') })), { label: 'Steps of the run', empty: 'No steps were told.' });
}
export async function runSheet(id, { opener = null, closed = () => {} } = {}) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), content = openSheet({ kicker: 'Run', title: 'Run', body: [note('Loading the run…')], opener, closed });
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
  let answer;
  try { answer = await api(RUNS + '/' + encodeURIComponent(id)); }
  catch (error) { if (content.isConnected) content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.status === 404 ? 'This run is not here any more. It was deleted.' : error.message })); return; }
  if (!content.isConnected) return;
  const { run, order, roles, cvs, older } = answer;
  document.getElementById('d-sheet-title').textContent = run.name;
  // Real links: the sheet closes when the page goes there, and the way back leads to this run again (staff-control.js).
  const link = (text, matchId) => el('a', { class: 'crm-link', text, href: roleAddress(run.customer, matchId) });
  const row = (main, print, ...side) => el('li', {}, el('div', { class: 'cd-cv-main' }, main, print ? el('span', { class: 'cd-ws-sub', text: print }) : null), side.some(Boolean) ? el('div', { class: 'cd-cv-side' }, side) : null);
  const section = (title, ...kids) => el('section', { class: 'ctl-part' }, el('h3', { text: title }), kids);
  const left = Object.entries(run.dropped || {}).filter(([, count]) => count);
  content.replaceChildren(...[
    el('div', { class: 'cd-ws-row' }, runChip(run), el('a', { class: 'button secondary compact', text: 'Open customer', href: '#customers?customer=' + encodeURIComponent(run.customer) })),
    note([dayAndTime(run.startedAt), run.finishedAt ? minutes(run) : stepText(run), figures({ ...run, waits: run.waits.length })].filter(Boolean).join(' · ')),
    run.note ? el('p', { text: run.note }) : null,
    run.problems.length ? section('What went wrong', el('ul', { class: 'cd-needs' }, run.problems.map((text) => el('li', { text })))) : null,
    order ? section('Asked for', note([ORDERS[order.kind] || order.kind, 'by ' + order.askedBy, shortWhen(order.askedAt), order.note, order.message].filter(Boolean).join(' · '))) : null,
    run.waits.length ? section('Waits for a person', el('ul', { class: 'cd-cv-list' }, run.waits.map((item) => row(item.matchId ? link(item.text, item.matchId) : el('strong', { text: item.text }), WAITS[item.kind])))) : null,
    older ? note('A report of the older tool. It kept only these numbers.') : section('Steps', stepList(run)),
    older ? null : section('Roles found', shortList(roles.map((role) => row(link(role.role + ' at ' + role.company, role.id), [role.location, role.closedAt ? 'closed' : role.decision === 'declined' ? 'declined' : role.decision === 'approved' ? 'approved' : ''].filter(Boolean).join(' · '), role.fit == null ? null : chip('Fit ' + role.fit, 'muted'))), 'None in this run.')),
    older ? null : section('CVs made', shortList(cvs.map((cv) => row(link(cv.role + ' at ' + cv.company, cv.matchId), cv.filename, cv.score ? scoreChip(cv.score.score, 'ats-hound') : null)), 'None in this run.')),
    left.length ? section('Left out: ' + left.reduce((sum, [, count]) => sum + count, 0), note(left.map(([why, count]) => (LEFT[why] || why) + ' ' + count).join(', ') + '.')) : null,
    ['failed', 'stopped'].includes(run.state) ? el('div', { class: 'cd-ws-actions' }, againButton(run, order, tell)) : null, said].filter(Boolean));
}

// ---------- The list ----------
// customers: [{ id, name }] for the filter. Returns what the page calls when something moved.
export function runsView(box, { customers, customer = '', state = '', opened, filtered }) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), list = el('ul', { class: 'portal-list ctl-runs' });
  const names = [...customers].sort((a, b) => plainText(a.name).localeCompare(plainText(b.name)));
  const who = el('select', {}, el('option', { value: '', text: 'All customers' }), names.map((item) => el('option', { value: item.id, text: item.name })));
  if (customer && !names.some((item) => item.id === customer)) who.append(el('option', { value: customer, text: 'This customer' }));
  who.value = customer;
  const what = el('select', {}, STATES.map(([value, text]) => el('option', { value, text })));
  what.value = STATES.some(([value]) => value === state) ? state : '';
  const more = act('Show more', () => load(true));
  let rows = [], next = null, ticket = 0;
  const tell = (text, error = false) => { say(said, text, error); if (error) said.focus(); };
  const line = (run) => el('li', { 'data-id': run.id, tabindex: '-1' },
    el('div', { class: 'ctl-run-who' }, el('button', { type: 'button', class: 'crm-link', text: run.name, 'aria-label': 'Run of ' + run.name + ', ' + dayAndTime(run.startedAt), onclick: ({ currentTarget }) => opened(run.id, currentTarget) }), el('span', { class: 'crm-meta', text: dayAndTime(run.startedAt) })),
    el('div', { class: 'ctl-run-what' }, runChip(run), el('span', { text: run.state === 'working' ? stepText(run) : run.problems[0] || run.note || (run.finishedAt ? minutes(run) : '') }), el('span', { class: 'crm-meta', text: figures(run) })),
    run.state === 'failed' ? againButton(run, undefined, tell) : null);
  const draw = () => {
    keepFocus(list, () => list.replaceChildren(...(rows.length ? rows.map(line) : [el('li', { class: 'empty', text: who.value || what.value ? 'No run fits these filters.' : 'No run yet. The first one shows here as soon as the tool begins.' })])));
    more.hidden = !next;
  };
  // free: asked before the answer is drawn, when nobody pressed for it.
  async function load(append = false, free = () => true) {
    const mine = ++ticket, from = append === true ? next : '';
    list.setAttribute('aria-busy', 'true');
    try {
      const answer = await api(RUNS + '?' + new URLSearchParams({ customer: who.value, state: what.value, ...(from ? { before: from } : {}) }));
      if (mine !== ticket || !free()) return;
      rows = from ? [...rows, ...answer.runs] : answer.runs;
      next = answer.nextBefore;
      say(said, '');
      draw();
    } catch (error) { if (mine === ticket) { draw(); tell(error.message, true); } }
    finally { if (mine === ticket) list.removeAttribute('aria-busy'); }
  }
  for (const select of [who, what]) select.addEventListener('change', () => { filtered({ customer: who.value, state: what.value }); load(); });
  box.replaceChildren(el('div', { class: 'crm-toolbar' }, el('label', {}, 'Customer', who), el('label', {}, 'Result', what)), said, list, more);
  more.hidden = true;
  load();
  return {
    // The runs that work now, with their step (live.js): shown at once, and one that ended or began reads the first page again.
    follow(working, free) {
      const now = new Map(working.map((run) => [run.id, run]));
      const ended = rows.some((run) => run.state === 'working' && !now.has(run.id)), began = working.some((run) => !rows.some((item) => item.id === run.id) && (!who.value || run.customer === who.value) && ['', 'working'].includes(what.value));
      if (ended || began) return load(false, free);
      let moved = false;
      for (const run of rows) {
        const live = now.get(run.id);
        if (!live) continue;
        if (run.step !== live.step || run.done !== live.done || run.total !== live.total) moved = true;
        Object.assign(run, { step: live.step, done: live.done, total: live.total, beatAt: live.at });
      }
      if (moved && free()) draw();
      return null;
    },
    // After every answer about news, also when there is none.
    watch(free) { if (rows.map(quiet).some(Boolean) && free()) draw(); },
    load,
  };
}
