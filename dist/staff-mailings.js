// Operations > Growth > Email marketing: every email that went out, with its numbers, and the sheet of one of them: stop it, let it go on, use its words again, and who got it.
// staff-mailing-write.js is where one is written. Presentation only: server/mailings.mjs sends and counts (docs/EMAIL-MARKETING.md).
import { api } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { chip, el, say } from '/staff-crm-kit.js';
import { act, facts } from '/staff-customer-kit.js';
import { isOld, keepPlace, longText, onNews, onTabOpen, shortList, time } from '/staff-desk.js';
import { workName, workToast } from '/staff-give.js';
import { listed, number } from '/staff-jobs-rows.js';
import { GROUPS, notThese, people, together, writeMailing } from '/staff-mailing-write.js';

const ROUTE = '/api/staff/mailings', SHOWN = 5, GOES = 10; // minutes between two looks at an email that is going out
const byId = (id) => document.getElementById(id);
const panel = byId('mailings'), start = byId('mailings-new'), who = byId('mailings-who'), said = byId('mailings-feedback'), list = byId('mailings-list');
const STATES = { going: ['Going out', 'info'], done: ['Sent', 'good'], stopped: ['Stopped', 'muted'] };
const GOT = { waiting: ['Waits', 'info'], sending: ['On its way', 'info'], sent: ['Got it', 'good'], failed: ['Not sent', 'bad'], skipped: ['Took it back', 'muted'] };
let known = null, askedAt = 0, turn = 0, shown = null;

const left = ({ people: all, sent, failed, skipped }) => all - sent - failed - skipped;
const toWords = ({ to }) => listed(to.map((name, index) => (index ? GROUPS[name].toLowerCase() : GROUPS[name])));
const sentTo = (row) => (row.state === 'done' ? people(row.sent) : number(row.sent) + ' of ' + people(row.people));
const stateChip = (row) => (row.state === 'going' && row.note ? chip('Waits', 'warn') : chip(...STATES[row.state]));

// ---------- The list ----------
function line(row) {
  const about = [row.state === 'going' && row.note, sentTo(row), row.unsubscribed && number(row.unsubscribed) + ' unsubscribed', row.failed && number(row.failed) + ' not sent', toWords(row), 'by ' + workName(row.sender)].filter(Boolean).join(' · ');
  const title = el('a', { class: 'dp-title', href: '#mailings', text: row.subject, onclick: (event) => { event.preventDefault(); openMailing(row, title); } });
  return el('li', { class: 'dp-row', 'data-id': row.id }, el('div', { class: 'dp-main' }, el('p', { class: 'dp-line' }, title, el('span', { class: 'dp-marks' }, stateChip(row))), el('p', { class: 'dp-sub', text: about, title: about })), time(row.at));
}
function paint() {
  const all = together(known.groups), agreed = all.can + all.lately, others = notThese(all);
  who.textContent = (agreed ? people(agreed) + ' agreed to tips and offers.' : 'Nobody agreed to tips and offers yet.') + (others ? ' ' + others + '.' : '');
  keepPlace(list, () => list.replaceChildren(...(known.mailings.length ? shortList(known.mailings.map(line), 'mailings', SHOWN)
    : [el('li', { class: 'mg-none', text: known.missing.length ? 'Nothing can go out yet. ' + known.missing.join(' ') : 'Nothing was sent yet. Press New email to write the first one.' })])));
}
async function read(free = () => true) {
  const at = Date.now(), mine = ++turn;
  try {
    const answer = await api(ROUTE);
    if (mine !== turn || !free()) return; // something was done here meanwhile, or somebody is at work in it: then it is read again
    [known, askedAt] = [answer, at];
    say(said, '');
  } catch (error) { if (mine === turn) { askedAt = 0; say(said, error.message, true); } return; }
  paint();
}
// What came back of an act is newer than any answer that is still on its way.
function put(mailing) {
  turn += 1;
  const rows = known.mailings, index = rows.findIndex(({ id }) => id === mailing.id);
  if (index < 0) rows.unshift(mailing); else rows[index] = { ...rows[index], ...mailing };
  paint();
}

// ---------- One of them ----------
function openMailing(row, opener) {
  let one = row;
  const top = el('div', { class: 'mg-one' }), more = el('div', { class: 'mg-more' }, el('p', { class: 'cd-ws-sub', text: 'Loading…' })), wrong = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const does = (words, what, primary = false) => act(words, async ({ currentTarget }) => {
    currentTarget.disabled = true;
    try { await turnTo(what); } catch (error) { currentTarget.disabled = false; say(wrong, error.message, true); }
  }, primary ? { class: 'button primary compact' } : {});
  async function turnTo(what) {
    const { mailing } = await api(ROUTE + '/' + encodeURIComponent(one.id), { method: 'POST', timeout: 90000, data: { act: what } });
    one = { ...one, ...mailing };
    put(mailing);
    if (shown === row.id && top.isConnected) { say(wrong, ''); draw(); top.querySelector('button')?.focus(); load(); }
    workToast(what === 'stop' ? 'Stopped. ' + people(left(one)) + (left(one) === 1 ? ' does' : ' do') + ' not get it.' : 'It goes on.', what === 'stop' && left(one) ? { undo: () => turnTo('go') } : {});
  }
  function draw() {
    top.replaceChildren(...[one.note && el('p', { class: 'mg-missing', text: one.note }),
      el('div', { class: 'portal-actions' }, one.state === 'going' ? does('Stop', 'stop', true) : one.state === 'stopped' && left(one) ? does('Go on', 'go', true) : null, act('Use again', () => { shown = null; writeMailing({ opener: start, facts: known, from: one, sent: come }); }, { disabled: one.body == null })),
      facts([['Status', stateChip(one)], ['Got it', sentTo(one)], left(one) && one.state !== 'done' && [one.state === 'going' ? 'Still to come' : 'Do not get it', people(left(one))], one.unsubscribed && ['Unsubscribed', people(one.unsubscribed)],
        one.skipped && ['Took it back before', people(one.skipped)], one.failed && ['Not sent', people(one.failed)], ['To', toWords(one)], ['Written by', workName(one.sender)], ['Started', time(one.at)], one.overAt && [one.state === 'stopped' ? 'Stopped' : 'Over', time(one.overAt)]])].filter(Boolean));
  }
  const person = ({ email, name, state, at, leftAt }) => el('li', { class: 'mg-person' }, el('span', { title: email }, email, name ? el('small', { text: name }) : null), chip(...(leftAt ? ['Unsubscribed', 'warn'] : state === 'waiting' && one.state === 'stopped' ? ['Does not get it', 'muted'] : GOT[state])), time(leftAt || at) || el('span'));
  async function load() {
    try {
      const { mailing, people: rows, more: further } = await api(ROUTE + '/' + encodeURIComponent(one.id));
      if (shown !== row.id || !more.isConnected) return;
      one = mailing;
      draw();
      more.replaceChildren(el('h3', { text: 'The email' }), longText(mailing.body), el('h3', { text: 'Who' }), rows.length ? el('ul', { class: 'mg-people' }, shortList(rows.map(person), 'mailing:' + one.id, 8)) : el('p', { class: 'cd-ws-sub', text: 'Who got it is deleted ' + known.keep + ' days after everybody had it.' }),
        further ? el('a', { class: 'd-link', href: '#database?kind=offer&q=' + encodeURIComponent(mailing.subject), text: 'See all of them in the Database' }) : '');
    } catch (error) { if (more.isConnected) more.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.message }), act('Try again', load)); }
  }
  openSheet({ kicker: 'Marketing email', title: row.subject, opener, body: [top, wrong, more], closed: () => {
    shown = null;
    if (!opener.isConnected) [...list.querySelectorAll('[data-id]')].find(({ dataset }) => dataset.id === row.id)?.querySelector('a').focus({ preventScroll: true }); // the list was drawn anew meanwhile
  } });
  shown = row.id;
  draw();
  load();
}
const come = (mailing) => { if (mailing) put(mailing); read(); };

export function openMailings() {
  start.disabled = false;
  start.addEventListener('click', () => writeMailing({ opener: start, facts: known, sent: come }));
  byId('refresh-funnel')?.addEventListener('click', () => read());
  onTabOpen(panel, () => { if (isOld(askedAt)) read(); });
  onNews(panel, { key: 'mailings', about: ({ area }) => area === 'mailings', read, off: () => { askedAt = 0; }, askedAt: () => (known?.mailings.some(({ state }) => state === 'going') ? askedAt + (GOES - 1) * 60000 : Date.now()) });
}
