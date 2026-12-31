// Details: the customer's CV, the answers our team needs for application forms, and the settings: applications on or off, which emails to get,
// the email addresses, the job-search mailbox, and the account's data. Each part of the form is saved on its own (PUT /api/me/details saves what is sent). Saving is
// all the customer does: our team decides on every role and every CV. The save that completes the details turns applications on.
import { api, byId, dateLabel, own, run, tell, viewing } from '/portal-shared.js';
import { chip, el, have, me, plural, problem, read, saveTips, set, sure, toast, use, weApply } from '/customer-kit.js';
import { landName } from '/countries.js';
import { DATELESS, fillLands, IRISH, landRows, moneyFor, moneyWords, statusFor } from '/land-rows.js';

const view = byId('profile');
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'];
const filled = {}; // the answers the page shows as saved
const answerOf = (item) => item.key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

// ---------- The form ----------
// One group is one fold with its own form and Save. edits counts what was typed: while something is not saved, a newer answer from the server
// leaves the group alone.
const groups = [...view.querySelectorAll('[data-group]')].map((box) => ({ box, name: box.dataset.group, form: box.querySelector('form'), edits: 0, saved: 0 }));
const typing = (group) => group.edits !== group.saved;
const fieldsOf = (group) => [...group.form.elements].filter((field) => field.name);

const languageRows = byId('language-rows');
function addLanguage({ language = '', level = 'B2' } = {}) {
  if (languageRows.children.length >= 10) return null;
  const name = el('input', { type: 'text', maxlength: '60', 'aria-label': 'Language', value: language });
  const select = el('select', { 'aria-label': 'Level' }, LEVELS.map((value) => el('option', { value, text: value === 'native' ? 'Native' : value })));
  select.value = level;
  const row = el('div', { class: 'cp-language' }, name, select, el('button', { type: 'button', class: 'button secondary compact', 'aria-label': 'Remove this language', text: 'Remove', onclick: () => {
    row.remove();
    languageRows.dispatchEvent(new Event('input', { bubbles: true }));
    byId('language-add').focus();
  } }));
  languageRows.append(row);
  return name;
}
const languages = () => [...languageRows.children].map((row) => ({ language: row.querySelector('input').value.trim(), level: row.querySelector('select').value })).filter((entry) => entry.language);
byId('language-add').addEventListener('click', () => addLanguage()?.focus());

// The first country has its answers in "Right to work" and "Job wanted". Every further one has a row with its own.
for (const select of view.querySelectorAll('[name="lives"], [name="country"]')) fillLands(select);
const lands = landRows({ fields: 'cp-fields', button: 'button secondary compact', taken: () => filled.country || 'IE' });
byId('land-rows').append(lands.rows);
byId('land-add').addEventListener('click', () => lands.add()?.focus());

function fill(group) {
  for (const field of fieldsOf(group)) {
    const value = String(filled[field.name] ?? '');
    // A saved answer that is not in the list any more stays an answer.
    if (field.tagName === 'SELECT' && value && ![...field.options].some((option) => option.value === value)) field.append(el('option', { value, text: value }));
    field.value = value;
    if (field.name === 'country' && !value) field.value = 'IE';
    if (field.tagName === 'SELECT' && field.selectedIndex < 0) field.selectedIndex = 0; // a list without an empty line starts with its first one
    if (/Pay$/.test(field.name)) moneyFor(field, filled.country || 'IE');
  }
  if (group.form.contains(languageRows)) {
    languageRows.replaceChildren();
    for (const entry of filled.languages || []) addLanguage(entry);
  }
  if (group.form.contains(lands.rows)) lands.fill(filled.more, have('details').items);
  if (group.form.elements.visaType) showVisa();
}

// The end date is asked only for a status that has one, the note only for "Other", which says nothing by itself.
const visa = view.querySelector('[data-group="Right to work"] form').elements;
function showVisa() {
  statusFor(visa.visaType, visa.country.value);
  const type = visa.visaType.value;
  const dated = Boolean(type) && !DATELESS.includes(type);
  visa.visaExpiry.parentElement.hidden = !dated;
  visa.visaExpiry.required = dated;
  if (!dated) visa.visaExpiry.value = '';
  const noted = type === 'other' || Boolean(visa.workRight.value);
  visa.workRight.parentElement.hidden = !noted;
  visa.workRight.required = type === 'other';
  byId('visa-source').hidden = !IRISH.includes(type);
}
for (const one of [visa.visaType, visa.country]) one.addEventListener('change', showVisa);

const openItems = (group) => have('details').items.filter((item) => item.group === group.name && item.required && item.status !== 'done');
const inWords = (field) => {
  const value = filled[field.name];
  if (field.tagName === 'SELECT') return field.selectedOptions[0]?.textContent;
  return field.type === 'date' ? dateLabel(value) : /Pay$/.test(field.name) ? moneyWords(value, filled.country || 'IE') : String(value);
};
// What a closed group shows: how much is missing, or its main answers.
const MAIN = { Contact: ['name', 'phone', 'city'], 'Right to work': ['country', 'visaType', 'visaExpiry'], 'Other countries': [], 'Job wanted': ['roles', 'locations', 'expectedPay'],
  'Experience and education': ['educationLevel', 'educationSubject', 'educationSchool'], 'More answers': [] };
function showGroup(group) {
  const open = openItems(group);
  const words = MAIN[group.name].filter((name) => filled[name]).map((name) => inWords(group.form.elements[name]));
  if (group.form.contains(lands.rows)) words.push(...(filled.more || []).map((one) => landName(one.country)));
  group.box.querySelector('.cp-fold-now').replaceChildren(open.length ? chip(open.length + ' needed', 'warn') : words.join(' · '));
  // Under a field: why it is out of date.
  for (const note of group.form.querySelectorAll('.cp-why')) note.remove();
  for (const item of have('details').items) if (item.group === group.name && item.status === 'out-of-date') {
    group.form.elements[answerOf(item)]?.after(el('small', { class: 'cp-why', text: item.why }));
  }
}

function openGroup(group) {
  group.box.open = true;
  group.box.scrollIntoView({ block: 'start' });
  fieldsOf(group)[0]?.focus({ preventScroll: true });
}

for (const group of groups) {
  const said = group.form.querySelector('.portal-feedback');
  group.form.addEventListener('input', () => { group.edits += 1; });
  group.form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(group.form, said, async () => {
      const values = Object.fromEntries(fieldsOf(group).map((field) => [field.name, field.value.trim()]));
      if (group.form.contains(languageRows)) values.languages = languages();
      if (group.form.contains(lands.rows)) values.more = lands.read();
      if ('linkedin' in values) values.linkedinWas = filled.linkedin || ''; // so a newer link that our team saved meanwhile is not lost
      const edits = group.edits;
      const off = have('details').service.mode === null;
      const details = await api('/api/me/details', { method: 'PUT', data: { values } });
      group.saved = edits;
      set('details', details);
      read('progress', { fresh: true }).catch(() => {});
      const next = groups.find((other) => other !== group && openItems(other).length);
      tell(said, typing(group) ? 'Saved. What you typed since then is not saved yet.' : off && details.service.mode === 'active' ? 'Saved. We have everything we need, so applications are on.' : 'Saved.', false, !typing(group));
      if (next) said.append(' ', el('button', { type: 'button', class: 'cp-link', text: 'Next: ' + next.name + ' ›', onclick: () => { group.box.open = false; openGroup(next); } }));
    });
  });
}
addEventListener('beforeunload', (event) => { if (groups.some(typing)) event.preventDefault(); });

// ---------- The CV ----------
const cvSaid = byId('cv-said');
const cvInput = byId('cv-upload');
const cvPath = (id) => '/api/cv/' + encodeURIComponent(id);
const removeCv = byId('cv-remove');
const removeSure = sure(removeCv, { question: 'Remove your CV?', text: 'We cannot apply without one.', yes: 'Yes, remove', no: 'Keep it', run: async () => {
  try {
    await api(cvPath(have('details').cv.id), { method: 'DELETE' });
    cvSaid.hidden = true; // "CV uploaded." is not true any more
    toast('Your CV is removed.');
    await read('details', { fresh: true });
    cvInput.focus();
  } catch (error) { tell(cvSaid, error.message, true); }
} });
byId('cv-actions').after(removeSure);

function showCv({ cv, items }) {
  byId('cv-now').replaceChildren(...(cv ? [el('span', { class: 'cp-pdf', 'aria-hidden': 'true', text: 'PDF' }),
    el('div', {}, el('strong', { text: cv.filename }), el('span', { class: 'cp-small', text: 'Uploaded ' + dateLabel(cv.createdAt) }))]
    : [el('p', { text: 'Upload your CV as a PDF. Our team tailors it for each role.' })]));
  const why = items.find((item) => item.key === 'cv' && item.status === 'out-of-date')?.why;
  if (why) byId('cv-now').append(el('p', { class: 'cp-why', text: why }));
  const download = byId('cv-download');
  download.hidden = !cv;
  if (cv) download.href = own(cvPath(cv.id));
  removeCv.hidden = !cv || me.fixed;
  if (removeCv.hidden) removeSure.hidden = true;
  byId('cv-choose').textContent = cv ? 'Replace' : 'Choose a PDF';
  byId('cv-read').hidden = !cv || viewing;
}

cvInput.addEventListener('change', async () => {
  const file = cvInput.files[0];
  if (!file) return;
  cvInput.disabled = true;
  try {
    if (!file.name.toLowerCase().endsWith('.pdf')) throw new Error('Choose a PDF file.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Choose a PDF no larger than 5 MB.');
    tell(cvSaid, 'Uploading…');
    const off = have('details').service.mode === null;
    await api('/api/cv', { method: 'POST', headers: { 'content-type': 'application/pdf', 'x-filename': encodeURIComponent(file.name) }, body: file, timeout: 120000 });
    await read('details', { fresh: true }).catch(() => {});
    tell(cvSaid, off && have('details').service.mode === 'active' ? 'CV uploaded. We have everything we need, so applications are on.' : 'CV uploaded.', false, true);
  } catch (error) { tell(cvSaid, error.message, true); }
  cvInput.value = '';
  cvInput.disabled = me.fixed;
});

// What the reader of PDFs (cv-score.js) says in one word, as a sentence with the way out.
const CV_WORDS = { password: 'This PDF is locked with a password. Upload one without a password, or type your details.',
  load: 'The CV reader did not load. Check your connection and try again.', pdf: 'This PDF could not be read. Upload it again as a new PDF, or type your details.' };

// "Fill in from my CV": the text of the uploaded PDF, read in this browser, into the boxes that are empty. The customer checks and saves it.
byId('cv-read').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const group = groups.find(({ form }) => form.contains(button));
  const said = group.form.querySelector('.portal-feedback');
  const { facts, skills, experience } = group.form.elements;
  button.disabled = true;
  tell(said, 'Reading your CV…');
  try {
    const { cv } = have('details');
    const response = await fetch(own(cvPath(cv.id)), { signal: AbortSignal.timeout(30000), credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Your CV could not be opened. Please try again.');
    const { text, pages } = await globalThis.HBScore.readFile(new File([await response.blob()], cv.filename, { type: 'application/pdf' }))
      .catch((error) => { throw new Error(CV_WORDS[error.message] || CV_WORDS.pdf); });
    const words = text.trim();
    if (!words) throw new Error('This PDF is a picture, so its text cannot be read. Type or paste your details instead.');
    if (pages > 8 || words.length > 12000) throw new Error('This CV is too long to read here. Paste the parts that matter instead.');
    // The line under a heading. The text has empty lines wherever the PDF has some space.
    const lines = words.split('\n').map((line) => line.trim()).filter(Boolean);
    const under = (heading, most) => { const at = lines.findIndex((line) => heading.test(line)); const line = (at >= 0 && lines[at + 1]) || ''; return line.includes(' ') && line.length <= most ? line : ''; };
    if (facts.value.trim() && facts.value.trim() !== words) {
      // Older text is there already: the customer decides.
      tell(said, 'The box “CV text” has an older text. ');
      said.append(el('button', { type: 'button', class: 'cp-link', text: 'Use the text of my new CV', onclick: () => {
        facts.value = words;
        group.edits += 1;
        tell(said, 'The new text is in the box. Check it, then save.');
        facts.focus();
      } }));
    } else {
      facts.value = words;
      skills.value ||= under(/^(?:technical |key )?skills:?$/i, 1500);
      experience.value ||= under(/^(?:professional )?(?:summary|profile):?$/i, 500);
      const contact = groups.find(({ name }) => name === 'Contact');
      if (!contact.form.elements.name.value && /^[\p{L} .'-]{3,70}$/u.test(lines[0])) { contact.form.elements.name.value = lines[0]; contact.edits += 1; }
      group.edits += 1;
      tell(said, 'Filled in from your CV. Check it, remove what employers should not see, then save.');
    }
  } catch (error) { tell(said, error.message, true); }
  button.disabled = false;
});

// ---------- Applications on or off ----------
const modeSaid = byId('mode-said');
const pause = byId('mode-pause');
const stop = byId('mode-stop');
const start = byId('mode-start');
async function setMode(mode, words) {
  try {
    await api('/api/application-service', { method: 'PUT', data: { mode, revision: have('details').service.revision, ...(mode === 'active' ? { resume: true } : {}) } });
    toast(words);
  } catch (error) { tell(modeSaid, error.message, true); }
  await read('details', { fresh: true }).catch(() => {});
  [start, pause, stop].find((button) => !button.hidden)?.focus();
}
for (const [button, mode] of [[pause, 'paused'], [start, 'active']]) {
  button.addEventListener('click', async () => {
    button.disabled = true;
    modeSaid.hidden = true;
    await setMode(mode, mode === 'paused' ? 'Applications are paused.' : have('details').service.mode ? 'Applications are on again.' : 'Applications are on.');
    button.disabled = false;
  });
}
const stopSure = sure(stop, { question: 'Stop all applications?', text: 'We stop applying for you. You can start again here at any time.', yes: 'Yes, stop', no: 'Keep going', run: () => setMode('withdrawn', 'Applications are stopped.') });
byId('mode-actions').after(stopSure);

const goes = ({ goesOn }) => 'Your account will be deleted on ' + dateLabel(goesOn);
function showMode({ service, deletion, goesOn, cv, complete }) {
  const services = have('progress')?.services;
  const support = services?.filter((item) => item.service === 'application-support') || [];
  const running = !services || support.some((item) => item.state === 'active');
  const ended = support.find((item) => item.state !== 'active');
  const { mode } = service;
  const [label, tone, text] = deletion ? ['Stopped', 'muted', goesOn ? goes({ goesOn }) + '.' : 'You asked us to delete your account data, so we stopped applying.']
    : !running ? ['Not running', 'muted', ended ? 'Your Application Support ended on ' + dateLabel(ended.endedOn) + '.' : 'You have no active Application Support.']
      : mode === 'active' && !cv ? ['Waiting', 'warn', 'We go on as soon as your CV is here.']
        : mode === 'active' ? ['On', 'good', 'Our team finds roles, prepares your documents and sends your applications.']
          : mode === 'paused' ? ['Paused', 'warn', 'Nothing is sent until you start again.']
            : mode === 'withdrawn' ? ['Stopped', 'muted', 'Nothing more is sent. You can start again at any time.']
              : ['Not on yet', 'warn', complete ? 'We have everything we need. Press Start, and our team begins.' : 'They start by themselves when your CV and details are complete.'];
  byId('mode-now').replaceChildren(chip(label, tone));
  const words = byId('mode-words');
  words.textContent = text + (service.setBy && !deletion && running ? ' Set by our team on ' + dateLabel(service.setBy.at) + '.' : '');
  if (!running && !deletion) words.append(' ', el('a', { href: '#support', text: 'Ask us about it' }));
  const changes = running && !deletion && !me.fixed;
  pause.hidden = !changes || mode !== 'active';
  stop.hidden = !changes || !['active', 'paused'].includes(mode);
  start.hidden = !changes || !cv || mode === 'active' || (!mode && !complete);
  start.textContent = mode ? 'Start again' : 'Start';
  if (stop.hidden) stopSure.hidden = true;
}

// ---------- Addresses, mailbox, data ----------
// The two addresses, read when the part is opened. A personal one gets nothing before the link we sent there was used.
const addresses = byId('addresses');
const addressesSaid = byId('addresses-said');
const waits = byId('personal-waits');
const LINK = { sent: 'We sent a link to your personal address. Open it there to confirm.', wait: 'A link is on its way already. Please look in your mailbox, also under spam.', failed: 'We could not send the link. Please try again later.' };
let addressesShown = {};
function showAddresses(answer) {
  addressesShown = answer;
  for (const name of ['jobsEmail', 'personalEmail']) addresses.elements[name].value = answer[name];
  waits.hidden = !answer.personalEmail || answer.personalConfirmed;
  addresses.hidden = false;
}
byId('your-emails').addEventListener('toggle', async (event) => {
  if (!event.target.open || !addresses.hidden) return;
  try { showAddresses(await api('/api/me/addresses')); addressesSaid.hidden = true; } catch (error) { tell(addressesSaid, error.message, true); }
});
addresses.addEventListener('submit', (event) => {
  event.preventDefault();
  run(addresses, addressesSaid, async () => {
    // Only the box that was changed is sent: a page that stands open since yesterday does not bring an old address back.
    const changed = ['jobsEmail', 'personalEmail'].map((name) => [name, addresses.elements[name].value.trim()]).filter(([name, value]) => value !== addressesShown[name]);
    const answer = changed.length ? await api('/api/me/addresses', { method: 'PUT', data: Object.fromEntries(changed) }) : await api('/api/me/addresses');
    showAddresses(answer);
    tell(addressesSaid, answer.mail ? 'Saved. ' + LINK[answer.mail] : 'Saved.', answer.mail === 'failed', true);
    read('details', { fresh: true }).catch(() => {});
  });
});
byId('personal-again').addEventListener('click', async ({ target }) => {
  target.disabled = true;
  try {
    const answer = await api('/api/me/addresses/again', { method: 'POST', data: {} });
    waits.hidden = answer.personalConfirmed;
    tell(addressesSaid, answer.personalConfirmed ? 'It is confirmed.' : LINK[answer.mail], answer.mail === 'failed');
  } catch (error) { tell(addressesSaid, error.message, true); }
  target.disabled = false;
});

// Tips and offers by email: saved with the tick itself, so it stands under the Save of the addresses.
const tips = byId('tips-on');
tips.addEventListener('change', async () => {
  tips.disabled = true;
  try { await saveTips(tips.checked); } catch (error) { tips.checked = !tips.checked; tell(addressesSaid, error.message, true); }
  tips.disabled = false;
  tips.focus();
});
function showTips(details) {
  byId('tips-line').hidden = details.deletion;
  tips.checked = details.tips.on;
}

const boxSaid = byId('mailbox-said');
const connect = byId('mailbox-connect');
const disconnect = byId('mailbox-disconnect');
function showMailbox({ mailbox, items }) {
  byId('mailbox').hidden = !mailbox.available && !mailbox.connected;
  byId('mailbox-now').textContent = mailbox.connected ? 'Connected: ' + mailbox.address : 'Not connected.';
  connect.hidden = !mailbox.available || mailbox.connected || me.fixed;
  disconnect.hidden = !mailbox.connected || me.fixed;
  // Two ticks that only the customer can give, when our team asks for them.
  byId('mailbox-ticks').replaceChildren(...items.filter((item) => ['indeed-job-email', 'linkedin-forwarded'].includes(item.key)).map((item) => {
    const box = el('input', { type: 'checkbox', disabled: me.fixed });
    box.checked = item.status === 'done';
    box.addEventListener('change', async () => {
      box.disabled = true;
      try { set('details', await api('/api/me/details/tick', { method: 'POST', data: { item: item.key, done: box.checked } })); } catch (error) {
        box.checked = !box.checked;
        box.disabled = false;
        tell(boxSaid, error.message, true);
      }
    });
    return el('label', { class: 'cp-tick' }, box, item.label);
  }));
}
connect.addEventListener('click', async () => {
  connect.disabled = true;
  try {
    const { url } = await api('/api/application-service/mailbox/connect', { method: 'POST' });
    if (new URL(url).origin !== 'https://accounts.google.com') throw new Error('Google is not available right now. Please try again later.');
    location.assign(url);
  } catch (error) {
    tell(boxSaid, error.message, true);
    connect.disabled = false;
  }
});
disconnect.addEventListener('click', async () => {
  disconnect.disabled = true;
  try {
    const { providerRevoked } = await api('/api/application-service/mailbox/disconnect', { method: 'POST' });
    await read('details', { fresh: true });
    boxSaid.hidden = true;
    toast(providerRevoked ? 'Disconnected. Our access is removed at Google too.' : 'Disconnected. You can also remove our access in your Google account.');
  } catch (error) { tell(boxSaid, error.message, true); }
  disconnect.disabled = false;
});
// Back from Google: /dashboard?mailbox=connected#mailbox. The address loses the note, so a reload does not say it again.
const address = new URL(location.href);
const came = address.searchParams.get('mailbox');
if (came) {
  address.searchParams.delete('mailbox');
  history.replaceState(null, '', address);
  tell(boxSaid, { connected: 'Your job-search mailbox is connected.', wrong: 'This is another Gmail than the one we apply with. Please try again and choose that address at Google.',
    unticked: 'Reading your mail was not allowed at Google. Please try again and tick the box for Gmail.', taken: 'This address can not be connected. Please write to us.', expired: 'That took too long. Please try again.' }[came] || 'The mailbox is not connected. Please try again.', came !== 'connected');
  byId('mailbox').open = true;
}

// Whoever never had a service can leave for now: nothing is lost, and logging in brings the account back. They are logged out, and the page after that says so (site-v3.js).
const leave = byId('leave-account');
leave.addEventListener('submit', (event) => {
  event.preventDefault();
  run(leave, byId('leave-said'), async () => {
    await api('/api/application-service/deletion', { method: 'POST', data: { leave: true } });
    try { sessionStorage.setItem('left-for-now', '1'); } catch {} // a browser without storage says only that they are logged out
    byId('signout').requestSubmit();
  });
});

// Whoever has or had a service asks our team, which deletes the account. Everybody else's goes by itself on a day four weeks later, and can be kept until then.
const deletion = byId('delete-account'), asked = byId('delete-asked'), keep = byId('delete-keep');
deletion.addEventListener('submit', (event) => {
  event.preventDefault();
  const said = byId('delete-said');
  if (!byId('delete-sure').checked) { tell(said, 'Tick the box first.', true); return; }
  run(deletion, said, async () => {
    await api('/api/application-service/deletion', { method: 'POST', data: { confirm: true } });
    await read('details', { fresh: true });
    byId('delete-sure').checked = false;
    asked.focus();
  });
});
keep.addEventListener('click', async () => {
  const said = byId('keep-said');
  keep.disabled = true;
  said.hidden = true;
  try {
    await api('/api/application-service/deletion', { method: 'POST', data: { keep: true } });
    await read('details', { fresh: true });
    toast('Your account stays.');
    byId('your-data').querySelector('summary').focus();
  } catch (error) { tell(said, error.message, true); }
  keep.disabled = false;
});
function showData(details) {
  const { goesOn, served } = details;
  deletion.hidden = details.deletion || Boolean(viewing);
  leave.hidden = served || deletion.hidden;
  byId('delete-words').textContent = served ? 'I want GradHarbour to delete my account data.' : 'Delete my account, with my CV, my details and my messages. I have four weeks to change my mind.';
  byId('delete-press').textContent = served ? 'Request deletion' : 'Delete my account';
  asked.hidden = !details.deletion;
  byId('delete-now').textContent = goesOn ? goes(details) + ', with your CV, your details and your messages.' : 'You asked us to delete your account data. Applications are stopped.';
  byId('your-data-now').textContent = goesOn ? 'Goes on ' + dateLabel(goesOn) : '';
  keep.hidden = !goesOn || Boolean(viewing);
  byId('data-export').hidden = Boolean(viewing);
}

// ---------- Painting ----------
// How much is still missing, here and on the tab, and whether applications are on. Both depend on the services too.
function showState() {
  const details = have('details');
  if (!details) return;
  const open = !details.deletion && weApply() ? details.open : 0;
  byId('details-state').textContent = details.deletion ? (details.goesOn ? goes(details) + '.' : 'You asked us to delete your account data.')
    : !open ? 'We have what we need. Update anything that changes.'
      : details.service.mode === 'active' && details.cv ? plural(open, 'answer') + ' to add or update. Employers ask for them.'
        : plural(open, 'thing') + ' still needed before we can apply.';
  for (const count of document.querySelectorAll('[data-details-count]')) {
    count.hidden = !open;
    count.textContent = String(open);
  }
  showMode(details);
}
let first = true;
use('details', (details) => {
  for (const key of Object.keys(filled)) delete filled[key];
  Object.assign(filled, details.answers);
  if (details.visaMax) visa.visaExpiry.max = details.visaMax;
  for (const group of groups) {
    if (!typing(group)) fill(group);
    showGroup(group);
  }
  byId('details-problem').replaceChildren();
  byId('details-parts').hidden = false;
  showCv(details);
  showState();
  showTips(details);
  showMailbox(details);
  showData(details);
  if (me.fixed) for (const control of view.querySelectorAll('input, select, textarea, button:not(.cp-link)')) control.disabled = true;
  // A new customer starts with the first part that is not finished.
  if (first && !details.complete && !me.fixed && details.cv) groups.find((group) => openItems(group).length)?.box.setAttribute('open', '');
  // An address can name one part of this page (#mailbox). It has its place only now, with everything above it drawn.
  const part = first && !view.hidden && location.hash.length > 1 ? byId(location.hash.slice(1).split('?')[0]) : null;
  if (part && part !== view && view.contains(part)) part.scrollIntoView({ block: 'start' });
  first = false;
}, (error) => byId('details-problem').replaceChildren(problem('details', error)));
use('progress', showState);
