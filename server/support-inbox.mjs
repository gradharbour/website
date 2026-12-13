// Mail sent to support@gradharbour.com, read into Operations (docs/OPERATIONS.md). Cloudflare Email Routing hands each
// message to the worker's email() handler. A sender who is a customer (sign-in email or connected job mailbox) and whose
// mail passes DMARC lands in that customer's support thread; anyone else becomes a public enquiry (source 'email').
// Bodies and addresses are never logged. No npm package: a small parser below.
const INBOUND_ADDRESS = 'support@gradharbour.com';
const INBOUND_DOMAIN = 'gradharbour.com';
const INBOUND_MAX_RAW = 1024 * 1024;
const INBOUND_MAX_BODY = 20000;
const INBOUND_MAX_THREAD = 2000;

function inboundDecode(bytes, charset) {
  const name = String(charset || 'utf-8').trim().toLowerCase().replace(/^["']|["']$/g, '');
  for (const label of [name === 'latin1' || name === 'iso-8859-1' ? 'windows-1252' : name, 'utf-8']) {
    try { return new TextDecoder(label).decode(bytes); } catch { /* try the next label */ }
  }
  return '';
}

const inboundBytes = (binary) => Uint8Array.from(binary, (char) => char.charCodeAt(0) & 255);

// A "binary string" holds one byte per character, so the transfer encodings work before the charset is applied.
function inboundTransfer(binary, encoding) {
  const kind = String(encoding || '').trim().toLowerCase();
  if (kind === 'base64') {
    const data = binary.replace(/[^A-Za-z0-9+/]/g, '');
    try { return atob(data + '='.repeat((4 - data.length % 4) % 4)); } catch { return ''; }
  }
  if (kind === 'quoted-printable') {
    return binary.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  return binary;
}

// RFC 2047 words (=?charset?B|Q?text?=) in a header value.
function inboundWords(value) {
  return String(value || '').replace(/=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g, (_, charset, kind, text) => {
    const binary = kind.toLowerCase() === 'b' ? inboundTransfer(text, 'base64') : inboundTransfer(text.replace(/_/g, ' '), 'quoted-printable');
    return inboundDecode(inboundBytes(binary), charset);
  }).replace(/(\S)\s+(?=\S)/g, '$1 ').trim();
}

function inboundHeaders(block) {
  const list = [];
  for (const line of block.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && list.length) list[list.length - 1][1] += ' ' + line.trim();
    else { const at = line.indexOf(':'); if (at > 0) list.push([line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()]); }
  }
  return { first: (name) => list.find(([key]) => key === name)?.[1] ?? null, list };
}

function inboundParam(value, name) {
  const found = new RegExp('(?:^|;)\\s*' + name + '\\s*=\\s*(?:"([^"]*)"|([^;\\s]*))', 'i').exec(value || '');
  return found ? (found[1] ?? found[2]) : '';
}

function inboundSplit(binary) {
  const found = /\r?\n\r?\n/.exec(binary);
  return found ? [binary.slice(0, found.index), binary.slice(found.index + found[0].length)] : [binary, ''];
}

function inboundStrip(html) {
  return html.replace(/<(script|style|head)[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])\s*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, entity) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity])
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Walks the MIME tree: the first text/plain part is the body, an HTML part (tags stripped) is the fallback, and every
// other leaf (file, image, attached message) is counted and dropped.
function inboundWalk(headers, binary, state, depth) {
  const type = (headers.first('content-type') || 'text/plain').toLowerCase();
  const kind = type.split(';')[0].trim();
  if (kind.startsWith('multipart/') && depth < 5) {
    const boundary = inboundParam(headers.first('content-type'), 'boundary');
    if (!boundary) return;
    for (const part of binary.split('--' + boundary).slice(1)) {
      if (part.startsWith('--')) break;
      const [head, rest] = inboundSplit(part.replace(/^\r?\n/, ''));
      inboundWalk(inboundHeaders(head), rest, state, depth + 1);
    }
    return;
  }
  const disposition = headers.first('content-disposition') || '';
  const attached = /^\s*attachment/i.test(disposition) || /filename\s*=/i.test(disposition) || inboundParam(headers.first('content-type'), 'name');
  if ((kind === 'text/plain' || kind === 'text/html') && !attached) {
    const slot = kind === 'text/plain' ? 'text' : 'html';
    if (state[slot] !== null) return;
    const bytes = inboundBytes(inboundTransfer(binary, headers.first('content-transfer-encoding')));
    state[slot] = inboundDecode(bytes, inboundParam(headers.first('content-type'), 'charset'));
    return;
  }
  state.attachments++;
}

function inboundParse(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  const [head, rest] = inboundSplit(binary);
  const headers = inboundHeaders(head);
  const state = { text: null, html: null, attachments: 0 };
  inboundWalk(headers, rest, state, 0);
  const body = (state.text !== null ? state.text : state.html !== null ? inboundStrip(state.html) : '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  return { headers, body: body.slice(0, INBOUND_MAX_BODY), attachments: state.attachments };
}

async function inboundRead(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

const inboundAddress = (value) => cleanEmail((/<([^<>]+)>/.exec(String(value || '')) || [, String(value || '')])[1].trim().replace(/^"|"$/g, ''));
const inboundOwnDomain = (address) => Boolean(address) && (address.endsWith('@' + INBOUND_DOMAIN) || address.endsWith('.' + INBOUND_DOMAIN));

// Whether the sender's address is proven: DMARC passed, or DKIM or SPF passed for the From domain itself. The topmost
// Authentication-Results line is the one our own receiver added.
function inboundProven(results, from) {
  const text = String(results || '').toLowerCase();
  const domain = from.split('@')[1];
  if (/\bdmarc=pass\b/.test(text)) return true;
  const aligned = (found) => Boolean(found) && (found === domain || found.endsWith('.' + domain));
  const dkim = /\bdkim=pass\b[^;]*?header\.(?:d|i)=@?([a-z0-9.-]+)/.exec(text);
  const spf = /\bspf=pass\b[^;]*?smtp\.mailfrom=(?:[^@\s;]*@)?([a-z0-9.-]+)/.exec(text);
  return aligned(dkim?.[1]) || aligned(spf?.[1]);
}

const inboundFailed = (results) => /\b(spf|dkim|dmarc)=fail\b/i.test(String(results || ''));

// One message. Never throws: the sender already got "accepted" by the time we run, so a failure is logged by name only.
async function supportInbound(message, env) {
  const at = now();
  const envelope = cleanEmail(String(message.from || ''));
  const recipient = String(message.to || '').trim().toLowerCase();
  let parsed = null;
  let oversized = Number(message.rawSize) > INBOUND_MAX_RAW;
  if (!oversized) {
    const bytes = await inboundRead(message.raw, INBOUND_MAX_RAW);
    if (bytes) parsed = inboundParse(bytes); else oversized = true;
  }
  const header = (name) => parsed ? parsed.headers.first(name) : (message.headers?.get?.(name) ?? null);
  const from = inboundAddress(header('from')) || envelope || 'unknown@invalid.example';
  const messageId = String(header('message-id') || '').trim().slice(0, 250) || null;
  const subject = inboundWords(header('subject')).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) || null;
  const results = header('authentication-results');
  const row = { id: crypto.randomUUID(), messageId, from, subject, body: parsed ? parsed.body : null, attachments: parsed ? parsed.attachments : 0, at };
  const store = (status, links = [null, null, null]) => stmt(env.DB, `INSERT INTO inbound_mail (id, message_id, from_address, subject, body, candidate_id,
    support_message_id, enquiry_id, attachments, status, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(message_id) DO NOTHING`,
  row.id, row.messageId, row.from.slice(0, 254), row.subject, row.body, links[0], links[1], links[2], row.attachments, status, at);

  if (oversized || recipient !== INBOUND_ADDRESS || inboundFailed(results)) { row.body = null; await batch(env.DB, [store('rejected')]); return; }
  const auto = String(header('auto-submitted') || 'no').trim().toLowerCase();
  const precedence = String(header('precedence') || '').trim().toLowerCase();
  if ((auto && auto !== 'no') || /^(bulk|list|junk)$/.test(precedence) || header('list-id') !== null || inboundOwnDomain(from) || inboundOwnDomain(envelope)) {
    await batch(env.DB, [store('accepted')]);
    return;
  }
  if (messageId && await stmt(env.DB, 'SELECT 1 FROM inbound_mail WHERE message_id = ?', messageId).first()) return;

  const text = (subject ? subject + '\n\n' : '') + row.body;
  const customer = inboundProven(results, from)
    ? await stmt(env.DB, `SELECT id FROM candidates WHERE email = ? COLLATE NOCASE
        UNION SELECT candidate_id FROM job_mailboxes WHERE address = ? COLLATE NOCASE AND disconnected_at IS NULL LIMIT 1`, from, from).first()
    : null;
  const guard = messageId ? 'AND NOT EXISTS (SELECT 1 FROM inbound_mail WHERE message_id = ?)' : '';
  const guardArgs = messageId ? [messageId] : [];
  let writes;
  if (customer) {
    const id = crypto.randomUUID();
    const alert = await crmSupportAlertJob(env, id, at);
    writes = [stmt(env.DB, `INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) SELECT ?, ?, ?, ?, NULL, NULL WHERE 1 = 1 ${guard}`,
      id, customer.id, text.slice(0, INBOUND_MAX_THREAD) || '(empty email)', at, ...guardArgs), ...(alert ? [alert] : []), store('accepted', [customer.id, id, null])];
  } else {
    const id = crypto.randomUUID();
    const alert = await crmAlertJob(env, 'email', id, at, 'clean');
    writes = [stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, spam_reasons, source, source_detail)
      SELECT ?, ?, ?, ?, ?, 'clean', NULL, 'email', 'support@ mail' WHERE 1 = 1 ${guard}`,
    id, from, text.slice(0, INBOUND_MAX_THREAD) || '(empty email)', at, inboundWords(parsed?.headers.first('from') || '').replace(/<[^>]*>/g, '').replace(/["]/g, '').trim().slice(0, 120) || null, ...guardArgs),
    ...(alert ? [alert] : []), store('accepted', [null, null, id])];
  }
  const results2 = await batch(env.DB, writes);
  if (!(results2[0].meta?.changes > 0)) return;
  const owner = ownerEmails(env)[0];
  if (!owner) return;
  try { await message.forward(owner); } catch (error) { console.error('Support mail forward failed:', error?.name || 'Error'); }
}
