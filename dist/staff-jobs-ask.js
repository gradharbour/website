// Operations > Jobs found > Requests: what the team asks Scrape Studio for (server/scrape-studio.mjs, docs/SCRAPE-STUDIO.md). What is filled
// in here leaves GradHarbour, so the server says first what would leave, word for word, and a person sends it. A request never says for whom
// it is. While one runs, how far it is comes with every sign of life of the page (gh:live, live.js), only as long as somebody looks at it.
import { api } from '/portal-shared.js';
import { LANGUAGES, PLACES, ROLES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { chip, el, say, when } from '/staff-crm-kit.js';
import { inUse, onNews, onScreen, whenFree } from '/staff-desk.js';

export const LEVELS = { intern: 'Internship', graduate: 'Graduate', junior: 'Junior', mid: 'Mid level', senior: 'Senior', lead: 'Lead', head: 'Head or director' };
const WAYS = { remote: 'Remote', hybrid: 'Hybrid', office: 'On site' };
const LOOK = { sources: 'Employers it knows', companies: 'All company job boards', sites: 'Job sites' };
const REPEATS = { '': 'Once', morning: 'Weekdays at 06:30', twice: 'Weekdays at 06:30 and 13:00' };
export const STATE = { waiting: ['Waiting', 'info'], taken: ['Being done', 'info'], done: ['Done', 'good'], failed: ['Not possible', 'bad'], cancelled: ['Cancelled', 'muted'] };
// kind: [the choice, the label of its box or none, the words before what was asked]
const KINDS = { search: ['Search for jobs', '', 'Job search: '], employer: ['Read one employer', 'Careers page or website', 'One employer: '],
  contacts: ['Find HR emails of an employer', 'Employer’s website', 'HR emails: '], project: ['Read every employer again', '', 'Every employer again'],
  people: ['Find people who hire', '', 'People who hire: '] }; // asked for in Start outreach (staff-outreach-start.js)
// What a search says, in the order it is shown: [field, words, how to write its value]
const named = (names) => (list) => list.map((one) => names[one] || one).join(', ');
const plain = (list) => list.join(', ');
const yes = (on) => (on ? 'Yes' : 'No');
const PARTS = [['titles', 'Job titles', plain], ['roles', 'Job titles', plain], ['companies', 'Websites', plain], ['similar', 'Also similar titles', yes], ['places', 'Places', plain], ['levels', 'Level', named(LEVELS)], ['ways', 'Way of working', named(WAYS)],
  ['days', 'Posted', (days) => (days ? 'in the last ' + (days === 1 ? 'day' : days + ' days') : 'any time')], ['languages', 'Languages', plain], ['skills', 'Skills', plain], ['skip', 'Never titles with', plain], ['employers', 'Also these employers', plain],
  ['look', 'Where to look', named(LOOK)], ['most', 'At most', (most, ask) => (most ? most + (ask.titles ? ' jobs' : ' people') : 'all of them')]];
const number = (value) => Number(value || 0).toLocaleString('en-IE');
const splitList = (text) => String(text || '').split(',').map((one) => one.trim()).filter(Boolean);
const choices = (names) => Object.entries(names).map(([value, label]) => ({ value, label }));
const options = (names, chosen = '') => Object.entries(names).map(([value, text]) => el('option', { value, text, selected: value === chosen }));
const action = (text, onclick, primary = false) => el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary'), text, onclick });
// A search in full or in short, as one line.
export const askName = (ask) => {
  const titles = ask.ask?.titles || (ask.kind === 'people' ? ask.ask.roles || ask.ask.companies || [] : [ask.value]), places = ask.ask?.places || [ask.place].filter(Boolean), some = (list) => list.slice(0, 2).join(', ') + (list.length > 2 ? ' and ' + (list.length - 2) + ' more' : '');
  return KINDS[ask.kind][2] + (ask.kind === 'project' ? '' : some(titles)) + (places.length ? ' in ' + some(places) : '');
};
export const factList = (ask) => el('dl', { class: 'jf-facts' }, PARTS.filter(([key]) => ask[key] !== undefined).flatMap(([key, label, words]) => [el('dt', { text: label }), el('dd', { text: words(ask[key], ask) })]));

export function jobRequests({ onDone = () => {} } = {}) {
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
        const { ask: now } = await api('/api/staff/scrapes/' + ask.id, { method: 'DELETE' });
        paint(asks.map((item) => (item.id === now.id ? now : item)));
        say(feedback, 'Cancelled.');
        feedback.focus();
      } catch (error) {
        say(feedback, error.message, true);
        cancel.disabled = false;
      }
    }) : null;
    cancel?.setAttribute('aria-label', cancel.textContent + ': ' + name);
    const far = ask.state === 'taken' && ask.total ? el('div', { class: 'jf-far' }, el('progress', { max: ask.total, value: Math.min(ask.done || 0, ask.total), 'aria-label': 'How far it is' }), el('span', { text: number(ask.done) + ' of ' + number(ask.total) })) : null;
    return el('li', { class: 'jf-request' }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: name }),
      el('span', { class: 'crm-chips' }, chip(label, tone), ask.repeat ? chip(REPEATS[ask.repeat], 'muted', 'Irish time') : null)), far,
    el('p', { class: 'crm-meta', text: [when(ask.askedAt), 'by ' + ask.askedBy, ask.found != null ? number(ask.found) + ' found' : '', ask.message || '', ask.nextAt && !runs(ask) ? 'next ' + when(ask.nextAt) : ''].filter(Boolean).join(' · ') }),
    ask.ask ? el('details', { class: 'jf-asked' }, el('summary', { text: 'What was asked' }), factList(ask.ask)) : null), cancel);
  }
  function paint(next) {
    // Something that ran is over now: what it found is there.
    if (asks.some((ask) => runs(ask) && next.some((one) => one.id === ask.id && one.state === 'done'))) onDone();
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
  }
  async function follow(free = () => true) {
    try {
      const answer = await api('/api/staff/scrapes');
      if (free()) paint(answer.asks);
    } catch { /* the next look says more */ }
  }

  // ---------- Asking ----------
  // Sends one request. The same open request is not made twice: the server gives back the one that is there.
  async function send(data) {
    const { ask } = await api('/api/staff/scrapes', { method: 'POST', data });
    paint([ask, ...asks.filter((item) => item.id !== ask.id)]);
    return ask;
  }
  const kind = el('select', { name: 'kind' }, Object.entries(KINDS).filter(([value]) => value !== 'people').map(([value, [text]]) => el('option', { value, text })));
  const valueName = el('span', { text: KINDS.employer[1] });
  const value = el('input', { name: 'value', maxlength: '200', autocomplete: 'off' });
  const valueLabel = el('label', { class: 'crm-grow' }, valueName, value);
  const many = { many: true, own: true };
  const boxes = {
    titles: pick('Job titles', 'titles', { choices: ROLES, ...many, wide: true, maxlength: '4000' }),
    places: pick('Places', 'places', { choices: PLACES, ...many, wide: true, maxlength: '2000' }),
    levels: pick('Level', 'levels', { choices: choices(LEVELS), many: true }),
    ways: pick('Way of working', 'ways', { choices: choices(WAYS), many: true }),
    look: pick('Where to look', 'look', { choices: choices(LOOK), many: true, value: 'sources, companies' }),
    languages: pick('Only jobs in these languages', 'languages', { choices: LANGUAGES, ...many, maxlength: '800' }),
    skills: pick('Skills a job may name', 'skills', { ...many, choices: [], maxlength: '2000' }),
    skip: pick('Never titles with', 'skip', { ...many, choices: ['Senior', 'Lead', 'Manager', 'Director', 'Intern', 'Contract', 'Part time'], maxlength: '2000' }),
    employers: pick('Also these employers’ websites', 'employers', { ...many, choices: [], maxlength: '3000' }),
  };
  const days = el('select', { name: 'days' }, options({ 0: 'Any time', 1: 'Last day', 3: 'Last 3 days', 7: 'Last 7 days', 14: 'Last 14 days', 30: 'Last 30 days', 90: 'Last 90 days' }, '30'));
  const most = el('select', { name: 'most' }, options({ 50: '50 jobs', 100: '100 jobs', 200: '200 jobs', 500: '500 jobs', 1000: '1,000 jobs' }, '200'));
  const similar = el('input', { type: 'checkbox', name: 'similar' });
  const repeat = el('select', { name: 'repeat' }, options(REPEATS));
  const repeatLabel = el('label', {}, 'Repeat', repeat);
  const daysLabel = el('label', {}, 'Posted', days);
  const more = el('details', { class: 'jf-options' }, el('summary', { text: 'More choices' }), el('div', { class: 'jf-grid' }, boxes.languages, boxes.skills, boxes.skip, boxes.employers, el('label', {}, 'At most', most),
    el('label', { class: 'crm-check' }, similar, el('span', { text: 'Also similar job titles' }))));
  const searchPart = [boxes.titles, boxes.places, boxes.levels, boxes.ways, daysLabel, boxes.look];
  const check = el('button', { type: 'submit', class: 'button primary', text: 'Check what is sent' });
  const form = el('form', { class: 'jf-ask', id: 'jf-ask' }, el('div', { class: 'jf-grid' }, el('label', {}, 'What', kind), valueLabel, searchPart, repeatLabel), more, el('div', { class: 'portal-actions' }, check));
  const leaves = el('section', { class: 'jf-leaves', id: 'jf-leaves', 'aria-label': 'What is sent', tabindex: '-1', hidden: true });

  const shape = () => {
    const search = kind.value === 'search', [, label] = KINDS[kind.value];
    valueName.textContent = label;
    valueLabel.hidden = !label;
    value.required = Boolean(label);
    for (const part of [...searchPart, more]) part.hidden = !search;
    repeatLabel.hidden = !['search', 'project'].includes(kind.value);
    away();
  };
  // Another answer in the form: what was looked at is not what would be sent any more.
  function away() { leaves.hidden = true; check.hidden = false; }
  form.addEventListener('input', away);
  form.addEventListener('change', away);
  kind.addEventListener('change', shape);
  // Only what was filled in is said. An empty box is no wish.
  function wanted() {
    const again = repeatLabel.hidden || !repeat.value ? {} : { repeat: repeat.value };
    if (kind.value !== 'search') return { kind: kind.value, value: valueLabel.hidden ? '' : value.value, ...again };
    const ask = {};
    for (const [key, one] of Object.entries(boxes)) { const said = splitList(one.field.value); if (said.length) ask[key] = said; }
    return { kind: 'search', ask: { ...ask, titles: ask.titles || [], days: Number(days.value), most: Number(most.value), similar: similar.checked }, ...again };
  }
  function show(data, sent) {
    const ask = sent.ask || {};
    const go = action('Ask Scrape Studio', async () => {
      go.disabled = true;
      try {
        const made = await send(data);
        away();
        value.value = '';
        for (const [key, one] of Object.entries(boxes)) one.fill(key === 'look' ? 'sources, companies' : '');
        [repeat.value, days.value, most.value, similar.checked] = ['', '30', '200', false];
        say(feedback, made.state === 'taken' ? 'Scrape Studio is working on this already.' : 'Asked. Scrape Studio takes it along when it next runs.');
      } catch (error) {
        say(feedback, error.message, true);
        go.disabled = false;
      }
      feedback.focus();
    }, true);
    leaves.replaceChildren(...[el('h3', { text: 'This is sent to Scrape Studio' }), sent.ask ? factList(ask) : el('p', { text: askName(sent) }),
      data.repeat ? el('p', { class: 'crm-meta', text: 'Asked again on ' + REPEATS[data.repeat].toLowerCase() + ', Irish time, until somebody stops it. This stays here and is not sent.' }) : null,
      el('p', { class: 'crm-meta', text: 'Nothing about a customer, and nothing about who asked.' }),
      el('details', { class: 'jf-asked' }, el('summary', { text: 'Word for word' }), el('pre', { class: 'jf-exact', tabindex: '0', text: JSON.stringify(sent, null, 1) })),
      el('div', { class: 'portal-actions' }, go, action('Change', () => { away(); (kind.value === 'search' ? boxes.titles.opener : kind).focus(); }))].filter(Boolean));
    leaves.hidden = false;
    check.hidden = true;
    leaves.focus();
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = wanted();
    check.disabled = true;
    try {
      const { leaves: sent } = await api('/api/staff/scrapes', { method: 'POST', data: { ...data, preview: true } });
      say(feedback, '');
      show(data, sent);
    } catch (error) {
      say(feedback, error.message, true);
      feedback.focus();
    } finally {
      check.disabled = false;
    }
  });

  const box = el('div', { id: 'jf-requests', hidden: true }, el('p', { class: 'crm-meta', text: 'Scrape Studio looks for requests when it runs. An empty box means any. Never write a customer’s name or email address here.' }), form, leaves, feedback, list);
  shape();
  onNews(box, { key: 'jobs-asked', about: ({ area, own }) => area === 'jobs' && !own, read: follow, drawn: list });
  window.addEventListener('gh:live', () => { if (onScreen(box) && !box.hidden && asks.some(runs)) whenFree('jobs-asked', () => follow(() => !inUse(list)), list); });
  return {
    box, count, paint, send,
    // Opens the form with a search filled in, from another part of the page.
    begin({ titles = [], places = [] }) {
      kind.value = 'search';
      shape();
      boxes.titles.fill(titles.join(', '));
      boxes.places.fill(places.join(', '));
      boxes.titles.opener.focus();
    },
  };
}
