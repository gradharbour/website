// Operations > Jobs found: one job, opened. On a wide screen it stands beside the list, as on a job portal; on a tablet and a phone it is a sheet.
// First what the list knows, at once. Then what only the server knows: who hires there, whose list it is on, when it goes. At the end the words of the
// advert, which are read on the employer's own site at that moment and are not kept (server/studio-advert.mjs).
import { api } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { pick } from '/staff-pick.js';
import { chip, copy, el, roleAddress, say, when } from '/staff-crm-kit.js';
import { landName, tongueName } from '/staff-jobs-search.js';
import { LEVELS, TERMS, WAYS, action, asListed, fitChip, foreignWords, jobTags, listOf, listed, onDay, outside, payWords, postedWords, tongueWords, words } from '/staff-jobs-rows.js';

const BESIDE = 860; // px the list needs before a job stands beside it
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

// store: { byId, start }. change(customer, data): changes what is on a customer's list. ask(data): asks Scrape Studio. showPeople(company): the part HR emails.
// opened(id, beside): which job is open now, 0 for none, and whether it stands beside the list.
export function openedJob({ store, change, ask, showPeople, opened }) {
  const pane = el('section', { class: 'jf-one', 'aria-label': 'The opened job', tabindex: '-1', hidden: true });
  let turn = 0, now = 0, back = null, inSheet = false;
  const beside = () => (pane.parentElement?.clientWidth || 0) >= BESIDE;

  function over() {
    turn++;
    now = 0;
    inSheet = false;
    pane.hidden = true;
    pane.replaceChildren();
    opened(0);
  }
  function close() {
    if (!now) return;
    const sheet = inSheet;
    if (sheet) closeSheet(); else over(); // a sheet tells that it closed
    if (!back?.isConnected) return;
    back.focus({ preventScroll: true });
    if (sheet) back.scrollIntoView({ block: 'nearest' }); // closed with the way back of the browser, which goes to the top of the page
  }
  pane.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); } });

  // Puts the job on the list of a customer. It waits for the team's decision like every other role.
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

  function draw(job, { customer, keyboard }) {
    const line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
    const boxes = { tags: el('p', { class: 'jf-tags' }), acts: el('div', { class: 'portal-actions jf-one-acts' }), fit: el('p', { class: 'jf-why', hidden: true }), facts: el('dl', { class: 'jf-facts' }), text: el('div', { class: 'jf-text' }), people: el('div', {}), lists: el('div', {}), end: el('p', { class: 'crm-meta' }) };
    const meta = [job.place || (job.way === 'remote' ? '' : 'Place not stated'), postedWords(job)].filter(Boolean).join(' · ');
    boxes.tags.append(...jobTags(job));
    const body = [el('p', { class: 'jf-one-meta', text: meta }), boxes.tags, boxes.acts, line, boxes.fit, boxes.facts, part('The advert', boxes.text), boxes.people, boxes.lists, boxes.end];
    inSheet = !beside();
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
    boxes.tags.replaceChildren(...jobTags(shown));
    if (customer) {
      const at = mark?.role ? ROLE_AT[mark.queue] || ['On the list', 'muted'] : null;
      if (at) acts.push(chip('On ' + listOf(customer.name) + ': ' + at[0], at[1]), el('a', { class: 'd-link', href: roleAddress(customer.id, mark.role), text: 'Open the role' }));
      else if (job.status === 'open') { const button = action('Add to ' + listOf(customer.name), () => add(job, customer, button, line), true); acts.unshift(button); }
      boxes.fit.replaceChildren(...[fitChip(mark), mark?.why?.length ? ' ' + mark.why.join(' · ') : ''].filter(Boolean));
      boxes.fit.hidden = !boxes.fit.textContent;
    } else if (job.status === 'open' && store.start?.customers.length) {
      const who = pick('For', 'for', { choices: store.start.customers.map((one) => ({ value: one.id, label: one.name })), empty: 'Choose a customer' });
      const give = action('Add to their list', () => {
        const chosen = store.start.customers.find((one) => one.id === who.field.value);
        if (!chosen) { say(line, 'Choose the customer first.', true); who.opener.focus(); return; }
        add(job, chosen, give, line);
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
      wanted, people.total > hiring.length ? action('All ' + words(people.total, 'HR email', 'HR emails'), () => { closeSheet(); showPeople(job.company); }) : null));
    boxes.lists.replaceChildren(...(on.length ? [part('On the list of', el('ul', { class: 'jf-ons' }, on.map((one) => el('li', {}, el('a', { class: 'd-link', href: roleAddress(one.customer, one.role), text: one.name }), ' ', chip(...ROLE_AT[one.queue] || ['On the list', 'muted'])))))] : []));
    boxes.end.textContent = 'Read from ' + (job.foundOn || 'the employer') + ', last seen there ' + when(job.seen) + '.' + (job.goes ? ' It is deleted on ' + onDay(job.goes.slice(0, 10)) + ', unless a reading shows it again.' : '');
  }

  // The words of the advert: headings, paragraphs and lists, never markup of somebody else.
  function write(box, parts) {
    const nodes = [];
    for (const [kind, text] of parts) {
      if (kind === 'li') { if (nodes.at(-1)?.tagName !== 'UL') nodes.push(el('ul', {})); nodes.at(-1).append(el('li', { text })); } else nodes.push(el(kind === 'h' ? 'h5' : 'p', { text }));
    }
    box.replaceChildren(...nodes);
  }
  async function read(box, id, mine) {
    box.replaceChildren(el('p', { class: 'crm-meta', role: 'status', text: 'Reading it on the employer’s site…' }));
    let said = '';
    try {
      const { parts, why } = await api('/api/staff/jobs-found/advert?job=' + id, { timeout: 30000 });
      if (mine !== turn) return;
      if (parts?.length) { write(box, parts); return; }
      said = why || 'The employer’s site gave no text.';
    } catch (error) { said = error.message; }
    if (mine === turn) box.replaceChildren(el('p', { class: 'crm-meta', text: said + ' Press Open advert to read it there.' }));
  }

  // opener: what was pressed, it has the keyboard again afterwards. keyboard: it was pressed with the keyboard, which goes on in the opened job.
  async function show(id, { customer = null, opener = null, keyboard = false } = {}) {
    const mine = ++turn, known = store.byId.get(id);
    now = id;
    back = opener;
    opened(id, beside());
    let boxes = known ? draw(known, { customer, keyboard }) : null;
    try {
      const answer = await api('/api/staff/jobs-found?job=' + id + (customer ? '&customer=' + encodeURIComponent(customer.id) : ''));
      if (mine !== turn) return;
      boxes ??= draw(asListed(answer.job), { customer, keyboard });
      fill(boxes, answer);
      if (answer.job.status === 'open') read(boxes.text, id, mine);
      else boxes.text.replaceChildren(el('p', { class: 'crm-meta', text: 'The advert is closed.' }));
    } catch (error) {
      if (mine !== turn) return;
      if (!boxes) { now = 0; opened(0); throw error; }
      say(boxes.line, error.message, true);
    }
  }
  return { pane, show, close };
}
