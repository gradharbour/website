// "Install" in the ApplyJet app on the website (docs/APPLYJET-APP.md): these pages as an app of this device, and a computer that writes CVs and fills in forms (docs/COMPUTERS.md). Only the
// website has this window: ApplyJet on a computer is installed already.
import { button, card, chip, copy, el, icon, line, note, place, sheet, tabs, when } from '/staff-app-kit.js';
import { follow, HOW, progress, SYSTEM, systemHere } from '/staff-add-computer.js';

const MARK = 'gh-app-installed'; // in this browser: it installed the app here. No browser tells that by itself
const kept = () => { try { return localStorage.getItem(MARK) === '1'; } catch { return false; } };
const keep = (yes) => { try { if (yes) localStorage.setItem(MARK, '1'); else localStorage.removeItem(MARK); } catch { /* this browser keeps nothing */ } };
const SIGN = { good: ['check', 'Done'], now: ['', 'Now'], wait: ['', 'Comes'], warn: ['hand', 'Waits for you'], bad: ['close', 'Stopped'] };

// What the browser says about this page. offer: it can install it with one press; it says so soon after the page opened, and only then. Kept until somebody asks for it.
let offer = null, tell = () => {};
addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); offer = event; keep(false); tell(); });
addEventListener('appinstalled', () => { offer = null; keep(true); tell(); });

// The app on this device: { is: 'inside', 'there', 'press' or 'hand', text }. By hand it is one sentence for this browser, as its own menu names it.
export function onThisDevice({ inside, there, offered }, { userAgent: name, maxTouchPoints } = navigator) {
  if (inside) return { is: 'inside', text: 'You are in it now.' };
  if (offered) return { is: 'press', text: 'A window of its own, with an icon.' };
  if (there) return { is: 'there', text: 'Open ApplyJet as you open any other app here.' };
  const hand = (text) => ({ is: 'hand', text });
  if (/iPhone|iPad|iPod/.test(name) || (/Macintosh/.test(name) && maxTouchPoints > 1)) return hand('Press Share, then “Add to Home Screen”. In Safari, Share can stand behind the three dots.');
  if (/Android/.test(name)) return hand('Open the menu of the browser (three dots), then “Add to Home screen”.');
  if (/Firefox\//.test(name)) return hand('Open this page in Chrome or Edge to install it. In Firefox it works as it is.');
  if (/Edg\//.test(name)) return hand('Open the menu of Edge (three dots), then “More tools”, “Apps” and “Install”.');
  if (/Chrome\//.test(name)) return hand('Open the menu of Chrome (three dots), then “Cast, save and share” and “Install”. If it says “Open in ApplyJet”, it is installed already.');
  if (/Macintosh.*Safari\//.test(name)) return hand('In the menu bar of Safari press “File”, then “Add to Dock”.');
  return hand('Open this page in Chrome or Edge to install it.');
}

export function installWindow(app) {
  const mine = systemHere(), lines = {}, device = el('div', {}), works = el('div', {}), seen = el('div', { class: 'joins' });
  let system = mine || 'windows', team = null, no = '', stop = () => {}, now = null;
  const box = sheet('Install', el('div', { class: 'install' }, card(null, device), card(null, works, seen)));
  const read = async () => { team = await app.api('GET', 'computers'); return team; };

  // ---------- On this device ----------
  async function press() {
    const asked = offer;
    offer = null; // good for one question. After a no the browser makes a new one
    if (!asked) return drawDevice();
    await asked.prompt();
    if ((await asked.userChoice).outcome === 'accepted') keep(true);
    drawDevice();
  }
  function drawDevice() {
    const inside = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true, { is, text } = onThisDevice({ inside, there: kept(), offered: Boolean(offer) });
    place(device, [is, text], () => line('On this device', text, is === 'press' ? button('Install', mine ? 'soft' : 'main', press, { 'aria-label': 'Install on this device' }) : is === 'hand' ? null : chip('Installed', 'good')));
  }

  // ---------- Let a computer work ----------
  async function make() {
    lines[system] = await app.api('POST', 'computers/invites', { system });
    watch();
  }
  // Each line has its own steps: the one that is on the screen is followed.
  function watch() {
    stop(); now = null; draw();
    const own = lines[system];
    if (!own) return;
    const see = (state) => { now = state; drawSteps(); };
    if (team) see(progress(team, own.id, own.expiresAt));
    stop = follow(read, own.id, own.expiresAt, see);
  }
  function draw() {
    const own = lines[system], first = line('Let a computer work', 'It writes CVs and fills in forms, with your own Claude account. Best is one that is often on.' + (team && !team.mayAllow ? ' An owner allows it before it begins.' : ''));
    place(works, [system, own?.id, no, team?.mayAllow], () => (no ? [line('Let a computer work', 'It writes CVs and fills in forms.'), note(no)]
      : !mine ? [first, el('p', { class: 'small', text: 'Do this on that computer: open this page there, then More and Install.' }), el('div', { class: 'acts' }, button('Copy the address', 'soft', () => copy(location.origin + '/staff/app'), { sign: 'copy' }))]
        : [first, tabs('What kind of computer', Object.entries(SYSTEM).map(([id, text]) => ({ id, text })), system, (one) => { system = one; watch(); }),
          own ? [el('ol', { class: 'how' }, HOW(system, when(own.expiresAt)).map((text, index) => el('li', {}, el('span', { class: 'dot', text: String(index + 1) }), el('span', { text })))),
            el('textarea', { readonly: true, rows: '3', spellcheck: 'false', 'aria-label': 'Line for ' + SYSTEM[system], value: own.line }), el('div', { class: 'acts' }, button('Copy the line', 'main', () => copy(own.line, 'Copied. Paste it there.'), { sign: 'copy' }))]
            : [el('p', { class: 'small', text: 'You paste one line there, and ApplyJet opens after about a minute. It needs no administrator.' }), el('div', { class: 'acts' }, button('Make the line', 'main', make))]]));
    drawSteps();
  }
  function drawSteps() {
    place(seen, lines[system] ? now : null, () => (lines[system] && now ? [el('p', { class: 'note ' + (now.bad ? 'stop' : now.done ? 'good' : ''), role: 'status', text: now.text }),
      el('ol', { 'aria-label': 'Steps' }, now.steps.map(({ text, tone, small }) => el('li', { 'data-tone': tone }, el('span', { class: 'dot', role: 'img', 'aria-label': SIGN[tone][1] }, SIGN[tone][0] ? icon(SIGN[tone][0]) : null),
        el('span', { class: 'grow' }, text, small ? el('span', { class: 'small', text: small }) : null))))] : []));
  }

  tell = drawDevice;
  box.addEventListener('close', () => { stop(); tell = () => {}; });
  drawDevice(); draw();
  // Who may not add one reads who can. Whatever else goes wrong is said when the line is made.
  read().catch((error) => { if (error.status === 403) no = 'Only owners and admins add a computer. Ask one of them.'; }).then(() => { if (box.open) draw(); });
  return box;
}
