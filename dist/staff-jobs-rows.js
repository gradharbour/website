// Operations > Jobs found: a job in words and as a row, the same in the search, among the suggestions of a customer and where it is opened.
import { asGroups, asList, canSpeak, tongueName } from '/staff-jobs-search.js';
import { chip, dublinDay, el, realName } from '/staff-crm-kit.js';
import { farOff } from '/portal-shared.js';

export const LEVELS = { intern: 'Internship', graduate: 'Graduate', junior: 'Junior', mid: 'Mid level', senior: 'Senior', lead: 'Lead', head: 'Head or director' };
export const WAYS = { remote: 'Remote', hybrid: 'Hybrid', office: 'On site' };
export const TERMS = { full: 'Full time', part: 'Part time', perm: 'Permanent', contract: 'Contract', intern: 'Internship' };
export const PAGE = 25;
export const number = (value) => Number(value || 0).toLocaleString('en-IE');
export const words = (n, one, many) => number(n) + ' ' + (n === 1 ? one : many);
export const listed = (names, last = ' and ') => (names.length > 1 ? names.slice(0, -1).join(', ') + last + names.at(-1) : names[0] || '');
export const action = (text, onclick, primary = false) => el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary'), text, onclick });
export const outside = (text, href, primary = false) => el('a', { class: 'button ' + (primary ? 'primary' : 'secondary'), href, target: '_blank', rel: 'noopener noreferrer', text });
// After "Add": what was added and what follows. answer: { added, left } of POST /api/staff/job-fits.
export function addedWords({ added, left }, name) {
  const n = added.length, reasons = [...new Set(left.map(({ why }) => why))];
  return (n ? words(n, 'role', 'roles') + ' added for ' + name + '. ApplyJet writes the ' + (n === 1 ? 'CV' : 'CVs') + ' next, then the team decides in the Apply queue.' : 'Nothing was added.') + (left.length ? ' ' + number(left.length) + ' not added: ' + reasons.join(' ') : '');
}
export const firstName = (name) => realName(name).split(/\s+/)[0];
export const listOf = (name) => (firstName(name) ? firstName(name) + '’s list' : 'their list');

// ---------- Days ----------
// "12 Nov", and the year when it is half a year away or more.
export const onDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', ...(farOff(day) ? { year: 'numeric' } : {}), timeZone: 'UTC' });
// "today", "yesterday", "5 days ago", then the date.
export function ago(day) {
  const days = Math.round((Date.parse(dublinDay()) - Date.parse(day)) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 31 ? days + ' days ago' : 'on ' + onDay(day);
}
// Some systems do not say when an advert was posted. Then it is the day it was found here.
export const postedWords = (job) => (job.again ? 'Reposted ' + ago(job.again) + (job.first && job.first < job.again ? ', first posted ' + onDay(job.first) : '') : (job.posted ? 'Posted ' : 'Found ') + ago(job.fresh));

// ---------- Pay and languages ----------
const A = { hour: 'an hour', day: 'a day', week: 'a week', month: 'a month', year: 'a year' }, moneys = new Map();
// "€35,000 to €45,000 a year", or what the employer wrote where no sum could be read from it (kpPayWords, server/studio-keep.mjs).
export function payWords({ low, high, money, per, pay }) {
  if (!money || (low == null && high == null)) return pay || '';
  const sum = (n) => {
    const digits = n % 1 ? 2 : 0, key = money + digits;
    if (!moneys.has(key)) moneys.set(key, new Intl.NumberFormat('en-IE', { style: 'currency', currency: money, minimumFractionDigits: digits, maximumFractionDigits: 2 }));
    return moneys.get(key).format(n);
  };
  return (low == null ? 'up to ' + sum(high) : high == null ? 'from ' + sum(low) : low === high ? sum(low) : sum(low) + ' to ' + sum(high)) + ' ' + A[per];
}
// What a job asks for besides English: "German and French" when it needs both, "German or French" when one is enough. '' when English is enough.
export function tongueWords(needs) {
  const groups = (needs || []).filter((group) => !group.includes('en')).map((group) => listed(group.map(tongueName), ' or '));
  return listed(groups, groups.some((one) => one.includes(' or ')) ? ', and ' : ' and ');
}
export const foreignWords = (job) => (job.written.length && !job.written.includes('en') ? listed(job.written.map(tongueName)) : '');

// ---------- One job ----------
// A job as the server gives it for one customer or for one address (jfView, server/scrape-studio.mjs), in the shape of the list (readJobs, staff-jobs-search.js).
export const asListed = (job) => ({ id: job.id, title: job.title, company: job.company, place: job.place, department: job.department, lands: asList(job.country), way: job.way, terms: asList(job.terms), level: job.level, fresh: job.freshOn, posted: job.postedOn, first: job.firstOn,
  again: job.repostedOn, until: job.validUntil, site: job.companySite, agency: job.agency, pay: job.pay, visa: job.visa, needs: asGroups(job.speaks), plus: asList(job.speaksPlus), written: asList(job.writtenIn), byHand: job.byHand, closed: job.status !== 'open' });
const tag = (text) => el('span', { class: 'jf-tag', text });
// What a person looks at first, in short: plain facts as grey words, and in colour what stands in the way or helps. speaks: the languages of the customer.
export function jobTags(job, { emails = 0, lists = 0, speaks = null } = {}) {
  const needs = tongueWords(job.needs), foreign = foreignWords(job), pay = payWords(job), theirs = Boolean(speaks) && canSpeak(job, new Set(speaks)), tone = theirs ? 'good' : 'warn', also = theirs ? '. They speak it' : '';
  return [job.closed ? chip('Closed', 'muted') : null, WAYS[job.way], ...job.terms.map((one) => TERMS[one]), LEVELS[job.level] === TERMS.intern && job.terms.includes('intern') ? '' : LEVELS[job.level], pay, needs ? chip('Needs ' + needs, tone, 'The advert asks for this besides English' + also) : foreign ? chip('Written in ' + foreign, tone, 'The advert itself is in this language' + also) : null,
    job.visa === 'offers' ? chip('Sponsorship offered', 'good') : job.visa === 'refuses' ? chip('No sponsorship', 'muted') : null, job.agency ? chip('Agency') : null, job.byHand ? chip('By hand only', 'warn', 'LinkedIn, Indeed and Glassdoor: a person applies there, never software') : null,
    emails ? chip(words(emails, 'HR email', 'HR emails'), 'info') : null, lists ? chip('On ' + words(lists, 'list', 'lists'), 'good') : null].filter(Boolean).map((one) => (typeof one === 'string' ? tag(one) : one));
}
// How well it fits a customer, as the server compared them: { score, why } or { against }.
export const fitChip = (mark) => (mark?.against ? chip('Against it: ' + mark.against, 'warn', 'What they look for says otherwise. It can still be added') : mark?.score != null ? chip('Fits ' + mark.score, mark.score >= 85 ? 'good' : 'info', 'How well it fits, of 100. Only the team sees this') : null);

// One row. open(job, link, keyboard): its title was pressed. tick, aside: what stands before and after it. said: chips that come first.
// row.mark({ lists, score, why, … }, said): what the server says about it later. row.open(on): it is the job that stands open.
export function jobRow(job, { open, isNew = false, isOpen = false, emails = 0, speaks = null, tick = null, aside = null, said = [] }) {
  const title = el('a', { class: 'jf-title', href: '#jobs-found?job=' + job.id, text: job.title, onclick: (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return; // it opens in a tab of its own
    event.preventDefault();
    open(job, title, event.detail === 0);
  } });
  const tags = el('p', { class: 'jf-tags' }), why = el('p', { class: 'jf-why', hidden: true });
  const row = el('li', { class: 'jf-job' + (tick ? ' has-tick' : ''), 'data-id': job.id }, tick, el('div', { class: 'jf-main' }, el('h3', {}, title, isNew ? el('span', { class: 'jf-new', text: 'New' }) : null),
    el('p', { class: 'crm-meta', text: [job.company, job.place || (job.way === 'remote' ? '' : 'Place not stated'), postedWords(job)].filter(Boolean).join(' · ') }), tags, why), aside);
  row.mark = (mark, first = said) => {
    tags.replaceChildren(...[...first, fitChip(mark)].filter(Boolean), ...jobTags(job, { emails, speaks, lists: mark?.lists }));
    why.textContent = (mark?.why || []).join(' · ');
    why.hidden = !why.textContent;
  };
  row.open = (on) => {
    row.classList.toggle('is-open', on);
    if (on) title.setAttribute('aria-current', 'true'); else title.removeAttribute('aria-current');
  };
  row.mark(null);
  row.open(isOpen);
  return row;
}

// Rows with a tick, and the bar that does something with all that are ticked. It stays at the lower edge of the screen while the list is longer, as in the
// Apply queue. add and skip get the numbers of the jobs.
export function tickBar(list, { add, skip = null }) {
  const ticked = new Set(), boxes = () => [...list.querySelectorAll('.jf-tick')];
  const every = el('input', { type: 'checkbox', onchange: () => { ticked.clear(); for (const box of boxes()) { box.checked = every.checked; if (every.checked) ticked.add(Number(box.value)); } paint(); } });
  const everyLabel = el('label', { class: 'crm-check' }, every, el('span', { text: 'All shown' }));
  const addMany = action('Add', () => add([...ticked]), true), skipMany = skip ? action('Skip', () => skip([...ticked])) : null;
  const node = el('div', { class: 'jf-bar g-float', hidden: true }, everyLabel, addMany, skipMany);
  let stop = false; // nothing can be added for this customer
  function paint() {
    const n = ticked.size, open = boxes().length;
    node.hidden = !open && !skipMany;
    everyLabel.hidden = !open;
    every.checked = open > 0 && n >= open;
    every.indeterminate = n > 0 && n < open;
    addMany.textContent = n ? 'Add ' + words(n, 'role', 'roles') : 'Add roles';
    addMany.disabled = !n || stop;
    if (skipMany) { skipMany.textContent = n ? 'Skip ' + number(n) : 'Skip'; skipMany.disabled = !n; }
  }
  return { node, ticked, paint, busy() { addMany.disabled = true; if (skipMany) skipMany.disabled = true; }, stop(on) { stop = on; }, hide() { node.hidden = true; },
    tick(job) {
      const box = el('input', { type: 'checkbox', class: 'jf-tick', value: String(job.id), checked: ticked.has(job.id), 'aria-label': 'Choose ' + job.title + ', ' + job.company, onchange: () => { box.checked ? ticked.add(job.id) : ticked.delete(job.id); paint(); } });
      return el('label', { class: 'jf-tick-box' }, box);
    } };
}
