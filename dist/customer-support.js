// Support: messages to our team with their answers, and booking a 1-on-1.
import { api, byId, dateLabel, run, tell } from '/portal-shared.js';
import { chip, el, me, moment, problem, read, use, zone } from '/customer-kit.js';
import { lastDate } from '/customer-job.js';

// ---------- Messages ----------
const list = byId('support-history');
const more = byId('more-support');
const form = byId('support-form');
const said = byId('support-said');
let older = null; // where the next page of older messages starts

// ---------- About ----------
// What a message or a 1-on-1 is about: something general, or one of the roles, the newest first. #support?job=<id> and #book?job=<id> choose
// the role (the links in the sheet of a role), once: what the customer chooses after that stays.
const abouts = ['support-form', 'session-form'].map((id) => byId(id).elements.matchId);
let asked = '';
function wanted() {
  const [name, query] = location.hash.slice(1).split('?');
  return ['support', 'book'].includes(name) ? new URLSearchParams(query).get('job') || '' : '';
}
function choose() {
  const id = wanted();
  if (!id) { asked = ''; return; }
  const [select] = abouts.filter((one) => one.form.id === (location.hash.startsWith('#book') ? 'session-form' : 'support-form'));
  if (asked === location.hash || ![...select.options].some((option) => option.value === id)) return;
  asked = location.hash;
  select.value = id;
  if (select.form === form && !me.fixed) form.elements.message.focus();
}
use('progress', ({ applications }) => {
  const roles = [...applications].sort((a, b) => (lastDate(a) < lastDate(b) ? 1 : -1));
  const text = JSON.stringify(roles.map(({ id, role, company }) => [id, role, company]));
  for (const select of abouts) {
    if (select.dataset.roles === text) continue;
    select.dataset.roles = text;
    const { value } = select;
    select.replaceChildren(el('option', { value: '', text: 'General' }), ...roles.map(({ id, role, company }) => el('option', { value: id, text: role + ' at ' + company })));
    select.value = roles.some(({ id }) => id === value) ? value : '';
    select.parentElement.hidden = !roles.length;
  }
  choose();
});

const bubble = (who, date, text) => el('div', { class: 'cp-msg is-' + (who === 'You' ? 'me' : 'team') }, el('h3', { text: who + ' · ' + dateLabel(date) }), el('p', { text }));

// The answers to one message when there are several: the newest shows, and the earlier ones load when they are asked for.
function earlier(message) {
  const words = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const rows = el('div', { class: 'cp-msgs' });
  const next = el('button', { type: 'button', class: 'button secondary compact', text: 'Load more answers', hidden: true, onclick: () => load() });
  let after = null;
  let asked = false;
  async function load() {
    asked = true;
    next.disabled = true;
    try {
      const page = await api('/api/support/' + encodeURIComponent(message.id) + '/replies' + (after === null ? '' : '?after=' + after));
      rows.append(...page.replies.map(({ reply, createdAt }) => bubble('GradHarbour', createdAt, reply)));
      after = page.next;
      next.hidden = after === null;
      words.hidden = true;
    } catch (error) {
      asked = after !== null;
      tell(words, error.message, true);
    }
    next.disabled = false;
  }
  return el('details', { class: 'cp-earlier', ontoggle: (event) => { if (event.currentTarget.open && !asked) load(); } },
    el('summary', { text: 'All ' + message.replyCount + ' answers' }), rows, words, next);
}

const thread = (message) => el('li', { class: 'cp-msgs' }, bubble('You', message.createdAt, message.message),
  message.reply ? bubble('GradHarbour', message.repliedAt, message.reply) : el('p', { class: 'cp-wait', text: 'With our team. We answer here.' }),
  message.replyCount > 1 ? earlier(message) : null);

// A message that says the same keeps its row, with the answers that are open in it. The older ones that were loaded stay too.
let shown = new Map(); // id: { text, message, row }
function keep(message) {
  const known = shown.get(message.id);
  const text = JSON.stringify(message);
  if (known?.text === text) return known;
  const row = thread(message);
  const answers = known?.row.querySelector('.cp-earlier[open]') && row.querySelector('.cp-earlier');
  if (answers) answers.open = true;
  return { text, message, row };
}

use('support', ({ messages, next }) => {
  const last = messages.at(-1)?.createdAt;
  const before = next ? [...shown].filter(([, { message }]) => message.createdAt < last) : [];
  shown = new Map([...messages.map((message) => [message.id, keep(message)]), ...before]);
  list.replaceChildren(...(messages.length ? [...shown.values()].map(({ row }) => row) : [el('li', { class: 'empty', text: 'No messages yet. Write to us above, and our answer appears here.' })]));
  if (!before.length) older = next;
  more.hidden = older === null;
}, (error) => list.replaceChildren(el('li', {}, problem('support', error))));

more.addEventListener('click', async () => {
  more.disabled = true;
  try {
    const { messages, next } = await api('/api/support?' + new URLSearchParams(older));
    const rows = messages.map((message) => { const one = keep(message); shown.set(message.id, one); return one.row; });
    list.append(...rows);
    older = next;
    more.hidden = next === null;
    if (rows[0]) { rows[0].tabIndex = -1; rows[0].focus(); }
  } catch (error) { tell(said, error.message, true); }
  more.disabled = false;
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  run(form, said, async () => {
    const { answered, refund } = await api('/api/support', { method: 'POST', data: { message: form.elements.message.value, matchId: form.elements.matchId.value || undefined } });
    form.reset();
    // Who answers: an answer from our library shows at once, anything else goes to the team.
    tell(said, answered ? 'Answered below.'
      : refund ? 'Sent to the GradHarbour team. A founder reviews refund requests and replies here within 5 working days.'
        : 'Sent to the GradHarbour team. We reply here within two working days.', false, true);
    await read('support', { fresh: true }).catch(() => {});
  });
});

// ---------- A 1-on-1 ----------
const book = byId('book');
const slots = byId('session-form');
const bookSaid = byId('session-said');
let days = [];
let day = '';
let slot = '';
let loaded = false;

const dayWords = (date, options) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', ...options }).format(new Date(date + 'T12:00:00Z'));
function showSlots() {
  const choice = (pressed, label, press, ...inside) => el('button', { type: 'button', 'aria-pressed': String(pressed), 'aria-label': label, onclick: press }, ...inside);
  const again = (box) => { showSlots(); byId(box).querySelector('[aria-pressed="true"]')?.focus(); };
  byId('session-days').replaceChildren(...days.map(({ date }) => choice(date === day, dayWords(date, { weekday: 'long', day: 'numeric', month: 'long' }), () => { day = date; slot = ''; again('session-days'); },
    el('small', { text: dayWords(date, { weekday: 'short' }) }), el('b', { text: dayWords(date, { day: 'numeric' }) }), el('small', { text: dayWords(date, { month: 'short' }) }))));
  byId('session-times').replaceChildren(...(days.find(({ date }) => date === day)?.slots || []).map(({ time, startsAt }) =>
    choice(startsAt === slot, null, () => { slot = startsAt; again('session-times'); }, time)));
}
async function loadSlots() {
  loaded = true;
  try {
    const offer = await api('/api/sessions/slots');
    days = offer.days.filter((item) => item.slots.length);
    byId('session-facts').textContent = offer.durationMin + ' minutes · ' + offer.hours;
    if (!days.some(({ date }) => date === day)) day = days[0]?.date || '';
    if (!days.length) tell(bookSaid, 'No times are free right now. Send us a message and we will find one.');
    slots.classList.toggle('is-empty', !days.length);
    showSlots();
  } catch (error) {
    loaded = false;
    tell(bookSaid, error.message + ' Close and open this part to try again.', true);
  }
}
// The times are read when somebody opens this part, so the page itself stays fast.
const open = () => { if (book.open && !loaded && !slots.hidden) loadSlots(); };
book.addEventListener('toggle', open);

// One session at a time: while one is booked, it stands in the place of the form.
use('progress', ({ sessions }) => {
  const next = sessions.filter((item) => item.status === 'booked' && Date.parse(item.startsAt) > Date.now()).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  slots.hidden = Boolean(next) || me.fixed;
  byId('book-now').replaceChildren(next ? chip(moment(next.startsAt), 'good') : 'Mock interview, CV or job search questions');
  byId('session-booked').hidden = !next;
  if (next) byId('session-when').textContent = moment(next.startsAt) + ' (' + zone() + ')';
  open();
});
use('details', () => { if (me.fixed) for (const control of form.elements) control.disabled = true; });
addEventListener('hashchange', choose);

slots.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!slot) { tell(bookSaid, 'Choose a day and a time first.', true); return; }
  const chosen = slot;
  let taken = false;
  await run(slots, bookSaid, async () => {
    try {
      const { confirmation } = await api('/api/sessions', { method: 'POST', data: { startsAt: chosen, note: slots.elements.note.value.trim(), matchId: slots.elements.matchId.value || undefined } });
      slots.reset();
      slot = '';
      loaded = false;
      await read('progress', { fresh: true }).catch(() => {});
      // Only the email that the server will really send is promised.
      tell(bookSaid, 'Booked for ' + moment(chosen) + ' (' + zone() + '). ' + (confirmation === 'email' ? 'We will email you a confirmation.' : 'We will email you the call link before the session.'), false, true);
    } catch (error) {
      taken = /taken/.test(error.message);
      throw error;
    }
  });
  if (taken) { slot = ''; await loadSlots(); }
});
