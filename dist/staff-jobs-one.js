// Operations > Jobs found: one job, opened. On a wide screen it stands beside the list, as on a job portal; on a tablet and a phone it is a sheet.
// First what the list knows, at once. Then what only the server knows: who hires there, whose list it is on, when it goes. Last the words of the advert, so
// that nothing moves when they come: they are not kept, and read on the employer's own site a moment after the job was opened (server/studio-advert.mjs).
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { pick } from '/staff-pick.js';
import { chip, copy, el, roleAddress, say, when } from '/staff-crm-kit.js';
import { landName, tongueName } from '/staff-jobs-search.js';
import { LEVELS, TERMS, WAYS, action, asListed, fitChip, foreignWords, jobTags, listOf, listed, onDay, outside, payWords, postedWords, tongueWords, words } from '/staff-jobs-rows.js';

const BESIDE = 860; // px the list needs before a job stands beside it
const SOON = 400; // ms before an advert is asked for: whoever only goes through the list asks no employer for anything
const TEXTS = 20; // adverts this page remembers, so that going back to one shows it at once
export const KINDS = { hr: 'HR', talent: 'Talent', 'hiring-manager': 'Hiring manager', inbox: 'Hiring inbox', other: 'Other' };
export const SURE = { printed: ['Printed on their site', 'good'], vendor: ['Vendor verified', 'good'], pattern: ['Pattern guess', 'warn'], unknown: ['Unknown', 'muted'] };
// Where a role is that is on somebody's list (the states of the Apply queue).
export const ROLE_AT = { 'ready-to-decide': ['Ready to decide', 'info'], 'ready-to-apply': ['Ready to apply', 'info'], 'needs-person': ['Needs a person', 'warn'], 'waiting-customer': ['Waiting for the customer', 'warn'], applied: ['Applied', 'good'], reply: ['Employer replied', 'good'], closed: ['Closed', 'muted'] };

export function copyEmail(email, who) {
  const button = action('Copy', async () => { button.textContent = await copy(email) ? 'Copied' : 'Select it by hand'; });
  button.setAttribute('aria-label', 'Copy the email address of ' + who);
  return button;
}
const fact = (name, value) => (value ? [el('dt', { text: name }), el('dd', {}, value)] : []);
const part = (title, ...kids) => el('section', { class: 'jf-one-part' }, el('h4', { text: title }), kids);

// store: { byId, start }. change(customer, data): changes what is on a customer's list. ask(data): asks Scrape Studio. showPeople(text): the part HR emails,
// with this in its search. opened(id): which job is open now, 0 for none. homeOf(id): what gets the keyboard when the row that was pressed is gone.
export function openedJob({ store, change, ask, showPeople, opened, homeOf }) {
  const pane = el('section', { class: 'jf-one', 'aria-label': 'The opened job', tabindex: '-1', hidden: true });
  const texts = new Map(); // job -> { parts, cut }
  let turn = 0, now = 0, back = null, inSheet = null; // inSheet: what of ours stands in the sheet
  const beside = () => (pane.parentElement?.clientWidth || 0) >= BESIDE;

  function over() {
    turn++;
    [now, inSheet] = [0, null];
    pane.hidden = true;
    pane.replaceChildren();
    opened(0);
  }
  function close() {
    if (!now) return;
    const id = now, sheet = inSheet;
    if (sheet) closeSheet(); else over(); // a sheet tells that it closed
    if (now) over(); // another part of Operations had put something of its own into the sheet
    const home = back?.isConnected ? back : homeOf(id);
    if (!home) return;
    if (home.tabIndex < 0) home.tabIndex = -1; // the line with the number of jobs
    home.focus({ preventScroll: true });
    if (sheet) home.scrollIntoView({ block: 'nearest' }); // closed with the way back of the browser, which goes to the top of the page
  }
  // Another page of Operations is on screen: our sheet does not stay over it. What stands beside the list stays there.
  function leave() {
    if (!inSheet) return;
    if (inSheet.isConnected) closeSheet();
    if (now) over();
  }

  const read = (id, customer) => api('/api/staff/jobs-found?job=' + id + (customer ? '&customer=' + encodeURIComponent(customer.id) : ''));
  // Puts the job on the list of a customer. It waits for the team's decision like every other role. The job is read once more then: it says on whose list it
  // is, and it can go to the next customer.
  async function add(job, customer, button, boxes) {
    const { line } = boxes, mine = turn;
    button.disabled = true;
    say(line, '');
    try {
      const { added, left } = await change(customer, { action: 'add', jobs: [job.id] });
      if (!added.length) throw new Error(left[0]?.why || 'It was not added.');
      const answer = await read(job.id, boxes.customer).catch(() => null);
      if (mine !== turn) return;
      if (answer) fill(boxes, answer); else button.replaceWith(chip('On ' + listOf(customer.name), 'good'));
      say(line, 'Added for ' + customer.name + '. ' + (added[0].note ? added[0].note.replace('Added by hand. ', '') : 'ApplyJet writes the CV next, then the team decides in the Apply queue.'));
    } catch (error) {
      if (mine !== turn) return;
      say(line, error.message, true);
      button.disabled = false;
    }
    line.focus();
  }

  // Its headings, paragraphs and lists as the server took them apart: only their text goes on the page, never markup of somebody else.
  function write(box, { parts, cut }) {
    const nodes = [];
    for (const [kind, text] of parts) {
      if (kind !== 'li') { nodes.push(el(kind === 'h' ? 'h5' : 'p', { text })); continue; }
      if (nodes.at(-1)?.tagName !== 'UL') nodes.push(el('ul', {}));
      nodes.at(-1).append(el('li', { text }));
    }
    box.replaceChildren(...nodes, ...(cut ? [el('p', { class: 'crm-meta', text: 'It is longer than that. Press Open advert to read the rest there.' })] : []));
  }
  const note = (box, text) => box.replaceChildren(el('p', { class: 'crm-meta', role: 'status', text }));
  async function advert(box, job, mine, opened) {
    if (job.status !== 'open') { note(box, 'The advert is closed.'); return; }
    if (texts.has(job.id)) { write(box, texts.get(job.id)); return; }
    await new Promise((resolve) => { setTimeout(resolve, opened + SOON - Date.now()); });
    if (mine !== turn) return;
    try {
      const said = await api('/api/staff/jobs-found/advert?job=' + job.id, { timeout: 30000 });
      if (said.parts?.length) {
        if (texts.size >= TEXTS) texts.delete(texts.keys().next().value);
        texts.set(job.id, said);
      }
      if (mine !== turn) return;
      if (said.parts?.length) write(box, said); else note(box, said.why);
    } catch (error) { if (mine === turn) note(box, error.message + ' Press Open advert to read it there.'); }
  }

  function draw(job, { customer, keyboard }) {
    const line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
    const boxes = { tags: el('p', { class: 'jf-tags' }), acts: el('div', { class: 'portal-actions jf-one-acts' }), fit: el('p', { class: 'jf-why', hidden: true }), facts: el('dl', { class: 'jf-facts' }), people: el('div', {}), lists: el('div', {}), end: el('p', { class: 'crm-meta' }), text: el('div', { class: 'jf-text' }) };
    const meta = [job.place || (job.way === 'remote' ? '' : 'Place not stated'), postedWords(job)].filter(Boolean).join(' · ');
    boxes.tags.append(...jobTags(job, { speaks: customer?.speaks }));
    if (texts.has(job.id)) write(boxes.text, texts.get(job.id)); else note(boxes.text, 'Reading it on the employer’s site…');
    const body = [el('p', { class: 'jf-one-meta', text: meta }), boxes.tags, boxes.acts, line, boxes.fit, boxes.facts, boxes.end, boxes.people, boxes.lists, part('The advert', boxes.text)];
    inSheet = beside() ? null : boxes.tags;
    if (!inSheet) {
      const title = el('h3', { class: 'jf-one-title', tabindex: '-1', text: job.title });
      pane.replaceChildren(el('div', { class: 'jf-one-head' }, el('div', {}, title, el('p', { class: 'jf-one-company', text: job.company })), el('button', { type: 'button', class: 'button secondary compact', text: 'Close', onclick: close })), ...body);
      pane.hidden = false;
      pane.scrollTop = 0;
      if (keyboard) title.focus({ preventScroll: true });
    } else {
      pane.hidden = true;
      openSheet({ kicker: job.company, title: job.title, body, opener: back, closed: () => { if (now === job.id) over(); } });
    }
    return { ...boxes, line, customer };
  }

  // What the server knows. job is its answer, in its own words (jfView).
  function fill(boxes, { job, on, people, mark }) {
    const { line, customer } = boxes, shown = asListed(job), acts = [outside('Open advert', job.url, !customer)];
    boxes.tags.replaceChildren(...jobTags(shown, { speaks: customer?.speaks }));
    if (customer) {
      const at = mark?.role ? ROLE_AT[mark.queue] || ['On the list', 'muted'] : null;
      if (at) acts.push(chip('On ' + listOf(customer.name) + ': ' + at[0], at[1]), el('a', { class: 'd-link', href: roleAddress(customer.id, mark.role), text: 'Open the role' }));
      else if (job.status === 'open') { const button = action('Add to ' + listOf(customer.name), () => add(job, customer, button, boxes), true); acts.unshift(button); }
      boxes.fit.replaceChildren(...[fitChip(mark), mark?.why?.length ? ' ' + mark.why.join(' · ') : ''].filter(Boolean));
      boxes.fit.hidden = !boxes.fit.textContent;
    } else if (job.status === 'open' && store.start?.customers.length) {
      const who = pick('For', 'for', { choices: store.start.customers.map((one) => ({ value: one.id, label: one.name })), empty: 'Choose a customer' });
      const give = action('Add to their list', () => {
        const chosen = store.start.customers.find((one) => one.id === who.field.value);
        if (!chosen) { say(line, 'Choose the customer first.', true); who.opener.focus(); return; }
        add(job, chosen, give, boxes);
      });
      who.field.addEventListener('change', () => say(line, ''));
      acts.push(el('div', { class: 'jf-give' }, who, give));
    }
    boxes.acts.replaceChildren(...acts);

    const needs = tongueWords(shown.needs), foreign = foreignWords(shown), more = Object.entries(job.more || {});
    const spoken = [shown.needs == null ? 'Not read yet' : needs ? 'Needs ' + needs : 'English is enough', shown.plus.length ? listed(shown.plus.map(tongueName)) + (shown.plus.length === 1 ? ' is' : ' are') + ' a plus' : '', foreign ? 'The advert is written in ' + foreign : ''].filter(Boolean).join('. ');
    boxes.facts.replaceChildren(...[
      fact('Posted', shown.posted || shown.first ? onDay(shown.first || shown.posted) : 'The employer names no day. Found here ' + onDay(shown.fresh)), fact('Posted again', shown.again ? onDay(shown.again) : ''), fact('Closes', shown.until ? onDay(shown.until) : ''),
      fact('Pay', payWords(shown)), fact('Job type', shown.terms.map((one) => TERMS[one]).join(', ')), fact('Way of working', WAYS[shown.way]), fact('Level', LEVELS[shown.level]), fact('Languages', spoken),
      fact('Sponsorship', { offers: 'Offered', refuses: 'Not offered' }[shown.visa]), fact('Department', shown.department), fact('Countries', shown.lands.length > 1 || shown.lands.some((code) => code === 'EU' || code === 'WW') ? shown.lands.map(landName).join(', ') : ''),
      fact('Their website', job.companySite ? el('a', { class: 'd-link', href: 'https://' + job.companySite, target: '_blank', rel: 'noopener noreferrer', text: job.companySite }) : ''), fact('Closed', job.status === 'open' ? '' : job.closedReason || (job.closedAt ? onDay(job.closedAt.slice(0, 10)) : 'Yes')),
      ...more.map(([name, value]) => fact(name.replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase()), String(value)))].flat());

    const hiring = people.list.map((person) => {
      const who = [person.name, person.title].filter(Boolean).join(', ') || KINDS[person.kind] || 'Hiring contact';
      return el('li', { class: 'jf-person' }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: who }), el('span', { class: 'crm-chips' }, chip(...SURE[person.sure] || SURE.unknown, 'How sure we are of this address'), person.never ? chip('Do not write', 'bad', 'They asked us not to, or it stands on the list of those nobody writes to') : null)),
        el('p', { class: 'crm-meta', text: person.email })), person.never ? null : copyEmail(person.email, who));
    });
    const wanted = !people.total && job.companySite ? action('Ask for HR emails', async () => {
      wanted.disabled = true;
      try {
        await ask({ kind: 'contacts', value: job.companySite });
        say(line, 'Asked. The addresses come here when it is done.');
      } catch (error) { say(line, error.message, true); wanted.disabled = false; }
      line.focus();
    }) : null;
    boxes.people.replaceChildren(part('HR emails', hiring.length ? el('ul', { class: 'portal-list jf-list' }, hiring) : el('p', { class: 'crm-meta', text: job.companySite ? 'None are known for ' + job.company + ' yet.' : 'The website of ' + job.company + ' is not known yet, so nobody can be looked for there.' }),
      wanted, people.total > hiring.length ? action('All ' + words(people.total, 'HR email', 'HR emails'), () => { if (inSheet) close(); showPeople(job.companySite || job.company); }) : null));
    boxes.lists.replaceChildren(...(on.length ? [part('On the list of', el('ul', { class: 'jf-ons' }, on.map((one) => el('li', {}, el('a', { class: 'd-link', href: roleAddress(one.customer, one.role), text: one.name }), ' ', chip(...ROLE_AT[one.queue] || ['On the list', 'muted'])))))] : []));
    boxes.end.textContent = 'Read from ' + (job.foundOn || 'the employer') + ', last seen there ' + when(job.seen) + '.' + (job.goes ? ' It is deleted on ' + onDay(job.goes.slice(0, 10)) + ', unless a reading shows it again.' : '');
  }

  // opener: what was pressed, it has the keyboard again afterwards. keyboard: it was pressed with the keyboard, which goes on in the opened job.
  async function show(id, { customer = null, opener = null, keyboard = false } = {}) {
    const mine = ++turn, at = Date.now(), known = store.byId.get(id);
    now = id;
    back = opener;
    opened(id);
    let boxes = known ? draw(known, { customer, keyboard }) : null;
    try {
      const answer = await read(id, customer);
      if (mine !== turn) return;
      boxes ??= draw(asListed(answer.job), { customer, keyboard });
      fill(boxes, answer);
      advert(boxes.text, answer.job, mine, at);
    } catch (error) {
      if (mine !== turn) return;
      if (boxes) note(boxes.text, 'Open the job again to read it.');
      if (!boxes) { if (inSheet) closeSheet(); if (now) over(); throw error; }
      say(boxes.line, error.message, true);
    }
  }
  return { pane, show, close, leave };
}
