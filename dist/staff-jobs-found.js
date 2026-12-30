// Operations > Jobs found (server/scrape-studio.mjs, server/job-fits.mjs, docs/SCRAPE-STUDIO.md). Team only. What Scrape Studio brought in:
// open jobs from employers' own sites and the hiring contacts of those employers; what the team asks it for is in staff-jobs-ask.js,
// the employers it reads in staff-jobs-employers.js, and the score of a pasted link in staff-jobs-score.js.
// For one customer it shows the jobs that suit them, with the reasons in short words. The team ticks what goes on their list; from there a job
// is a normal role in the Apply queue. The notes of that role stay empty, because the customer can read them.
// Nothing is asked for before the tab opens, and an employer's contacts only when their job is opened.
import { api, byId } from '/portal-shared.js';
import { PLACES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { LEVELS, askName, jobRequests } from '/staff-jobs-ask.js';
import { employerList } from '/staff-jobs-employers.js';
import { linkScores } from '/staff-jobs-score.js';
import { foldFilters, onNews } from '/staff-desk.js';
import { helpButton } from '/staff-help.js';
import { chip, copy, customerChanged, dayLabel, dublinDay, el, openCustomer, realName, roleAddress, say, when, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';

const PAGE = 25;
const VERIFY_TONE = { printed: 'good', vendor: 'good', pattern: 'warn', unknown: 'muted' };
// The parts of one customer: [the word on the switch, when it is empty]
const FITS = { suggested: ['Suggested', 'No job waits here.'], added: ['Added', 'Nothing was added from here yet.'], skipped: ['Skipped', 'Nothing was skipped.'], all: ['All jobs', ''] };
// Where a role is that was added (the states of the Apply queue).
const ROLE_AT = { 'ready-to-decide': ['Ready to decide', 'info'], 'ready-to-apply': ['Ready to apply', 'info'], 'needs-person': ['Needs a person', 'warn'], 'waiting-customer': ['Waiting for the customer', 'warn'], applied: ['Applied', 'good'], reply: ['Employer replied', 'good'], closed: ['Closed', 'muted'] };
const number = (value) => Number(value || 0).toLocaleString('en-IE');
const words = (n, one, many) => number(n) + ' ' + (n === 1 ? one : many);
const day = (value) => (value ? dayLabel(value) : '');
const action = (text, onclick, primary = false) => el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary'), text, onclick });
const outside = (text, href) => el('a', { class: 'button secondary', href, target: '_blank', rel: 'noopener noreferrer', text });
const newOnes = (n) => (n > 99 ? '99+' : String(n)) + ' suggested';
const firstName = (name) => realName(name).split(/\s+/)[0];
const listOf = (name) => (firstName(name) ? firstName(name) + '’s list' : 'their list');

// "Today", "Yesterday", "5 days ago", then the date.
function age(on) {
  const days = Math.round((Date.parse(dublinDay()) - Date.parse(on)) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 31 ? days + ' days ago' : day(on);
}

function start(session) {
  const root = byId('jf-root');
  if (!root || !session.can.has('ops')) return;
  const status = el('p', { class: 'crm-counts', id: 'jf-status', role: 'status' });
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-feedback', role: 'status', tabindex: '-1', hidden: true });
  let customers = []; // whom new roles may be found for today, each with how many jobs are suggested
  // The employers and places of the jobs that were on screen. Any other can be typed.
  const seen = { company: new Set(), place: new Set() };
  const sorted = (key) => [...seen[key]].sort((a, b) => a.localeCompare(b));

  // One place that asks the server for a list: the newest question wins, an error keeps what is on screen.
  const asker = () => {
    let last = 0;
    return async (path, list, done) => {
      const mine = ++last;
      list.setAttribute('aria-busy', 'true');
      try {
        const answer = await api(path);
        if (mine !== last) return;
        say(feedback, '');
        done(answer);
      } catch (error) {
        if (mine === last) say(feedback, error.message, true);
      } finally {
        if (mine === last) list.removeAttribute('aria-busy');
      }
    };
  };

  let only = null; // the request whose jobs are shown, or null for all
  const asks = jobRequests({ onDone: () => loadJobs(), onShow: (ask) => {
    for (const box of [search, employer, level, place]) box.fill ? box.fill('') : (box.value = '');
    show.value = 'open';
    forWhom.fill('');
    only = ask;
    open('jobs');
    turn('all').then(() => { found.tabIndex = -1; found.focus(); });
  } });

  // ---------- Hiring contacts ----------
  function personRow(person) {
    const who = [person.fullName, person.title].filter(Boolean).join(', ') || person.kindLabel;
    const button = action('Copy', async () => {
      const done = await copy(person.email);
      button.textContent = done ? 'Copied' : 'Select it by hand';
    });
    button.setAttribute('aria-label', 'Copy the email address of ' + who);
    return el('li', { class: 'jf-person' }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: who }),
      el('span', { class: 'crm-chips' }, chip(person.kindLabel), chip(person.verificationLabel, VERIFY_TONE[person.verification], 'How sure we are of this address'))),
    el('p', { class: 'crm-meta', text: person.company + ' · ' + person.email })), button);
  }
  const people = el('ul', { class: 'portal-list jf-list' });
  const peopleFound = el('p', { class: 'crm-counts', role: 'status' });
  const peopleMore = action('Show more', () => loadPeople(true));
  const peopleSearch = el('input', { type: 'search', name: 'q', maxlength: '100', autocomplete: 'off' });
  const peopleForm = el('form', { class: 'crm-toolbar', id: 'jf-people-search', role: 'search', 'aria-label': 'Find a hiring contact' },
    el('label', { class: 'crm-grow' }, 'Search', peopleSearch), el('button', { type: 'submit', class: 'button secondary', text: 'Search' }));
  const askPeople = asker();
  let peopleShown = 0;
  function loadPeople(more = false) {
    const params = new URLSearchParams();
    if (peopleSearch.value.trim()) params.set('q', peopleSearch.value.trim());
    if (more) params.set('offset', String(peopleShown));
    return askPeople('/api/staff/jobs-found/contacts' + (params.size ? '?' + params : ''), people, ({ contacts, total }) => {
      if (!more) { people.replaceChildren(); peopleShown = 0; }
      people.append(...contacts.map(personRow));
      peopleShown += contacts.length;
      if (!total) people.replaceChildren(el('li', { class: 'empty', text: peopleSearch.value.trim() ? 'No hiring contact matches this search.' : 'No hiring contacts yet.' }));
      peopleFound.textContent = total ? words(total, 'hiring contact', 'hiring contacts') + '. Write to them by hand only, about a role we sent: Hiring contacts has a draft for each.' : '';
      showMore(peopleMore, total - peopleShown);
    });
  }
  peopleForm.addEventListener('submit', (event) => { event.preventDefault(); loadPeople(); });

  // ---------- Jobs ----------
  const jobs = el('ul', { class: 'portal-list jf-list' });
  const found = el('div', { class: 'jf-found', id: 'jf-found', role: 'status' });
  const more = action('Show more', () => (who() && part !== 'all' ? loadFits(true) : loadJobs(true)));
  const search = el('input', { type: 'search', name: 'q', maxlength: '100', autocomplete: 'off' });
  const place = pick('Place', 'place', { choices: () => [...new Set([...PLACES, ...sorted('place')])], own: true, empty: 'Any place', maxlength: '80' });
  const employer = pick('Employer', 'employer', { choices: () => sorted('company'), own: true, empty: 'Any employer', maxlength: '100' });
  const level = el('select', { name: 'level' }, el('option', { value: '', text: 'Any level' }), Object.entries(LEVELS).map(([value, text]) => el('option', { value, text })));
  const forWhom = pick('Jobs for', 'customer', { choices: () => customers.map((customer) => ({ value: customer.id, label: customer.name, more: customer.suggested ? newOnes(customer.suggested) : '' })), empty: 'Everybody' });
  const show = el('select', { name: 'status' }, el('option', { value: 'open', text: 'Open jobs' }), el('option', { value: 'closed', text: 'Closed jobs' }), el('option', { value: 'dropped', text: 'Taken out' }));
  const jobForm = el('form', { class: 'crm-toolbar', id: 'jf-search', role: 'search', 'aria-label': 'Find a job' }, el('label', { class: 'crm-grow' }, 'Search', search),
    employer, place, el('label', {}, 'Level', level), el('label', {}, 'Show', show), el('button', { type: 'submit', class: 'button secondary', text: 'Search' }));
  const countFilters = foldFilters(jobForm, () => [employer.field.value, place.field.value, level.value, show.value !== 'open'].filter(Boolean).length);
  const askJobs = asker();
  let jobsShown = 0;

  function showMore(button, left) {
    button.hidden = left <= 0;
    button.textContent = 'Show ' + Math.min(PAGE, Math.max(left, 0)) + ' more';
  }
  // The choice of customer stays when the list of customers comes again.
  function paintCustomers(list) {
    customers = list;
    forWhom.fill(customers.some((customer) => customer.id === forWhom.field.value) ? forWhom.field.value : '');
  }

  // Changes the jobs of one customer: add, skip, back, undo or reopen (server/job-fits.mjs).
  async function change(customer, data) {
    const answer = await api('/api/staff/job-fits', { method: 'POST', data: { customer: customer.id, ...data } });
    customerChanged(customer.id);
    return answer;
  }
  // Puts one job on a customer's list, from the list of all jobs. It waits for the team's decision like every other role.
  async function add(job, customer, button, line) {
    button.disabled = true;
    say(line, '');
    try {
      const { added, left } = await change(customer, { action: 'add', jobs: [job.id] });
      if (!added.length) throw new Error(left[0]?.why || 'It was not added.');
      button.replaceWith(chip('On ' + listOf(customer.name), added[0].note ? 'warn' : 'good'));
      say(line, added[0].note ? 'Added. ' + added[0].note.replace('Added by hand. ', '') : 'Added. The team decides in the Apply queue.');
    } catch (error) {
      say(line, error.message, true);
      button.disabled = false;
    }
    line.focus();
  }

  // What is under a job: the facts in one line, the advert, a customer to give it to, and the employer's contacts.
  function openJob(job, box, line, chosen) {
    const facts = [job.department, job.type, job.pay, job.validUntil ? 'closes ' + day(job.validUntil) : '', job.checkedAt ? 'seen open ' + when(job.checkedAt) : '',
      job.foundOn ? 'found on ' + job.foundOn : ''].filter(Boolean).join(' · ');
    const said = Object.entries(job.more || {}); // what we do not know yet
    const actions = el('div', { class: 'portal-actions crm-inline' }, outside('Open advert', job.url));
    if (!chosen && job.status === 'open' && customers.length) {
      const who = pick('Customer', 'for', { choices: customers.map((customer) => ({ value: customer.id, label: customer.name })), empty: 'Choose' });
      const give = action('Add', () => {
        const customer = customers.find((item) => item.id === who.field.value);
        if (!customer) { say(line, 'Choose the customer first.', true); who.opener.focus(); return; }
        add(job, customer, give, line);
      });
      who.field.addEventListener('change', () => say(line, ''));
      actions.append(who, give);
    }
    const contacts = el('div', { class: 'jf-contacts' });
    // Whose list it is on, each a link to the role there.
    const lists = job.onLists && !chosen ? el('p', { class: 'crm-meta', text: 'Loading whose list it is on…' }) : null;
    if (lists) api('/api/staff/jobs-found?job=' + job.id).then(({ on }) => lists.replaceChildren('On the list of ', ...on.flatMap((one, index) => [index ? ', ' : '', el('a', { class: 'd-link', href: roleAddress(one.customer, one.role), text: one.name })])),
      (error) => { lists.textContent = 'Whose list it is on did not load. ' + error.message; });
    box.replaceChildren(...[facts ? el('p', { class: 'crm-meta', text: facts }) : null, said.length ? el('p', { class: 'crm-meta', text: 'Also said: ' + said.map(([name, value]) => name.replace(/_/g, ' ') + ' ' + value).join(' · ') }) : null,
      job.closedReason ? el('p', { class: 'crm-meta', text: job.closedReason }) : null, lists, actions, contacts].filter(Boolean));
    if (!job.companySite) return;
    if (!job.contacts) {
      const ask = action('Ask for HR emails', async () => {
        ask.disabled = true;
        try {
          await asks.send({ kind: 'contacts', value: job.companySite });
          say(line, 'Asked. The addresses come here when it is done.');
        } catch (error) {
          say(line, error.message, true);
          ask.disabled = false;
        }
        line.focus();
      });
      actions.append(ask);
      return;
    }
    contacts.append(el('p', { class: 'crm-meta', text: 'Loading the hiring contacts…' }));
    api('/api/staff/jobs-found/contacts?site=' + encodeURIComponent(job.companySite)).then(({ contacts: list, total }) => {
      contacts.replaceChildren(el('ul', { class: 'portal-list jf-list' }, list.map(personRow)),
        ...(total > list.length ? [el('p', { class: 'crm-meta', text: number(total - list.length) + ' more under HR emails.' })] : []));
    }, (error) => contacts.replaceChildren(el('p', { class: 'crm-meta', text: 'The hiring contacts did not load. ' + error.message })));
  }

  // fit: the job was compared with the customer, so its score and the reasons are known. aside: what stands beside it.
  function jobRow(job, customer, { fit = false, aside = null, tick = null } = {}) {
    const line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
    const box = el('div', { class: 'jf-more' });
    const details = el('details', {}, el('summary', {}, el('span', { class: 'crm-msg-head' }, el('h3', { text: job.title }), el('span', { class: 'crm-chips' },
      fit ? chip(String(job.score), job.score >= 85 ? 'good' : 'info', 'How well it fits, of 100. Only the team sees this') : null, job.blocked ? chip(job.blocked, 'warn') : null, job.against ? chip('Against it: ' + job.against, 'warn', 'What they look for says otherwise. It can still be added') : null,
      job.byHand ? chip('By hand only', 'warn', 'LinkedIn, Indeed and Glassdoor: a person applies there, never software') : null,
      job.agency ? chip('Agency') : null, job.contacts ? chip(words(job.contacts, 'HR email', 'HR emails'), 'info') : null,
      !fit && job.onLists ? chip('On ' + words(job.onLists, 'list', 'lists'), 'good') : null)),
    el('span', { class: 'crm-meta', text: [job.company, job.place || (job.mode === 'remote' ? '' : 'Place not stated'), job.mode && job.mode !== 'onsite' ? job.mode : '',
      job.status === 'open' ? age(job.freshOn) : 'closed ' + age((job.closedAt || job.updatedAt).slice(0, 10))].filter(Boolean).join(' · ') }),
    fit ? el('span', { class: 'jf-why', text: job.why.join(' · ') }) : null), box);
    let filled = false;
    details.addEventListener('toggle', () => {
      if (!details.open || filled) return;
      filled = true;
      openJob(job, box, line, customer);
    });
    if (fit) return el('li', { class: 'jf-job is-fit' }, tick, el('div', { class: 'jf-main' }, details, line), aside);
    const button = customer && job.status === 'open' ? action('Add to ' + listOf(customer.name), () => add(job, customer, button, line)) : null;
    return el('li', { class: 'jf-job' }, el('div', { class: 'jf-main' }, details, line), button);
  }

  // The words over the list: how many, for whom, and what to do when nothing fits.
  function paintFound(total, customer) {
    const lines = [];
    if (only) {
      found.replaceChildren(el('p', { text: words(total, 'open job', 'open jobs') + ' from “' + askName(only) + '”, ' + when(only.doneAt || only.askedAt) + '.' }), el('div', { class: 'portal-actions' }, action('Show all jobs', () => { only = null; loadJobs(); })));
      return;
    }
    const kindOf = show.value === 'open' ? ['job', 'jobs'] : show.value === 'closed' ? ['closed job', 'closed jobs'] : ['job taken out', 'jobs taken out'];
    if (customer && !customer.roles.length) {
      lines.push(el('p', { text: customer.name + ' has no target role yet, so nothing can be compared. Add one in their details first.' }));
    } else {
      lines.push(el('p', { text: words(total, ...kindOf) + (customer ? ' for ' + customer.name + ', who looks for ' + customer.roles.join(', ') + '. Jobs on their list already are left out.' : '') }));
    }
    const actions = el('div', { class: 'portal-actions' });
    if (customer?.place && total && place.field.value.trim().toLowerCase() !== customer.place.toLowerCase()) {
      actions.append(action('Only ' + customer.place + ' and remote', () => { place.fill(customer.place); loadJobs(); }));
    }
    // Nothing here: ask for it. Only a title and a place, filled in for a person to look at.
    const wanted = search.value.trim() || (customer?.roles[0] || '').replace(/\s*\(.*?\)/g, '');
    if (!total && show.value === 'open' && wanted) {
      actions.append(action('Ask Scrape Studio', () => { open('requests'); asks.begin({ titles: customer && !search.value.trim() ? customer.roles.map((role) => role.replace(/\s*\(.*?\)/g, '')) : [wanted], places: customer ? [] : [place.field.value.trim()].filter(Boolean) }); }));
    }
    found.replaceChildren(...lines, ...(actions.childElementCount ? [actions] : []));
  }

  function paintStatus({ counts, studio }) {
    const parts = [studio.at ? 'Last read ' + when(studio.at) : 'No employer was read yet', number(counts.open) + ' open',
      counts.newToday ? number(counts.newToday) + ' new today' : '', counts.closedWeek ? number(counts.closedWeek) + ' closed this week' : '', studio.employers ? words(studio.employers, 'employer', 'employers') : ''];
    status.replaceChildren(parts.filter(Boolean).join(' · '));
    // For owners: what Scrape Studio sends that we do not know yet (docs/NEW-VERSIONS.md). The jobs are here all the same.
    if (studio.news?.length) status.append(el('span', { class: 'jf-news', text: 'New from Scrape Studio: ' + studio.news.slice(0, 6).join(', ') + (studio.news.length > 6 ? ' and ' + number(studio.news.length - 6) + ' more' : '') + '. The jobs are kept, nothing is lost.' }));
    if (studio.contract > studio.ours) status.append(' ', chip('Scrape Studio is newer', 'info', 'It speaks version ' + studio.contract + ' of the contract, we know version ' + studio.ours + '. What we know still works.'));
  }

  function loadJobs(next = false) {
    countFilters();
    const params = new URLSearchParams();
    const asked = { q: search.value.trim(), employer: employer.field.value.trim(), level: level.value, place: place.field.value.trim(), customer: forWhom.field.value };
    for (const [name, text] of Object.entries(asked)) if (text) params.set(name, text);
    if (show.value !== 'open') params.set('status', show.value);
    if (only) params.set('ask', String(only.id));
    if (next) params.set('offset', String(jobsShown));
    return askJobs('/api/staff/jobs-found' + (params.size ? '?' + params : ''), jobs, (answer) => {
      if (answer.customers) paintCustomers(answer.customers);
      paintStatus(answer);
      asks.paint(answer.asks);
      if (answer.closed) paintClosed(answer.closed);
      if (!next) { jobs.replaceChildren(); jobsShown = 0; }
      for (const job of answer.jobs) for (const key of ['company', 'place']) if (job[key]) seen[key].add(job[key]);
      jobs.append(...answer.jobs.map((job) => jobRow(job, answer.customer)));
      jobsShown += answer.jobs.length;
      paintFound(answer.total, answer.customer);
      if (!answer.total) jobs.replaceChildren(el('li', { class: 'empty', text: params.size ? 'No job matches this.' : 'No jobs yet. Ask for “Read every employer again” under Requests.' }));
      showMore(more, answer.total - jobsShown);
    });
  }
  // A filter is about all jobs, not about those of one request.
  jobForm.addEventListener('submit', (event) => { event.preventDefault(); only = null; loadJobs(); });
  for (const select of [level, show, employer.field, place.field]) select.addEventListener('change', () => { only = null; loadJobs(); });

  // ---------- The jobs of one customer: suggested, added and skipped ----------
  let part = 'all';         // what is shown of the customer
  let looked = null;        // the last answer about them
  let fitsShown = 0;
  let ticked = new Set();
  const who = () => customers.find((customer) => customer.id === forWhom.field.value) || null;
  const seg = el('div', { class: 'cd-seg', id: 'jf-fits', role: 'group', 'aria-label': 'Which jobs of this customer', hidden: true }, Object.entries(FITS).map(([name, [label]]) =>
    el('button', { type: 'button', 'data-part': name, 'aria-pressed': 'false', onclick: () => turn(name) }, label, el('span', { class: 'jf-count', hidden: true }))));
  const every = el('input', { type: 'checkbox' });
  const everyLabel = el('label', { class: 'crm-check' }, every, el('span', { text: 'All shown' }));
  const addMany = action('Add', () => many('add'), true);
  const skipMany = action('Skip', () => many('skip'));
  // It stays at the lower edge of the screen while the list is longer, as in the Apply queue.
  const bar = el('div', { class: 'jf-bar g-float', hidden: true }, everyLabel, addMany, skipMany);
  const lastAdded = el('p', { class: 'jf-last', hidden: true });

  function paintBar() {
    const n = ticked.size, open = [...jobs.querySelectorAll('.jf-tick')].length;
    bar.hidden = part !== 'suggested' || !looked?.jobs.length;
    everyLabel.hidden = !open;
    every.checked = open > 0 && n >= open;
    every.indeterminate = n > 0 && n < open;
    addMany.textContent = n ? 'Add ' + words(n, 'role', 'roles') : 'Add roles';
    skipMany.textContent = n ? 'Skip ' + number(n) : 'Skip';
    addMany.disabled = !n || Boolean(looked?.customer.why);
    skipMany.disabled = !n;
  }
  every.addEventListener('change', () => {
    const boxes = [...jobs.querySelectorAll('.jf-tick')];
    ticked = new Set(every.checked ? boxes.map((box) => Number(box.value)) : []);
    for (const box of boxes) box.checked = every.checked;
    paintBar();
  });

  // One row: a tick for a suggested one, the way back for the others.
  function fitRow(job) {
    const { customer } = looked;
    if (part === 'suggested') {
      const tick = el('input', { type: 'checkbox', class: 'jf-tick', value: String(job.id), checked: ticked.has(job.id), 'aria-label': 'Choose ' + job.title + ', ' + job.company });
      tick.addEventListener('change', () => { tick.checked ? ticked.add(job.id) : ticked.delete(job.id); paintBar(); });
      return jobRow(job, customer, { fit: true, tick: el('label', { class: 'jf-tick-box' }, tick) });
    }
    if (part === 'skipped') return jobRow(job, customer, { fit: true, aside: job.status === 'open' && !customer.why ? action('Suggest again', (event) => one(event.target, { action: 'back', jobs: [job.id] }, job.title + ' is suggested again.')) : null });
    const [label, tone] = job.roleClosedAt ? ROLE_AT.closed : ROLE_AT[job.queue] || ['On the list', 'muted'];
    const open = job.match && !job.roleClosedAt ? el('button', { type: 'button', class: 'button secondary', text: 'Open role', onclick: () => {
      location.hash = '#apply-queue';
      dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { match: job.match } }));
    } }) : null;
    const off = job.match && !job.roleClosedAt && job.queue === 'ready-to-decide' ? action('Take off', (event) => one(event.target, { action: 'undo', jobs: [job.id] })) : null;
    const back = job.back && !customer.why ? action('Put back', (event) => one(event.target, { action: 'reopen', match: job.match }, job.title + ' is on the list again. It waits in the Apply queue for a decision.')) : null;
    return jobRow(job, customer, { fit: true, aside: el('div', { class: 'jf-aside' }, chip(label, tone), open, off, back) });
  }
  const undone = ({ done, stay }) => (done ? number(done) + ' taken off.' : 'Nothing was taken off.') + (stay ? ' ' + (stay === 1 ? '1 stays' : number(stay) + ' stay') + ' because the team has worked on ' + (stay === 1 ? 'it.' : 'them.') : '');
  // One press for one job or one batch. The list is read again, and the message has the keyboard.
  async function one(button, data, text = '') {
    const customer = looked?.customer;
    if (!customer) return;
    button.disabled = true;
    try {
      const answer = await change(customer, data);
      await loadFits();
      say(feedback, data.action === 'undo' ? undone(answer) : text);
    } catch (error) {
      say(feedback, error.message, true);
      button.disabled = false;
    }
    feedback.focus();
  }
  // What was ticked, all together.
  async function many(kind) {
    const customer = looked?.customer, chosen = [...ticked];
    if (!customer || !chosen.length) return;
    addMany.disabled = skipMany.disabled = true;
    try {
      const answer = await change(customer, { action: kind, jobs: chosen });
      ticked.clear();
      await loadFits();
      if (kind === 'skip') say(feedback, words(answer.done, 'job', 'jobs') + ' skipped. They do not come back by themselves.');
      else {
        const reasons = [...new Set(answer.left.map(({ why }) => why))];
        say(feedback, (answer.added.length ? words(answer.added.length, 'role', 'roles') + ' added for ' + customer.name + '. They wait in the Apply queue for a decision.' : 'Nothing was added.')
          + (answer.left.length ? ' ' + number(answer.left.length) + ' not added: ' + reasons.join(' ') : ''), !answer.added.length);
      }
    } catch (error) {
      say(feedback, error.message, true);
      paintBar();
    }
    feedback.focus();
  }

  // "“Manager” is" or "“Manager” and “Engineer” are".
  const wideRoles = (names) => names.map((name) => '“' + name + '”').join(' and ') + (names.length === 1 ? ' is' : ' are');
  // The words over the list of one customer.
  function paintFits() {
    const { customer, counts, last } = looked;
    for (const button of seg.children) {
      const n = counts[button.dataset.part];
      button.setAttribute('aria-pressed', String(button.dataset.part === part));
      button.querySelector('.jf-count').textContent = n ? number(n) : '';
      button.querySelector('.jf-count').hidden = !n;
    }
    const lines = [];
    if (customer.why) lines.push(el('p', {}, chip(customer.why, 'warn'), ' Nothing can be added for them.'));
    else if (!customer.roles.length && !customer.tooWide.length) lines.push(el('p', { text: 'They have no target role yet, so nothing can be compared.' }));
    else if (!customer.roles.length) lines.push(el('p', { text: wideRoles(customer.tooWide) + ' too general to compare jobs with. Ask them which kind, and change it in their details.' }));
    else {
      lines.push(el('p', { text: 'Looks for ' + customer.roles.join(', ') + (customer.places.length ? ' in ' + customer.places.join(', ') : '') + '.' }));
      if (customer.tooWide.length) lines.push(el('p', { text: wideRoles(customer.tooWide) + ' too general to compare and left out.' }));
      if (customer.permissionEnded) lines.push(el('p', {}, chip('Permission to work ended ' + day(customer.permissionEnded), 'warn'), ' Nothing new is suggested until their details have a new date.'));
      else if (customer.mode === 'off') lines.push(el('p', { text: 'Jobs found is off for them in Control, so nothing new is suggested.' }));
      else if (customer.mode === 'add') lines.push(el('p', { text: 'The best ones are added by themselves: that is on for them in Control.' }));
      else if (!customer.lookedAt) lines.push(el('p', { text: 'The first suggestions come with one of the next checks, every 5 minutes.' }));
    }
    const actions = el('div', { class: 'portal-actions' }, customer.why ? null : customer.roles.length ? (!counts.suggested && part === 'suggested' ? action('Ask Scrape Studio', () => { open('requests'); asks.begin({ titles: customer.roles }); }) : null)
      : action('Open their details', () => openCustomer({ id: customer.id, tab: 'details' })));
    // One press to whoever has suggestions next, in the order of the list, so nobody has to remember who was done.
    const here = customers.findIndex((one) => one.id === customer.id), next = part === 'suggested' ? [...customers.slice(here + 1), ...customers.slice(0, Math.max(here, 0))].find((one) => one.suggested) : null;
    if (next) actions.append(action('Next: ' + next.name + ', ' + newOnes(next.suggested), () => { forWhom.fill(next.id); turn('suggested').then(() => forWhom.opener.focus()); }));
    found.replaceChildren(...lines, ...(actions.childElementCount ? [actions] : []));
    lastAdded.hidden = !last?.free || part === 'all';
    if (last) lastAdded.replaceChildren(el('span', { text: number(last.n) + ' added for ' + customer.name + (last.who === 'system' ? ' by itself' : '') + ', ' + when(last.at) }), action('Undo', (event) => one(event.target, { action: 'undo', batch: last.batch })));
  }
  // next: the page after what is shown. Without it as many as are shown are read again (the server gives 200 at most), and what was ticked and is
  // still there stays ticked.
  function loadFits(next = false, quiet = null) {
    const path = '/api/staff/job-fits?customer=' + encodeURIComponent(forWhom.field.value) + (part === 'suggested' || part === 'all' ? '' : '&state=' + part) + (next ? '&offset=' + fitsShown : fitsShown > PAGE && part !== 'all' ? '&show=' + Math.min(200, fitsShown) : '');
    return askJobs(path, jobs, (answer) => {
      if (quiet && !quiet()) return;
      if (next) looked = { ...answer, jobs: [...looked.jobs, ...answer.jobs] };
      else looked = answer;
      const known = who();
      if (known) known.suggested = answer.counts.suggested;
      paintFits();
      if (part === 'all') return;
      if (!next) { jobs.replaceChildren(); fitsShown = 0; ticked = new Set(answer.jobs.map((job) => job.id).filter((id) => ticked.has(id))); }
      jobs.append(...answer.jobs.map(fitRow));
      fitsShown += answer.jobs.length;
      if (!fitsShown) jobs.replaceChildren(el('li', { class: 'empty', text: FITS[part][1] }));
      showMore(more, answer.counts[part] - fitsShown);
      paintBar();
    });
  }
  // Another customer, or another part of the same one. The filters belong to the list of all jobs.
  function turn(name) {
    part = name;
    ticked.clear();
    fitsShown = 0;
    const customer = who();
    seg.hidden = !customer;
    jobForm.hidden = Boolean(customer) && part !== 'all';
    bar.hidden = lastAdded.hidden = true;
    say(feedback, '');
    for (const button of seg.children) button.setAttribute('aria-pressed', String(button.dataset.part === part));
    if (!customer || part === 'all') return loadJobs();
    return loadFits();
  }
  forWhom.field.addEventListener('change', () => { looked = only = null; for (const button of seg.children) button.querySelector('.jf-count').hidden = true; turn(forWhom.field.value ? 'suggested' : 'all'); });

  // ---------- Roles that closed with their advert ----------
  const closedList = el('ul', { class: 'portal-list jf-list' });
  const closedCount = el('span', { class: 'jf-count' });
  const closedBox = el('details', { class: 'cd-fold jf-closed', hidden: true }, el('summary', {}, el('h3', { text: 'Closed with their advert' }), closedCount), closedList);
  function paintClosed(list) {
    closedBox.hidden = !list.length;
    closedCount.textContent = String(list.length);
    closedList.replaceChildren(...list.map((role) => {
      const line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
      const back = action('Put back', async () => {
        back.disabled = true;
        try {
          await change({ id: role.customer }, { action: 'reopen', match: role.match });
          back.replaceWith(chip('Back on the list', 'good'));
          say(line, 'It waits in the Apply queue for a decision.');
        } catch (error) {
          say(line, error.message, true);
          back.disabled = false;
        }
        line.focus();
      });
      back.setAttribute('aria-label', 'Put back: ' + role.role + ', ' + role.company);
      return el('li', {}, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: role.role + ', ' + role.company })), el('p', { class: 'crm-meta', text: role.name + ' · closed ' + when(role.at) + '. It can be put back for 24 hours.' }), line), back);
    }));
  }

  // ---------- The five parts ----------
  const readers = employerList({ onAdd: () => { open('requests'); asks.begin({ employer: true }); }, onJobs: (name) => {
    only = null;
    forWhom.fill('');
    employer.fill(name);
    open('jobs');
    turn('all');
  } });
  const links = linkScores({ customers: () => customers.map((customer) => ({ value: customer.id, label: customer.name })) });
  let peopleAsked = false, linksAsked = false, readersAsked = false;
  const parts = {
    jobs: ['Jobs', el('div', { id: 'jf-jobs' }, el('div', { class: 'crm-toolbar jf-who' }, forWhom, seg), jobForm, found, lastAdded, jobs, more, bar, closedBox)],
    people: ['HR emails', el('div', { id: 'jf-people', hidden: true }, peopleForm, peopleFound, people, peopleMore)],
    requests: [['Requests', asks.count], asks.box],
    employers: ['Employers', readers.box],
    links: [['Score', el('span', { class: 'jf-long', text: ' a link' })], links.box],
  };
  function open(name) {
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.id === 'jf-tab-' + name));
    for (const [other, [, box]] of Object.entries(parts)) box.hidden = other !== name;
    if (name === 'people' && !peopleAsked) { peopleAsked = true; loadPeople(); }
    if (name === 'employers' && !readersAsked) { readersAsked = true; readers.read(); }
    if (name === 'links' && !linksAsked) { linksAsked = true; if (forWhom.field.value) links.choose(forWhom.field.value); links.read(); }
  }
  const tabs = el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'What to look at' });
  for (const [name, [label, box]] of Object.entries(parts)) {
    tabs.append(el('button', { type: 'button', id: 'jf-tab-' + name, 'aria-pressed': String(name === 'jobs'), onclick: () => open(name) }, label));
    box.className = 'jf-part';
  }
  more.hidden = peopleMore.hidden = true;
  const refresh = action('Refresh', () => (!links.box.hidden ? links.read() : !readers.box.hidden ? readers.read() : parts.people[1].hidden ? (who() && part !== 'all' ? loadFits() : loadJobs()) : loadPeople()));
  refresh.classList.add('lk-refresh');
  root.replaceChildren(el('h2', { text: 'Jobs found' }, helpButton('jobs-found')), status, refresh, tabs, feedback, ...Object.values(parts).map(([, box]) => box));
  // What a colleague, the check or Scrape Studio changed: the part that is on screen is read again, when nobody is at work in it.
  onNews(root, { key: 'jobs-found', drawn: jobs, read: (free) => (parts.jobs[1].hidden || !who() || part === 'all' || jobs.querySelector('details[open]') ? null : loadFits(false, free)),
    about: ({ area, customer, subject, own }) => !own && ['jobs', 'queue'].includes(area) && (subject === 'jobs-found' || customer === forWhom.field.value) });
  let first = null;
  // The job of an address (#jobs-found?job=), over the list and opened, in whatever state it is.
  const linked = el('div', { id: 'jf-linked', class: 'jf-part', hidden: true });
  jobForm.before(linked);
  let linkedId = '';
  async function showLinked() {
    const id = location.hash.startsWith('#jobs-found?') ? new URLSearchParams(location.hash.split('?')[1]).get('job') || '' : '';
    if (id === linkedId) return;
    linkedId = id;
    if (!id) { linked.hidden = true; linked.replaceChildren(); return; }
    linked.hidden = false;
    linked.replaceChildren(el('p', { class: 'crm-meta', role: 'status', text: 'Loading the job…' }));
    open('jobs');
    try {
      const [{ job }] = await Promise.all([api('/api/staff/jobs-found?job=' + encodeURIComponent(id)), first]);
      if (id !== linkedId) return;
      const row = jobRow(job, null);
      linked.replaceChildren(el('ul', { class: 'portal-list jf-list' }, row), el('div', { class: 'portal-actions' }, action('Show all jobs', () => { location.hash = '#jobs-found'; })));
      row.querySelector('details').open = true;
      row.querySelector('summary').focus({ preventScroll: true });
    } catch (error) { if (id === linkedId) linked.replaceChildren(el('p', { class: 'portal-feedback', role: 'alert', 'data-error': true, text: error.message })); }
    linked.scrollIntoView({ block: 'center' });
  }
  window.addEventListener('hashchange', showLinked);
  // Another part of Operations opens the jobs of one customer: gh:jobs-for, detail { id }.
  window.addEventListener('gh:jobs-for', async ({ detail }) => {
    location.hash = '#jobs-found';
    if (first) await first; else await (first = loadJobs());
    open('jobs');
    forWhom.fill(customers.some((customer) => customer.id === detail.id) ? detail.id : '');
    await turn(who() ? 'suggested' : 'all');
    if (!who()) say(feedback, 'No jobs are looked for for this customer today: their service is off, paused or over.', true);
  });
  whenViewOpens(root, () => { first ??= loadJobs(); showLinked(); });
}

whenStaffReady(start);
