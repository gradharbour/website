// "Your alerts": how somebody of the team hears that a form of an employer waits for a person, and of what. On this device (server/push.mjs; on an iPhone or iPad Operations
// has to stand on the Home Screen first, Apple allows it only there), on Telegram and by email (server/telegram.mjs), and for the owner on WhatsApp. Each opens the form
// live, after the log-in.
import { api } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { act, el, fold, line, note } from '/staff-customer-kit.js';
import { shortWhen } from '/staff-desk.js';
import { allowScript } from '/trusted.js';

const PATH = '/api/staff/push', WORKER = '/staff-worker.js';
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
  const box = el('div', { class: 'ph' }, note('Loading…')), said = el('p', { class: 'cd-said', role: 'status', hidden: true });
  const tell = (text, bad = false) => { said.textContent = text; said.hidden = !text; said.toggleAttribute('data-error', bad); };
  const press = (work, done) => async ({ currentTarget }) => {
    currentTarget.disabled = true; tell('');
    try { const words = await work(); await draw(); tell(words || done || ''); } catch (error) { currentTarget.disabled = false; tell(error.message, true); }
  };
  const main = (text, work) => el('button', { type: 'button', class: 'button primary compact', text, onclick: work });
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
        if (telegram?.name && link === mine) { link = null; await draw(); tell('Telegram is connected. Send a test to see one.'); }
      }
    })();
    return 'Open Telegram on your phone and press Start there.';
  }
  function telegramLine(telegram, owner) {
    if (!telegram.bot) return line('Telegram', owner ? 'Needs a bot first. It is free: see below.' : 'An owner has to set up the bot first.');
    if (telegram.name) return line('Telegram', 'To ' + telegram.name + ', since ' + shortWhen(telegram.since), act('Send a test', test('telegram', 'Telegram did not take it. Turn it off and connect again.')),
      act('Turn off', press(() => api(PATH + '/telegram', { method: 'DELETE' }), 'Alerts on Telegram are off.'), { 'aria-label': 'Turn off Telegram' }));
    if (link) return line('Telegram', 'The button is good for 15 minutes, once.', el('a', { class: 'button primary compact', href: link, target: '_blank', rel: 'noopener', text: 'Open Telegram' }));
    return line('Telegram', 'Not connected', main('Connect Telegram', press(connect)));
  }
  function botBox(telegram) {
    const token = el('input', { type: 'password', id: 'ph-token', autocomplete: 'off', spellcheck: 'false', maxlength: '80' });
    const form = el('form', { class: 'ph-bot', onsubmit: async (event) => {
      event.preventDefault();
      const save = form.querySelector('button');
      save.disabled = true; tell('');
      try { const { bot } = await api(PATH + '/telegram/bot', { method: 'PUT', data: { token: token.value } }); await draw(); tell('The bot @' + bot + ' is ready. Now connect your own Telegram.'); } catch (error) { save.disabled = false; tell(error.message, true); }
    } }, el('label', { for: 'ph-token', text: 'Token of the bot' }), token, el('button', { type: 'submit', class: 'button primary compact', text: 'Save' }));
    return telegram.bot ? fold('The bot for everybody', '@' + telegram.bot, [note('It sends alerts to every owner and admin who connected it.'), form, el('div', { class: 'cd-actions' },
      act('Take the bot away', press(async () => { if (!window.confirm('Take the bot away? Nobody gets alerts on Telegram any more.')) return ''; await api(PATH + '/telegram/bot', { method: 'DELETE' }); return 'The bot is taken away.'; })))])
      : fold('Set up Telegram', 'once, for everybody', [el('ol', { class: 'ph-steps' }, ['In Telegram, open @BotFather and send /newbot.', 'Give it a name, such as GradHarbour alerts.', 'Copy the token that BotFather sends and put it in here.'].map((text) => el('li', { text }))), form]);
  }
  const aboutBox = (about) => el('fieldset', { class: 'ph-about' }, el('legend', { text: 'What you hear of' }), el('div', { class: 'fq-options' }, ABOUT.map(([state, words]) => el('label', {},
    el('input', { type: 'checkbox', name: 'about', value: state, checked: about[state], onchange: async ({ currentTarget: box }) => {
      tell('');
      try { await api(PATH + '/about', { method: 'PUT', data: { about: state, on: box.checked } }); tell(box.closest('fieldset').querySelector(':checked') ? 'Saved.' : 'Saved. With all three off no alert comes.'); } catch (error) { box.checked = !box.checked; tell(error.message, true); }
    } }), el('span', { text: words })))));
  async function draw() {
    const [{ key, devices, mail, about, telegram, owner, whatsapp }, here] = await Promise.all([api(PATH), mine().catch(() => null)]);
    const on = here && devices.find((one) => one.endpoint === here.endpoint), others = devices.filter((one) => one !== on);
    if (telegram.name) link = null;
    let device, steps = null;
    if (!key) device = line('This device', 'Alerts are not set up on the server yet.');
    else if (on) device = line('This device', 'On since ' + shortWhen(on.addedAt), act('Send a test', test('device', 'No device took it. Turn alerts off and on again.')),
      act('Turn off', press(async () => { await api(PATH + '/' + on.id, { method: 'DELETE' }); await here.unsubscribe(); }, 'Alerts are off on this device.'), { 'aria-label': 'Turn off on this device' }));
    else if (can() && (!apple || onHomeScreen())) device = line('This device', 'Off', main('Turn on here', press(() => turnOn(key), 'Alerts are on. Send a test to see one.')));
    else if (apple) {
      device = line('This device', 'Apple wants GradHarbour on the Home Screen first:');
      steps = el('ol', { class: 'ph-steps' }, ['Open gradharbour.com/staff in Safari.', 'Press Share, then Add to Home Screen.', 'Open GradHarbour from the Home Screen and log in.', 'Press the bell, then Your alerts.'].map((text) => el('li', { text })));
    } else device = line('This device', 'This browser cannot get alerts. Use Chrome, Edge, Firefox or Safari.');
    box.replaceChildren(note('When a form waits for a person, an alert opens it live, after your log-in. A tap there is a click on the computer.'), aboutBox(about),
      el('ul', { class: 'cd-cv-list ph-ways' }, device, steps ? el('li', {}, steps) : null, telegramLine(telegram, owner),
        line('Email', mail ? 'On. One every ten minutes at most.' : 'Off', mail ? act('Send a test', test('mail', 'The email was not accepted. Try again in a few minutes.')) : null,
          act(mail ? 'Turn off' : 'Turn on', press(() => api(PATH + '/mail', { method: 'PUT', data: { on: !mail } }), mail ? 'Emails are off.' : 'Emails are on.'), { 'aria-label': (mail ? 'Turn off' : 'Turn on') + ' emails' })),
        owner ? line('WhatsApp', whatsapp ? 'To the number in Control > Defaults.' : 'Waits for the company number at Meta (page WhatsApp).') : null),
      said, ...(owner ? [botBox(telegram)] : []),
      ...(others.length ? [fold('Your other devices', String(others.length), [el('ul', { class: 'cd-cv-list' }, others.map((one) => line(one.label, 'Since ' + shortWhen(one.addedAt), act('Remove', press(() => api(PATH + '/' + one.id, { method: 'DELETE' }), 'Removed.'), { 'aria-label': 'Remove ' + one.label }))))])] : []));
  }
  openSheet({ title: 'Your alerts', body: box });
  draw().catch((error) => box.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.message })));
}
