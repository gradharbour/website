// The second way of the live view (docs/APPLYJET-WINDOW.md, "See a form live, from anywhere"). Where a network lets no direct line in, as mobile data often does, the phone and the
// computer each open a WebSocket here, and one small object for each look passes on what one of them sends to the other. Rules:
//   - It cannot read what it passes on: the two browsers encrypt it with keys of their own (dist/staff-live-line.js). Nothing is kept or written down.
//   - Two sides, one of each: the person who asked for the look (log-in, and the same address as the site), and the computer that the look was handed to. Both name the
//     number of the look, a secret of these two, and only within a minute after it was asked for. It travels as a word of the WebSocket, so it stands in no address.
//   - When one side leaves, the line is over for both. Another look gets another line.
// Routes, both with Upgrade: websocket:
//   GET /api/staff/window/looks/line   the phone
//   GET /api/live-line                 the window of the computer. It has no key there (the program behind it has), so the number of the look is what counts
const LIVE_LINE_WORD = 'gradharbour-look', LIVE_LINE_MOST = 1000000; // bytes in one message

class LiveLine {
  constructor(state) { this.state = state; }
  async fetch(request) {
    const side = new URL(request.url).pathname.slice(1);
    if (this.state.getWebSockets(side).length) return new Response(null, { status: 409 });
    const { 0: theirs, 1: ours } = new globalThis.WebSocketPair();
    this.state.acceptWebSocket(ours, [side]); // the object may sleep between two messages
    return new Response(null, { status: 101, webSocket: theirs, headers: { 'Sec-WebSocket-Protocol': LIVE_LINE_WORD } });
  }
  webSocketMessage(from, data) {
    if (typeof data === 'string' || data.byteLength > LIVE_LINE_MOST) return this.end(1009);
    const [side] = this.state.getTags(from);
    for (const one of this.state.getWebSockets(side === 'phone' ? 'computer' : 'phone')) try { one.send(data); } catch { /* it is leaving */ }
  }
  webSocketClose() { this.end(1000); }
  webSocketError() { this.end(1011); }
  end(code) { for (const one of this.state.getWebSockets()) try { one.close(code); } catch { /* it is closed */ } }
}

// The address of the computer's side, for the window: the same host that its program asks.
const liveLineAddress = (request) => { const { protocol, host } = new URL(request.url); return (protocol === 'https:' ? 'wss://' : 'ws://') + host + '/api/live-line'; };

async function liveLineOpen(request, env, side, email = null) {
  if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') fail(426, 'This address is for the live view.');
  const from = request.headers.get('Origin') || '';
  if (side === 'phone' ? from !== new URL(request.url).origin : !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(from)) fail(403, 'This address is for the live view.');
  const [word, id = ''] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map((part) => part.trim());
  if (word !== LIVE_LINE_WORD || !/^[0-9a-f-]{36}$/.test(id)) fail(404, 'This look is over.');
  const look = await stmt(env.DB, 'SELECT asked_by FROM window_looks WHERE id = ? AND asked_at > ?', id, windowBefore(now(), WINDOW_LOOK_MS)).first();
  if (!look || (side === 'phone' && look.asked_by !== email)) fail(404, 'This look is over.');
  if (!env.LINE) fail(503, 'The line is not set up here.');
  return env.LINE.get(env.LINE.idFromName(id)).fetch('https://line/' + side, { headers: { Upgrade: 'websocket' } });
}
