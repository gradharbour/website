// Mail sent to support@gradharbour.com, read into Operations (docs/OPERATIONS.md). Cloudflare Email Routing hands each
// message to the worker's email() handler. A sender who is a customer (sign-in email or connected job mailbox) and whose
// mail passes DMARC lands in that customer's support thread; anyone else becomes a public enquiry (source 'email').
// Bodies and addresses are never logged. No npm package: a small parser below. A proven sender gets a short receipt
// (supportReceipt, support-drafts.mjs).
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

function inboundBytes(binary) {
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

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

// One linear pass, no backtracking: tags are cut with indexOf, script/style/head content is skipped, input capped at 100 KB.
function inboundStrip(source) {
  const html = source.slice(0, 100000);
  const lower = html.toLowerCase();
  let out = '';
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) { out += html.slice(at); break; }
    out += html.slice(at, open);
    const close = html.indexOf('>', open);
    if (close < 0) break;
    const name = /^(\/?)([a-z0-9]+)/.exec(lower.slice(open + 1, Math.min(close, open + 20)));
    at = close + 1;
    if (!name) continue;
    if (!name[1] && (name[2] === 'script' || name[2] === 'style' || name[2] === 'head')) {
      const end = lower.indexOf('</' + name[2], at);
      if (end < 0) break;
      const after = html.indexOf('>', end);
      at = after < 0 ? html.length : after + 1;
    } else if (name[2] === 'br' || (name[1] && /^(p|div|tr|li|h[1-6])$/.test(name[2]))) out += '\n';
  }
  return out.replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, entity) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity])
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

// Headers first, so cheap rejections happen before the body is touched.
function inboundParse(bytes) {
  let binary = '';
  // apply, not "...": six times as fast, and half a megabyte has to fit into the 10 ms of the free plan.
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 8192));
  const [head, rest] = inboundSplit(binary);
  return { headers: inboundHeaders(head), rest };
}

function inboundBody(parsed) {
  const state = { text: null, html: null, attachments: 0 };
  inboundWalk(parsed.headers, parsed.rest, state, 0);
  const body = (state.text !== null ? state.text : state.html !== null ? inboundStrip(state.html) : '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  return { body: body.slice(0, INBOUND_MAX_BODY), attachments: state.attachments };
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

const inboundAddress = (value) => cleanEmail((/<([^<>]+)>/.exec(String(value || '')) || ['', String(value || '')])[1].trim().replace(/^"|"$/g, ''));
const inboundOwnDomain = (address) => Boolean(address) && (address.endsWith('@' + INBOUND_DOMAIN) || address.endsWith('.' + INBOUND_DOMAIN));

// Only our own receiver's result counts: the topmost Authentication-Results header, and only when its authserv-id is
// mx.cloudflare.net. Returns the method results (comments removed), or null.
function inboundTrusted(headers) {
  const value = headers.list.find(([key]) => key === 'authentication-results')?.[1];
  if (typeof value !== 'string' || value.length > 2000) return null;
  const [id, ...results] = value.toLowerCase().replace(/\([^)]*\)/g, ' ').split(';');
  return id.trim().split(/\s+/)[0] === 'mx.cloudflare.net' ? results.map((result) => result.trim()) : null;
}

// Whether the sender's address is proven: a DMARC pass for the From domain (or its organisational parent), or DKIM or SPF
// passing for the From domain itself. More than one From header is never proven.
function inboundProven(headers, from) {
  const results = inboundTrusted(headers);
  if (!results || headers.list.filter(([key]) => key === 'from').length !== 1) return false;
  const domain = from.split('@')[1];
  const parent = (found) => Boolean(found) && found.includes('.') && (found === domain || domain.endsWith('.' + found));
  const child = (found) => Boolean(found) && (found === domain || found.endsWith('.' + domain));
  return results.some((result) => {
    if (/^dmarc=pass\b/.test(result)) return parent(/\bheader\.from=@?([a-z0-9.-]+)/.exec(result)?.[1]);
    if (/^dkim=pass\b/.test(result)) return child(/\bheader\.d=@?([a-z0-9.-]+)/.exec(result)?.[1]);
    if (/^spf=pass\b/.test(result)) return child(/\bsmtp\.mailfrom=(?:[^@\s;]*@)?([a-z0-9.-]+)/.exec(result)?.[1]);
    return false;
  });
}

// Ordinary forwarding breaks SPF (the forwarder's server sends it), so an SPF fail does not count when DMARC passed in the
// same result (QA 23 Dec 2026). A DKIM or DMARC fail always counts.
function inboundFailed(headers) {
  const results = inboundTrusted(headers) || [];
  const forwarded = results.some((result) => /^dmarc=pass\b/.test(result));
  return results.some((result) => (forwarded ? /^(dkim|dmarc)=fail\b/ : /^(spf|dkim|dmarc)=fail\b/).test(result));
}

// A mail from a person that we do not keep is refused with the reason, so their mail server tells them (QA 23 Dec 2026: it
// vanished, and neither they nor the team knew). It makes no thread and no website message, because that text would show in
// the customer's dashboard as their own words. The owner gets one task for each kind, with no address in it.
async function inboundRefuse(message, env, what, reason) {
  message.setReject(reason);
  await serviceMailProblem(env, 'Mail to support@ was refused: ' + what, 'An email to ' + INBOUND_ADDRESS + ' was not kept (' + what
    + '). The sender was told: "' + reason + '" If a customer says their email came back, ask them to write in their dashboard. Close this task when you have read it.');
}

// One message. A database error goes up to worker.mjs, which forwards the mail to the owner or refuses it, so none is lost.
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
  const from = inboundAddress(String(header('from') || '').slice(0, 1000)) || envelope || 'unknown@invalid.example';
  const messageId = String(header('message-id') || '').trim().slice(0, 250) || null;
  const subject = inboundWords(String(header('subject') || '').slice(0, 1000)).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300) || null;
  const row = { id: crypto.randomUUID(), messageId, from, subject, body: null, attachments: 0, at };
  const store = (status, links = [null, null, null]) => stmt(env.DB, `INSERT INTO inbound_mail (id, message_id, from_address, subject, body, candidate_id,
    support_message_id, enquiry_id, attachments, status, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(message_id) DO NOTHING`,
  row.id, row.messageId, row.from.slice(0, 254), row.subject, row.body, links[0], links[1], links[2], row.attachments, status, at);

  // Cheap checks on the headers alone, before the body is parsed.
  if (messageId && await stmt(env.DB, 'SELECT 1 FROM inbound_mail WHERE message_id = ?', messageId).first()) return;
  const auto = String(header('auto-submitted') || 'no').trim().toLowerCase();
  const precedence = String(header('precedence') || '').trim().toLowerCase();
  const loop = (auto && auto !== 'no') || /^(bulk|list|junk)$/.test(precedence) || header('list-id') !== null || inboundOwnDomain(from) || inboundOwnDomain(envelope);
  if (oversized || recipient !== INBOUND_ADDRESS || (parsed && inboundFailed(parsed.headers))) {
    await batch(env.DB, [store('rejected')]);
    if (oversized && recipient === INBOUND_ADDRESS && !loop) await inboundRefuse(message, env, 'over 1 MB',
      'Your email is over 1 MB. Please send it without the file, or upload your CV in your dashboard.');
    return;
  }
  const content = inboundBody(parsed);
  row.body = content.body;
  row.attachments = content.attachments;
  const text = (subject ? subject + '\n\n' : '') + row.body;
  // A sign-in code is never kept, from any sender (matched or not, loop mail too): the mail is stored as rejected with no subject or body,
  // no enquiry or thread is made, and it is not forwarded (applydeskLooksLikeCode). A person is told, automatic mail is not.
  if (applydeskLooksLikeCode(text)) {
    row.body = null; row.subject = null; row.attachments = 0;
    await batch(env.DB, [store('rejected')]);
    if (!loop) await inboundRefuse(message, env, 'looked like a log-in code',
      'Your email looks like it holds a log-in code, so we did not keep it. Please send it again without the code or number.');
    return;
  }
  if (loop) { await batch(env.DB, [store('accepted')]); return; }
  // A sender who matches more than one customer (one's sign-in email, another's job mailbox) is never matched.
  const proven = inboundProven(parsed.headers, from);
  const matches = proven
    ? await all(stmt(env.DB, `SELECT id FROM candidates WHERE email = ? COLLATE NOCASE
        UNION SELECT candidate_id FROM job_mailboxes WHERE address = ? COLLATE NOCASE AND disconnected_at IS NULL`, from, from))
    : [];
  const customer = matches.length === 1 ? matches[0] : null;
  const guard = messageId ? 'AND NOT EXISTS (SELECT 1 FROM inbound_mail WHERE message_id = ?)' : '';
  const guardArgs = messageId ? [messageId] : [];
  const id = crypto.randomUUID();
  const links = customer ? [customer.id, id, null] : [null, null, id];
  const displayName = inboundWords(String(parsed.headers.first('from') || '').slice(0, 1000)).replace(/<[^>]*>/g, '').replace(/"/g, '').trim().slice(0, 120) || null;
  const insert = customer
    ? stmt(env.DB, `INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) SELECT ?, ?, ?, ?, NULL, NULL WHERE 1 = 1 ${guard}`,
      id, customer.id, text.slice(0, INBOUND_MAX_THREAD) || '(empty email)', at, ...guardArgs)
    : stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, spam_reasons, source, source_detail)
      SELECT ?, ?, ?, ?, ?, 'clean', NULL, 'email', 'support@ mail' WHERE 1 = 1 ${guard}`,
    id, from, text.slice(0, INBOUND_MAX_THREAD) || '(empty email)', at, displayName, ...guardArgs);
  const saved = await batch(env.DB, [insert, store('accepted', links)]);
  if (!(saved[0].meta?.changes > 0)) return;
  // The team alert only follows a thread or enquiry that was really saved.
  try {
    const alert = customer ? await crmSupportAlertJob(env, id, at) : await crmAlertJob(env, 'email', id, at, 'clean');
    if (alert) await run(alert);
  } catch (error) { console.error('Support mail alert failed:', error?.name || 'Error'); }
  // The "we received your message" email to a proven sender (support-drafts.mjs, audit item 92). It never throws.
  await supportReceipt(env, { from, name: displayName, proven, candidateId: customer?.id || null, threadId: customer ? id : null, enquiryId: customer ? null : id, at });
  const owner = ownerEmails(env)[0];
  if (!owner) return;
  try { await message.forward(owner); } catch (error) { console.error('Support mail forward failed:', error?.name || 'Error'); }
}
