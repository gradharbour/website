// Operations > Jobs found > Jobs, for one customer (server/job-fits.mjs, docs/SCRAPE-STUDIO.md): the jobs that suit them, with the reasons in short words.
// The team ticks what goes on their list; from there a job is a normal role in the Apply queue. The notes of that role stay empty, because the customer can
// read them. "All jobs" is the search (staff-jobs-board.js), which then begins with their roles and languages.
import { api } from '/portal-shared.js';
import { pick } from '/staff-pick.js';
import { chip, el, openCustomer, say, when } from '/staff-crm-kit.js';
import { ROLE_AT } from '/staff-jobs-one.js';
import { PAGE, action, asListed, jobRow, listed, number, onDay, tickBar, words } from '/staff-jobs-rows.js';

// The parts of one customer: [the word on the switch, when it is empty]
const FITS = { suggested: ['Suggested', 'No job waits here.'], added: ['Added', 'Nothing was added from here yet.'], skipped: ['Skipped', 'Nothing was skipped.'], all: ['All jobs', ''] };
const newOnes = (n) => (n > 99 ? '99+' : String(n)) + ' suggested';
// "“Manager” is" or "“Manager” and “Engineer” are".
const wideRoles = (names) => listed(names.map((name) => '“' + name + '”')) + (names.length === 1 ? ' is' : ' are');

// store: { start, open }. open(id, more): shows one job. change(customer, data): what is on their list. ask({ titles }): the form of a request.
// turned(customer, all): another customer or another part is shown. all: the search is.
export function customerJobs({ store, open, change, ask, turned }) {
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-fits-feedback', role: 'status', tabindex: '-1', hidden: true });
  let customers = []; // whom new roles may be found for today, each with how many jobs are suggested
  let part = 'all';   // what is shown of the customer
  let looked = null;  // the last answer about them
  let shown = 0, asked = 0;
  const forWhom = pick('Jobs for', 'customer', { choices: () => customers.map((one) => ({ value: one.id, label: one.name, more: one.suggested ? newOnes(one.suggested) : '' })), empty: 'Everybody' });
  const who = () => customers.find((one) => one.id === forWhom.field.value) || null;
  const list = el('ul', { class: 'portal-list jf-list', id: 'jf-fit-list' }), found = el('div', { class: 'jf-found', id: 'jf-fits-found', role: 'status' }), lastAdded = el('p', { class: 'jf-last', hidden: true });
  const more = action('Show more', () => load(true)), bar = tickBar(list, { add: (jobs) => many('add', jobs), skip: (jobs) => many('skip', jobs) });
  const seg = el('div', { class: 'cd-seg', id: 'jf-fits', role: 'group', 'aria-label': 'Which jobs of this customer', hidden: true }, Object.entries(FITS).map(([name, [label]]) =>
    el('button', { type: 'button', 'data-part': name, 'aria-pressed': 'false', onclick: () => turn(name) }, label, el('span', { class: 'jf-count', hidden: true }))));
  const box = el('div', { class: 'jf-results', hidden: true }, found, lastAdded, feedback, list, more, bar.node);
  more.hidden = true;

  // One row: a tick for a suggested one, the way back for the others.
  function row(job) {
    const { customer } = looked, its = asListed(job), common = { open: (one, title, keyboard) => open(one.id, { customer, opener: title, keyboard }), isOpen: store.open === job.id, emails: job.contacts, speaks: who()?.speaks };
    let line;
    if (part === 'suggested') line = jobRow(its, { ...common, tick: bar.tick(job), said: job.blocked ? [chip(job.blocked, 'warn')] : [] });
    else if (part === 'skipped') line = jobRow(its, { ...common, aside: job.status === 'open' && !customer.why ? action('Suggest again', (event) => one(event.target, { action: 'back', jobs: [job.id] }, job.title + ' is suggested again.')) : null });
    else {
      const [label, tone] = job.roleClosedAt ? ROLE_AT.closed : ROLE_AT[job.queue] || ['On the list', 'muted'], there = job.match && !job.roleClosedAt;
      const role = there ? action('Open role', () => { location.hash = '#apply-queue'; dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { match: job.match } })); }) : null;
      const off = there && job.queue === 'ready-to-decide' ? action('Take off', (event) => one(event.target, { action: 'undo', jobs: [job.id] })) : null;
      const back = job.back && !customer.why ? action('Put back', (event) => one(event.target, { action: 'reopen', match: job.match }, job.title + ' is on the list again. It waits in the Apply queue for a decision.')) : null;
      line = jobRow(its, { ...common, said: [chip(label, tone)], aside: role || off || back ? el('div', { class: 'jf-aside' }, role, off, back) : null });
    }
    line.mark({ score: job.score, why: job.why });
    return line;
  }
  const undone = ({ done, stay }) => (done ? number(done) + ' taken off.' : 'Nothing was taken off.') + (stay ? ' ' + (stay === 1 ? '1 stays' : number(stay) + ' stay') + ' because the team has worked on ' + (stay === 1 ? 'it.' : 'them.') : '');
  // One press for one job or one batch. The list is read again, and the message has the keyboard.
  async function one(button, data, text = '') {
    const customer = looked?.customer;
    if (!customer) return;
    button.disabled = true;
    try {
      const answer = await change(customer, data);
      await load();
      say(feedback, data.action === 'undo' ? undone(answer) : text);
    } catch (error) {
      say(feedback, error.message, true);
      button.disabled = false;
    }
    feedback.focus();
  }
  // What was ticked, all together.
  async function many(kind, chosen) {
    const customer = looked?.customer;
    if (!customer || !chosen.length) return;
    bar.busy();
    try {
      const answer = await change(customer, { action: kind, jobs: chosen });
      bar.ticked.clear();
      await load();
      if (kind === 'skip') say(feedback, words(answer.done, 'job', 'jobs') + ' skipped. They do not come back by themselves.');
      else {
        const reasons = [...new Set(answer.left.map(({ why }) => why))];
        say(feedback, (answer.added.length ? words(answer.added.length, 'role', 'roles') + ' added for ' + customer.name + '. They wait in the Apply queue for a decision.' : 'Nothing was added.')
          + (answer.left.length ? ' ' + number(answer.left.length) + ' not added: ' + reasons.join(' ') : ''), !answer.added.length);
      }
    } catch (error) {
      say(feedback, error.message, true);
      bar.paint();
    }
    feedback.focus();
  }

  // The words over the list, and how many each part has.
  function paint() {
    const { customer, counts, last } = looked;
    for (const button of seg.children) {
      const n = counts[button.dataset.part];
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
      if (customer.permissionEnded) lines.push(el('p', {}, chip('Permission to work ended ' + onDay(customer.permissionEnded), 'warn'), ' Nothing new is suggested until their details have a new date.'));
      else if (customer.mode === 'off') lines.push(el('p', { text: 'Jobs found is off for them in Control, so nothing new is suggested.' }));
      else if (customer.mode === 'add') lines.push(el('p', { text: 'The best ones are added by themselves: that is on for them in Control.' }));
      else if (!customer.lookedAt) lines.push(el('p', { text: 'The first suggestions come with one of the next checks, every 5 minutes.' }));
    }
    const acts = [];
    if (!customer.why && !customer.roles.length) acts.push(action('Open their details', () => openCustomer({ id: customer.id, tab: 'details' })));
    else if (!customer.why && !counts.suggested && part === 'suggested') acts.push(action('Look through all jobs', () => turn('all')), action('Ask Scrape Studio', () => ask({ titles: customer.roles })));
    // One press to whoever has suggestions next, in the order of the list, so nobody has to remember who was done.
    const here = customers.findIndex((other) => other.id === customer.id), next = part === 'suggested' ? [...customers.slice(here + 1), ...customers.slice(0, Math.max(here, 0))].find((other) => other.suggested) : null;
    if (next) acts.push(action('Next: ' + next.name + ', ' + newOnes(next.suggested), () => choose(next.id).then(() => forWhom.opener.focus())));
    found.replaceChildren(...lines, ...(acts.length ? [el('div', { class: 'portal-actions' }, acts)] : []));
    lastAdded.hidden = !last?.free;
    if (last) lastAdded.replaceChildren(el('span', { text: number(last.n) + ' added for ' + customer.name + (last.who === 'system' ? ' by itself' : '') + ', ' + when(last.at) }), action('Undo', (event) => one(event.target, { action: 'undo', batch: last.batch })));
  }
  // next: the page after what is shown. Without it as many as are shown are read again (the server gives 200 at most), and what was ticked and is
  // still there stays ticked. The newest question wins, and an error keeps what is on screen.
  async function load(next = false, free = null) {
    const mine = ++asked;
    list.setAttribute('aria-busy', 'true');
    try {
      const answer = await api('/api/staff/job-fits?customer=' + encodeURIComponent(forWhom.field.value) + (part === 'suggested' ? '' : '&state=' + part) + (next ? '&offset=' + shown : shown > PAGE ? '&show=' + Math.min(200, shown) : ''));
      if (mine !== asked || (free && !free())) return;
      say(feedback, '');
      looked = next ? { ...answer, jobs: [...looked.jobs, ...answer.jobs] } : answer;
      const known = who();
      if (known) known.suggested = answer.counts.suggested;
      paint();
      bar.stop(Boolean(answer.customer.why));
      if (!next) {
        const here = new Set(answer.jobs.map((job) => job.id));
        for (const id of [...bar.ticked]) if (!here.has(id)) bar.ticked.delete(id);
        list.replaceChildren();
        shown = 0;
      }
      list.append(...answer.jobs.map(row));
      shown += answer.jobs.length;
      if (!shown) list.replaceChildren(el('li', { class: 'empty', text: FITS[part][1] }));
      const left = answer.counts[part] - shown;
      more.hidden = left <= 0;
      more.textContent = 'Show ' + Math.min(PAGE, Math.max(left, 0)) + ' more';
      if (part === 'suggested' && shown) bar.paint(); else bar.hide();
    } catch (error) {
      if (mine === asked) say(feedback, error.message, true);
    } finally {
      if (mine === asked) list.removeAttribute('aria-busy');
    }
  }

  // Another customer, or another part of the same one.
  function turn(name) {
    const customer = who(), all = !customer || name === 'all';
    part = all ? 'all' : name;
    shown = 0;
    bar.ticked.clear();
    bar.hide();
    lastAdded.hidden = more.hidden = true;
    say(feedback, '');
    seg.hidden = !customer;
    box.hidden = all;
    for (const button of seg.children) button.setAttribute('aria-pressed', String(button.dataset.part === part));
    turned(customer, all);
    if (all) { asked++; return Promise.resolve(); }
    list.replaceChildren();
    found.replaceChildren();
    return load();
  }
  function choose(id, name = 'suggested') {
    forWhom.fill(customers.some((one) => one.id === id) ? id : '');
    looked = null;
    for (const button of seg.children) button.querySelector('.jf-count').hidden = true;
    return turn(who() ? name : 'all');
  }
  forWhom.field.addEventListener('change', () => choose(forWhom.field.value));

  // ---------- Roles that closed with their advert ----------
  const closedList = el('ul', { class: 'portal-list jf-list' }), closedCount = el('span', { class: 'jf-count' });
  const closed = el('details', { class: 'cd-fold jf-closed', hidden: true }, el('summary', {}, el('h3', { text: 'Closed with their advert' }), closedCount), closedList);
  function paintClosed(roles) {
    closed.hidden = !roles.length;
    closedCount.textContent = String(roles.length);
    closedList.replaceChildren(...roles.map((role) => {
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

  const head = el('div', { class: 'jf-who', hidden: true }, forWhom, seg);
  return {
    head, box, closed, list, choose, load, who,
    get part() { return part; },
    // The customers came, or came anew. The one who is chosen stays.
    fill({ customers: next, closed: roles }) {
      const chosen = forWhom.field.value;
      customers = next;
      paintClosed(roles);
      if (chosen && !who()) choose(''); else forWhom.fill(chosen);
    },
  };
}
