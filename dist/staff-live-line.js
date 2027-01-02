// The second way of the live view, for a network that lets no direct line in, such as mobile data: both browsers open a line to our server, which passes on what one sends
// to the other (server/live-line.mjs). What goes over it is encrypted here, and only the two browsers can read it. This file works on both sides: on the phone
// (staff-live-look.js) and in the ApplyJet window (look.js there). A line has what both use of an RTCDataChannel: readyState, send, close, and the events message and close.
const WORD = 'a=x-line:', CURVE = { name: 'ECDH', namedCurve: 'P-256' }, SOON = 8000;
const out = (bytes) => btoa(String.fromCharCode(...bytes)), back = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

// Each look has keys of its own. The open half travels as one more line of the offer and of the answer. An ApplyJet from before 2 January 2027 passes over it, and sends none.
export async function lineKeys() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  return { privateKey, word: WORD + out(new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))) + '\r\n' };
}
// What the other side sent, in two parts: the words for RTCPeerConnection, and the open half of its key.
export function lineOf(sdp) {
  const at = sdp.lastIndexOf(WORD);
  return at < 0 ? { sdp, theirs: null } : { sdp: sdp.slice(0, at), theirs: sdp.slice(at + WORD.length).trim() };
}

export class LiveLine extends EventTarget {
  // side: 'phone' or 'computer'. The number of the look is a secret of the two: it goes along as a word of the WebSocket, so it stands in no address.
  constructor(address, id, keys, side) {
    super();
    Object.assign(this, { readyState: 'connecting', id, keys, mark: side === 'phone' ? 1 : 2, sent: 0, got: 0, writing: null, reading: Promise.resolve() });
    const wire = this.wire = new WebSocket(address, ['gradharbour-look', id]);
    wire.binaryType = 'arraybuffer';
    this.ready = new Promise((resolve) => {
      wire.addEventListener('open', () => { if (this.readyState === 'connecting') this.readyState = 'open'; resolve(this.readyState === 'open'); });
      wire.addEventListener('close', () => resolve(false)); setTimeout(() => { resolve(false); if (this.readyState === 'connecting') this.close(); }, SOON);
    });
    this.met = new Promise((resolve) => { this.meets = resolve; });
    this.writing = this.met;
    // One after the other: a message never overtakes another one, and the end comes last.
    wire.addEventListener('message', ({ data }) => { this.reading = this.reading.then(() => this.read(data)).catch(() => this.close()); });
    wire.addEventListener('close', () => { this.reading = this.reading.then(() => this.over()); });
  }
  // The key of the two, from this side's secret half and the other's open half.
  async meet(theirs) {
    const other = await crypto.subtle.importKey('raw', back(theirs), CURVE, false, []), bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, this.keys.privateKey, 256);
    const text = new TextEncoder(), from = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    this.key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: text.encode(this.id), info: text.encode('gradharbour live view') }, from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    this.meets();
  }
  // Every message has a number of its own on its side. It is not sent: both sides count, so a message that is missing, repeated or changed ends the line.
  number(mark, count) { const iv = new Uint8Array(12); iv[0] = mark; new DataView(iv.buffer).setUint32(8, count); return { name: 'AES-GCM', iv }; }
  send(data) {
    if (this.readyState !== 'open') return;
    const words = typeof data === 'string', body = words ? new TextEncoder().encode(data) : new Uint8Array(data), plain = new Uint8Array(body.length + 1), iv = this.number(this.mark, this.sent += 1);
    plain[0] = words ? 1 : 0; plain.set(body, 1);
    this.writing = this.writing.then(async () => { const closed = await crypto.subtle.encrypt(iv, this.key, plain); if (this.wire.readyState === 1) this.wire.send(closed); });
  }
  async read(data) {
    await this.met;
    const plain = new Uint8Array(await crypto.subtle.decrypt(this.number(3 - this.mark, this.got += 1), this.key, data));
    this.dispatchEvent(new MessageEvent('message', { data: plain[0] ? new TextDecoder().decode(plain.subarray(1)) : plain.slice(1).buffer }));
  }
  over() { if (this.readyState === 'closed') return; this.readyState = 'closed'; this.meets(); this.dispatchEvent(new Event('close')); }
  // What was sent before goes out first.
  close() { if (this.readyState === 'closed') return; if (!this.key) this.wire.close(); else this.writing.then(() => this.wire.close()); this.over(); }
}
