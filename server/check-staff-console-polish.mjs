import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// Staff console polish from the QA hunt of 17 Dec 2026 (H14, H15, H16). The server parts (messages, the week, behind
// plan) are proved in check-crm, check-application-service and check-command-centre; the click-through was done in a
// local headless browser. This check keeps the page-side fixes from slipping back.
const read = (name) => readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
const [html, shared, settings, whatsapp, tasks, customerForms, contacts, detail, customers, funnel, access, customerWindow, dash, siteV3, staff] = await Promise.all(
  ['staff.html', 'portal-shared.js', 'staff-settings.js', 'staff-whatsapp.js', 'staff-tasks.js', 'staff-customer-kit.js', 'staff-contacts.js',
    'dash-detail.js', 'staff-customers.js', 'staff-funnel.js', 'staff-access.js', 'staff-customer-window.js', 'dash.css', 'site-v3.css', 'staff.js'].map(read));

// H14: "Give access" starts on the least access, Bookings; Admin stays a choice that asks first.
const role = /<select name="role">([\s\S]*?)<\/select>/.exec(html.slice(html.indexOf('id="booking-access-form"')))[1];
assert.match(role, /^<option value="bookings" selected>/, 'Give access defaults to Bookings');
assert.match(role, /<option value="admin">/, 'Admin can still be chosen');

// H14: after a failed save the message takes the focus (a disabled button had dropped it to the page body).
const refocusSource = /export (function refocus[\s\S]*?\n\})/.exec(shared)[1];
const fake = (extra = {}) => ({ isConnected: true, hidden: false, disabled: false, focused: 0, attrs: new Map(), hasAttribute(n) { return this.attrs.has(n); },
  set tabIndex(v) { this.attrs.set('tabindex', v); }, focus() { this.focused += 1; }, ...extra });
const runFocus = (active, failed) => {
  const body = {}; const button = fake(); const feedback = fake();
  const doc = { body, activeElement: active === 'body' ? body : active === 'button' ? button : { other: true } };
  runInNewContext('refocus(button, feedback, failed)', { refocus: runInNewContext('(' + refocusSource + ')', { document: doc }), button, feedback, failed });
  return { button: button.focused, feedback: feedback.focused, tabindex: feedback.attrs.get('tabindex') };
};
assert.deepEqual(runFocus('body', true), { button: 0, feedback: 1, tabindex: -1 }, 'a failure focuses the message');
assert.deepEqual(runFocus('body', false), { button: 1, feedback: 0, tabindex: undefined }, 'a success gives the button its focus back');
assert.deepEqual(runFocus('other', true), { button: 0, feedback: 0, tabindex: undefined }, 'focus moved elsewhere is left alone');
for (const [name, source] of [['Settings', settings], ['WhatsApp', whatsapp], ['Tasks', tasks], ["Customers' forms", customerForms], ['Contacts', contacts]]) {
  assert.match(source, /refocus\(/, `${name} returns the focus after a failed save`);
}
assert.match(shared, /refocus\(submit, feedback, failed\)/, 'every form saved through run() does the same');

// H14: Escape on "Add a person" returns to the button; a double click on it sends one request.
assert.match(detail, /back = opener\?\.isConnected \? opener : document\.activeElement;/);
assert.match(contacts, /personForm\(event\.currentTarget\)/);
assert.match(contacts, /openSheet\(\{ kicker: 'Contacts', title: 'Add a person', body: content, opener \}\)/);
const personSubmit = contacts.slice(contacts.indexOf('async function personForm'), contacts.indexOf('// ---------- Companies'));
assert.match(personSubmit, /if \(submit\.disabled\) return;\s+submit\.disabled = true;/, 'Add person is disabled while it saves');
// WhatsApp Save ignores a second click while the first saves.
assert.match(whatsapp, /if \(button\.disabled\) return;\s+button\.disabled = true;/);
// "Block this date": the second click of a double click does not show an error under the date just added.
assert.match(settings, /if \(!day && Date\.now\(\) - addedAt < 2000\) return;/);

// QA 23 Dec 2026, G3 and E11: changing the reply time in Settings changes neither the website pages nor the emails, and the note says both.
assert.match(settings, /The website pages and customer emails still have their own text for the reply time\. Change them too if you change this\./);

// QA 23 Dec 2026, G10: "Show earlier" in the activity log brings older rows of the search on screen, also when other words were typed since.
const auditSource = /\nlet activityBefore = null;[\s\S]*?\nasync function loadAudit\([\s\S]*?\n\}/.exec(staff)[0];
const asked = [];
const activitySearch = { elements: { q: { value: ' omar ' }, kind: { value: 'customer' } } };
const loadAudit = runInNewContext(auditSource + '\nloadAudit', { URLSearchParams, activitySearch, moreActivity: {}, showList() {}, byId: () => ({ append() {} }),
  api: async (path) => { asked.push(path); return { activity: [], nextBefore: 40 }; } });
await loadAudit();
Object.assign(activitySearch.elements, { q: { value: 'typed, not searched' }, kind: { value: 'agent' } });
await loadAudit(true);
await loadAudit();
assert.deepEqual(asked, ['/api/staff/activity?q=omar&kind=customer', '/api/staff/activity?q=omar&kind=customer&before=40', '/api/staff/activity?q=typed%2C+not+searched&kind=agent']);

// QA 23 Dec 2026: a search that fails leaves no rows of the search before it under the new words, and an older search has no say any more.
{
  const source = auditSource + /\nlet activityOpened = false;[\s\S]*?\nfunction refreshAudit\([\s\S]*?\n\}/.exec(staff)[0];
  const log = { rows: ['old'], append(...rows) { this.rows.push(...rows); }, replaceChildren(...rows) { this.rows = rows; } };
  const [message, earlier, answers] = [{}, {}, []];
  const refresh = runInNewContext(source + '\nactivityOpened = true; refreshAudit', { URLSearchParams, activitySearch, moreActivity: earlier, byId: (id) => (id === 'activity-feedback' ? message : log),
    showList: (list, rows) => list.replaceChildren(...rows, 'read'), tell: (element, text) => Object.assign(element, { hidden: false, textContent: text }), api: () => new Promise((resolve, reject) => answers.push({ resolve, reject })) });
  const [older, newest] = [refresh(), refresh()];
  answers[1].resolve({ activity: [], nextBefore: 7 }); await newest;
  answers[0].reject(new Error('Too late.')); await older;
  assert.deepEqual([message.hidden, earlier.hidden, log.rows.length], [true, false, 1], 'the newest search stands');
  const more = refresh(true);
  answers[2].reject(new Error('No answer.')); await more;
  assert.deepEqual([message.textContent, earlier.hidden, log.rows.length], ['No answer.', false, 1], '"Show earlier" that fails keeps what is shown');
  const failed = refresh();
  answers[3].reject(new Error('No answer.')); await failed;
  assert.deepEqual([message.hidden, earlier.hidden, log.rows.length], [false, true, 0]);
}
// QA 23 Dec 2026: the reason stands under the list. A press that fails brings it into view, a reading nobody asked for moves nothing.
{
  const line = { hidden: true, shown: 0, scrollIntoView() { this.shown += 1; } };
  let fails = false;
  const read = runInNewContext(/\nasync function readAudit\([\s\S]*?\n\}/.exec(staff)[0] + '\nreadAudit', { byId: () => line, refreshAudit: async () => { line.hidden = !fails; } });
  await read();
  assert.equal(line.shown, 0);
  fails = true;
  await read(true);
  assert.equal(line.shown, 1);
  assert.equal(staff.match(/\breadAudit\((true)?\)/g).length, 4, 'Refresh, Show earlier, Search and Who ask with it');
}
// QA 23 Dec 2026: Team access has no Refresh, so a first read that fails offers Try again, and the keyboard goes on in the list.
{
  const source = /\nasync function openStaffAccess\([\s\S]*?\n\}/.exec(staff)[0];
  const places = [];
  const accessFeedback = { kids: [], append(...kids) { this.kids.push(...kids); }, focus() { places.push('message'); } };
  let answer = async () => { throw new Error('No answer.'); };
  const open = runInNewContext(source + '\nopenStaffAccess', { accessFeedback, membersList: { querySelector: () => ({ focus() { places.push('first teammate'); } }) }, renderStaffAccess: () => answer(),
    button: (text, action) => ({ text, action }), tell: (element, text) => Object.assign(element, { kids: [text], hidden: false }) });
  await open();
  const again = accessFeedback.kids.at(-1);
  assert.deepEqual([accessFeedback.kids[0], again.text, places.length], ['No answer.', 'Try again', 0], 'opening the tab does not move the keyboard');
  await again.action();
  answer = async () => {};
  await accessFeedback.kids.at(-1).action();
  assert.deepEqual([places, accessFeedback.hidden], [['message', 'first teammate'], true]);
}

// H15: the bookings role never asks for /api/staff/progress, so its console shows no 403s.
for (const [name, source] of Object.entries({ 'staff-customers.js': customers, 'staff-funnel.js': funnel, 'staff-access.js': access, 'staff-customer-window.js': customerWindow })) {
  assert.doesNotMatch(source, /fetch\('\/api\/staff\/progress'/, `${name} does not probe the owners' progress route`);
  assert.match(source, /whenStaffReady\(\(staff\) => \{\s*(?:if \(staff\.can\.has\('ops'\)\)|if \(!staff\.can\.has\('ops'\)\) return;)/, `${name} starts only for the 'ops' permission`);
}
// H15: Customers says which week it counts.
assert.match(customers, /tile\('Applied this week', [^\n]*'Since Monday · '/);
// H15: a long name with no spaces wraps inside the Today action card.
assert.match(dash, /button\.d-action-link \{[^}]*overflow-wrap: anywhere;/);

// H16: dashboard-tour pins in dark mode use dark numbers on the light blue (white was 2.83:1). Light mode is unchanged.
assert.match(siteV3, /:root\[data-theme="dark"\] \.v3-pin \{ color: #131316; \}/);
const lum = (hex) => hex.match(/[0-9a-f]{2}/gi).map((v) => parseInt(v, 16) / 255)
  .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
assert.ok(ratio('131316', '409cff') >= 4.5, 'dark pin numbers pass AA on the dark-mode blue');
assert.match(siteV3, /\.v3-pin \{[^}]*color: #fff;/, 'light mode keeps white numbers');

// A focus ring that asks for a colour no stylesheet of the page has falls back to the colour of the words: the CV buttons had a black ring
// (white in dark mode) beside the blue one of every other button (QA 23 Dec 2026).
const sheets = await Promise.all([...html.matchAll(/<link rel="stylesheet" href="\/?([^"]+)"/g)].map((link) => read(link[1])));
assert.ok(sheets.length > 10, 'the stylesheets of the staff console');
const colours = new Set(sheets.join('\n').match(/--[\w-]+(?=\s*:)/g));
for (const [, ring] of sheets.join('\n').matchAll(/:focus-visible[^{}]*\{([^}]*)\}/g)) {
  for (const [, name] of ring.matchAll(/var\((--[\w-]+)/g)) assert.ok(colours.has(name), `a focus ring asks for ${name}, which no stylesheet has`);
}

console.log('staff console polish: least-access default, focus after failed saves, one request per click, no bookings 403s, week label, long names wrap, dark tour pins pass AA');

// Workflow, Growth, Team and Alerts by keyboard, on the real page.
await import('./check-staff-keyboard.mjs');
