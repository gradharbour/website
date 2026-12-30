// Operations > Jobs found > Requests: what the team asks Scrape Studio for (server/scrape-studio.mjs, docs/SCRAPE-STUDIO.md). It runs inside
// GradHarbour and begins at once. A request never says for whom it is. While one runs, how far it is comes with every sign of life of the page
// (gh:live, live.js), only as long as somebody looks at it.
import { api } from '/portal-shared.js';
import { LANGUAGES, PLACES, ROLES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { chip, el, say, when } from '/staff-crm-kit.js';
import { inUse, onNews, onScreen, whenFree } from '/staff-desk.js';
import { LEVELS, WAYS, action, number } from '/staff-jobs-rows.js';

const WAY = { ...WAYS, remote: 'Remote jobs' }; // as the filter of the search is called
export const REPEATS = { '': 'Once', morning: 'Weekdays at 06:30', twice: 'Weekdays at 06:30 and 13:00' };
export const STATE = { waiting: ['Waiting', 'info'], taken: ['Being done', 'info'], done: ['Done', 'good'], failed: ['Not possible', 'bad'], cancelled: ['Cancelled', 'muted'] };
// kind: [the choice, the label of its box or none, the words before what was asked]
const KINDS = { search: ['Search for jobs', '', 'Job search: '], employer: ['Read one employer', 'Careers page or website', 'One employer: '],
  contacts: ['Find HR emails of an employer', 'Employer’s website', 'HR emails: '],
  project: ['', '', 'Every employer again'],     // asked for in the settings over the form (staff-jobs-keep.js)
  people: ['', '', 'People who hire: '] };          // asked for in Start outreach (staff-outreach-start.js), in the search and under HR emails
// What a search says, in the order it is shown: [field, words, how to write its value]
const named = (names) => (list) => list.map((one) => names[one] || one).join(', ');
const plain = (list) => list.join(', ');
const PARTS = [['titles', 'Job titles', plain], ['roles', 'Job titles', plain], ['companies', 'Websites', plain], ['places', 'Places', plain], ['levels', 'Level', named(LEVELS)], ['ways', 'Way of working', named(WAY)],
  ['days', 'Posted', (days) => (days ? 'in the last ' + (days === 1 ? 'day' : days + ' days') : 'any time')], ['languages', 'Languages', plain], ['skip', 'Never titles with', plain], ['employers', 'Also these employers', plain]];
const splitList = (text) => String(text || '').split(',').map((one) => one.trim()).filter(Boolean);
const choices = (names) => Object.entries(names).map(([value, label]) => ({ value, label }));
const options = (names, chosen = '') => Object.entries(names).map(([value, text]) => el('option', { value, text, selected: value === chosen }));
// A search in full or in short, as one line.
export const askName = (ask) => {
  const titles = ask.ask?.titles || (ask.kind === 'people' ? ask.ask.roles || ask.ask.companies || [] : [ask.value]), places = ask.ask?.places || [ask.place].filter(Boolean), some = (list) => list.slice(0, 2).join(', ') + (list.length > 2 ? ' and ' + (list.length - 2) + ' more' : '');
  return KINDS[ask.kind][2] + (ask.kind === 'project' ? '' : some(titles)) + (places.length ? ' in ' + some(places) : '');
};
const factList = (ask) => el('dl', { class: 'jf-facts' }, PARTS.filter(([key]) => ask[key] !== undefined).flatMap(([key, label, words]) => [el('dt', { text: label }), el('dd', { text: words(ask[key], ask) })]));

// onDone(): a request that ran is over, so there can be something new. onShow(ask): the jobs it found are wanted. onPaint(): the list is another.
export function jobRequests({ onDone = () => {}, onShow = () => {}, onPaint = () => {} } = {}) {
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-ask-feedback', role: 'status', tabindex: '-1', hidden: true });
  const list = el('ul', { class: 'portal-list jf-list' });
  const count = el('span', { class: 'jf-count', hidden: true });
  let asks = [];

  // ---------- What was asked ----------
  const runs = (ask) => ask.state === 'waiting' || ask.state === 'taken';
  function row(ask) {
    const [label, tone] = STATE[ask.state];
    const name = askName(ask);
    const cancel = runs(ask) || ask.repeat ? action(ask.repeat ? 'Stop repeating' : 'Cancel', async () => {
      cancel.disabled = true;
      try {
        await stop(ask);
        say(feedback, 'Cancelled.');
        feedback.focus();
      } catch (error) {
        say(feedback, error.message, true);
        cancel.disabled = false;
      }
    }) : null;
    cancel?.setAttribute('aria-label', cancel.textContent + ': ' + name);
    const open = ask.listed && !runs(ask) ? action('Show ' + (ask.listed === 1 ? '1 job' : number(ask.listed) + ' jobs'), () => onShow(ask)) : null;
    open?.setAttribute('aria-label', open.textContent + ' of ' + name);
    const far = ask.state === 'taken' && ask.total ? el('div', { class: 'jf-far' }, el('progress', { max: ask.total, value: Math.min(ask.done || 0, ask.total), 'aria-label': 'How far it is' }), el('span', { text: number(ask.done) + ' of ' + number(ask.total) })) : null;
    return el('li', { class: 'jf-request' }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: name }),
      el('span', { class: 'crm-chips' }, chip(label, tone), ask.repeat ? chip(REPEATS[ask.repeat], 'muted', 'Irish time') : null)), far,
    el('p', { class: 'crm-meta', text: [when(ask.askedAt), 'by ' + ask.askedBy, ask.found != null ? number(ask.found) + (ask.kind === 'project' ? ' new' : ' found') : '', ask.message || '', ask.nextAt && !runs(ask) ? 'next ' + when(ask.nextAt) : ''].filter(Boolean).join(' · ') }),
    ask.ask ? el('details', { class: 'jf-asked' }, el('summary', { text: 'What was asked' }), factList(ask.ask)) : null), open || cancel ? el('div', { class: 'jf-aside' }, open, cancel) : null);
  }
  // Says whether a request that ran is over now.
  function paint(next) {
    const over = asks.some((ask) => runs(ask) && next.some((one) => one.id === ask.id && !runs(one)));
    asks = next;
    const open = asks.filter(runs).length;
    count.textContent = open ? String(open) : '';
    count.hidden = !open;
    const opened = new Set([...list.querySelectorAll('details')].filter((one) => one.open).map((one) => one.dataset.ask));
    list.replaceChildren(...(asks.length ? asks.map((ask) => {
      const line = row(ask), more = line.querySelector('details');
      if (more) { more.dataset.ask = String(ask.id); more.open = opened.has(String(ask.id)); }
      return line;
    }) : [el('li', { class: 'empty', text: 'Nothing was asked for yet.' })]));
    onPaint();
    return over;
  }
  const take = (next) => { if (paint(next)) onDone(); };
  async function follow(free = () => true) {
    try {
      const answer = await api('/api/staff/scrapes');
      if (free()) take(answer.asks);
    } catch { /* the next look says more */ }
  }

  // ---------- Asking ----------
  // Sends one request. The same open request is not made twice: the server gives back the one that is there.
  async function send(data) {
    const { ask } = await api('/api/staff/scrapes', { method: 'POST', data });
    take([ask, ...asks.filter((item) => item.id !== ask.id)]);
    return ask;
  }
  async function stop(ask) {
    const { ask: now } = await api('/api/staff/scrapes/' + ask.id, { method: 'DELETE' });
    take(asks.map((item) => (item.id === now.id ? now : item)));
  }
  const kind = el('select', { name: 'kind' }, Object.entries(KINDS).filter(([, [text]]) => text).map(([value, [text]]) => el('option', { value, text })));
  const valueName = el('span', { text: KINDS.employer[1] });
  const value = el('input', { name: 'value', maxlength: '200', autocomplete: 'off' });
  const valueLabel = el('label', { class: 'crm-grow' }, valueName, value);
  const many = { many: true, own: true };
  const boxes = {
    titles: pick('Job titles', 'titles', { choices: ROLES, ...many, wide: true, maxlength: '4000' }),
    places: pick('Places', 'places', { choices: PLACES, ...many, wide: true, maxlength: '2000' }),
    levels: pick('Level', 'levels', { choices: choices(LEVELS), many: true }),
    ways: pick('Way of working', 'ways', { choices: choices(WAY), many: true }),
    languages: pick('Only jobs in these languages', 'languages', { choices: LANGUAGES, ...many, maxlength: '800' }),
    skip: pick('Never titles with', 'skip', { ...many, choices: ['Senior', 'Lead', 'Manager', 'Director', 'Intern', 'Contract', 'Part time'], maxlength: '2000' }),
    employers: pick('Also these employers’ websites', 'employers', { ...many, choices: [], maxlength: '3000' }),
  };
  const days = el('select', { name: 'days' }, options({ 0: 'Any time', 1: 'Last day', 3: 'Last 3 days', 7: 'Last 7 days', 14: 'Last 14 days', 30: 'Last 30 days', 90: 'Last 90 days' }, '30'));
  const repeat = el('select', { name: 'repeat' }, options(REPEATS));
  const repeatLabel = el('label', {}, 'Repeat', repeat);
  const daysLabel = el('label', {}, 'Posted', days);
  const more = el('details', { class: 'jf-options' }, el('summary', { text: 'More choices' }), el('div', { class: 'jf-grid' }, boxes.languages, boxes.skip, boxes.employers));
  const searchPart = [boxes.titles, boxes.levels, boxes.places, boxes.ways, daysLabel];
  const go = el('button', { type: 'submit', class: 'button primary', text: 'Ask Scrape Studio' });
  const form = el('form', { class: 'jf-ask', id: 'jf-ask' }, el('div', { class: 'jf-grid' }, el('label', {}, 'What', kind), valueLabel, searchPart, repeatLabel), more, el('div', { class: 'portal-actions' }, go));

  const shape = () => {
    const search = kind.value === 'search', [, label] = KINDS[kind.value];
    valueName.textContent = label;
    valueLabel.hidden = !label;
    value.required = Boolean(label);
    for (const part of [...searchPart, repeatLabel, more]) part.hidden = !search;
  };
  kind.addEventListener('change', shape);
  // Only what was filled in is said. An empty box is no wish.
  function wanted() {
    if (kind.value !== 'search') return { kind: kind.value, value: value.value };
    const ask = {};
    for (const [key, one] of Object.entries(boxes)) { const said = splitList(one.field.value); if (said.length) ask[key] = said; }
    return { kind: 'search', ask: { ...ask, titles: ask.titles || [], days: Number(days.value), most: 1000 }, ...(repeat.value ? { repeat: repeat.value } : {}) };
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    go.disabled = true;
    try {
      const waits = asks.filter(runs).length, made = await send(wanted());
      value.value = '';
      for (const one of Object.values(boxes)) one.fill('');
      [repeat.value, days.value] = ['', '30'];
      say(feedback, made.state === 'taken' ? 'Scrape Studio is working on this already.' : waits ? 'Asked. Its turn comes after the others.' : 'Asked. It begins now.');
    } catch (error) {
      say(feedback, error.message, true);
    }
    go.disabled = false;
    feedback.focus();
  });

  const box = el('div', { id: 'jf-requests', hidden: true }, el('h3', { text: 'Ask Scrape Studio' }), el('p', { class: 'crm-meta', text: 'It begins at once and reads only employers’ own job lists. An empty box means any. Never write a customer’s name or email address here.' }), form, feedback, list);
  shape();
  onNews(box, { key: 'jobs-asked', about: ({ area, own }) => area === 'jobs' && !own, read: follow, drawn: list });
  window.addEventListener('gh:live', () => { if (onScreen(box) && !box.hidden && asks.some(runs)) whenFree('jobs-asked', () => follow(() => !inUse(list)), list); });
  return {
    box, count, paint, send, stop,
    // The request that reads every employer again and again, or nothing.
    repeating: () => asks.find((ask) => ask.kind === 'project' && ask.repeat),
    // Opens the form with a search filled in, { titles, places, ways, levels }, or for one employer, from another part of the page.
    begin({ of = 'search', ...said }) {
      kind.value = of;
      shape();
      if (of !== 'search') { value.focus(); return; }
      for (const [name, one] of Object.entries(boxes)) one.fill((said[name] || []).join(', '));
      boxes.titles.opener.focus();
    },
  };
}
