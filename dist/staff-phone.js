// "Your alerts": how somebody of the team hears that a form of an employer waits for a person, and of what. On this device (server/push.mjs; on an iPhone or iPad Operations
// has to stand on the Home Screen first, Apple allows it only there), on Telegram and by email (server/telegram.mjs), and for the owner on WhatsApp. Each opens the form
// live, after the log-in. For the live view on mobile data an owner puts in the key of Cloudflare's relay here too (server/window-link.mjs).
// Every button says in words what it did, in the line or box where it stands (data-way). A way that is not set up yet has a button to where that is done.
import { api, goTo } from '/portal-shared.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { act, el, fold, line, note } from '/staff-customer-kit.js';
import { shortWhen } from '/staff-desk.js';
import { allowScript } from '/trusted.js';

const PATH = '/api/staff/push', RELAY = '/api/staff/window/relay', WORKER = '/staff-worker.js';
const ABOUT = [['you', 'Human checks'], ['ask', 'Questions'], ['ready', 'Ready to submit']]; // the states of a form (server/telegram.mjs, ALERT_ABOUT)
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const onHomeScreen = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const can = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function deviceName() {
  const agent = navigator.userAgent;
  const what = /iPhone/.test(agent) ? 'iPhone' : apple ? 'iPad' : /Android/.test(agent) ? (/Mobile/.test(agent) ? 'Android phone' : 'Android tablet') : /Windows/.test(agent) ? 'Windows computer' : /Macintosh/.test(agent) ? 'Mac' : 'Computer';
  return what + (/Edg\//.test(agent) ? ', Edge' : /Firefox/.test(agent) ? ', Firefox' : /Chrome|CriOS/.test(agent) ? ', Chrome' : apple ? '' : /Safari/.test(agent) ? ', Safari' : '');
}
const bytes = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (letter) => letter.charCodeAt(0));
const mine = async () => (can() ? (await (await navigator.serviceWorker.getRegistration('/staff'))?.pushManager.getSubscription()) || null : null);

async function turnOn(key) {
  // First of all, while the press of the button still counts: Safari asks for that.
  if (await Notification.requestPermission() !== 'granted') throw new Error('This device does not allow alerts from GradHarbour. Allow them in its settings, then try again.');
  allowScript(WORKER);
  await navigator.serviceWorker.register(WORKER, { scope: '/staff' });
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe(); // it may belong to an older key of the server
  const { endpoint } = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await api(PATH, { method: 'POST', data: { endpoint, label: deviceName() } });
}

export function openAlerts() {
  const box = el('div', { class: 'ph' }, note('Loading…')), said = el('span', { class: 'cd-said', role: 'status', hidden: true });
  let where = ''; // the line or box of the last press
  const opened = new Set(); // the boxes that somebody opened stay open when the window is drawn again
  const find = (name) => box.querySelector(`[data-way="${name}"]`), way = (name, part) => { part.dataset.way = name; return part; };
  const tell = (text, bad = false) => {
    said.textContent = text; said.hidden = !text; said.toggleAttribute('data-error', bad);
    // Good news stands beside the title of the three boxes, or in the place of the small words of its row: nothing below moves while somebody goes on pressing.
    const row = find(where);
    ((!bad && row?.querySelector('legend, .cd-cv-main')) || row || box).append(said); // the row of the press can be gone: then at the end of the window
    if (text && !said.closest('legend')) said.scrollIntoView({ block: 'nearest' }); // the tick in the box says it too: nothing scrolls under the pointer for that
  };
  // Does the work of a press, draws the window again and says what is different now. The words come from work itself where it has some; what the server answered is not for people.
  const run = async (button, work, done = '') => {
    where = button.closest('[data-way]').dataset.way; button.disabled = true; tell('');
    try {
      const words = await work();
      await draw(); tell(typeof words === 'string' ? words : done);
      if (!box.contains(document.activeElement)) find(where)?.querySelector('button, a, summary')?.focus({ preventScroll: true });
    } catch (error) { button.disabled = false; tell(error.message, true); }
  };
  const press = (work, done) => ({ currentTarget }) => run(currentTarget, work, done);
  const main = (text, work) => el('button', { type: 'button', class: 'button primary compact', text, onclick: work });
  const part = (name, title, now, kids) => {
    const one = way(name, fold(title, now, kids, { open: opened.has(name) }));
    one.addEventListener('toggle', () => { if (one.isConnected) opened[one.open ? 'add' : 'delete'](name); });
    return one;
  };
  const show = (name) => { const one = find(name); one.open = true; one.scrollIntoView({ block: 'start' }); one.querySelector('summary').focus({ preventScroll: true }); };
  const go = (text, place) => act(text, () => { closeSheet(); goTo(place); });
  const test = (way, none) => press(async () => ((await api(PATH + '/test', { method: 'POST', data: { way } })).sent ? 'Sent. It comes in a moment.' : none));
  let link = null; // the address that connects Telegram, while it is good

  // Telegram connects in its own app, so this window looks every three seconds whether it happened.
  async function connect() {
    link = (await api(PATH + '/telegram', { method: 'POST', data: {} })).url;
    const mine = link;
    (async () => {
      for (let turn = 0; turn < 100 && link === mine && box.isConnected; turn += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 3000); });
        if (link !== mine || !box.isConnected || document.hidden) continue;
        const { telegram } = await api(PATH).catch(() => ({}));
        if (telegram?.name && link === mine) { link = null; await draw(); where = 'telegram'; tell('Telegram is connected. Send a test to see one.'); }
      }
    })();
    return 'Open Telegram on your phone and press Start there.';
  }
  function telegramLine(telegram, owner) {
    if (!telegram.bot) return line('Telegram', owner ? 'Free. It needs a bot first, once for everybody.' : 'An owner has to set up the bot first.', owner ? main('Set it up', () => show('bot')) : null);
    if (telegram.name) return line('Telegram', 'To ' + telegram.name + ', since ' + shortWhen(telegram.since), act('Send a test', test('telegram', 'Telegram did not take it. Turn it off and connect again.')),
      act('Turn off', press(() => api(PATH + '/telegram', { method: 'DELETE' }), 'Alerts on Telegram are off.'), { 'aria-label': 'Turn off Telegram' }));
    if (link) return line('Telegram', 'The button is good for 15 minutes, once.', el('a', { class: 'button primary compact', href: link, target: '_blank', rel: 'noopener', text: 'Open Telegram' }));
    return line('Telegram', 'Not connected', main('Connect Telegram', press(connect)));
  }
  function whatsappLine(whatsapp) {
    if (!whatsapp) return line('WhatsApp', 'Waits for the company number at Meta.', go('See how', '#wa-meta'));
    if (!whatsapp.to) return line('WhatsApp', 'Connected. It needs your own number.', main('Set it up', () => show('number')));
    return line('WhatsApp', 'To ' + whatsapp.to, act('Send a test', test('whatsapp', 'WhatsApp did not take it. Write a short message to the company number from your phone, then try again.')),
      act('Turn off', press(() => api(PATH + '/whatsapp', { method: 'PUT', data: { number: '' } }), 'Alerts on WhatsApp are off.'), { 'aria-label': 'Turn off WhatsApp' }));
  }
  const numberBox = () => part('number', 'Your WhatsApp number', 'for alerts', [note('Meta lets the company number write to you only within 24 hours after you wrote to it. So send it a short message first.'),
    oneTime([['ph-number', 'Number with its country code', 'tel']], async (number) => {
      const { to } = await api(PATH + '/whatsapp', { method: 'PUT', data: { number } });
      if (to) { where = 'whatsapp'; opened.delete('number'); }
      return to ? 'Alerts go to ' + to + '. Send a test to see one.' : 'Put a number in first.';
    })]);
  // Boxes for what an owner puts in once, and Save. boxes: [[id, label, type]]. work gets the values in this order and says what to tell.
  const oneTime = (boxes, work) => {
    const inputs = boxes.map(([id, , type = 'text']) => el('input', { type, id, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '200' }));
    const save = el('button', { type: 'submit', class: 'button primary compact', text: 'Save' });
    return el('form', { class: 'ph-bot', onsubmit: (event) => { event.preventDefault(); run(save, () => work(...inputs.map((one) => one.value))); } }, boxes.flatMap(([id, text], index) => [el('label', { for: id, text }), inputs[index]]), save);
  };
  const steps = (...lines) => el('ol', { class: 'ph-steps' }, lines.map((text) => el('li', { text })));
  const away = (text, question, path, done) => act(text, press(async () => { if (!window.confirm(question)) return ''; await api(path, { method: 'DELETE' }); return done; }));
  function botBox(telegram) {
    const form = oneTime([['ph-token', 'Token of the bot', 'password']], async (token) => {
      const { bot } = await api(PATH + '/telegram/bot', { method: 'PUT', data: { token } });
      where = 'telegram'; opened.delete('bot'); // the next step stands there
      return 'The bot @' + bot + ' is ready. Now connect your own Telegram.';
    });
    return telegram.bot ? part('bot', 'The bot for everybody', '@' + telegram.bot, [note('It sends alerts to every owner and admin who connected it.'), form, el('div', { class: 'cd-actions' },
      away('Take the bot away', 'Take the bot away? Nobody gets alerts on Telegram any more.', PATH + '/telegram/bot', 'The bot is taken away.'))])
      : part('bot', 'Set up Telegram', 'once, for everybody', [steps('In Telegram, open @BotFather and send /newbot.', 'Give it a name, such as GradHarbour alerts.', 'Copy the token that BotFather sends and put it in here.'), form]);
  }
  // Mobile data: a phone network often lets no direct line in. Does this device get one through the relay?
  async function tryRelay() {
    const { line: iceServers } = await api('/api/staff/window/line'), peer = new RTCPeerConnection({ iceServers, iceTransportPolicy: 'relay' });
    try {
      peer.createDataChannel('test');
      const found = new Promise((resolve) => { peer.addEventListener('icecandidate', ({ candidate }) => { if (!candidate || candidate.type === 'relay') resolve(Boolean(candidate)); }); setTimeout(resolve, 8000, false); });
      await peer.setLocalDescription(await peer.createOffer());
      if (!await found) throw new Error('This device does not reach the relay. Try it on another network, or put the key in again.');
      return 'This device reaches the relay: the live view works on mobile data too.';
    } finally { peer.close(); }
  }
  function relayBox(relay) {
    const test = el('div', { class: 'cd-actions' }, act('Test it on this device', press(tryRelay)), relay === 'here' ? away('Take the key away', 'Take the key away? The live view may not work on mobile data any more.', RELAY, 'The key is taken away.') : null);
    if (relay) return part('relay', 'Live view on mobile data', 'set up', [note(relay === 'here' ? 'Over Cloudflare’s relay, for everybody.' : 'Over Cloudflare’s relay. Its key stands in the settings of the site.'), test]);
    return part('relay', 'Live view on mobile data', 'not set up', [note('In the same Wi-Fi a phone finds the computer by itself. Mobile data often needs Cloudflare’s relay: the first 1,000 GB a month are free.'),
      steps('Open dash.cloudflare.com, then Realtime, then TURN Server.', 'Create a TURN key with a name such as GradHarbour live view.', 'Copy its ID and its token in here. Cloudflare shows the token only once.'),
      oneTime([['ph-relay-id', 'ID of the TURN key'], ['ph-relay', 'Its token', 'password']], async (id, token) => { await api(RELAY, { method: 'PUT', data: { id, token } }); return 'The relay is set up. The live view now works on mobile data too.'; })]);
  }
  // From a form to the alert and back to Submit, with a made-up employer. The form stands on a computer of this person: with none, or one that is off, that comes first.
  function tryBox(computer) {
    const place = (text) => el('div', { class: 'cd-actions' }, go(text, '#computers'));
    if (!computer) return part('try', 'Try the whole way', 'needs a computer', [note('The forms stand on a computer of yours that has ApplyJet. You have none yet.'), place('Add a computer')]);
    const { label, on, seenAt } = computer;
    if (!on) return part('try', 'Try the whole way', 'your computer is off', [note(label + (seenAt ? ' was last on ' + shortWhen(seenAt) : ' was never on') + '. Switch it on: two minutes later it is here.'), place('See your computers')]);
    return part('try', 'Try the whole way', 'three minutes', [note('With a made-up employer. Nothing is sent to anybody.'),
      steps('On ' + label + ', in ApplyJet: press the three dots, then Open at Practice.', 'In Jobs found, at Larkspur Mills, press Write a CV. Then press Approve.', 'Within a minute the alert comes. Press its button, tap “I am a person” in the picture, then Submit application.')]);
  }
  const aboutBox = (about) => el('fieldset', { class: 'ph-about', 'data-way': 'about' }, el('legend', { text: 'What you hear of' }), el('div', { class: 'fq-options' }, ABOUT.map(([state, words]) => el('label', {},
    el('input', { type: 'checkbox', name: 'about', value: state, checked: about[state], onchange: async ({ currentTarget: box }) => {
      where = 'about'; tell('');
      try { await api(PATH + '/about', { method: 'PUT', data: { about: state, on: box.checked } }); tell(box.closest('fieldset').querySelector(':checked') ? 'Saved.' : 'Saved. No alert comes now.'); } catch (error) { box.checked = !box.checked; tell(error.message, true); }
    } }), el('span', { text: words })))));
  async function draw() {
    const [{ key, devices, mail, about, telegram, owner, whatsapp, relay, computer }, here] = await Promise.all([api(PATH), mine().catch(() => null)]);
    const on = here && devices.find((one) => one.endpoint === here.endpoint), others = devices.filter((one) => one !== on);
    if (telegram.name) link = null;
    let device, home = null;
    if (!key) device = line('This device', 'Alerts are not set up on the server yet.');
    else if (on) device = line('This device', 'On since ' + shortWhen(on.addedAt), act('Send a test', test('device', 'No device took it. Turn alerts off and on again.')),
      act('Turn off', press(async () => { await api(PATH + '/' + on.id, { method: 'DELETE' }); await here.unsubscribe(); }, 'Alerts are off on this device.'), { 'aria-label': 'Turn off on this device' }));
    else if (can() && (!apple || onHomeScreen())) device = line('This device', 'Off', main('Turn on here', press(async () => {
      const slow = setTimeout(tell, 4000, 'Turning on. The first time this can take a minute.'); // the browser asks its maker for an address
      try { await turnOn(key); } finally { clearTimeout(slow); }
    }, 'Alerts are on. Send a test to see one.')));
    else if (apple) {
      device = line('This device', 'Apple wants GradHarbour on the Home Screen first:');
      home = steps('Open gradharbour.com/staff in Safari.', 'Press Share, then Add to Home Screen.', 'Open GradHarbour from the Home Screen and log in.', 'Press the bell, then Your alerts.');
    } else device = line('This device', 'This browser cannot get alerts. Use Chrome, Edge, Firefox or Safari.');
    box.replaceChildren(note('When a form waits for a person, an alert opens it live, after your log-in. A tap there is a click on the computer.'), aboutBox(about),
      el('ul', { class: 'cd-cv-list ph-ways' }, way('device', device), home ? el('li', {}, home) : null, way('telegram', telegramLine(telegram, owner)),
        way('mail', line('Email', mail ? 'On, at most every ten minutes' : 'Off', mail ? act('Send a test', test('mail', 'The email was not accepted. Try again in a few minutes.')) : null,
          act(mail ? 'Turn off' : 'Turn on', press(() => api(PATH + '/mail', { method: 'PUT', data: { on: !mail } }), mail ? 'Emails are off.' : 'Emails are on.'), { 'aria-label': (mail ? 'Turn off' : 'Turn on') + ' emails' }))),
        owner ? way('whatsapp', whatsappLine(whatsapp)) : null),
      tryBox(computer), ...(owner ? [botBox(telegram), whatsapp && !whatsapp.to ? numberBox() : '', relayBox(relay)] : []),
      ...(others.length ? [part('others', 'Your other devices', String(others.length), [el('ul', { class: 'cd-cv-list' }, others.map((one) => line(one.label, 'Since ' + shortWhen(one.addedAt), act('Remove', press(() => api(PATH + '/' + one.id, { method: 'DELETE' }), 'Removed.'), { 'aria-label': 'Remove ' + one.label }))))])] : []));
  }
  openSheet({ title: 'Your alerts', body: box });
  draw().catch((error) => box.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.message })));
}
