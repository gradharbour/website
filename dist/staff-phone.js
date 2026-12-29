// "Alerts on this device": a phone, tablet or computer tells its owner when a form of an employer waits for a person (server/push.mjs). Turned on by
// that person, on that device. On an iPhone or iPad Operations has to stand on the Home Screen first: Apple allows it only there.
import { api } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { act, el, line, note } from '/staff-customer-kit.js';
import { shortWhen } from '/staff-desk.js';
import { allowScript } from '/trusted.js';

const PATH = '/api/staff/push', WORKER = '/staff-worker.js';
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
    try { const words = await work(); await draw(); tell(words || done); } catch (error) { currentTarget.disabled = false; tell(error.message, true); }
  };
  async function draw() {
    const [{ key, devices }, here] = await Promise.all([api(PATH), mine().catch(() => null)]);
    const on = here && devices.find((one) => one.endpoint === here.endpoint);
    const parts = [note('When a form waits for a person for more than a moment, this device tells you. A press opens the form. The employer is named, the customer never.')];
    if (!key) parts.push(note('Alerts are not set up on the server yet.'));
    else if (on) parts.push(el('div', { class: 'cd-actions' }, act('Send a test', press(async () => ((await api(PATH + '/test', { method: 'POST', data: {} })).sent ? 'Sent. It comes in a moment.' : 'No device took it. Turn alerts off and on again.'))),
      act('Turn off here', press(async () => { await api(PATH + '/' + on.id, { method: 'DELETE' }); await here.unsubscribe(); }, 'Alerts are off on this device.'))));
    else if (can() && (!apple || onHomeScreen())) parts.push(el('div', { class: 'cd-actions' }, el('button', { type: 'button', class: 'button primary compact', text: 'Turn on here', onclick: press(() => turnOn(key), 'Alerts are on. Send a test to see one.') })));
    else if (apple) parts.push(el('ol', { class: 'ph-steps' }, ['Open gradharbour.com/staff in Safari.', 'Press Share, then Add to Home Screen.', 'Open GradHarbour from the Home Screen and log in.', 'Press the bell, then Alerts on this device.'].map((text) => el('li', { text }))));
    else parts.push(note('This browser cannot get alerts. Use Chrome, Edge, Firefox or Safari.'));
    if (devices.length) parts.push(el('div', {}, el('h3', { text: 'Your devices' }), el('ul', { class: 'cd-cv-list' }, devices.map((one) => line(one.label + (one === on ? ' (this one)' : ''), 'Since ' + shortWhen(one.addedAt),
      one === on ? null : act('Remove', press(() => api(PATH + '/' + one.id, { method: 'DELETE' }), 'Removed.'), { 'aria-label': 'Remove ' + one.label }))))));
    box.replaceChildren(...parts, said);
  }
  openSheet({ title: 'Alerts on this device', body: box });
  draw().catch((error) => box.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.message })));
}
