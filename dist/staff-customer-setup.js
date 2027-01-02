// The Details tab of a customer's window (staff-customer-window.js): the customer's own form, filled in by the team when the answers came by
// phone, WhatsApp or email, their CV, and applications on, paused or stopped. It is one record: what the customer changes on their dashboard
// shows here, and what is saved here shows there. What the team saves counts at once. Labels and choices are those of the customer's page
// (dashboard.html; check-customer-window.mjs compares them), and the server checks the answers the same way
// (PUT /api/staff/candidates/:id/details in customer-dashboard.mjs; the switch and the CV in customer-setup.mjs). The facts a CV may use are
// only the team's: draft and confirmed text side by side (engine-staff.mjs).
import { api, dateLabel } from '/portal-shared.js';
import { cvView } from '/staff-cv-view.js';
import { landList, landName } from '/countries.js';
import { DATELESS, landRows, moneyFor, statusFor } from '/land-rows.js';
import { EMPLOYMENT, INDUSTRIES, LANGUAGES, PLACES, PROGRAMMES, ROLES, SUBJECTS, TIMES, TOWNS } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { act, chip, el, fold, labelled, later, line, miniForm, note, part, person, plural, shortList, when } from '/staff-customer-kit.js';

const CHOOSE = ['', 'Choose one'];
const YES_NO = [CHOOSE, ['yes', 'Yes'], ['no', 'No']];
const PAY = { kind: 'number', min: '1', max: '10000000', step: '1', inputmode: 'numeric' };
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'];
// [the answer's name, its label, its box]. The groups are those of the customer's form. choices: a list that can be searched, where anything
// else can be typed too (staff-pick.js); many: several answers in one, with commas between them, as the customer writes them.
const FORM = [
  ['Contact', [['name', 'Full name', { maxlength: '120' }], ['phone', 'Phone', { kind: 'tel', maxlength: '40' }], ['city', 'City or county', { choices: TOWNS, maxlength: '80' }], ['lives', 'Country you live in', { options: [CHOOSE, ...landList()] }],
    ['linkedin', 'LinkedIn profile', { inputmode: 'url', maxlength: '2048', spellcheck: 'false' }], ['portfolio', 'Portfolio or website', { kind: 'url', maxlength: '2048', spellcheck: 'false' }]]],
  ['Right to work', [['country', 'Country you look for work in', { options: landList() }], ['visaType', 'Visa or residence status', { options: [CHOOSE, ['citizen', 'Citizen or permanent resident where I want to work'], ['eu-eea-uk', 'EU, EEA or UK citizen'], ['stamp-4', 'Stamp 4'], ['stamp-1g', 'Stamp 1G'], ['stamp-2', 'Stamp 2'],
    ['critical-skills', 'Critical Skills Employment Permit'], ['general-employment', 'General Employment Permit'], ['other', 'Other'], ['none', 'No permission yet']] }], ['visaExpiry', 'Permission valid until', { kind: 'date' }],
  ['authorised', 'Authorised to work where you apply', { options: YES_NO }], ['sponsorship', 'Sponsorship', { options: [CHOOSE, ['needs', 'I need sponsorship'], ['no', 'I do not need sponsorship']] }],
  ['workRight', 'Note on your right to work', { kind: 'textarea', maxlength: '600', rows: '2', wide: true }]]],
  ['Other countries', [['more', 'Other countries']]],
  ['Job wanted', [['roles', 'Target roles', { choices: ROLES, many: true, maxlength: '400' }], ['locations', 'Locations', { choices: PLACES, many: true, maxlength: '400' }], ['expectedPay', 'Expected salary (EUR per year)', PAY],
    ['noticePeriod', 'Notice period', { options: [CHOOSE, ['immediate', 'Immediate'], ['1-week', '1 week'], ['2-weeks', '2 weeks'], ['1-month', '1 month'], ['2-months', '2 months'], ['3-months', '3 months']] }],
    ['minimumPay', 'Minimum salary (EUR per year)', PAY], ['startDate', 'Earliest start date', { kind: 'date' }],
    ['workModes', 'Work arrangements', { options: [['', 'Any'], ['Remote', 'Remote'], ['Remote, Hybrid', 'Remote or hybrid'], ['Hybrid', 'Hybrid'], ['Hybrid, On-site', 'Hybrid or on-site'], ['On-site', 'On-site']] }],
    ['seniority', 'Experience level', { options: [CHOOSE, ['entry', 'Entry or graduate'], ['mid', 'Mid-level'], ['senior', 'Senior'], ['lead', 'Lead or manager']] }], ['relocate', 'Willing to relocate', { options: YES_NO }],
    ['exclusions', 'Employers to leave out', { choices: 'employers', many: true, maxlength: '1500', wide: true }]]],
  ['Experience and education', [['experience', 'Experience summary', { kind: 'textarea', maxlength: '500', rows: '2', wide: true }], ['facts', 'CV text', { kind: 'textarea', maxlength: '12000', rows: '6', wide: true }],
    ['skills', 'Skills', { kind: 'textarea', maxlength: '1500', rows: '2', wide: true }], ['currentTitle', 'Current job title', { maxlength: '120' }], ['currentEmployer', 'Current employer', { maxlength: '120' }],
    ['educationLevel', 'Highest education', { options: [CHOOSE, ['secondary', 'Secondary school'], ['certificate', 'Certificate or diploma'], ['bachelor', "Bachelor's degree"], ['master', "Master's degree"], ['phd', 'PhD'], ['other', 'Other']] }],
    ['educationSubject', 'Subject', { choices: SUBJECTS, maxlength: '120' }], ['educationSchool', 'College or university', { maxlength: '160' }], ['educationYear', 'Year finished', { kind: 'number', min: '1960', max: '2035', step: '1', inputmode: 'numeric' }],
    ['languages', 'Languages and level']]],
  ['More answers', [['drivingLicence', 'Full driving licence', { options: YES_NO }], ['diversity', 'Diversity questions', { options: [['prefer-not', 'Prefer not to say'], ['answer-own', 'I answer them myself each time']] }]]],
];
// Written down by the team only, for the questions of application forms. The customer's page does not show them.
const TEAM = [['industries', 'Industries', { choices: INDUSTRIES, many: true, maxlength: '400' }], ['commute', 'Longest commute', { maxlength: '300' }], ['employmentTypes', 'Employment types', { choices: EMPLOYMENT, many: true, maxlength: '120' }], ['programmeTypes', 'Programme types', { choices: PROGRAMMES, many: true, maxlength: '120' }],
  ['availability', 'Times they can talk to employers', { choices: TIMES, many: true, maxlength: '500', wide: true }], ['answers', 'Answers to use again', { kind: 'textarea', maxlength: '4000', rows: '3', wide: true }]];
const DONE = { account: 'Account set up', profile: 'Details saved', cv: 'CV uploaded', active: 'Applications started', paused: 'Applications paused', withdrawn: 'Applications stopped' };
const MODE = { active: ['Applications on', 'good'], paused: ['Paused', 'warn'], withdrawn: ['Stopped', 'bad'] };

export function detailsTab(pane) {
  // The facts say how they stand on their line. Without them the rest of the tab is here all the same.
  // Whoever is led to the facts sees them as they are now: a run may have written something since this window was opened.
  return [later(() => Promise.all([pane.ask('details-checklist'), pane.ask('application-service'), pane[pane.options.part === FACTS ? 'again' : 'ask']('facts').catch(() => null)]), ([list, service, known]) => details(pane, list, service, known), 'the details')];
}

function details(pane, list, service, known) {
  const { answers, items } = list;
  // How the answers came in goes on record with everything that is saved in this tab.
  const channel = el('select', {}, service.channels.map(({ value, label }) => el('option', { value, text: label })));
  const remark = el('input', { maxlength: '300', autocomplete: 'off' });
  const told = () => ({ channel: channel.value, note: remark.value.trim() });
  const again = async (text, group = '') => { await Promise.all([pane.again('details-checklist'), pane.again('application-service')]); pane.go('details', { part: group }); pane.say(text); pane.changed(); };
  if (service.deletion) return part('Details', note('This account is being deleted. Nothing can be changed any more.'));

  const needed = (name) => items.filter((item) => item.group === name && item.required && item.status !== 'done');
  // Employers to leave out: those of this customer's own jobs, once they are known.
  let employers = [];
  const groups = [...FORM, ['Only for our team', TEAM]].map(([name, fields]) => {
    const open = needed(name);
    const old = items.filter((item) => item.group === name && item.status === 'out-of-date');
    const given = fields.filter(([key]) => (Array.isArray(answers[key]) ? answers[key].length : answers[key])).length;
    return fold(name, open.length ? chip(open.length + ' needed', 'warn') : old.length ? chip('Out of date', 'warn') : fields[0][0] === 'more' ? (answers.more || []).map((one) => landName(one.country)).join(', ') || 'None' : given ? given + ' of ' + fields.length : 'Empty', () => groupForm(name, fields, old), { open: pane.options.part === name });
  });

  function boxOf(key, label, { choices, ...box }) {
    if (!choices) return labelled(label, key, box);
    if (choices !== 'employers') return pick(label, key, { ...box, choices, own: true });
    const list = pick(label, key, { ...box, choices: () => employers, own: true });
    pane.ask('progress').then(({ applications }) => { employers = [...new Set(applications.map((item) => item.company))].sort((a, b) => a.localeCompare(b)); list.again(); }, () => {});
    return list;
  }
  function groupForm(name, fields, old) {
    const talk = fields.some(([key]) => key === 'languages') ? languageRows(answers.languages) : null, country = answers.country || 'IE', plain = fields.filter(([key]) => !['languages', 'more'].includes(key));
    const lands = plain.length ? null : landRows({ fields: 'cd-fields', button: 'button secondary compact', taken: () => country });
    lands?.fill(answers.more, items);
    const boxes = plain.map(([key, label, box]) => boxOf(key, label, { ...box, value: answers[key] ?? (key === 'country' ? country : ''), hint: old.find((item) => item.key.replace(/-./g, (at) => at[1].toUpperCase()) === key)?.why || '' }));
    const form = miniForm(name, lands ? [note('Only for who looks for work in more than one country. Each one has its own permission and salary.'), lands.rows, el('div', { class: 'cd-ws-actions' }, act('Add a country', () => lands.add()?.focus(), { 'data-add': '' }))] : [el('div', { class: 'cd-fields' }, boxes), talk?.box], 'Save', async (sent) => {
      const values = Object.fromEntries(plain.map(([key]) => [key, sent.elements[key].value.trim()]));
      if (talk) values.languages = talk.read();
      if (lands) values.more = lands.read();
      // The link the form was filled with: a newer one that was saved meanwhile is not lost.
      if ('linkedin' in values) values.linkedinWas = answers.linkedin || '';
      const saved = await api(person(pane.id, 'details'), { method: 'PUT', data: { values, ...told() } });
      await again(!service.permission && saved.service.mode === 'active' ? 'Saved. Everything is there now, so applications are on. The customer got an email.' : name + ' saved. The customer sees it on their dashboard' + (saved.open ? '. ' + plural(saved.open, 'answer') + ' still needed.' : '.'), name);
    });
    for (const key of ['expectedPay', 'minimumPay']) if (form.elements[key]) moneyFor(form.elements[key], country);
    if (form.elements.visaType) visaFields(form.elements);
    return form;
  }

  const { permission, cv } = service;
  const [word, tone] = MODE[permission?.mode] || ['Not started', 'muted'];
  const press = (text, mode, done, more) => { const button = act(text, async () => {
    if (mode === 'withdrawn' && !window.confirm('Stop applications for ' + (pane.row.name || pane.row.email) + '? The customer gets an email.')) return;
    button.disabled = true;
    try {
      await api(person(pane.id, 'application-service'), { method: 'PUT', data: { mode, revision: permission?.revision || 0, ...told(), ...(mode === 'active' ? { ...answers, linkedinWas: answers.linkedin || '' } : {}) } });
      await again(done + ' The customer got an email.');
    } catch (error) { button.disabled = false; pane.say(error.message, true); }
  }, more); return button; };
  const missing = items.filter((item) => item.required && item.status === 'missing').length;
  const ready = cv && !missing;
  const ask = act('Ask the customer by email', async () => {
    ask.disabled = true;
    try {
      const answer = await api(person(pane.id, 'details-checklist/ask'), { method: 'POST', data: {} });
      pane.say(answer.sent ? 'Email sent. It names what is missing or out of date.' : 'They were asked today already. One email a day is enough.');
    } catch (error) { ask.disabled = false; pane.say(error.message, true); }
  });
  return [
    part('', el('div', { class: 'cd-ws-row' }, el('h3', { text: 'Applications' }), chip(word, tone)),
      note(permission ? 'Since ' + when(permission.updatedAt) + '.' : ready ? 'Everything is there.' : 'They start by themselves as soon as the CV and every needed answer is there.'),
      el('div', { class: 'cd-ws-actions' },
        permission?.mode !== 'active' && ready ? press(permission ? 'Start again' : 'Start applications', 'active', 'Applications are on.', { class: 'button primary compact' }) : null,
        permission?.mode === 'active' ? press('Pause', 'paused', 'Applications are paused.') : null,
        permission && permission.mode !== 'withdrawn' ? press('Stop', 'withdrawn', 'Applications are stopped.') : null,
        list.items.some((item) => item.status === 'out-of-date' || (item.required && item.status === 'missing')) ? ask : null)),
    part('', el('div', { class: 'cd-ws-row' }, el('h3', { text: 'Their details' }), missing ? chip(missing + ' needed', 'warn') : list.open ? chip('Out of date', 'warn') : chip('Complete', 'good')),
      el('div', { class: 'cd-ws-tools' }, el('label', {}, 'Details came by', channel), el('label', { class: 'cd-ws-find' }, 'Note for the team', remark)),
      list.twins?.length ? el('div', { class: 'cd-ws-row' }, note(`${list.twins.join(' and ')} ${list.twins.length > 1 ? 'have' : 'has'} the same phone number. Check whose it is before the next form.`), chip('Same phone', 'warn')) : null,
      cvFold(pane, cv, needed('CV'), channel, again), factsFold(pane, known), groups,
      fold(REMEMBERED, '', () => later(() => api(person(pane.id, 'form-answers')), (given) => rememberedView(pane, given), 'the answers'), { open: pane.options.part === REMEMBERED }),
      fold('Email addresses', '', () => later(() => api(person(pane.id, 'addresses')), (given) => addressForm(pane, given), 'the addresses'), { open: pane.options.part === 'Email addresses' }),
      fold('Job mailbox and log-ins', items.find((item) => item.key === 'job-email')?.status === 'done' ? 'Connected' : 'Not connected', () => el('ul', { class: 'cd-cv-list' }, items.filter((item) => item.group === 'Job email').map((item) => mailboxLine(pane, item)))),
      fold('Set-up history', plural(service.setups.length, 'step'), () => shortList(service.setups.map((item) => line(DONE[item.action] || item.action, [when(item.at) + ' · ' + item.staffEmail + ' · ' + (service.channels.find((one) => one.value === item.channel)?.label || item.channel), item.note])), 'The team did nothing here yet.'))),
  ];
}

// The end date is asked only for a status that has one, the note only for "Other", as on the customer's page.
function visaFields(fields) {
  const show = () => {
    statusFor(fields.visaType, fields.country.value);
    const type = fields.visaType.value, dated = Boolean(type) && !DATELESS.includes(type);
    fields.visaExpiry.parentElement.hidden = !dated;
    if (!dated) fields.visaExpiry.value = '';
    fields.workRight.parentElement.hidden = type !== 'other' && !fields.workRight.value;
  };
  for (const one of [fields.visaType, fields.country]) one.addEventListener('change', show);
  show();
}

function languageRows(saved = []) {
  const rows = el('div', { class: 'cd-languages' });
  const add = ({ language = '', level = 'B2' } = {}) => {
    const name = pick('Language', null, { value: language, choices: LANGUAGES, own: true, maxlength: '60' });
    const choice = el('select', { 'aria-label': 'Level' }, LEVELS.map((value) => el('option', { value, text: value === 'native' ? 'Native' : value })));
    choice.value = level;
    const row = el('div', {}, name, choice, act('Remove', () => { row.remove(); more.focus(); }, { 'aria-label': 'Remove this language' }));
    rows.append(row);
    return name.opener;
  };
  const more = act('Add a language', () => { if (rows.children.length < 10) add().focus(); });
  for (const entry of saved || []) add(entry);
  return { box: el('fieldset', { class: 'cd-language-box' }, el('legend', { text: 'Languages and level' }), rows, more),
    read: () => [...rows.children].map((row) => ({ language: row.querySelector('.pick-value').value.trim(), level: row.querySelector('select').value })).filter((entry) => entry.language) };
}

function cvFold(pane, cv, open, channel, again) {
  return fold('CV', open.length ? chip(open[0].status === 'missing' ? 'Needed' : 'Out of date', 'warn') : dateLabel(cv.createdAt), () => [
    cv ? cvView(person(pane.id, 'cv/' + encodeURIComponent(cv.id)), cv.filename) : null,
    miniForm('Upload their CV', labelled(cv ? 'A newer CV as a PDF, up to 5 MB' : 'Their CV as a PDF, up to 5 MB', 'cv', { kind: 'file', accept: 'application/pdf,.pdf', required: true }), 'Upload', async (form) => {
      const file = form.elements.cv.files[0];
      if (!/\.pdf$/i.test(file.name) || file.size > 5 * 1024 * 1024) throw new Error('Choose a PDF up to 5 MB.');
      await api(person(pane.id, 'cv?channel=' + encodeURIComponent(channel.value)), { method: 'POST', body: file, headers: { 'content-type': 'application/pdf', 'X-Filename': encodeURIComponent(file.name) } });
      await again('CV uploaded. The customer sees it on their dashboard.', 'CV');
    }, { tone: cv ? 'secondary' : 'primary' })], { open: pane.options.part === 'CV' });
}

// ---------- Answers for forms ----------
// What a teammate answered on one form and is used for the next ones (server/form-questions.mjs). The team alone sees it.
const REMEMBERED = 'Answers for forms';
function rememberedView(pane, { answers }) {
  const place = el('div', { class: 'cd-later' });
  const save = async (data) => api(person(pane.id, 'form-answers'), { method: 'PUT', data });
  const show = (list, said = '') => {
    place.replaceChildren(...[note('Given once by the team and used again on later forms.'),
      shortList(list.map((item) => answerLine(item)), 'None yet. When a form asks something the details do not say, the answer is kept here.'), said ? note(said) : null].filter(Boolean));
    if (said) { const line = place.lastElementChild; line.setAttribute('role', 'status'); line.tabIndex = -1; line.focus({ preventScroll: true }); }
  };
  function answerLine(item) {
    const row = line(item.question, [item.answer.split('\n').join(', '), when(item.at) + ' · ' + item.by], act('Change', () => {
      const box = item.options.length && item.kind !== 'choices' ? { options: item.options.map((option) => [option, option]) } : item.kind === 'tick' ? { options: [['Yes', 'Ticked'], ['No', 'Left empty']] }
        : { kind: item.kind === 'date' ? 'date' : ['long', 'choices'].includes(item.kind) ? 'textarea' : 'text', maxlength: '4000', required: true, hint: item.kind === 'choices' ? 'One on each line: ' + item.options.join(', ') : '' };
      const form = miniForm('Change the answer', labelled(item.question, 'answer', { value: item.answer, ...box }), 'Save', async (sent) => { show((await save({ id: item.id, answer: sent.elements.answer.value })).answers, 'Saved. The next form gets this answer.'); }, { onCancel: () => form.replaceWith(row) });
      row.replaceWith(form);
      form.elements.answer.focus();
    }, { 'aria-label': 'Change the answer to ' + item.question }), act('Remove', async (event) => {
      event.target.disabled = true;
      try { show((await save({ id: item.id, keep: false })).answers, 'Removed. The next form asks again.'); } catch (error) { event.target.disabled = false; pane.say(error.message, true); }
    }, { 'aria-label': 'Remove the answer to ' + item.question }));
    return row;
  }
  show(answers);
  return place;
}

// ---------- The facts a CV may use ----------
// The tool writes a draft from the CV, a person reads it and confirms it once with one press, and only the confirmed text is given to the tool (engineFactsPage in
// server/engine-staff.mjs). Draft and confirmed text stand side by side; a line the other one does not have is marked.
const FACTS = 'Facts for the CV';
const lineOf = (text) => text.trim().replace(/\s+/g, ' ');
function factsText(title, { text }, other, by) {
  const there = new Set((other?.text ?? text).split('\n').map(lineOf));
  return el('section', { class: 'cd-fact-text' }, el('h4', { text: title }), note(by),
    el('div', { class: 'cd-fact-lines', tabindex: '0', role: 'region', 'aria-label': title }, text.split('\n').map((line) => (!lineOf(line) || there.has(lineOf(line)) ? el('p', { text: line })
      : el('p', {}, el('mark', { text: line }), el('span', { class: 'c-sr', text: ' (only in this text)' }))))));
}
function factsFold(pane, known) {
  const label = !known ? '' : known.state === 'check' ? chip('To check', 'warn') : known.state === 'confirmed' ? 'Confirmed ' + dateLabel(known.confirmed.at) : 'None yet';
  const asked = pane.options.part === FACTS;
  const box = fold(FACTS, label, () => later(() => pane.ask('facts'), (page) => {
    // Somebody was led here: the window goes to this part, down to the button, however long the text is.
    if (asked) requestAnimationFrame(() => { box.scrollIntoView({ block: 'start' }); box.querySelector('[data-confirm]')?.scrollIntoView({ block: 'nearest' }); });
    return factsView(pane, page);
  }, 'the facts'), { open: asked });
  return box;
}
// The words go on a line of their own under the skills, where the CV may use them. A text without that part gets one.
export function withWords(text, words) {
  const lines = text.trimEnd().split('\n'), line = '- ' + words.join(', '), start = lines.findIndex((one) => /^##\s.*\bskills?\b/i.test(one));
  if (start < 0) return [...lines, '', '## Skills', line].join('\n');
  let end = lines.findIndex((one, index) => index > start && /^##?\s/.test(one));
  if (end < 0) end = lines.length;
  while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
  return [...lines.slice(0, end), line, ...lines.slice(end)].join('\n');
}
// Skills that adverts ask for and no fact proves (asked: engineFactsAsked in server/engine-staff.mjs). Somebody presses the ones that are true, and nothing else goes in.
function wordsPart(asked, add) {
  const chosen = new Set();
  const press = act('Choose what is true', async () => {
    press.disabled = true;
    try { await add([...chosen]); } catch (error) { said.textContent = error.message; said.toggleAttribute('data-error', true); press.disabled = false; }
  }, { class: 'button primary compact', 'data-words': '', disabled: true });
  const said = el('p', { class: 'cd-said', role: 'status' });
  const button = ({ word, roles }) => {
    const one = el('button', { type: 'button', class: 'cd-word', 'aria-pressed': 'false', 'aria-label': word + ', ' + plural(roles, 'job'), onclick: () => {
      if (!chosen.delete(word)) chosen.add(word);
      one.setAttribute('aria-pressed', String(chosen.has(word)));
      press.disabled = !chosen.size;
      press.textContent = chosen.size ? 'Add ' + plural(chosen.size, 'true skill') : 'Choose what is true';
    } }, el('span', { text: word }), roles > 1 ? el('small', { text: String(roles) }) : null);
    return one;
  };
  return part('Adverts ask for this', note('No fact says these yet, so the jobs wait: their CV would score too low. Press only what this person has really done. The number says how many jobs ask for it.'),
    el('div', { class: 'cd-words', role: 'group', 'aria-label': 'Skills that adverts ask for' }, asked.map(button)), el('div', { class: 'cd-ws-actions' }, press), said);
}
function factsView(pane, page) {
  const { state, version, cv, open, asked = [], ask, draft, confirmed } = page, check = state === 'check';
  // Written here and refused, because the facts changed meanwhile: it stands in the box again, beside the new text.
  const written = pane.written;
  pane.written = null;
  const save = async (text, confirm, added = false) => {
    let told = added ? 'Added. The jobs that waited for it are tried again with the next run.' : confirm ? 'Confirmed. The next CV is written from these facts.' : 'Saved as the draft. Read it, then confirm it.', wrong = false;
    try {
      const { goesOn, cvsWrong: n } = await api(person(pane.id, 'facts'), { method: 'PUT', data: { version, text, ...(confirm ? { confirm } : {}) } });
      if (goesOn) told = (added ? 'Added' : 'Confirmed') + '. The next free computer goes on with this customer now.';
      if (n) told += ' ' + (n === 1 ? '1 waiting CV says' : n + ' waiting CVs say') + ' something else about the jobs now. Nobody gets ' + (n === 1 ? 'it' : 'them') + ': ask for a new one.';
    }
    catch (error) {
      if (error.status !== 409) throw error; // the text stays where it is, with the reason under it
      [told, wrong] = [error.message + (confirm ? '' : ' Yours is still in the box below.'), true];
      if (!confirm) pane.written = text;
    }
    pane.go('details', { part: FACTS }); // and it asks for them anew
    pane.say(told, wrong);
    pane.changed();
  };
  const press = act('Confirm', async () => {
    press.disabled = true;
    try { await save(draft.text, true); } catch (error) { press.disabled = false; pane.say(error.message, true); }
  }, { class: 'button primary compact', 'data-confirm': '', disabled: open.length || ask ? true : null });
  const change = () => {
    const form = miniForm('The facts', labelled('One fact on each line', 'facts', { kind: 'textarea', rows: '12', maxlength: '60000', required: true, value: written ?? (check ? draft : confirmed)?.text ?? '' }), 'Save as the draft',
      (sent) => save(sent.elements.facts.value, false), { tone: 'secondary' });
    return form;
  };
  return [
    note(!check && !confirmed ? 'There is no draft yet. The tool makes one from the CV, and a person confirms it here.'
      : !check ? 'The tool writes CVs from this text only.'
        : confirmed ? 'If nobody confirms the draft, CVs are written from the confirmed text, as before.' : 'This is what the customer’s own CV and form say. Read it once and press Confirm. No CV is written before that.'),
    check && draft.cvId && cv && draft.cvId !== cv.id ? note('The customer has sent another CV since this draft was made.') : null,
    check && open.length ? [el('p', { class: 'cd-ws-sub', text: 'Settle these lines first, under "Change the text":' }), el('ul', { class: 'cd-needs' }, open.map((text) => el('li', { text })))] : ask ? el('p', { class: 'cd-ws-sub', text: ask }) : null, // a job that no check can read (server/fact-jobs.mjs)
    check || confirmed ? el('div', { class: 'cd-fact-pair' }, check ? factsText('Draft', draft, confirmed, 'From ' + when(draft.at)) : null, confirmed ? factsText('Confirmed', confirmed, check ? draft : null, when(confirmed.at) + ' by ' + confirmed.by) : null) : null,
    check ? el('div', { class: 'cd-ws-actions' }, press) : null,
    // What is confirmed stays confirmed. A draft is still to be read, so the words go into the draft.
    asked.length && (check || confirmed) ? wordsPart(asked, (words) => save(withWords((check ? draft : confirmed).text, words), !check, !check)) : null,
    fold(check || confirmed ? 'Change the text' : 'Write the facts yourself', '', change, { open: written != null }),
  ].flat().filter(Boolean);
}

// The two addresses of a customer, the same boxes as on their page. The personal one gets nothing before its owner used the link we send there.
const LINK = { sent: 'Saved. A link to confirm it went to the personal address.', wait: 'A link went there already. Please wait before the next one.', failed: 'The link was not sent. Please try again later.' };
function addressForm(pane, given) {
  const place = el('div', { class: 'cd-later' });
  const show = (now, said = '') => {
    const state = now.personalEmail ? el('div', { class: 'cd-ws-row' }, chip(now.personalConfirmed ? 'Confirmed' : 'Not confirmed', now.personalConfirmed ? 'good' : 'warn'), now.personalConfirmed ? null : again) : null;
    place.replaceChildren(...[miniForm('Email addresses', [el('div', { class: 'cd-fields' },
      labelled('Email for applications', 'jobsEmail', { kind: 'email', value: now.jobsEmail, maxlength: '254', hint: 'On the CV and in forms. Empty means the address they log in with.' }),
      labelled('Personal email (optional)', 'personalEmail', { kind: 'email', value: now.personalEmail, maxlength: '254', hint: 'Gets a copy of the weekly and monthly reports.' })), state], 'Save', async (form) => {
      // Only the box that was changed is sent, so an old page does not bring an old address back.
      const changed = ['jobsEmail', 'personalEmail'].map((name) => [name, form.elements[name].value.trim()]).filter(([name, value]) => value !== now[name]);
      const answer = await api(person(pane.id, 'addresses'), changed.length ? { method: 'PUT', data: Object.fromEntries(changed) } : {});
      show(answer, answer.mail ? LINK[answer.mail] : 'Saved.');
      pane.changed();
    }), said ? note(said) : null].filter(Boolean));
    if (said) { const line = place.lastElementChild; line.setAttribute('role', 'status'); line.tabIndex = -1; line.focus({ preventScroll: true }); }
  };
  const again = act('Send the link again', async () => {
    again.disabled = true;
    try { const answer = await api(person(pane.id, 'addresses/again'), { method: 'POST', data: {} }); show(answer, answer.personalConfirmed ? 'It is confirmed.' : answer.mail === 'sent' ? 'The link went out again.' : LINK[answer.mail]); }
    catch (error) { pane.say(error.message, true); }
    again.disabled = false;
  });
  show(given);
  return place;
}

// The mailbox is connected by the customer (Google asks its owner). The team ticks the one thing it tests itself.
function mailboxLine(pane, item) {
  const done = item.status === 'done';
  const tick = item.key === 'job-email-linkedin' ? act(done ? 'Not any more' : 'Done', async () => {
    tick.disabled = true;
    try { await api(person(pane.id, 'details-checklist/tick'), { method: 'POST', data: { item: item.key, done: !done } }); await pane.again('details-checklist'); pane.go('details'); pane.say('Saved.'); }
    catch (error) { tick.disabled = false; pane.say(error.message, true); }
  }, { 'aria-label': (done ? 'Clear: ' : 'Done: ') + item.label }) : null;
  return line(item.label, done ? null : item.key === 'job-email' ? 'Connect it under Account, "Job mailbox".' : item.why, chip(done ? 'Done' : 'Open', done ? 'good' : 'muted'), tick);
}
