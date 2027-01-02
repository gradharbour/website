// WebSockets of a Cloudflare Worker, for the checks: node has no server for them and no WebSocketPair (no npm packages here). serveSockets(server, worker, env, identity) answers
// an Upgrade with what the Worker answers, and durable(Class, env) is the binding of a Durable Object that accepts sockets, as far as the live view uses them
// (server/live-line.mjs). wires holds every open line, so that a check can cut one, and seen what went through: the check reads that nobody could read it.
import { createHash } from 'node:crypto';

export const wires = new Set(), seen = [];
class End extends EventTarget { // one end of a pair
  readyState = 1;
  send(data) { if (this.readyState !== 1) throw new Error('This line is closed.'); const other = this.other; queueMicrotask(() => other.hears?.(data)); }
  close(code = 1000) { if (this.readyState !== 1) return; this.readyState = 3; const other = this.other; queueMicrotask(() => { if (other.readyState === 1) { other.readyState = 3; other.ends?.(code); } }); }
}
globalThis.WebSocketPair ??= class { constructor() { const [a, b] = [new End(), new End()]; a.other = b; b.other = a; this[0] = a; this[1] = b; } };
const Plain = globalThis.Response;
globalThis.Response = class extends Plain { // node makes no answer with the status 101
  constructor(body, init) { super(body, init?.webSocket ? { headers: init.headers } : init); if (init?.webSocket) { Object.defineProperty(this, 'status', { value: 101 }); this.webSocket = init.webSocket; } }
  static [Symbol.hasInstance](one) { return one instanceof Plain; }
};

export function durable(Class, env = {}) {
  const made = new Map();
  return { idFromName: (name) => name, get(id) {
    if (!made.has(id)) {
      const open = [], object = new Class({ getWebSockets: (tag) => open.filter((one) => one.ws.readyState === 1 && (!tag || one.tags.includes(tag))).map((one) => one.ws), getTags: (ws) => open.find((one) => one.ws === ws).tags,
        acceptWebSocket(ws, tags = []) { open.push({ ws, tags }); ws.hears = (data) => { seen.push(Buffer.from(data)); object.webSocketMessage(ws, data); }; ws.ends = (code) => object.webSocketClose(ws, code); } }, env);
      made.set(id, object);
    }
    return { fetch: (url, init) => made.get(id).fetch(new Request(url, init)) };
  } };
}

const frame = (kind, body) => {
  const head = body.length < 126 ? Buffer.from([0x80 | kind, body.length]) : body.length < 65536 ? Buffer.from([0x80 | kind, 126, body.length >> 8, body.length & 255]) : Buffer.concat([Buffer.from([0x80 | kind, 127, 0, 0, 0, 0]), (() => { const four = Buffer.alloc(4); four.writeUInt32BE(body.length); return four; })()]);
  return Buffer.concat([head, body]);
};
export function serveSockets(server, worker, env, identity = {}) {
  server.on('upgrade', async (request, socket) => {
    socket.on('error', () => {});
    const answer = await worker.fetch(new Request('http://' + request.headers.host + request.url, { headers: { ...request.headers, ...identity, 'CF-Connecting-IP': '192.0.2.9' } }), env);
    if (!answer.webSocket) { socket.end(`HTTP/1.1 ${answer.status} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`); return; }
    const end = answer.webSocket, key = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\nSec-WebSocket-Protocol: ${answer.headers.get('sec-websocket-protocol')}\r\n\r\n`);
    wires.add(socket);
    end.hears = (data) => socket.write(frame(typeof data === 'string' ? 1 : 2, Buffer.from(data)));
    end.ends = (code) => { socket.write(frame(8, Buffer.from([code >> 8, code & 255]))); socket.end(); };
    let kept = Buffer.alloc(0), parts = [], kind = 0;
    socket.on('data', (chunk) => {
      kept = Buffer.concat([kept, chunk]);
      for (;;) {
        if (kept.length < 2) return;
        let size = kept[1] & 127, at = 2;
        if (size === 126) { if (kept.length < 4) return; size = kept.readUInt16BE(2); at = 4; } else if (size === 127) { if (kept.length < 10) return; size = Number(kept.readBigUInt64BE(2)); at = 10; }
        if (kept.length < at + 4 + size) return;
        const mask = kept.subarray(at, at + 4), body = Buffer.from(kept.subarray(at + 4, at + 4 + size)).map((byte, index) => byte ^ mask[index & 3]), last = kept[0] & 128, what = kept[0] & 15;
        kept = kept.subarray(at + 4 + size);
        if (what === 8) { socket.end(frame(8, Buffer.alloc(0))); end.close(); return; }
        if (what === 9) { socket.write(frame(10, body)); continue; }
        if (what === 10) continue;
        if (what) kind = what;
        parts.push(body);
        if (!last) continue;
        const whole = Buffer.concat(parts); parts = [];
        try { end.send(kind === 1 ? whole.toString() : whole.buffer.slice(whole.byteOffset, whole.byteOffset + whole.length)); } catch { socket.destroy(); }
      }
    });
    socket.on('close', () => { wires.delete(socket); end.close(1006); });
  });
}
