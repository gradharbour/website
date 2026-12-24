// Operations > Jobs found (server/scrape-studio.mjs, docs/SCRAPE-STUDIO.md). Team only. What Scrape Studio brought in: open jobs from
// employers' own sites, the hiring contacts of those employers, and the requests the team made. A job goes on a customer's list with one
// press; from there it is a normal role in the Apply queue. The notes of that role stay empty, because the customer can read them.
// Nothing is asked for before the tab opens, and an employer's contacts only when their job is opened.
import { api, byId } from '/portal-shared.js';
import { PLACES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { chip, copy, dayLabel, dublinDay, el, realName, say, when, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';

const PAGE = 25;
const VERIFY_TONE = { printed: 'good', vendor: 'good', pattern: 'warn', unknown: 'muted' };
const ASK_STATE = { waiting: ['Waiting', 'info'], taken: ['Being done', 'info'], done: ['Done', 'good'], failed: ['Not possible', 'bad'], cancelled: ['Cancelled', 'muted'] };
// kind: [the choice, the label of its box or none, whether a place can be given, the words before what was asked]
const ASKS = { search: ['Search for a job title', 'Job title', true, 'Job search: '], employer: ['Read one employer', 'Careers page or website', false, 'One employer: '],
  contacts: ['Find HR emails of an employer', 'Employer’s website', false, 'HR emails: '], project: ['Read every employer again', '', false, 'Every employer again'] };
const number = (value) => Number(value || 0).toLocaleString('en-IE');
const words = (n, one, many) => number(n) + ' ' + (n === 1 ? one : many);
const day = (value) => (value ? dayLabel(value) : '');
const action = (text, onclick, primary = false) => el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary'), text, onclick });
const outside = (text, href) => el('a', { class: 'button secondary', href, target: '_blank', rel: 'noopener noreferrer', text });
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
  let customers = [];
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

  // ---------- Requests ----------
  const askFeedback = el('p', { class: 'portal-feedback', id: 'jf-ask-feedback', role: 'status', tabindex: '-1', hidden: true });
  const requests = el('ul', { class: 'portal-list jf-list' });
  const requestCount = el('span', { class: 'jf-count', hidden: true });
  let asks = [];
  function paintAsks(list) {
    asks = list;
    const open = asks.filter((ask) => ask.state === 'waiting' || ask.state === 'taken').length;
    requestCount.textContent = open ? String(open) : '';
    requestCount.hidden = !open;
    requests.replaceChildren(...(asks.length ? asks.map((ask) => {
      const [label, tone] = ASK_STATE[ask.state];
      const live = ask.state === 'waiting' || ask.state === 'taken';
      const cancel = live ? action('Cancel', async () => {
        cancel.disabled = true;
        try {
          const { ask: now } = await api('/api/staff/scrapes/' + ask.id, { method: 'DELETE' });
          paintAsks(asks.map((item) => (item.id === now.id ? now : item)));
          say(askFeedback, 'Cancelled.');
          askFeedback.focus();
        } catch (error) {
          say(askFeedback, error.message, true);
          cancel.disabled = false;
        }
      }) : null;
      return el('li', { class: 'jf-request' }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' },
        el('strong', { text: ASKS[ask.kind][3] + ask.value + (ask.place ? ' in ' + ask.place : '') }), chip(label, tone)),
      el('p', { class: 'crm-meta', text: [when(ask.askedAt), 'by ' + ask.askedBy, ask.found != null ? words(ask.found, 'found', 'found') : '', ask.message || ''].filter(Boolean).join(' · ') })), cancel);
    }) : [el('li', { class: 'empty', text: 'Nothing was asked for yet.' })]));
  }
  // Sends one request. The same open request is not made twice: the server gives back the one that is there.
  async function request(data) {
    const { ask } = await api('/api/staff/scrapes', { method: 'POST', data });
    paintAsks([ask, ...asks.filter((item) => item.id !== ask.id)]);
    return ask;
  }
  const kind = el('select', { name: 'kind' }, Object.entries(ASKS).map(([value, [text]]) => el('option', { value, text })));
  const valueName = el('span', { text: ASKS.search[1] });
  const value = el('input', { name: 'value', maxlength: '200', autocomplete: 'off', required: true });
  const valueLabel = el('label', { class: 'crm-grow' }, valueName, value);
  const askPlace = pick('Place', 'place', { choices: PLACES, own: true, empty: 'Any place', maxlength: '80' });
  const send = el('button', { type: 'submit', class: 'button primary', text: 'Ask Scrape Studio' });
  const askForm = el('form', { class: 'crm-toolbar', id: 'jf-ask' }, el('label', {}, 'What', kind), valueLabel, askPlace, send);
  const shape = () => {
    const [, label, withPlace] = ASKS[kind.value];
    valueName.textContent = label;
    valueLabel.hidden = !label;
    value.required = Boolean(label);
    askPlace.hidden = !withPlace;
  };
  kind.addEventListener('change', shape);
  askForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const [, label, withPlace] = ASKS[kind.value];
    send.disabled = true;
    try {
      const ask = await request({ kind: kind.value, value: label ? value.value : '', place: withPlace ? askPlace.field.value : '' });
      value.value = '';
      askPlace.fill('');
      say(askFeedback, ask.state === 'taken' ? 'Scrape Studio is working on this already.' : 'Asked. Scrape Studio takes it along when it next runs.');
    } catch (error) {
      say(askFeedback, error.message, true);
    } finally {
      send.disabled = false;
      askFeedback.focus();
    }
  });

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
  const more = action('Show more', () => loadJobs(true));
  const search = el('input', { type: 'search', name: 'q', maxlength: '100', autocomplete: 'off' });
  const place = pick('Place', 'place', { choices: () => [...new Set([...PLACES, ...sorted('place')])], own: true, empty: 'Any place', maxlength: '80' });
  const employer = pick('Employer', 'employer', { choices: () => sorted('company'), own: true, empty: 'Any employer', maxlength: '100' });
  const forWhom = el('select', { name: 'customer' }, el('option', { value: '', text: 'Everybody' }));
  const show = el('select', { name: 'status' }, el('option', { value: 'open', text: 'Open jobs' }), el('option', { value: 'closed', text: 'Closed jobs' }), el('option', { value: 'dropped', text: 'Taken out' }));
  const jobForm = el('form', { class: 'crm-toolbar', id: 'jf-search', role: 'search', 'aria-label': 'Find a job' }, el('label', { class: 'crm-grow' }, 'Search', search),
    employer, place, el('label', {}, 'For', forWhom), el('label', {}, 'Show', show), el('button', { type: 'submit', class: 'button secondary', text: 'Search' }));
  const askJobs = asker();
  let jobsShown = 0;

  function showMore(button, left) {
    button.hidden = left <= 0;
    button.textContent = 'Show ' + Math.min(PAGE, Math.max(left, 0)) + ' more';
  }
  // The customer select keeps its choice when the list of customers comes again.
  function paintCustomers(list) {
    customers = list;
    const chosen = forWhom.value;
    forWhom.replaceChildren(el('option', { value: '', text: 'Everybody' }), ...customers.map((customer) => el('option', { value: customer.id, text: customer.name })));
    forWhom.value = customers.some((customer) => customer.id === chosen) ? chosen : '';
  }

  // Puts a job on a customer's list, as adding a role by hand does. The answer says where the role is now.
  async function add(job, customer, button, line) {
    button.disabled = true;
    say(line, '');
    try {
      const { queue } = await api('/api/staff/matches', { method: 'POST', data: { candidateId: customer.id, company: job.company, role: job.title,
        location: job.place || (job.mode === 'remote' ? 'Remote' : 'Not stated'), url: job.url, notes: '' } });
      const stopped = queue?.state === 'closed';
      button.replaceWith(chip('On ' + listOf(customer.name), stopped ? 'warn' : 'good'));
      say(line, stopped ? queue.note || 'It was closed at once: they have applied to this job before.' : 'Added. The team decides in the Apply queue.', stopped);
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
    const actions = el('div', { class: 'portal-actions crm-inline' }, outside('Open advert', job.url));
    if (!chosen && job.status === 'open' && customers.length) {
      const who = el('select', { 'aria-label': 'Customer' }, el('option', { value: '', text: 'Add to…' }), customers.map((customer) => el('option', { value: customer.id, text: customer.name })));
      const give = action('Add', () => {
        const customer = customers.find((item) => item.id === who.value);
        if (!customer) { say(line, 'Choose the customer first.', true); who.focus(); return; }
        add(job, customer, give, line);
      });
      actions.append(who, give);
    }
    const contacts = el('div', { class: 'jf-contacts' });
    box.replaceChildren(...[facts ? el('p', { class: 'crm-meta', text: facts }) : null, job.closedReason ? el('p', { class: 'crm-meta', text: job.closedReason }) : null, actions, contacts].filter(Boolean));
    if (!job.companySite) return;
    if (!job.contacts) {
      const ask = action('Ask for HR emails', async () => {
        ask.disabled = true;
        try {
          await request({ kind: 'contacts', value: job.companySite });
          say(line, 'Asked. Scrape Studio takes it along when it next runs.');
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

  function jobRow(job, customer) {
    const line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
    const box = el('div', { class: 'jf-more' });
    const details = el('details', {}, el('summary', {}, el('span', { class: 'crm-msg-head' }, el('h3', { text: job.title }), el('span', { class: 'crm-chips' },
      job.byHand ? chip('By hand only', 'warn', 'LinkedIn, Indeed and Glassdoor: a person applies there, never software') : null,
      job.agency ? chip('Agency') : null, job.contacts ? chip(words(job.contacts, 'HR email', 'HR emails'), 'info') : null,
      job.onLists ? chip('On ' + words(job.onLists, 'list', 'lists'), 'good') : null)),
    el('span', { class: 'crm-meta', text: [job.company, job.place || (job.mode === 'remote' ? '' : 'Place not stated'), job.mode && job.mode !== 'onsite' ? job.mode : '',
      job.status === 'open' ? age(job.freshOn) : 'closed ' + age((job.closedAt || job.updatedAt).slice(0, 10))].filter(Boolean).join(' · ') })), box);
    let filled = false;
    details.addEventListener('toggle', () => {
      if (!details.open || filled) return;
      filled = true;
      openJob(job, box, line, customer);
    });
    const button = customer && job.status === 'open' ? action('Add to ' + listOf(customer.name), () => add(job, customer, button, line)) : null;
    return el('li', { class: 'jf-job' }, el('div', { class: 'jf-main' }, details, line), button);
  }

  // The words over the list: how many, for whom, and what to do when nothing fits.
  function paintFound(total, customer) {
    const lines = [];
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
    const wanted = search.value.trim() || customer?.roles[0]?.replace(/\s*\(.*?\)/g, '') || '';
    if (!total && show.value === 'open' && wanted) {
      const where = place.field.value.trim() || customer?.place || '';
      const ask = action('Ask Scrape Studio for “' + wanted + '”' + (where ? ' in ' + where : ''), async () => {
        ask.disabled = true;
        try {
          await request({ kind: 'search', value: wanted, place: where });
          ask.replaceWith(chip('Asked', 'good'));
        } catch (error) {
          say(feedback, error.message, true);
          ask.disabled = false;
        }
      });
      actions.append(ask);
    }
    found.replaceChildren(...lines, ...(actions.childElementCount ? [actions] : []));
  }

  function paintStatus({ counts, studio }) {
    const parts = [studio.at ? 'Scrape Studio was here ' + when(studio.at) : 'Scrape Studio has not been here yet', number(counts.open) + ' open',
      counts.newToday ? number(counts.newToday) + ' new today' : '', counts.closedWeek ? number(counts.closedWeek) + ' closed this week' : ''];
    status.replaceChildren(parts.filter(Boolean).join(' · '));
    if (!studio.key) status.append(' ', chip('No key', 'warn', 'Without a key nothing can come. An owner makes one in Team, Agents: “Scrape Studio only”.'));
    // Fewer or more jobs here than Scrape Studio says: something was lost on the way. A few are always refused, so small differences are normal.
    const gap = studio.open == null ? 0 : Math.abs(studio.open - counts.open);
    if (studio.key && gap > Math.max(5, studio.open * 0.02)) {
      status.append(' ', chip('Scrape Studio has ' + number(studio.open), 'warn', 'The two lists differ. Ask for “Read every employer again” under Requests.'));
    }
  }

  function loadJobs(next = false) {
    const params = new URLSearchParams();
    // The search looks at titles and employers with the same words. It reads the first six, so the employer goes in front.
    const asked = { q: [employer.field.value, search.value].map((text) => text.trim()).filter(Boolean).join(' ').slice(0, 100), place: place.field.value.trim(), customer: forWhom.value };
    for (const [name, text] of Object.entries(asked)) if (text) params.set(name, text);
    if (show.value !== 'open') params.set('status', show.value);
    if (next) params.set('offset', String(jobsShown));
    return askJobs('/api/staff/jobs-found' + (params.size ? '?' + params : ''), jobs, (answer) => {
      if (answer.customers) paintCustomers(answer.customers);
      paintStatus(answer);
      paintAsks(answer.asks);
      if (!next) { jobs.replaceChildren(); jobsShown = 0; }
      for (const job of answer.jobs) for (const key of ['company', 'place']) if (job[key]) seen[key].add(job[key]);
      jobs.append(...answer.jobs.map((job) => jobRow(job, answer.customer)));
      jobsShown += answer.jobs.length;
      paintFound(answer.total, answer.customer);
      if (!answer.total) jobs.replaceChildren(el('li', { class: 'empty', text: params.size ? 'No job matches this.' : 'No jobs yet. Scrape Studio brings them when it runs.' }));
      showMore(more, answer.total - jobsShown);
    });
  }
  jobForm.addEventListener('submit', (event) => { event.preventDefault(); loadJobs(); });
  for (const select of [forWhom, show, employer.field, place.field]) select.addEventListener('change', () => loadJobs());

  // ---------- The three parts ----------
  let peopleAsked = false;
  const parts = {
    jobs: ['Jobs', el('div', { id: 'jf-jobs' }, jobForm, found, jobs, more)],
    people: ['HR emails', el('div', { id: 'jf-people', hidden: true }, peopleForm, peopleFound, people, peopleMore)],
    requests: [['Requests', requestCount], el('div', { id: 'jf-requests', hidden: true },
      el('p', { class: 'crm-meta', text: 'Scrape Studio runs on the team computer and takes requests along when it next runs. Never write a customer’s name or email address here.' }), askForm, askFeedback, requests)],
  };
  const tabs = el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'What to look at' });
  for (const [name, [label, box]] of Object.entries(parts)) {
    tabs.append(el('button', { type: 'button', id: 'jf-tab-' + name, 'aria-pressed': String(name === 'jobs'), onclick: () => {
      for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.id === 'jf-tab-' + name));
      for (const [other, [, part]] of Object.entries(parts)) part.hidden = other !== name;
      if (name === 'people' && !peopleAsked) { peopleAsked = true; loadPeople(); }
    } }, label));
    box.className = 'jf-part';
  }
  more.hidden = peopleMore.hidden = true;
  const refresh = action('Refresh', () => (parts.people[1].hidden ? loadJobs() : loadPeople()));
  root.replaceChildren(el('h2', { text: 'Jobs found' }), status, refresh, tabs, feedback, ...Object.values(parts).map(([, box]) => box));
  whenViewOpens(root, () => loadJobs());
}

whenStaffReady(start);
