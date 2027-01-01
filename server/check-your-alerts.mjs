// The window "Your alerts" (dist/staff-phone.js, server/push.mjs, server/telegram.mjs) in a real Chrome: every button is pressed, and does its work on the server. What it says are whole words, in
// sight, in the line or box where the press was ("[object Object]" stood there on the live site on 31 December 2026: the check looked at the work of a button, never at its words).
// On a founder's laptop and on a phone, for an owner and for an admin. Google, Telegram, Cloudflare and the email service are stand-ins, nothing leaves the computer.
// The way from a form that waits to an alert and back: check-window-live.mjs. Who may do what, and when an alert goes out: check-window-link.mjs. PICTURES=<folder> keeps pictures.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, makeWorld, worker } from '../scripts/data-world.mjs';
import { faultsOf } from '../scripts/page-faults.mjs';

const world = await makeWorld(['use']), { env, row, put } = world;
const pushes = [], telegram = [], mails = [], whats = [], strangers = [];
let refuse = false; // Meta says no: the person did not write to the company number in the last 24 hours
globalThis.fetch = async (url, options) => {
  const to = String(url);
  if (to.startsWith('https://api.telegram.org/')) { telegram.push([to.split('/').pop(), JSON.parse(options.body)]); return Response.json({ ok: true, result: to.endsWith('getMe') ? { username: 'made_up_bot' } : true }); }
  if (to.startsWith('https://api.resend.com')) { mails.push(JSON.parse(options.body)); return Response.json({ id: 'e' }); }
  if (to.startsWith('https://graph.facebook.com/')) { whats.push(JSON.parse(options.body)); return Response.json({}, { status: refuse ? 400 : 200 }); }
  if (to.includes('/v1/turn/keys/')) return Response.json({ iceServers: [{ urls: ['stun:127.0.0.1:9'] }] });
  (to.startsWith('https://fcm.googleapis.com/') ? pushes : strangers).push(to);
  return new Response(null, { status: 201 });
};
env.GRADHARBOUR_RESEND_KEY = 're_test_' + 'x'.repeat(24);
const browser = await openBrowser('your-alerts', { worker, env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('SKIP every button of the window Your alerts: no Chrome here'); process.exit(0); }
const pictures = process.env.PICTURES;
if (pictures) await mkdir(pictures, { recursive: true });

// Google's part has a stand-in: this Chrome gets an address. Nothing answers as a relay here, until the check says so.
const MADE_UP = `let kept = null; PushManager.prototype.getSubscription = async () => kept;
  PushManager.prototype.subscribe = async (options) => { globalThis.pushKey = options.applicationServerKey.length; return kept = { endpoint: 'https://fcm.googleapis.com/fcm/send/' + innerWidth, unsubscribe: async () => { kept = null; return true; } }; };`;
const RELAY = "globalThis.RTCPeerConnection = class extends EventTarget { createDataChannel() {} createOffer() {} close() {} async setLocalDescription() { this.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate: { type: 'relay' } })); } }; 1";
// Letters are wider on some computers, on GitHub's among them: the window has to hold with those too.
const letters = (wide) => `document.adoptedStyleSheets = [new CSSStyleSheet()]; document.adoptedStyleSheets[0].replaceSync('${wide ? '* { font-family: Verdana, "DejaVu Sans" !important; }' : ''}'); 1`;
const UNDER = "[...document.querySelectorAll('.ph-ways > li')].filter((one) => one.querySelector('.cd-cv-side')?.getBoundingClientRect().top >= one.querySelector('.cd-cv-main').getBoundingClientRect().bottom).map((one) => one.textContent)";
const alerts = (email) => row('SELECT * FROM staff_alerts WHERE email = ?', email) || {};

async function open(who, width, height) {
  const page = await browser.open(who, '/staff#apply-queue', { width, height });
  await page.ask('Browser.grantPermissions', { permissions: ['notifications'], origin: browser.base(who) });
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: MADE_UP });
  await page.reload(); await page.quiet();
  const at = (name) => `.ph [data-way="${name}"]`;
  const says = async (name, words) => { await page.sees(at(name) + ' .cd-said', words); assert.equal(await page.text(at(name) + ' .cd-said'), words); };
  // Good news takes no line of its own: whoever goes on pressing finds every box and button where it was.
  const places = () => page.run("JSON.stringify([...document.querySelectorAll('.ph [data-way], .ph-about label')].map((one) => Math.round(one.getBoundingClientRect().top)))");
  const press = async (name, button, words) => {
    await page.click(at(name) + ' button', button); await says(name, words);
    assert.deepEqual(await page.run(faultsOf('.ph')), [], `${who}, ${width}: after ${button}`);
    const { top, bottom } = await page.run("(({ top, bottom }) => ({ top, bottom }))(document.querySelector('.ph .cd-said').getBoundingClientRect())");
    assert.ok(top >= 0 && bottom <= height, `${who}, ${width}: what ${button} did is in sight, not at ${Math.round(top)} to ${Math.round(bottom)}`);
  };
  const show = async () => { await page.click('#s-bell'); await page.click('.nb-foot button', 'Your alerts'); await page.sees(at('mail')); };
  const hide = async () => { await page.press('Escape'); await page.gone('.ph'); };
  // The link that connects Telegram, as the bot hands it to the server when somebody presses Start there.
  const connect = async () => {
    await press('telegram', 'Connect Telegram', 'Open Telegram on your phone and press Start there.');
    const code = new URL(await page.run(`document.querySelector('${at('telegram')} a').href`)).searchParams.get('start'), secret = telegram.findLast(([method]) => method === 'setWebhook')[1].secret_token;
    const answer = await worker.fetch(new Request('https://gradharbour.example/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
      body: JSON.stringify({ message: { chat: { id: 5, type: 'private', first_name: 'Olga' }, text: '/start ' + code } }) }), env, { waitUntil() {} });
    assert.match((await answer.json()).text, /^Connected\./);
    await says('telegram', 'Telegram is connected. Send a test to see one.'); assert.match(await page.run(`document.querySelector('${at('telegram')} .cd-ws-sub').textContent`), /^To Olga, since/); // the news stands in its place until the next press
  };
  const picture = async (name) => { if (pictures) await writeFile(join(pictures, `${name}-${width}.png`), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await show();
  return { page, at, says, press, show, hide, connect, picture, places };
}
const ways = async (one) => {
  const { press } = one, email = one.who + '@example.com';
  await press('device', 'Turn on here', 'Alerts are on. Send a test to see one.');
  assert.equal(await one.page.run('pushKey'), 65);
  await press('device', 'Send a test', 'Sent. It comes in a moment.'); assert.equal(pushes.length, 1); pushes.length = 0;
  await press('device', 'Turn off', 'Alerts are off on this device.'); assert.equal(row('SELECT COUNT(*) AS n FROM push_devices').n, 0);
  await press('mail', 'Send a test', 'Sent. It comes in a moment.'); assert.deepEqual(mails.map(({ to, subject }) => [to[0], subject]), [[email, 'A test: alerts arrive here']]); mails.length = 0;
  await press('mail', 'Turn off', 'Emails are off.'); assert.equal(alerts(email).mail, 0);
  await press('mail', 'Turn on', 'Emails are on.'); assert.equal(alerts(email).mail, 1);
};

for (const [width, height] of [[1536, 639], [390, 844]]) {
  const one = { who: 'owner', ...await open('owner', width, height) }, { page, at, says, press, show, hide, connect, picture, places } = one;
  await picture('alerts');
  for (const wide of [true, false]) {
    await page.run(letters(wide)); await page.quiet();
    assert.deepEqual(await page.run(UNDER), [], `${width}${wide ? ', wide letters' : ''}: the buttons stand beside their words`);
    assert.deepEqual(await page.run(faultsOf('.ph')), [], `${width}${wide ? ', wide letters' : ''}`);
  }
  await ways(one);
  // What this person hears of: one press each, kept at once.
  const choose = async (words, kept, said) => { await page.run(`sight('.ph-about label', '${words}').scrollIntoView({ block: 'center', behavior: 'instant' }); 1`); const before = await places(); await page.click('.ph-about label', words); await says('about', said); assert.equal(await places(), before, `${width}: nothing moves when ${words} is pressed`); const { hear_check: you, hear_question: ask, hear_ready: ready } = alerts('owner@example.com'); assert.equal([you, ask, ready].join(''), kept, words); };
  assert.deepEqual(await page.run("[...document.querySelectorAll('.ph-about input')].map((one) => [one.value, one.checked])"), [['you', true], ['ask', true], ['ready', true]]);
  for (const wide of [true, false]) {
    await page.run(letters(wide));
    await choose('Ready to submit', '110', 'Saved.'); await choose('Questions', '100', 'Saved.'); await choose('Human checks', '000', 'Saved. No alert comes now.');
    if (wide) { await picture('alerts-news'); assert.deepEqual(await page.run(faultsOf('.ph')), [], `${width}: the news in wide letters`); }
    await choose('Human checks', '100', 'Saved.'); await choose('Questions', '110', 'Saved.'); await choose('Ready to submit', '111', 'Saved.');
  }
  // Telegram: the button leads to the steps. A wrong token is refused beside its box, the right one leads on to the person's own chat.
  await page.click(at('telegram') + ' button', 'Set it up'); await page.sees(at('bot') + ' .ph-steps', '@BotFather'); await picture('alerts-telegram');
  await page.type('#ph-token', 'no token'); await press('bot', 'Save', 'This is not the token of a bot. BotFather sends it: numbers, a colon and a long row of letters.');
  await page.type('#ph-token', '123456789:' + 'Ab_-'.repeat(9)); await page.click(at('bot') + ' button', 'Save'); await says('telegram', 'The bot @made_up_bot is ready. Now connect your own Telegram.');
  await connect();
  await press('telegram', 'Send a test', 'Sent. It comes in a moment.'); assert.match(telegram.findLast(([method]) => method === 'sendMessage')[1].text, /^A test from GradHarbour/);
  await press('telegram', 'Turn off', 'Alerts on Telegram are off.'); assert.equal(alerts('owner@example.com').telegram_chat, null);
  if (width < 1000) {
    // An admin has the same ways, and nothing that only an owner sets up.
    const two = { who: 'admin', ...await open('admin', width, height) };
    assert.deepEqual(await two.page.run("[...document.querySelectorAll('.ph [data-way]')].map((one) => one.dataset.way)"), ['about', 'device', 'telegram', 'mail', 'try']);
    await ways(two); await two.connect(); await two.press('telegram', 'Turn off', 'Alerts on Telegram are off.');
    assert.deepEqual(two.page.problems, []); await two.page.close();
  }
  await page.click('.ph summary', 'The bot for everybody'); await page.click(at('bot') + ' button', 'Take the bot away'); await page.sees('.ph .cd-said', 'The bot is taken away.');
  await page.sees(at('telegram') + ' button', 'Set it up'); assert.equal(telegram.at(-1)[0], 'deleteWebhook');
  // Mobile data: the key of the relay, tried on this device, taken away again.
  await page.click('.ph summary', 'Live view on mobile data'); await page.type('#ph-relay-id', 'ab12'.repeat(8)); await page.type('#ph-relay', 'k1' + 'Zz9_'.repeat(12)); await picture('alerts-relay');
  await press('relay', 'Save', 'The relay is set up. The live view now works on mobile data too.');
  await press('relay', 'Test it on this device', 'This device does not reach the relay. Try it on another network, or put the key in again.');
  await page.run('globalThis.realPeer = RTCPeerConnection; ' + RELAY);
  await press('relay', 'Test it on this device', 'This device reaches the relay: the live view works on mobile data too.'); await page.run('globalThis.RTCPeerConnection = realPeer; 1');
  await press('relay', 'Take the key away', 'The key is taken away.');
  // Another device, taken off the list.
  put("INSERT INTO push_devices (id, email, endpoint, label, added_at) VALUES (?, 'owner@example.com', 'https://web.push.apple.com/old', 'iPad', '2026-07-01T10:00:00.000Z')", crypto.randomUUID());
  await hide(); await show(); await page.click('.ph summary', 'Your other devices'); await page.click(at('others') + ' button', 'Remove'); await page.sees('.ph > .cd-said', 'Removed.'); await page.gone(at('others'));
  // WhatsApp: each time the button leads to the place where the next step is done.
  await page.click(at('whatsapp') + ' button', 'See how'); await page.gone('.ph'); await page.sees('#wa-connect .ph-steps', 'WHATSAPP_PHONE_NUMBER_ID'); await page.quiet();
  await page.until("(({ top }) => top >= 60 && top < innerHeight / 2)(document.querySelector('#wa-connect').getBoundingClientRect())", 'the steps at Meta, in sight');
  await picture('whatsapp-steps'); assert.deepEqual(await page.run(faultsOf('whatsapp')), [], 'the steps at Meta');
  Object.assign(env, { WHATSAPP_TOKEN: 't'.repeat(40), WHATSAPP_PHONE_NUMBER_ID: '123456789012' });
  await show(); await page.sees(at('whatsapp'), 'Connected. It needs your own number.');
  await page.click(at('whatsapp') + ' button', 'Set it up'); await picture('alerts-whatsapp');
  await page.type('#ph-number', '12'); await press('number', 'Save', 'Put the number in with its country code, such as +353 85 123 4567.');
  await page.type('#ph-number', '087 555 0199'); await page.click(at('number') + ' button', 'Save'); await says('whatsapp', 'Alerts go to +353 87 555 0199. Send a test to see one.');
  await press('whatsapp', 'Send a test', 'Sent. It comes in a moment.'); assert.deepEqual([whats.at(-1).to, whats.at(-1).text.body.split('\n')[0]], ['353875550199', 'A test from GradHarbour. Alerts arrive here.']);
  refuse = true; await press('whatsapp', 'Send a test', 'WhatsApp did not take it. Write a short message to the company number from your phone, then try again.'); refuse = false;
  await press('whatsapp', 'Turn off', 'Alerts on WhatsApp are off.'); assert.match(await page.run(`document.querySelector('${at('whatsapp')} .cd-ws-sub').textContent`), /It needs your own number\.$/);
  delete env.WHATSAPP_TOKEN; delete env.WHATSAPP_PHONE_NUMBER_ID;
  // The whole way, tried by hand: each time the row says what comes next, and its button leads there.
  const tried = async (now, words) => { await show(); await page.sees(at('try') + ' summary', now); await page.click('.ph summary', 'Try the whole way'); await page.sees(at('try'), words); await page.quiet(); assert.deepEqual(await page.run(faultsOf('.ph')), [], now); };
  const leads = async (button) => { await page.click(at('try') + ' button', button); await page.gone('.ph'); await page.sees('#computers h2', 'Computers'); await page.until("!document.querySelector('.is-coming, .is-filling')", 'the page Team is there'); await page.quiet(); const [top, bar, end] = await page.run("(({ top }) => [Math.round(top), document.querySelector('.s-top').offsetHeight, Math.round(document.documentElement.scrollHeight - innerHeight - scrollY)])(document.querySelector('#computers').getBoundingClientRect())"); assert.ok(top >= bar && (top < bar + 24 || end < 2), `${button}: the computers stand at ${top} under a bar of ${bar}, and the page goes on for ${end}`); };
  await hide(); await tried('needs a computer', 'You have none yet.'); await leads('Add a computer');
  put(`INSERT INTO agent_keys (name, key_hash, created_by, created_at, holder, label, system) VALUES ('olga-desk', '${'a'.repeat(64)}', 'owner@example.com', '2026-07-01T10:00:00.000Z', 'owner@example.com', 'OLGA-DESK', 'windows')`);
  await tried('your computer is off', 'OLGA-DESK was never on. Switch it on'); await hide();
  put("UPDATE agent_keys SET last_seen_at = '2026-07-01T10:00:00.000Z' WHERE name = 'olga-desk'");
  await tried('your computer is off', 'OLGA-DESK was last on '); await leads('See your computers');
  put("UPDATE agent_keys SET last_seen_at = ? WHERE name = 'olga-desk'", new Date().toISOString());
  await tried('three minutes', 'On OLGA-DESK, in ApplyJet: press the three dots, then Open at Practice.'); await picture('alerts-try');
  // How it looks with every box open, on every size people have, light and dark.
  await page.run("for (const one of document.querySelectorAll('.ph details')) one.open = true; 1");
  if (width < 1000) for (const [across, high] of [[320, 640], [390, 844], [844, 390], [820, 1180], [1366, 768]]) for (const [scheme, wide] of [['light', true], ['light', false], ['dark', false]]) {
    await page.ask('Emulation.setDeviceMetricsOverride', { width: across, height: high, deviceScaleFactor: 1, mobile: true });
    await page.ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: scheme }] });
    await page.run(letters(wide)); await page.quiet(); assert.deepEqual(await page.run(faultsOf('.ph')), [], `${across}, ${scheme}${wide ? ', wide letters' : ''}`);
  }
  assert.deepEqual(page.problems.filter((one) => !/status of 422/.test(one)), [], 'no problem on the page: only the wrong token and the wrong number were refused'); assert.deepEqual(strangers, [], 'nothing went anywhere else');
  put("DELETE FROM agent_keys WHERE name = 'olga-desk'");
  await page.close();
}
await browser.close();

// A press on the alert itself (dist/staff-worker.js): the app that is open comes to the front and goes to the form, else it opens there. Operations stays as it is.
const helper = await readFile(new URL('../dist/staff-worker.js', import.meta.url), 'utf8');
const pressed = async (...windows) => {
  const heard = {}, did = [];
  const self = { location: { origin: 'https://gradharbour.example' }, addEventListener: (type, hear) => { heard[type] = hear; }, clients: { async openWindow(url) { did.push('opens ' + url); },
    matchAll: async () => windows.map((url) => ({ url, async focus() { did.push('to the front'); }, async navigate(to) { did.push('goes to ' + to); } })) } };
  runInNewContext(helper, { self, URL });
  let done;
  heard.notificationclick({ notification: { data: { url: '/staff/app#form/1' }, close() { did.push('closed'); } }, waitUntil(work) { done = work; } });
  await done;
  return did;
};
const FORM = 'https://gradharbour.example/staff/app#form/1';
assert.deepEqual(await pressed('https://gradharbour.example/staff#today', 'https://gradharbour.example/staff/app#rooms'), ['closed', 'to the front', 'goes to ' + FORM]);
assert.deepEqual(await pressed('https://gradharbour.example/services', 'https://gradharbour.example/staff#today'), ['closed', 'opens ' + FORM]);
// What the alert says, by what waits (GET /api/staff/window/next). A form with its own human check left names both things that a person does.
const says = async (next) => {
  const heard = {}, shown = [];
  const self = { addEventListener: (type, hear) => { heard[type] = hear; }, registration: { showNotification: async (title, { body, data }) => { shown.push(title, body, data.url); } } };
  runInNewContext(helper, { self, URL, fetch: async () => Response.json(next) });
  let done;
  heard.push({ waitUntil(work) { done = work; } });
  await done;
  return shown;
};
const LIVE = '/staff/app#form/1', waits = { count: 1, id: '1', company: 'Company A' };
assert.deepEqual(await says({ ...waits, state: 'ready', reason: null }), ['Company A is filled in', 'Read it, then press Submit.', LIVE]);
assert.deepEqual(await says({ ...waits, state: 'ready', reason: 'captcha' }), ['Company A is filled in', 'Read it, do the human check, then press Submit.', LIVE]);
assert.deepEqual(await says({ ...waits, state: 'you', reason: 'captcha' }), ['Company A needs a person', 'Open it and see the form live.', LIVE]);
assert.deepEqual(await says({ ...waits, state: 'ask', reason: null }), ['Company A asks something', 'Open it and answer.', LIVE]);
assert.deepEqual(await says({ ...waits, count: 2, state: 'ask' }), ['2 forms wait for a person', 'The first one: Company A', LIVE]);
assert.deepEqual(await says({ count: 0, id: null }), ['Alerts work on this device', 'No form waits just now.', '/staff/app#turn']);
console.log('PASS every button of the window Your alerts does its work and says so, on a laptop and a phone, for an owner and an admin.');
