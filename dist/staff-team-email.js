// Operations > Team > Email the team: an owner writes one update for teammates, sees it as it will arrive, sends a test to themself, then sends it.
// Presentation only: server/team-email.mjs asks for the right again, makes the email and sends it only to people on the team.
// The words stay on this device until the email is sent. Pictures do not, so they are chosen again after a reload.
import { api } from '/portal-shared.js';
import { personFace } from '/staff-animals.js';
import { el, recall, remember, say } from '/staff-crm-kit.js';
import { shortWhen } from '/staff-desk.js';
import { workName } from '/staff-give.js';

const ROUTE = '/api/staff/team-email', KEPT = 'gh-team-email', POINTS = 8, PICTURES = 3, LETTERS = 1000000;
const byId = (id) => document.getElementById(id);
const open = byId('team-email-open'), box = byId('team-email-box'), sentBox = byId('team-email-sent'), said = byId('team-email-feedback');
const many = (count) => count + (count === 1 ? ' person' : ' people');
let team = null, mail = null, sending = false;

const empty = () => ({ id: crypto.randomUUID(), testId: crypto.randomUUID(), to: team.people.filter(({ company }) => !company).map(({ email }) => email), subject: '', title: '', intro: '', points: [{ title: '', text: '' }], pictures: [] });
const keep = () => { const { subject, title, intro, points } = mail; remember(KEPT, { subject, title, intro, points }); };
function begin() {
  const kept = recall(KEPT), text = (value) => (typeof value === 'string' ? value : '');
  mail = empty();
  if (!kept) return;
  Object.assign(mail, { subject: text(kept.subject), title: text(kept.title), intro: text(kept.intro) });
  if (Array.isArray(kept.points) && kept.points.length) mail.points = kept.points.slice(0, POINTS).map((point) => ({ title: text(point?.title), text: text(point?.text) }));
}

// ---------- The email as it arrives ----------
const preview = el('div', { class: 'te-mail', 'aria-label': 'How the email looks', role: 'group' });
const picture = ({ url, about }) => el('img', { src: url, alt: about || 'Picture' });
function draw() {
  const [first, ...rest] = mail.pictures, points = mail.points.filter(({ title, text }) => title || text);
  preview.replaceChildren(...[el('p', { class: 'te-brand', text: 'GradHarbour' }), el('p', { class: 'te-title', text: mail.title || 'The title' }),
    el('p', { class: mail.intro ? '' : 'is-faint', text: mail.intro || 'The first lines' }), first && picture(first),
    ...points.map(({ title, text }) => el('p', {}, el('strong', { text: title }), text ? '\n' + text : '')), ...rest.map(picture),
    el('span', { class: 'te-button', text: 'Open Operations' }), el('p', { class: 'te-foot', text: 'Sent to the team by ' + team.by + '.' })].filter(Boolean));
}
const changed = () => { mail.testId = crypto.randomUUID(); mail.id = crypto.randomUUID(); keep(); draw(); };

// ---------- Pictures ----------
// Made small enough to travel in an email: at most 1200 wide, and a JPG. It is a data address, because the page may show no others.
async function small(file) {
  const address = await new Promise((done, failed) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.onerror = failed; reader.readAsDataURL(file); });
  const image = new Image(); image.src = address; await image.decode();
  const scale = Math.min(1, 1200 / image.naturalWidth, 2400 / image.naturalHeight), canvas = el('canvas', { width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale) }), pen = canvas.getContext('2d');
  pen.fillStyle = '#ffffff'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [.86, .74, .6, .45]) { const url = canvas.toDataURL('image/jpeg', quality); if (url.length < LETTERS / PICTURES || quality === .45) return url; }
}
async function addPictures(input) {
  const files = [...input.files], room = PICTURES - mail.pictures.length; input.value = '';
  say(said, 'Reading the pictures…');
  let wrong = files.length > room ? 'An email has at most ' + PICTURES + ' pictures.' : '';
  for (const file of files.slice(0, room)) {
    try { mail.pictures.push({ url: await small(file), about: '' }); } catch { wrong = file.name + ' could not be read. Choose a JPG or a PNG.'; }
  }
  say(said, wrong, Boolean(wrong)); changed(); render();
}

// ---------- The form ----------
const labelled = (label, control) => el('label', {}, label, control);
const writes = (target, name, more, tag = 'input') => el(tag, { value: target[name], autocomplete: 'off', ...more, oninput: ({ currentTarget }) => { target[name] = currentTarget.value; changed(); } });
function people() {
  return el('fieldset', { class: 'te-people' }, el('legend', { text: 'To' }), ...team.people.map(({ email, company }) => el('label', { class: 'te-person' },
    el('input', { type: 'checkbox', checked: mail.to.includes(email), onchange: ({ currentTarget }) => { mail.to = team.people.map((one) => one.email).filter((one) => (one === email ? currentTarget.checked : mail.to.includes(one))); changed(); foot(); } }),
    personFace(email), el('span', {}, el('b', { text: company ? 'Company mailbox' : workName(email) }), el('small', { text: email })))));
}
function pointRows() {
  return el('fieldset', { class: 'te-points' }, el('legend', { text: 'Points' }), ...mail.points.map((point, index) => el('div', { class: 'te-point' },
    labelled('Point ' + (index + 1), writes(point, 'title', { maxlength: '80', 'aria-label': 'Name of point ' + (index + 1) })), labelled('In one or two sentences', writes(point, 'text', { maxlength: '500', rows: '2', 'aria-label': 'Text of point ' + (index + 1) }, 'textarea')),
    el('button', { type: 'button', class: 'button secondary compact', text: 'Remove', 'aria-label': 'Remove point ' + (index + 1), onclick: () => { mail.points.splice(index, 1); changed(); render('.te-add'); } }))),
    mail.points.length < POINTS ? el('button', { type: 'button', class: 'button secondary compact te-add', text: 'Add a point', onclick: () => { mail.points.push({ title: '', text: '' }); changed(); render('.te-point:last-of-type input'); } }) : null);
}
function pictureRows() {
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg', multiple: true, id: 'team-email-file', onchange: ({ currentTarget }) => addPictures(currentTarget) });
  return el('fieldset', { class: 'te-pictures' }, el('legend', { text: 'Pictures' }), ...mail.pictures.map((one, index) => el('div', { class: 'te-picture' }, el('img', { src: one.url, alt: '' }),
    labelled('What it shows', writes(one, 'about', { maxlength: '160', 'aria-label': 'What picture ' + (index + 1) + ' shows' })),
    el('button', { type: 'button', class: 'button secondary compact', text: 'Remove', 'aria-label': 'Remove picture ' + (index + 1), onclick: () => { mail.pictures.splice(index, 1); changed(); render('#team-email-file'); } }))),
    mail.pictures.length < PICTURES ? el('label', { class: 'te-file' }, el('span', { text: 'Add a picture (JPG or PNG, up to ' + PICTURES + ')' }), input) : null);
}

// The foot: a test to oneself, then the real one, which is asked for once more with the names.
const actions = el('div', { class: 'te-foot-row' });
const form = el('form', { class: 'portal-form te-form', onsubmit: (event) => { event.preventDefault(); if (checked()) ask(); } });
const filled = () => mail.points.filter(({ title, text }) => title.trim() || text.trim()); // an empty row stays in the form and is not sent
function checked() {
  const wrong = !mail.subject.trim() ? ['Write the subject.', '[name=subject]'] : !mail.title.trim() ? ['Write the title.', '[name=title]'] : filled().some(({ title }) => !title.trim()) ? ['Give each point a name.', '.te-point:nth-of-type(' + (mail.points.findIndex(({ title, text }) => !title.trim() && text.trim()) + 1) + ') input'] : null;
  if (!wrong) return true;
  render(wrong[1]); say(said, wrong[0], true);
  return false;
}
function foot(focus = '') {
  actions.replaceChildren(el('button', { type: 'button', class: 'button secondary', 'data-id': 'test', text: 'Send me a test', disabled: sending || !team.ready, onclick: () => checked() && send(true) }),
    el('button', { type: 'submit', class: 'button primary', 'data-id': 'send', text: 'Send to ' + many(mail.to.length), disabled: sending || !team.ready || !mail.to.length }),
    el('button', { type: 'button', class: 'gh-link-button', text: 'Close', onclick: shut }));
  if (focus) actions.querySelector(focus)?.focus();
}
function ask() {
  say(said, '');
  actions.replaceChildren(el('p', { class: 'te-ask', id: 'team-email-ask', text: 'Send it now to ' + mail.to.join(', ') + '?' }),
    el('button', { type: 'button', class: 'button primary', 'data-id': 'yes', 'aria-describedby': 'team-email-ask', text: 'Yes, send it', onclick: () => send(false) }), el('button', { type: 'button', class: 'button secondary', text: 'Go back', onclick: () => foot('[data-id=send]') }));
  actions.querySelector('[data-id=yes]').focus();
}
async function send(test) {
  const { to, subject, title, intro } = mail, points = filled(), used = test ? mail.testId : mail.id;
  sending = true; foot(); say(said, 'Sending…');
  try {
    const { sent } = await api(ROUTE, { method: 'POST', timeout: 40000, data: { id: used, test, ...(test ? {} : { to }), subject, title, intro, points, pictures: mail.pictures.map(({ url, about }) => ({ type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), about })) } });
    sending = false;
    if (test) { mail.testId = crypto.randomUUID(); foot('[data-id=test]'); say(said, 'The test is on its way to your own email.'); return; }
    remember(KEPT, null); mail = null; shut();
    say(said, 'Sent to ' + many(sent) + '.'); await read().catch(() => {});
  } catch (error) { sending = false; foot(test ? '[data-id=test]' : '[data-id=send]'); say(said, error.message, true); }
}
function render(focus = '') {
  form.replaceChildren(people(), labelled('Subject', writes(mail, 'subject', { name: 'subject', maxlength: '120' })), labelled('Title in the email', writes(mail, 'title', { name: 'title', maxlength: '120' })),
    labelled('First lines', writes(mail, 'intro', { name: 'intro', maxlength: '1500', rows: '3' }, 'textarea')), pointRows(), pictureRows(), actions);
  foot(); draw();
  if (focus) form.querySelector(focus)?.focus();
}
function shut() { box.hidden = true; open.hidden = false; open.focus(); }
function start() {
  if (!mail) begin();
  say(said, team.ready ? '' : 'No email sender is set up, so nothing can be sent yet.', !team.ready);
  box.replaceChildren(form, el('div', { class: 'te-side' }, el('h3', { text: 'How it looks' }), el('p', { class: 'te-from', text: 'From GradHarbour, ' + team.from }), preview));
  open.hidden = true; box.hidden = false; render('[name=subject]');
}

async function read() {
  team = await api(ROUTE);
  open.disabled = false;
  sentBox.replaceChildren(...(team.sent.length ? team.sent.map(({ at, by, subject, people: count }) => el('li', {}, el('b', { text: subject }), el('span', { text: shortWhen(at) + ' to ' + many(count) + ', by ' + workName(by) }))) : [el('li', { class: 'is-empty', text: 'Nothing was sent yet.' })]));
}
export function openTeamEmail() {
  open.addEventListener('click', start);
  return read().catch((error) => say(said, error.message, true));
}
