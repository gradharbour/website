// The Pipeline tab of a customer's window (staff-customer-window.js): every role of this customer, as a board with a column for each step or as
// a list that opens on what was applied for. The view is remembered on this computer; somebody who comes for one role or one number gets the list. A row opens to the CV that went out and its score, the advert, the proof, the employer's emails and the forms of the team:
// change the application, record a sent one, put another CV on the role, write down an employer's email. The team decides on roles in the
// Apply queue, and each role links to it.
import { api, applicationLabels, dateLabel, plainText } from '/portal-shared.js';
import { dayLabel, daysAhead, dublinDay, recall, remember } from '/staff-crm-kit.js';
import { cvPanel } from '/staff-cv-panel.js';
import { workBadge, workMenu } from '/staff-give.js';
import { roleStory } from '/staff-timeline.js';
import { boxesOf, canCarry, correctInterviewForm, employerMessageForm, interviewWords } from '/staff-interview.js';
import { interviewPage } from '/staff-interview-page.js';
import { PLACES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { addedText } from '/staff-apply-queue-rules.js';
import { act, chip, cvChip, drop, el, facts, fold, labelled, later, line, miniForm, note, outLink, part, reached, shortList, stageChip, when } from '/staff-customer-kit.js';

const LIMIT = 10;
const ENDED = ['declined', 'closed', 'withdrawn'];
const FILTERS = [['applied', 'Applied', (item) => reached(item).submitted], ['waiting', 'Waiting for the team', (item) => item.stage === 'shortlisted'], ['approved', 'Approved, not sent', (item) => item.stage === 'approved'],
  ['chosen', 'Chosen by the team', (item) => reached(item).approved], ['quiet', 'Waiting for a reply', (item) => item.stage === 'submitted' && !item.answered],
  ['reply', 'Employer replied', (item) => item.answered], ['interview-now', 'At an interview now', (item) => ['submitted', 'interview'].includes(item.status) && reached(item).interview && !reached(item).offer && !item.refused], ['interview', 'Interviews', (item) => reached(item).interview], ['offer', 'Offers', (item) => reached(item).offer],
  ['rejected', 'Unsuccessful', (item) => item.stage === 'rejected'], ['ended', 'Closed, declined or withdrawn', (item) => ENDED.includes(item.stage)], ['all', 'All roles', () => true]];
// The steps of the board. A role stands in one of them, by its stage.
const BOARD = [['decide', 'To decide', ['shortlisted']], ['apply', 'To apply', ['approved']], ['applied', 'Applied', ['submitted', 'reply']], ['interview', 'Interview', ['interview']], ['offer', 'Offer', ['offer']], ['closed', 'Closed', ['rejected', ...ENDED]]];
const CARDS = 20, VIEW = 'gh-customer-pipeline';
const EMAIL = [['received', 'Application received'], ['assessment', 'Assessment'], ['interview', 'Interview invitation'], ['offer', 'Offer'], ['rejection', 'Not progressing'], ['info', 'Employer update']];
const EMAIL_TONE = { interview: 'good', offer: 'good', rejection: 'bad' };
// Where a role stands in the Apply queue while there is something left to do. A role that came while the engine was off is not in it yet.
const QUEUE = { 'ready-to-decide': 'Ready to decide', 'ready-to-apply': 'Ready to apply', 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer' };
// Who has it, while it is work of the team. The badge of the row and the button in it share it.
const workOf = (item, pane) => (QUEUE[item.queue] && item.queue !== 'waiting-customer' ? { kind: 'role', id: item.id, own: item.own, lead: item.lead, person: item.person, title: item.role + ' at ' + item.company, customer: { id: pane.id, name: pane.row.name || pane.row.email } } : null);
const queueLink = (item, text) => el('a', { class: 'button secondary compact', href: '#apply-queue?match=' + encodeURIComponent(item.id), text });
const pdf = (file) => {
  if (!file || !/\.pdf$/i.test(file.name) || file.size > 5 * 1024 * 1024) throw new Error('Choose a PDF up to 5 MB.');
  return { method: 'POST', body: file, headers: { 'content-type': 'application/pdf', 'x-filename': encodeURIComponent(file.name) } };
};

export function jobsTab(pane) {
  return [later(() => pane.ask('progress'), (detail) => jobs(pane, detail), 'the roles'), fold('Add a job', '', () => addForm(pane)), fold('Add several', '', () => later(() => import('/staff-customer-list.js'), (screen) => screen.listForm(pane), 'the form'))];
}

function jobs(pane, { applications, cvLimits }) {
  let roles = applications;
  const wanted = pane.options.job && roles.find((item) => item.id === pane.options.job || item.applicationId === pane.options.job);
  let filter = FILTERS.some(([id]) => id === pane.options.filter) ? pane.options.filter : 'applied';
  if (filter === 'applied' && !roles.some(FILTERS[0][2])) filter = 'all';
  if (wanted && !FILTERS.find(([id]) => id === filter)[2](wanted)) filter = 'all';
  const open = new Set(wanted ? [wanted.id] : []);
  const kept = new Set(); // what was saved just now stays in sight, also when its new state belongs to another list
  let whole = Boolean(wanted);
  let { only } = pane.options; // one week, place or kind of job, when a graph of the Overview was pressed
  const inOnly = (item) => !only || ((!only.from || (item.sentOn >= only.from && item.sentOn <= only.to)) && (!only.place || item.place === only.place) && (!only.kind || item.kind === only.kind));
  if (pane.options.job && !wanted) pane.say('This role is not on the list of this customer any more. It was deleted.', true);

  const select = el('select', { onchange: () => { filter = select.value; whole = false; kept.clear(); show(); } });
  const shows = el('label', {}, 'Show', select);
  const search = el('input', { type: 'search', maxlength: '120', autocomplete: 'off', oninput: () => show() });
  const count = el('p', { class: 'cd-ws-sub', role: 'status' });
  const list = el('div', { class: 'cd-roles' });
  let board = recall(VIEW) === 'board' && !pane.options.job && !pane.options.filter;
  const views = [['List', false], ['Board', true]].map(([text, on]) => el('button', { type: 'button', text, onclick: () => { board = on; remember(VIEW, on ? 'board' : 'list'); show(); } }));
  const wide = new Set(); // columns that show all their cards
  const chosen = el('div', { class: 'cd-ws-inline', hidden: !only }, only && note(only.name), only && act('Show all of them', () => { only = null; chosen.hidden = true; show(); select.focus(); }, { class: 'gh-link-button' }));

  function show() {
    views.forEach((view, index) => view.setAttribute('aria-pressed', String(board === Boolean(index))));
    shows.hidden = board;
    chosen.hidden = board || !only;
    list.classList.toggle('cb-board', board);
    for (const [name, value] of [['tabindex', '0'], ['role', 'group'], ['aria-label', 'The steps, side by side']]) if (board) list.setAttribute(name, value); else list.removeAttribute(name);
    if (board) showBoard(); else showList();
  }
  const finds = (item, text) => !text || plainText(item.company + ' ' + item.role + ' ' + (item.location || '')).includes(text);

  // ---------- The board ----------
  const dayOf = (item) => item.sentOn || dublinDay(new Date(item.timeline[0].date));
  function showBoard() {
    const text = plainText(search.value).trim(), here = roles.filter((item) => finds(item, text)).sort((a, b) => (dayOf(a) < dayOf(b) ? 1 : dayOf(a) > dayOf(b) ? -1 : 0));
    count.textContent = here.length ? '' : roles.length ? 'No role here.' : 'No role found for this customer yet.';
    const at = list.scrollLeft;
    list.replaceChildren(...BOARD.map(([id, name, stages]) => {
      const all = here.filter((item) => stages.includes(item.stage)), whole = wide.has(id) || all.length <= CARDS + 1;
      return el('section', { class: 'cb-col', 'data-step': id, 'aria-labelledby': 'cb-col-' + id }, el('h4', { id: 'cb-col-' + id }, name, el('span', { class: 'cd-group-count', text: String(all.length) })),
        el('ul', {}, (whole ? all : all.slice(0, CARDS)).map(card)), whole ? null : act('Show all ' + all.length, () => { wide.add(id); showBoard(); list.querySelector('[data-step="' + id + '"] li:nth-child(' + (CARDS + 1) + ') .cb-card-open').focus(); }));
    }));
    list.scrollLeft = at;
  }
  function card(item) {
    return el('li', { class: 'cb-card', 'data-role': item.id }, el('button', { type: 'button', class: 'cb-card-open', 'aria-label': item.role + ' at ' + item.company + '. Open the role', onclick: () => pane.go('jobs', { job: item.id }) }, el('strong', { text: item.role }), el('span', { text: item.company })),
      el('div', { class: 'cb-card-foot' }, el('time', { text: dayLabel(dayOf(item)) }), cvChip(item, cvLimits), ...daysAhead(item).map((mark) => chip(...mark)), item.stage === 'reply' || BOARD.at(-1)[2].includes(item.stage) ? stageChip(item) : null, stepMenu(item)));
  }
  // An application gets another status here. A role that was not sent is decided on and sent in the Apply queue.
  function stepMenu(item) {
    const about = 'More for ' + item.role + ' at ' + item.company;
    if (!item.applicationId) return QUEUE[item.queue] ? drop('More', () => el('a', { class: 'cd-pop-item', href: '#apply-queue?match=' + encodeURIComponent(item.id), text: item.stage === 'shortlisted' ? 'Decide in the Apply queue' : 'Open in the Apply queue' }), { quiet: true, name: about }) : null;
    return drop('More', () => Object.entries(applicationLabels).filter(([status]) => status !== item.status).map(([status, label]) => el('button', { type: 'button', class: 'cd-pop-item', text: 'Set to ' + label, onclick: () => setStatus(item, status, label) })), { quiet: true, name: about });
  }
  async function setStatus(item, status, label) {
    if (!window.confirm('Set ' + item.role + ' at ' + item.company + ' to ' + label + '? The customer sees it on their page.')) return;
    pane.say('');
    try {
      await api('/api/staff/applications/' + encodeURIComponent(item.applicationId), { method: 'PATCH', data: { status, previousUpdatedAt: item.updatedAt } });
      roles = (await pane.again('progress')).applications;
      show();
      pane.changed();
      pane.say(item.role + ' at ' + item.company + ' is set to ' + label + '.');
    } catch (error) { pane.say('Not changed: ' + error.message, true); }
    const now = list.querySelector('[data-role="' + CSS.escape(item.id) + '"] .cb-card-open');
    now?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    now?.focus({ preventScroll: true });
  }

  // ---------- The list ----------
  function showList() {
    select.replaceChildren(...FILTERS.map(([id, label, keep]) => [id, label, roles.filter((item) => inOnly(item) && keep(item)).length]).filter(([id, , total]) => total || id === filter || id === 'all').map(([id, label, total]) => el('option', { value: id, text: label + ' (' + total + ')' })));
    select.value = filter;
    const text = plainText(search.value).trim();
    const keep = FILTERS.find(([id]) => id === filter)[2];
    const shown = roles.filter((item) => (inOnly(item) && keep(item)) || kept.has(item.id)).filter((item) => finds(item, text));
    const cut = !whole && shown.length > LIMIT + 1 ? shown.slice(0, LIMIT) : shown;
    count.textContent = shown.length ? '' : roles.length ? 'No role here.' : 'No role found for this customer yet.';
    list.replaceChildren(...cut.map(role), shown.length > cut.length || (whole && shown.length > LIMIT + 1) ? act(whole ? 'Show fewer' : 'Show all ' + shown.length, () => {
      whole = !whole;
      show();
      list.children[whole ? LIMIT : 0]?.querySelector('summary')?.focus();
    }, { 'aria-expanded': String(whole) }) : '');
  }

  // After a save: the roles as the server has them now, with the same row open and the message in it.
  async function saved(item, text) {
    roles = (await pane.again('progress')).applications;
    open.add(item.id);
    kept.add(item.id);
    show();
    pane.changed();
    pane.say(text);
    list.querySelector('[data-role="' + CSS.escape(item.id) + '"] summary')?.focus();
  }

  // A note was added or taken away: only the line with the newest one is drawn again, and the timeline stays as the reader left it.
  async function noted(item) {
    const fresh = (await pane.again('progress').catch(() => null))?.applications;
    if (!fresh) return;
    roles = fresh;
    const now = fresh.find((other) => other.id === item.id);
    const line = list.querySelector('[data-role="' + CSS.escape(item.id) + '"] [data-note]');
    if (now && line) { item.notes = now.notes; line.textContent = now.notes || 'None'; }
  }

  function role(item) {
    const last = reached(item).submitted ? (item.submittedOn ? 'Applied ' + dateLabel(item.submittedOn) : 'Sent by email') : 'Found ' + dateLabel(item.timeline[0].date);
    const work = workOf(item, pane);
    const box = el('details', { class: 'cd-role', 'data-role': item.id, open: open.has(item.id) },
      el('summary', {}, el('span', { class: 'cd-role-what' }, el('strong', { text: item.role }), el('span', { text: item.company + (item.location ? ' · ' + item.location : '') })),
        el('span', { class: 'cd-role-now' }, el('time', { text: last }), ...daysAhead(item).map((mark) => chip(...mark)), cvChip(item, cvLimits), work && workBadge(work), stageChip(item))));
    const fill = () => { if (box.children.length === 1) box.append(...body(item, work)); };
    box.addEventListener('toggle', () => { if (box.open) { open.add(item.id); fill(); } else open.delete(item.id); });
    if (box.open) fill();
    return box;
  }

  function body(item, work) {
    const sent = Boolean(item.applicationId);
    const canCv = !sent && !['declined', 'closed'].includes(item.stage) && !item.unconfirmed;
    const place = el('div', { class: 'cd-role-form' });
    // One form at a time, under the buttons.
    const opens = (text, make, more) => { const button = act(text, () => {
      const form = make(() => { place.replaceChildren(); button.focus(); });
      place.replaceChildren(form);
      form.querySelector('input:not([type=hidden]), select, textarea')?.focus();
    }, more); return button; };
    return [el('div', { class: 'cd-role-body' },
      // The buttons stand above what is loaded: nothing moves them away from under a finger.
      el('div', { class: 'cd-ws-actions' },
        QUEUE[item.queue] ? queueLink(item, item.stage === 'shortlisted' ? 'Decide in the Apply queue' : 'Open in the Apply queue') : null,
        work && workMenu(work),
        sent ? opens('Change', (close) => changeForm(item, close), { 'aria-label': 'Change the application for ' + item.role }) : null,
        sent ? opens('Add an employer email', (close) => messageForm(item, close)) : null,
        item.stage === 'approved' && !sent ? opens('Record as sent', (close) => sentForm(item, close)) : null,
        canCv ? opens(item.cvVersionId ? 'Put another CV on it' : 'Put a CV on it', (close) => cvForm(item, close)) : null), place,
      item.status === 'interview' ? interviewPage(item) : null,
      // Asking for a new CV can take an approval back: then the row says so.
      item.cvVersionId ? cvPanel(item.cvVersionId, { story: false, made: (id, takenBack) => saved(item, 'The CV has its new layout.' + (takenBack ? ' The approval is taken back.' : '')), asked: (takenBack) => { if (takenBack) saved(item, 'A new CV is asked for. The approval is taken back.').catch(() => {}); } }) : null,
      facts([
        ['CV', item.cvVersionId ? '' : 'None on this role yet'],
        ['Fit with their wishes', item.fit ? item.fit.score + ' of 100' + (item.fit.verdict ? ' · ' + item.fit.verdict : '') + (item.fit.flags?.length ? ' · ' + item.fit.flags.join(' · ') : '') : ''],
        ['Apply queue', QUEUE[item.queue] || (item.stage === 'shortlisted' ? el('span', { class: 'cd-ws-inline' }, 'Not in it yet: roles go there when applying is started.',
          act('Overview', () => pane.go('overview'), { class: 'gh-link-button', 'aria-label': 'Go to Overview to start applying' })) : '')],
        ['Cover letter', sent ? (item.coverLetter === 1 ? 'Sent' : item.coverLetter === 0 ? 'Not sent' : 'Not written down') : ''],
        ['Applied by', item.appliedBy === 'customer' ? 'The customer' : ''],
        ['Follow up on', item.followUpOn ? dateLabel(item.followUpOn) : '', item.followUpOn && item.followUpOn <= dublinDay() ? 'warn' : ''],
        ['Interview', item.interview ? interviewWords(boxesOf(item.interview)) : ''],
        ['What they offer', item.status === 'offer' ? item.offerTerms : ''],
        ['Answer until', item.status === 'offer' && item.offerUntil ? dayLabel(item.offerUntil) : '', item.offerUntil && item.offerUntil <= dublinDay() ? 'warn' : ''],
        ['Team note', sent ? el('span', { 'data-note': '', text: item.notes || 'None' }) : ''],
        ['Closed', item.closedAt ? dateLabel(item.closedAt) + (item.closedReason ? ' · ' + item.closedReason : '') : ''],
        ['Links', (item.url && !item.cvVersionId) || item.evidenceUrl ? el('span', { class: 'cd-ws-inline' }, item.url && !item.cvVersionId ? outLink(item.url, 'Job advert') : null, item.evidenceUrl ? outLink(item.evidenceUrl, 'Proof of sending') : null) : ''],
      ]),
      sent ? emails(item, opens) : null, roleStory(item.id, { saved: () => noted(item) }))];
  }

  function emails(item, opens) {
    // The interview is known from the older mailbox reader alone: a correction is written down as a new message.
    const read = item.interview && !item.updates.some((mail) => mail.interview?.day) ? opens('Correct the interview', (close) => messageForm(item, close, boxesOf(item.interview))) : null;
    if (!item.updates.length) return read && el('div', { class: 'cd-ws-actions' }, read);
    // The whole emails stand in the job inbox (staff-mail.js): those of this customer with the name of the employer.
    const inbox = pane.can.has('ops') && item.updates.some((mail) => mail.source === 'email') ? el('a', { class: 'button secondary compact', href: '#employer-emails?' + new URLSearchParams({ customer: pane.id, find: item.company }), text: 'Read the whole emails' }) : null;
    return el('div', { class: 'cd-role-mail' }, el('h4', { text: 'Employer emails' }), (read || inbox) && el('div', { class: 'cd-ws-actions' }, read, inbox), shortList(item.updates.map((mail) => {
      const edit = canCarry(mail.category) && (mail.interview || (mail.category === 'interview' && !read))
        ? opens(mail.interview ? 'Correct the interview' : 'Add the interview', (close) => correctInterviewForm(mail, { saved: (text) => saved(item, text), onCancel: close }), { class: 'gh-link-button', 'aria-label': (mail.interview ? 'Correct the interview of ' : 'Add the interview of ') + (mail.subject || mail.label) }) : null;
      const remove = act('Delete', async () => {
        if (!window.confirm('Delete this employer email from the record? The customer no longer sees it.')) return;
        remove.disabled = true;
        try { await api('/api/staff/application-updates/' + encodeURIComponent(mail.id), { method: 'DELETE' }); await saved(item, 'Employer email deleted.'); }
        catch (error) { remove.disabled = false; pane.say('Not deleted: ' + error.message, true); }
      }, { class: 'gh-link-button', 'aria-label': 'Delete the email ' + (mail.subject || mail.label) });
      // The mailbox reader took it for this. Taken back, the role is where it was before (server/employer-mail.mjs).
      const wrong = mail.source === 'email' ? act('This was wrong', async () => {
        if (!window.confirm('Take this answer back? The role goes back to where it was, and so does the customer’s page.')) return;
        wrong.disabled = true;
        try { await api('/api/staff/employer-emails/undo', { method: 'POST', data: { update: mail.id } }); await saved(item, 'Taken back. This email changes nothing by itself any more.'); }
        catch (error) { wrong.disabled = false; pane.say('Not taken back: ' + error.message, true); }
      }, { class: 'gh-link-button', 'aria-label': 'This was wrong: ' + (mail.subject || mail.label) }) : null;
      return line(mail.subject || mail.label, [[mail.sender, when(mail.receivedAt)].filter(Boolean).join(' · '), mail.interview && interviewWords(mail.interview)], chip(mail.label, EMAIL_TONE[mail.category] || 'info'), edit, wrong, pane.can.has('delete') ? remove : null);
    }), '', 3));
  }

  const changeForm = (item, onCancel) => { const status = labelled('Status', 'status', { options: Object.entries(applicationLabels), value: item.status });
    // An offer has two boxes more. They are sent only while the status is Offer.
    const offer = [labelled('Answer until', 'offerUntil', { kind: 'date', value: item.offerUntil, hint: 'The lead gets a task. Take the day out once they have answered.' }), labelled('What they offer', 'offerTerms', { maxlength: '200', value: item.offerTerms, wide: true })];
    const select = status.querySelector('select'), show = () => { for (const box of offer) box.hidden = box.querySelector('input').disabled = select.value !== 'offer'; };
    select.addEventListener('change', show);
    show();
    return miniForm('Change the application for ' + item.role, el('div', { class: 'cd-fields' },
    status, labelled('Follow up on', 'followUpOn', { kind: 'date', value: item.followUpOn }), ...offer,
    labelled('Link to the proof (https)', 'evidenceUrl', { kind: 'url', maxlength: '2048', value: item.evidenceUrl, wide: true }), labelled('Add a team note', 'note', { kind: 'textarea', rows: '2', maxlength: '1000', wide: true })), 'Save', async (form) => {
    await api('/api/staff/applications/' + encodeURIComponent(item.applicationId), { method: 'PATCH', data: { ...Object.fromEntries(new FormData(form)), previousUpdatedAt: item.updatedAt } });
    await saved(item, 'Application for ' + item.role + ' saved.');
  }, { onCancel }); };

  const messageForm = (item, onCancel, known = null) => employerMessageForm(item, EMAIL, { known, onCancel, saved: (text) => saved(item, text) });

  const sentForm = (item, onCancel) => miniForm('Record ' + item.role + ' as sent', [note(item.cvFilename ? 'CV used: ' + item.cvFilename : 'No CV on this role: put the one you sent on it first, or go on without.'), el('div', { class: 'cd-fields' },
    labelled('Sent on', 'submittedOn', { kind: 'date', required: true, max: dublinDay(), value: dublinDay() }), labelled('Follow up on', 'followUpOn', { kind: 'date' }),
    labelled('Link to the proof (https)', 'evidenceUrl', { kind: 'url', maxlength: '2048', wide: true }), labelled('Team note', 'notes', { kind: 'textarea', rows: '2', maxlength: '1000', wide: true }))], 'Record as sent', async (form) => {
    if (!window.confirm('Was this application sent' + (item.cvFilename ? ' with ' + item.cvFilename : '') + '? The customer sees it as applied.')) return 'Nothing recorded.';
    await api('/api/staff/applications', { method: 'POST', data: { ...Object.fromEntries(new FormData(form)), matchId: item.id, cvVersionId: item.cvVersionId || '' } });
    await saved(item, item.role + ' at ' + item.company + ' recorded as sent.');
  }, { onCancel });

  const cvForm = (item, onCancel) => miniForm('A CV for ' + item.role, labelled('CV as a PDF, up to 5 MB', 'cv', { kind: 'file', accept: '.pdf,application/pdf', required: true }), 'Put it on this role', async (form) => {
    await api('/api/staff/matches/' + encodeURIComponent(item.id) + '/cv', pdf(form.elements.cv.files[0]));
    await saved(item, 'CV saved on ' + item.role + '.' + (item.stage === 'approved' ? ' The role waits for a decision again, with the new CV.' : ''));
  }, { onCancel });

  show();
  if (wanted) setTimeout(() => {
    const row = list.querySelector('[data-role="' + CSS.escape(wanted.id) + '"]');
    row?.classList.add('is-focus');
    row?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  return part('', el('div', { class: 'cd-ws-tools' }, el('div', { class: 'cd-seg cb-views', role: 'group', 'aria-label': 'View' }, views), shows, el('label', { class: 'cd-ws-find' }, 'Find', search)), chosen, count, list);
}

function addForm(pane) {
  // The employers this customer has jobs of already; any other name can be typed.
  let employers = [];
  pane.ask('progress').then(({ applications }) => { employers = [...new Set(applications.map((item) => item.company))].sort((a, b) => a.localeCompare(b)); }, () => {});
  return miniForm('Add a job for this customer', el('div', { class: 'cd-fields' }, pick('Employer', 'company', { choices: () => employers, own: true, maxlength: '160', required: true }), labelled('Role', 'role', { maxlength: '160', required: true }),
    pick('Location', 'location', { choices: PLACES, own: true, maxlength: '160', required: true }), labelled('Link to the advert', 'url', { kind: 'url', maxlength: '2048', required: true }),
    labelled('Why it fits', 'notes', { kind: 'textarea', rows: '2', maxlength: '1000', wide: true })), 'Add the job', async (form) => {
    const { match, queue } = await api('/api/staff/matches', { method: 'POST', data: { ...Object.fromEntries(new FormData(form)), candidateId: pane.id } });
    await pane.again('progress');
    pane.go('jobs', { job: match.id });
    pane.say(addedText(queue));
    pane.changed();
  });
}
