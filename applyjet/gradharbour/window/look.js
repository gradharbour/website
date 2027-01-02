// A live look at one form from a phone, tablet or another computer: an owner or admin opened it in Operations. The picture goes straight to that browser,
// encrypted, over a line between the two. Where a network lets no such line in, it goes over our server, which cannot read it (staff-live-line.js). Nobody keeps it. What the person taps and types there is done on the page of
// this form and nowhere else. A person solves a human check that way, with their own hands. LinkedIn, Indeed and Glassdoor are never shown.
import { applydeskIsBoard, browserEval, browserPage } from '/engine.js';
import { LiveLine, lineKeys, lineOf } from '/staff-live-line.js';

const PART = 60000, LARGE = 250000, IDLE = 10 * 60000, SOON = 3000, BEAT = 4000, KEYS = { Enter: [13, '\r'], Backspace: [8], Tab: [9], Escape: [27], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40] };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// Both sides write down all their addresses first, then they are sent once.
export const gathered = (peer, most = 2500) => new Promise((resolve) => {
  const done = () => { if (peer.iceGatheringState === 'complete') resolve(); };
  peer.addEventListener('icegatheringstatechange', done); setTimeout(resolve, most); done();
});

// Two ways are opened at once, and the phone says over which of them it looks. A phone with a page from before 2 January 2027 knows the direct one only, and says nothing.
export async function lookAt(job, { id, at, offer, by }, iceServers, desk) {
  if (!job || !job.tab || job.board) throw new Error('This form has no page open just now.');
  const { sdp, theirs } = lineOf(offer), keys = theirs && at ? await lineKeys() : null, line = keys && new LiveLine(at, id, keys, 'computer');
  const peer = new RTCPeerConnection({ iceServers: iceServers || [] });
  let taken = false;
  const take = (channel, way) => {
    if (taken) return;
    taken = true;
    if (way) line?.close(); else peer.close();
    show(job, by, channel, way, desk).catch(() => {}).finally(() => { channel.close(); if (way) setTimeout(() => peer.close(), 500); });
  };
  const here = (channel, way) => channel.addEventListener('message', ({ data }) => { if (data === '{"t":"here"}') take(channel, way); });
  peer.addEventListener('datachannel', ({ channel }) => { channel.binaryType = 'arraybuffer'; if (line) here(channel, peer); else take(channel, peer); });
  peer.addEventListener('connectionstatechange', () => { if (peer.connectionState === 'failed') peer.close(); }); // the look over it is over then
  if (line) { here(line, null); line.meet(theirs).catch(() => line.close()); }
  await peer.setRemoteDescription({ type: 'offer', sdp });
  await peer.setLocalDescription(await peer.createAnswer());
  const [stands] = await Promise.all([line?.ready, gathered(peer)]);
  setTimeout(() => { if (!taken) { peer.close(); line?.close(); } }, 60000);
  return peer.localDescription.sdp + (stands ? keys.word : '');
}

async function show(job, by, channel, peer, desk) {
  const open = () => channel.readyState === 'open' && peer?.connectionState !== 'closed', part = peer ? PART : LARGE, say = (message) => { if (open()) channel.send(JSON.stringify(message)); };
  if (channel.readyState !== 'open') await new Promise((resolve) => { channel.addEventListener('open', resolve, { once: true }); });
  const end = (text = 'The live look has ended.') => { say({ t: 'over', text }); channel.close(); };
  desk.watched(job, by, true, end);
  say({ t: 'beat' });
  const beats = setInterval(() => say({ t: 'beat' }), BEAT); // the phone hears that the line stands, also while the picture is still
  // How far the form is: on a clock of its own, so that "Sent" is told while the page itself is changing.
  let state = '';
  const news = () => { const now = JSON.stringify([job.state, job.note, job.help, job.reason]); if (now !== state) { state = now; say({ t: 'state', state: job.state, note: job.note, help: job.help, reason: job.reason || null }); } };
  news();
  const clock = setInterval(news, 300);
  try {
    await desk.tab(job, async (cdp, tab) => {
      const { sessionId } = await browserPage(cdp, tab), size = () => browserEval(cdp, sessionId, '({ w: innerWidth, h: innerHeight, url: location.href, title: document.title })', SOON);
      let at = await size(), hand = Date.now(), got = true, soon = true, before = '', hidden = false, missed = 0;
      const orders = [];
      channel.addEventListener('message', ({ data }) => { let one; try { one = JSON.parse(data); } catch { return; } if (one.t === 'got') got = true; else { hand = Date.now(); orders.push(one); } });
      // While a page changes to the next one, as after Submit, Chrome leaves orders without an answer: the hand goes on after a moment.
      const order = (method, params) => cdp.send(method, params, sessionId, SOON).catch((error) => { if (!/did not answer/.test(error.message)) throw error; });
      const mouse = (type, one, more) => order('Input.dispatchMouseEvent', { type, x: Math.round(Math.min(Math.max(one.x, 0), 1) * (at.w - 1)), y: Math.round(Math.min(Math.max(one.y, 0), 1) * (at.h - 1)), ...more });
      async function act(one) {
        if (one.t === 'go') { desk.start([job]); return; }
        if (one.t === 'end') { channel.close(); return; }
        // The program and a person never write into the form at the same time.
        if (job.state === 'work' && one.t !== 'wheel') return say({ t: 'busy' });
        if (one.t === 'tap') { await mouse('mouseMoved', one, {}); for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, one, { button: 'left', clickCount: 1 }); }
        if (one.t === 'wheel') await mouse('mouseWheel', one, { deltaX: 0, deltaY: Math.max(-3000, Math.min(3000, Number(one.dy) || 0)) });
        // Passwords are typed at the computer only: here they would stand in a box that anybody next to the phone can read.
        if (one.t === 'text' && await browserEval(cdp, sessionId, "document.activeElement?.type === 'password'", SOON).catch(() => false)) return say({ t: 'secret' });
        if (one.t === 'text' && typeof one.text === 'string' && one.text.length <= 4000) await order('Input.insertText', { text: one.text });
        if (one.t === 'key' && Object.hasOwn(KEYS, one.key)) {
          const [windowsVirtualKeyCode, text] = KEYS[one.key], key = { key: one.key, code: one.key, windowsVirtualKeyCode };
          await order('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...key, ...(text ? { text } : {}) });
          await order('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
        }
        soon = true;
      }
      async function step() {
        while (orders.length && open()) if (!hidden || ['go', 'end'].includes(orders[0].t)) await act(orders.shift()); else orders.shift();
        if (!got && !soon) return wait(60);
        at = await size();
        hidden = applydeskIsBoard(null, at.url);
        if (hidden) { say({ t: 'hidden' }); return wait(1000); }
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 60, optimizeForSpeed: true }, sessionId, SOON);
        if (data === before || !got) { soon = false; return wait(250); }
        before = data; got = false; soon = false;
        const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
        say({ t: 'frame', size: bytes.length, w: at.w, h: at.h, host: new URL(at.url).host, title: at.title });
        for (let from = 0; from < bytes.length && open(); from += part) channel.send(bytes.subarray(from, from + part));
      }
      while (open()) {
        if (Date.now() - hand > IDLE) { say({ t: 'over', text: 'Closed after ten quiet minutes.' }); break; }
        try { await step(); missed = 0; } catch (error) {
          if ((missed += 1) > 6 || /connection closed|browser is closed/i.test(error.message)) { say({ t: 'over', text: 'The page was closed on the computer.' }); break; }
          await wait(400);
        }
      }
    });
  } finally { clearInterval(clock); clearInterval(beats); desk.watched(job, by, false, end); }
}
