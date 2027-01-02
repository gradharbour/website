// A live look at a form on a computer of the team, with the hand of the person who looks: a tap here is a click there. For the steps only a person does, a
// human check above all. The picture comes straight from that computer to this browser, encrypted; the server only brings the two together
// (server/window-link.mjs, and look.js of the ApplyJet window). Where a network lets no direct line in, as mobile data often does, it goes over our server, which cannot
// read it (staff-live-line.js). Nothing of it is kept.
import { api } from '/portal-shared.js';
import { act, chip, el } from '/staff-customer-kit.js';
import { LiveLine, lineKeys, lineOf } from '/staff-live-line.js';
import { FORM_STATE } from '/staff-apply-queue-rules.js';

const BASE = '/api/staff/window', NO_LINE = 'No line to the computer just now. Try again in a moment.', OLD = 'ApplyJet on that computer is an older one. Close it there and open it again: it brings itself up to date.';
const DIRECT = 2500, QUIET = 14000, TRIES = 5; // ms for the direct line, ms without a word until a line counts as broken, and how often it connects again by itself
const PASSWORD = 'Passwords are typed at the computer, never here.';
// What to do about it from here. The window on the computer has its own words for whoever sits there.
const HERE = { captcha: 'Do it here in the picture. The form goes on by itself.', code: 'Tap the box, type the code below and press Type it. The form goes on by itself.', account: PASSWORD, 'sign-in': PASSWORD,
  'by-hand': 'Do it here, then press Go on.', look: 'Put it right here, then press Go on.', ready: 'Press Submit in the picture.', last: 'Both here in the picture. A tick is good for about two minutes.' };
const sentences = (...texts) => texts.filter(Boolean).map((text) => text.replace(/\.?$/, '.')).join(' ');
const KEYS = ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const gathered = (peer, most = 2500) => new Promise((resolve) => {
  const done = () => { if (peer.iceGatheringState === 'complete') resolve(); };
  peer.addEventListener('icegatheringstatechange', done); setTimeout(resolve, most); done();
});

// readCv: opens the CV that goes with this form, when there is one.
export async function liveLook(form, closed = () => {}, readCv = null) {
  const canvas = el('canvas', { 'aria-label': 'The form of ' + form.company + ', live' }), over = el('p', { class: 'll-over', role: 'status' }), dot = el('span', { class: 'll-dot', hidden: true, 'aria-hidden': 'true' });
  const stage = el('div', { class: 'll-stage', tabindex: '0', role: 'application', 'aria-label': 'Tap, scroll and type as on the computer' }, canvas, dot);
  const state = el('span', { class: 'll-state' }), help = el('p', { class: 'll-help', role: 'status' }), where = el('span', { class: 'cd-ws-sub' });
  const words = el('input', { type: 'text', id: 'll-words', class: 'll-words', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'send', maxlength: '4000' });
  const go = act('Go on', () => send({ t: 'go' }), { hidden: true, class: 'button primary compact' }), again = act('Try again', () => begin(), { hidden: true, class: 'button primary compact' });
  const page = el('dialog', { class: 'll', 'aria-label': 'Live: ' + form.company }, el('header', { class: 'll-top' }, el('div', {}, el('strong', { text: form.company }), where), state, readCv ? act('Read the CV', readCv, { class: 'button secondary compact ll-cv' }) : null, act('Close', () => page.close())), help,
    el('div', { class: 'll-middle' }, stage, el('div', { class: 'll-news' }, over, again)),
    el('form', { class: 'll-foot', onsubmit: (event) => { event.preventDefault(); if (words.value) { send({ t: 'text', text: words.value }); words.value = ''; } } }, el('label', { for: 'll-words', text: 'Text for the box you tapped' }), words, el('button', { type: 'submit', class: 'button secondary compact', text: 'Type it' }),
      act('Enter', () => send({ t: 'key', key: 'Enter' })), act('Delete', () => send({ t: 'key', key: 'Backspace' }), { 'aria-label': 'Delete the last letter' }),
      act('−', () => zoom(1 / 1.35), { 'aria-label': 'Smaller' }), act('+', () => zoom(1.35), { 'aria-label': 'Larger' }), go));
  let peer = null, channel = null, second = null, size = null, scale = 0, ended = false, heard = 0, broke = 0;
  const send = (message) => { if (channel?.readyState === 'open') channel.send(JSON.stringify(message)); };
  const say = (text) => { over.textContent = text; over.hidden = !text; };
  const paint = (now) => { state.replaceChildren(chip(...FORM_STATE[now])); go.hidden = !['paused', 'stop', 'you'].includes(now); };
  paint(form.state); help.textContent = form.note || ''; help.hidden = !help.textContent;

  // ---------- The size of the picture ----------
  // On a phone the picture is as high as the place for it and slides sideways: the letters stay readable. On a larger screen all of it fits.
  const fit = () => { const box = [stage.clientWidth / size.w, stage.clientHeight / size.h]; return Math.min(Math.max(box[0], Math.min(box[1], 1)), 2); };
  function lay(next, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    const least = Math.min(stage.clientWidth / size.w, 1), was = scale || next, at = [(stage.scrollLeft + x) / was, (stage.scrollTop + y) / was];
    scale = Math.min(Math.max(next, least), 3);
    canvas.style.width = Math.round(size.w * scale) + 'px'; canvas.style.height = Math.round(size.h * scale) + 'px';
    stage.scrollLeft = at[0] * scale - x; stage.scrollTop = at[1] * scale - y;
  }
  const zoom = (by) => { if (size) lay(scale * by); };
  const turned = () => { if (size) lay(fit(), stage.clientWidth / 2, 0); }; // what stood at the top stays at the top
  async function draw(parts, head) {
    const picture = await createImageBitmap(new Blob(parts, { type: 'image/jpeg' }));
    const fresh = !size || size.w !== head.w || size.h !== head.h;
    if (canvas.width !== picture.width || canvas.height !== picture.height) { canvas.width = picture.width; canvas.height = picture.height; }
    canvas.getContext('2d').drawImage(picture, 0, 0); picture.close();
    size = { w: head.w, h: head.h }; where.textContent = head.host;
    if (fresh) lay(fit());
    broke = 0; say(''); send({ t: 'got' });
  }

  // ---------- The hand ----------
  const spot = (event) => { const box = canvas.getBoundingClientRect(); return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }; };
  const fingers = new Map();
  let far = 0, rest = 0, last = null, apart = 0;
  const roll = () => { if (!rest || !last) return; send({ t: 'wheel', ...last, dy: Math.round(rest / scale) }); rest = 0; };
  const rolls = setInterval(() => { if (!ended) roll(); }, 80);
  stage.addEventListener('pointerdown', (event) => { if (!size) return; stage.setPointerCapture(event.pointerId); fingers.set(event.pointerId, event); far = fingers.size > 1 ? 99 : 0; apart = 0; });
  stage.addEventListener('pointermove', (event) => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    fingers.set(event.pointerId, event);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()], now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), box = stage.getBoundingClientRect();
      if (apart) lay(scale * now / apart, (a.clientX + b.clientX) / 2 - box.left, (a.clientY + b.clientY) / 2 - box.top);
      apart = now;
      return;
    }
    const [dx, dy] = [event.clientX - before.clientX, event.clientY - before.clientY];
    far += Math.hypot(dx, dy);
    if (far < 8) return;
    stage.scrollLeft -= dx;
    const top = stage.scrollTop; stage.scrollTop -= dy; // first the picture moves here, what is left moves the page there
    rest -= dy + (stage.scrollTop - top); last = spot(event);
  });
  const up = (event) => {
    if (!fingers.delete(event.pointerId) || event.type !== 'pointerup' || far >= 8) return;
    const at = spot(event), box = stage.getBoundingClientRect();
    if (at.x < 0 || at.x > 1 || at.y < 0 || at.y > 1) return;
    dot.style.left = event.clientX - box.left + stage.scrollLeft + 'px'; dot.style.top = event.clientY - box.top + stage.scrollTop + 'px';
    dot.hidden = true; void dot.offsetWidth; dot.hidden = false;
    send({ t: 'tap', ...at });
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (event) => { event.preventDefault(); if (!size) return; rest += event.deltaY * scale; last = spot(event); }, { passive: false });
  stage.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !size) return;
    if (event.key.length === 1) send({ t: 'text', text: event.key }); else if (KEYS.includes(event.key) && event.key !== 'Escape' && event.key !== 'Tab') send({ t: 'key', key: event.key }); else return;
    event.preventDefault();
  });

  // ---------- The line ----------
  function hear(message) {
    if (message.t === 'state') { paint(message.state); help.textContent = message.state === 'sent' ? 'Sent. The employer has it.' : sentences(message.note, HERE[message.state !== 'ready' ? message.reason : message.reason === 'captcha' ? 'last' : 'ready']); help.hidden = !help.textContent; }
    else if (message.t === 'busy') help.textContent = 'The form is being filled in just now. Wait until it asks for you.';
    else if (message.t === 'secret') { help.textContent = PASSWORD; help.hidden = false; }
    else if (message.t === 'hidden') say('This page is LinkedIn, Indeed or Glassdoor. Work on it at the computer itself.');
    else if (message.t === 'over') stop(message.text);
    else if (message.t === 'beat') heard = Date.now();
  }
  // It is over, and says why. Another try begins from the start.
  const stop = (text) => { say(text); ended = true; again.hidden = false; };
  const hangUp = () => { const [one, two] = [peer, second]; peer = channel = second = null; one?.close(); two?.close(); };
  // A phone goes from Wi-Fi to mobile data, or sleeps for a while: the line breaks, and the look connects again by itself.
  const lost = (one) => { if (ended || one !== channel) return; hangUp(); if (!heard) stop('The live look has ended.'); else { broke += 1; begin(); } };
  const pulse = setInterval(() => { if (heard && channel && Date.now() - heard > QUIET) lost(channel); }, 1000);
  function listen(one) {
    let head = null, parts = [], got = 0;
    one.addEventListener('message', ({ data }) => {
      if (one !== channel) return;
      if (heard) heard = Date.now();
      if (typeof data === 'string') { const message = JSON.parse(data); if (message.t === 'frame') { head = message; parts = []; got = 0; } else hear(message); return; }
      parts.push(data); got += data.byteLength;
      if (head && got >= head.size) draw(parts, head).catch(() => send({ t: 'got' }));
    });
    one.addEventListener('close', () => lost(one));
  }
  // Two ways at once: straight to the computer, and over our server. The direct one is taken when it stands in time. After a break nobody waits for it.
  async function connect() {
    heard = 0;
    const [{ line }, keys] = await Promise.all([api(BASE + '/line'), lineKeys()]);
    const mine = peer = new RTCPeerConnection({ iceServers: line }), direct = mine.createDataChannel('look'); direct.binaryType = 'arraybuffer';
    const stands = new Promise((resolve) => { direct.addEventListener('open', () => resolve(true)); mine.addEventListener('connectionstatechange', () => { if (mine.connectionState === 'failed') resolve(false); }); });
    await mine.setLocalDescription(await mine.createOffer());
    await gathered(mine, broke ? 300 : undefined);
    const { id } = await api(BASE + '/forms/' + form.id + '/look', { method: 'POST', data: { offer: mine.localDescription.sdp + keys.word } });
    const other = second = new LiveLine(location.origin.replace(/^http/, 'ws') + BASE + '/looks/line', id, keys, 'phone');
    let said = null;
    for (const end = Date.now() + 40000; !said; await wait(said ? 0 : 700)) {
      if (ended) return;
      const { answer, no } = await api(BASE + '/looks/' + id);
      if (no) throw new Error(no);
      if (answer) said = lineOf(answer); else if (Date.now() > end) throw new Error('The computer does not answer. Is the ApplyJet window still open there?');
    }
    say('Opens the picture…');
    await mine.setRemoteDescription({ type: 'answer', sdp: said.sdp });
    const both = Boolean(said.theirs) && await other.ready, straight = await Promise.race([stands, wait(both ? (broke ? 0 : DIRECT) : 20000).then(() => false)]);
    if (ended) return;
    if (!straight && !both) throw new Error(said.theirs ? NO_LINE : OLD);
    if (straight) { channel = direct; second = null; other.close(); } else { await other.meet(said.theirs); channel = other; peer = null; mine.close(); }
    listen(channel); send({ t: 'here' });
    for (const end = Date.now() + 20000, one = channel; !ended && one === channel && !size; await wait(300)) if (Date.now() > end) throw new Error(NO_LINE);
  }
  async function begin() {
    hangUp();
    [size, ended, again.hidden] = [null, false, true];
    say(broke ? 'The line broke. It connects again…' : 'Looks for the computer…'); stage.focus({ preventScroll: true });
    try { await connect(); } catch (error) {
      if (ended) return;
      hangUp();
      if (!broke || broke >= TRIES) { broke = 0; stop(error.message); return; }
      broke += 1; await wait(1000 * broke); if (!ended) await begin();
    }
  }
  document.body.append(page);
  page.addEventListener('close', () => { ended = true; clearInterval(rolls); send({ t: 'end' }); clearInterval(pulse); removeEventListener('resize', turned); setTimeout(hangUp, 300); page.remove(); closed(); });
  addEventListener('resize', turned);
  page.showModal();
  await begin();
}
