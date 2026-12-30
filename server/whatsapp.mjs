// WhatsApp with the company number (docs/WHATSAPP.md; design: docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md).
// - The number is one setting: owners change it in Operations > WhatsApp (crm_settings 'whatsapp'), and the website's
//   footer, Contact page and booking page follow through /api/site-info. GRADHARBOUR_WHATSAPP_NUMBER is the fallback.
// - Meta's Cloud API posts every message to /api/whatsapp/webhook (signed with WHATSAPP_APP_SECRET). The automatic
//   assistant answers only from published knowledge library entries shown on "WhatsApp replies" (surface 'bot'), using
//   each entry's "Words that bring this answer up". An entry set to "Hand to a person", a request for a person, no
//   answer, or the assistant being off hands the chat to the team: it waits in the inbox and the chosen teammates get an
//   email through the company Gmail bridge. Claude (Haiku) is used only when ANTHROPIC_API_KEY is set and the owner
//   turns it on, and its answer must name a published entry. At most the owner's daily number of AI answers (Operations >
//   Settings > AI spend caps, founder-ops.mjs); past it the message goes to a person.
// - Staff take over, assign to a teammate, reply, hand back to the assistant or close in Operations > WhatsApp.
// Nothing is sent until WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set: replies are kept as "not sent".

const WA_SETTING = 'whatsapp';
const WA_DEFAULTS = { number: null, bot: true, ai: false, handoffTo: [] };
const WA_GRAPH = 'https://graph.facebook.com/v21.0/';
const WA_WINDOW_MS = 24 * 3600 * 1000;
const WA_DISCLOSURE = "Hi, this is GradHarbour's automatic assistant. Reply PERSON at any time to talk to our team.";
const WA_HANDOFF_TEXT = 'Thanks for your message. I have passed it to our team, and a person will reply here as soon as they can.';
const WA_MEDIA_TEXT = 'I can only read typed messages here. Please type your question, or reply PERSON to talk to our team.';
const WA_STOP_TEXT = 'You will not get any more messages from GradHarbour here. Send START if you change your mind.';
const WA_START_TEXT = 'Welcome back. Ask your question here, or reply PERSON to talk to our team.';
const WA_PERSON = /\b(person|human|agent|someone|real people|team member|staff|call me|speak to|talk to)\b/i;
const WA_STOP = /^\s*(stop|unsubscribe|stop all)\s*[.!]?\s*$/i;
const WA_START = /^\s*start\s*[.!]?\s*$/i;
const WA_STATES = ['bot', 'waiting', 'human', 'closed'];
// Requests are stashed so the webhook can finish work after answering Meta (ctx.waitUntil); worker.mjs fills it.
const WA_CONTEXT = new WeakMap();

// ---------- The number ----------

// '+353 86 123 4567', '086 123 4567' or '00353861234567' -> '+353861234567'; anything else -> null.
function waClean(value) {
  let number = String(value ?? '').trim().replace(/[\s().-]/g, '');
  if (number.startsWith('00')) number = '+' + number.slice(2);
  if (/^0\d{8,9}$/.test(number)) number = '+353' + number.slice(1);
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

// '+353861234567' -> '+353 86 123 4567'. Other countries keep their digits as they are.
function waShow(number) {
  const irish = /^\+353(\d{2})(\d{3})(\d{3,4})$/.exec(number || '');
  return irish ? '+353 ' + irish[1] + ' ' + irish[2] + ' ' + irish[3] : number || '';
}

async function waSettings(db) {
  try {
    const row = await stmt(db, 'SELECT value, updated_by AS updatedBy, updated_at AS updatedAt FROM crm_settings WHERE key = ?', WA_SETTING).first();
    const saved = row ? JSON.parse(row.value) : {};
    return { ...WA_DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}), updatedBy: row?.updatedBy || null, updatedAt: row?.updatedAt || null };
  } catch (error) {
    console.warn('WhatsApp: settings not read', error?.name || 'Error');
    return { ...WA_DEFAULTS, updatedBy: null, updatedAt: null };
  }
}

async function companyWhatsApp(env, settings = null) {
  const saved = settings || await waSettings(env.DB);
  const host = waClean(env.GRADHARBOUR_WHATSAPP_NUMBER);
  const own = waClean(saved.number);
  const number = own || host;
  return { number, display: waShow(number), source: own ? 'operations' : host ? 'host' : null, hostNumber: host,
    hostDisplay: waShow(host), url: number ? 'https://wa.me/' + number.slice(1) : null };
}

// /api/site-info with the number from Operations when one is saved, and the company details from Operations > Settings.
async function publicSiteInfo(env) {
  const info = siteSettings(env);
  const [whatsapp, company] = await Promise.all([companyWhatsApp(env), companyDetails(env.DB)]);
  return { ...info, whatsappUrl: whatsapp.url, whatsappNumber: whatsapp.display || null, company };
}

// ---------- Connection to Meta ----------

function waConnected(env) {
  return typeof env.WHATSAPP_TOKEN === 'string' && env.WHATSAPP_TOKEN.length >= 20
    && /^\d{5,20}$/.test(String(env.WHATSAPP_PHONE_NUMBER_ID || ''));
}
function waWebhookReady(env) {
  return typeof env.WHATSAPP_APP_SECRET === 'string' && env.WHATSAPP_APP_SECRET.length >= 16
    && typeof env.WHATSAPP_VERIFY_TOKEN === 'string' && env.WHATSAPP_VERIFY_TOKEN.length >= 16;
}
function waAiReady(env) {
  return typeof env.ANTHROPIC_API_KEY === 'string' && env.ANTHROPIC_API_KEY.length >= 20;
}

function waSame(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function waSignature(secret, bytes) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
  return 'sha256=' + [...mac].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// ---------- Webhook ----------

async function whatsappWebhook(request, env, url) {
  if (request.method === 'GET') {
    // Meta's subscription check.
    if (!waWebhookReady(env)) return new Response('Not set up', { status: 404 });
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    if (mode === 'subscribe' && waSame(token, env.WHATSAPP_VERIFY_TOKEN) && /^[A-Za-z0-9_-]{1,100}$/.test(challenge)) {
      return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    return new Response('Forbidden', { status: 403 });
  }
  if (request.method !== 'POST') return new Response('Use POST', { status: 405 });
  if (!waWebhookReady(env)) return new Response('Not set up', { status: 404 });
  const bytes = await readBody(request, 262144);
  const expected = await waSignature(env.WHATSAPP_APP_SECRET, bytes);
  if (!waSame(request.headers.get('x-hub-signature-256') || '', expected)) return new Response('Bad signature', { status: 401 });
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { return new Response('Bad body', { status: 400 }); }
  const fresh = [];
  let failure = null;
  try {
    for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const value = change?.value || {};
        if (String(value.metadata?.phone_number_id || '') !== String(env.WHATSAPP_PHONE_NUMBER_ID || '')) continue;
        const names = new Map((value.contacts || []).map((contact) => [String(contact?.wa_id || ''), String(contact?.profile?.name || '').slice(0, 120)]));
        for (const status of Array.isArray(value.statuses) ? value.statuses : []) await waStatus(env, status);
        for (const message of Array.isArray(value.messages) ? value.messages : []) {
          const saved = await waInbound(env, message, names.get(String(message?.from || '')) || '');
          if (saved) fresh.push(saved);
        }
      }
    }
  } catch (error) { failure = error; }
  // Also when a later message could not be saved: the ones kept before it are answered now, because Meta's next try skips them
  // (QA 23 Dec 2026, H14).
  if (fresh.length) {
    const work = (async () => { for (const item of fresh) await waRespond(env, item).catch((error) => console.error('WhatsApp reply failed:', error?.name || 'Error')); })();
    const ctx = WA_CONTEXT.get(request);
    if (ctx) ctx.waitUntil(work); else await work;
  }
  if (failure) throw failure;
  return json({ ok: true });
}

async function waStatus(env, status) {
  const map = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed' };
  const next = map[status?.status];
  const id = String(status?.id || '');
  if (!next || !id || id.length > 200) return;
  const error = next === 'failed' ? String(status?.errors?.[0]?.title || status?.errors?.[0]?.message || 'Failed').slice(0, 300) : null;
  // Statuses only move forward (sent, delivered, read); failed always wins.
  await run(stmt(env.DB, `UPDATE wa_messages SET status = ?, error = COALESCE(?, error) WHERE wa_message_id = ? AND direction = 'out'
    AND (? = 'failed' OR (CASE status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END)
      < (CASE ? WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END))`, next, error, id, next, next));
}

// Saves one inbound message once (Meta may send it again). Returns { chat, text, kind } for a new message, else null.
async function waInbound(env, message, name) {
  const waId = String(message?.from || '');
  const messageId = String(message?.id || '');
  if (!/^[1-9]\d{7,14}$/.test(waId) || !messageId || messageId.length > 200) return null;
  const kind = String(message?.type || '');
  const text = kind === 'text' ? String(message?.text?.body || '').slice(0, 4096) : kind === 'button' ? String(message?.button?.text || '').slice(0, 4096)
    : kind === 'interactive' ? String(message?.interactive?.button_reply?.title || message?.interactive?.list_reply?.title || '').slice(0, 4096) : '';
  const body = text || '[' + (kind || 'message').replace(/[^a-z_]/g, '').slice(0, 20) + ']';
  const at = now();
  const chatId = 'wa-' + crypto.randomUUID();
  // All in one batch (QA 23 Dec 2026, H14): when a write fails nothing is kept, so Meta's next try is new and is answered.
  // The row id is new on every call, so a repeat finds no row with it: it changes nothing and reads no chat.
  // Somebody writes: their chat is in use again, also when it was archived or deleted on the Database page.
  const rowId = crypto.randomUUID();
  const mine = '(SELECT chat_id FROM wa_messages WHERE id = ?)';
  const results = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO wa_chats (id, wa_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(wa_id) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE wa_chats.name END`, chatId, waId, name, at, at),
    stmt(env.DB, `INSERT INTO wa_messages (id, chat_id, wa_message_id, direction, author, body, status, created_at)
      SELECT ?, id, ?, 'in', 'customer', ?, 'received', ? FROM wa_chats WHERE wa_id = ? ON CONFLICT(wa_message_id) DO NOTHING`,
    rowId, messageId, body, at, waId),
    stmt(env.DB, `UPDATE wa_chats SET last_in_at = ?, updated_at = ?, version = version + 1, shelf = NULL, shelf_at = NULL, shelf_by = NULL WHERE id = ${mine}`, at, at, rowId),
    stmt(env.DB, `SELECT ${WA_CHAT_FIELDS} FROM wa_chats WHERE id = ${mine}`, rowId),
  ]);
  const chat = results[3].results?.[0];
  return chat ? { chat, text, kind } : null;
}

const WA_CHAT_FIELDS = `id, wa_id AS waId, name, state, assigned_to AS assignedTo, handoff_reason AS handoffReason, handoff_at AS handoffAt,
  last_in_at AS lastInAt, greeted, opted_out AS optedOut, version, created_at AS createdAt, updated_at AS updatedAt`;
const waChatRow = (db, id) => stmt(db, `SELECT ${WA_CHAT_FIELDS} FROM wa_chats WHERE id = ?`, id).first();

// Reactions, stickers and number changes ask nothing, so they get no answer and need no reply. They are still kept.
const WA_QUIET_KINDS = ['reaction', 'sticker', 'system'];
// The messages that show whose turn it is: what the customer wrote, and team replies that WhatsApp took. The assistant's own
// words do not count, and neither does a reply that was refused or not sent. m: the wa_messages alias.
const WA_TURN = `m.body NOT IN (${WA_QUIET_KINDS.map((kind) => "'[" + kind + "]'").join(', ')})
  AND (m.direction = 'in' OR (m.author NOT IN ('bot', 'system') AND m.status NOT IN ('failed', 'not-sent')))`;
// A chat needs a reply while it waits for a person, or while a teammate has it and the customer wrote last (QA 23 Dec 2026, E6:
// a new message in a chat a teammate took showed nowhere). c: the wa_chats alias.
const WA_NEEDS_REPLY = `CASE WHEN c.state = 'waiting' THEN 1 WHEN c.state = 'human' AND c.opted_out = 0 THEN COALESCE((SELECT m.direction = 'in'
  FROM wa_messages m WHERE m.chat_id = c.id AND ${WA_TURN} ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1), 0) ELSE 0 END`;

// ---------- The automatic assistant ----------

async function waRespond(env, { chat, text, kind }) {
  if (!chat) return;
  if (WA_STOP.test(text)) {
    await waSetState(env.DB, chat, { opted_out: 1, state: 'closed' });
    await waSend(env, chat, WA_STOP_TEXT, 'system', { allowOptedOut: true });
    return;
  }
  if (chat.optedOut) {
    if (!WA_START.test(text)) return;
    await waSetState(env.DB, chat, { opted_out: 0, state: 'bot', assigned_to: null, handoff_reason: '', handoff_at: null });
    await waSend(env, chat, WA_START_TEXT, 'system');
    return;
  }
  if (WA_QUIET_KINDS.includes(kind)) return;
  if (chat.state === 'closed') {
    await waSetState(env.DB, chat, { state: 'bot', assigned_to: null, handoff_reason: '', handoff_at: null });
    chat = await waChatRow(env.DB, chat.id);
  }
  // A teammate has it, or it waits for one: the assistant stays quiet. The teammate is told once each time the customer writes back.
  if (chat.state === 'human') return waTellAgain(env, chat);
  if (chat.state !== 'bot') return;
  const settings = await waSettings(env.DB);
  if (!settings.bot) return waHandoff(env, chat, 'The automatic assistant is off', text);
  if (!text) return waSend(env, chat, WA_MEDIA_TEXT, 'bot');
  if (WA_PERSON.test(text)) return waHandoff(env, chat, 'Asked for a person', text);
  const entries = await waLibrary(env);
  let found = waMatch(entries, text);
  if (!found && settings.ai && waAiReady(env) && entries.some((entry) => entry.botMode === 'answer')) {
    // AI spend cap (founder-ops.mjs, audit item 90): past today's limit the message goes to a person.
    if (!(await spendReserve(env, 'whatsapp-ai')).ok) return waHandoff(env, chat, SPEND_WA_REASON, text);
    found = await waAsk(env, entries, text);
  }
  if (!found) return waHandoff(env, chat, 'No answer in the library', text);
  if (found.entry.botMode === 'handoff') return waHandoff(env, chat, 'Library: ' + found.entry.title, text);
  const reply = (chat.greeted ? '' : WA_DISCLOSURE + '\n\n') + found.reply;
  await waSend(env, chat, reply.slice(0, 4096), 'bot', { kbEntry: found.entry.id });
  if (!chat.greeted) await run(stmt(env.DB, 'UPDATE wa_chats SET greeted = 1 WHERE id = ?', chat.id));
}

// Published entries shown on "WhatsApp replies", with their placeholders filled (knowledgeFill). An entry with a placeholder
// that has no value is left out, so a customer never sees "{linkedin}". So is a service that is not on sale in code.
async function waLibrary(env) {
  const rows = await all(stmt(env.DB, "SELECT id, published FROM kb_entries WHERE state = 'published' AND published IS NOT NULL ORDER BY sort, id"));
  const { values } = await knowledgeLive(env);
  const entries = [];
  for (const row of rows) {
    let entry;
    try { entry = JSON.parse(row.published); } catch { continue; }
    if (!Array.isArray(entry?.surfaces) || !entry.surfaces.includes('bot')) continue;
    if (entry.kind === 'service' && !serviceOnSale(entry.service_id)) continue;
    const answer = knowledgeFill(entry.short || entry.answer, values);
    if (answer == null || !answer.trim()) continue;
    const phrases = String(entry.match || '').split(/[,\n;]/).map((item) => item.trim().toLowerCase()).filter((item) => item.length >= 2);
    entries.push({ id: row.id, title: String(entry.title || row.id), question: String(entry.question || ''), answer, phrases,
      botMode: entry.bot_mode === 'handoff' ? 'handoff' : 'answer' });
  }
  return entries;
}

// The entry whose words best match the message: the longest matching phrase wins. Whole words only.
function waMatch(entries, text) {
  const message = ' ' + text.toLowerCase().replace(/[^\p{L}\p{N}'+]+/gu, ' ') + ' ';
  let best = null;
  for (const entry of entries) {
    let score = 0;
    for (const phrase of entry.phrases) {
      const words = ' ' + phrase.replace(/[^\p{L}\p{N}'+]+/gu, ' ').trim() + ' ';
      if (words.trim() && message.includes(words)) score = Math.max(score, words.length);
    }
    if (score && (!best || score > best.score)) best = { entry, reply: entry.answer, score };
  }
  return best;
}

// Claude picks one published entry, or says a person should answer. It may shorten the entry's answer but the reply
// is checked: no prices, no promises, and it must name an entry from the list.
async function waAsk(env, entries, text) {
  const usable = entries.filter((entry) => entry.botMode === 'answer');
  if (!usable.length) return null;
  const library = usable.map((entry) => ({ id: entry.id, question: entry.question || entry.title, answer: entry.answer }));
  const system = 'You answer WhatsApp messages for GradHarbour, a career support service. Answer ONLY from the library entries given. '
    + 'If no entry answers the message, or it needs a person (complaints, refunds, account problems, anything personal), set handoff to true. '
    + 'Never promise jobs, interviews, visas, refunds or prices. Reply in plain English, at most 600 characters. '
    + 'Return only JSON: {"entry": "<id or null>", "reply": "<text>", "handoff": true|false}.';
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: env.WHATSAPP_AI_MODEL || 'claude-haiku-5-5', max_tokens: 400, system,
        messages: [{ role: 'user', content: 'Library:\n' + JSON.stringify(library) + '\n\nMessage:\n' + text.slice(0, 1500) }] }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    await spendRecord(env, 'whatsapp-ai', { tokens: (Number(data?.usage?.input_tokens) || 0) + (Number(data?.usage?.output_tokens) || 0) });
    const raw = String(data?.content?.[0]?.text || '');
    const out = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    const entry = usable.find((item) => item.id === out?.entry);
    const reply = String(out?.reply || '').trim();
    if (out?.handoff !== false || !entry || !reply || reply.length > 1000) return null;
    if (KB_MONEY.test(reply) || KB_PROMISE.test(reply) || /\{[a-z_]+\}/.test(reply)) return null;
    return { entry, reply, score: 0 };
  } catch (error) {
    console.warn('WhatsApp: AI answer failed', error?.name || 'Error');
    return null;
  }
}

async function waHandoff(env, chat, reason, text) {
  const at = now();
  await run(stmt(env.DB, `UPDATE wa_chats SET state = 'waiting', handoff_reason = ?, handoff_at = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND state = 'bot'`, reason.slice(0, 200), at, at, chat.id));
  await waSend(env, chat, (chat.greeted ? '' : WA_DISCLOSURE + '\n\n') + WA_HANDOFF_TEXT, 'bot');
  if (!chat.greeted) await run(stmt(env.DB, 'UPDATE wa_chats SET greeted = 1 WHERE id = ?', chat.id));
  if (crmMailBy(env)) await run(crmJob(env.DB, { topic: 'form-alert', refId: chat.id, dedupe: WA_HANDOFF_ALERT + chat.id + ':' + at, at }));
}

const WA_HANDOFF_ALERT = 'wa-handoff:';
// Emails to one teammate about their own chat. The same prefix, so crm.mjs brings them to waRenderHandoff too.
const WA_GIVEN_ALERT = WA_HANDOFF_ALERT + 'given:';
const WA_AGAIN_ALERT = WA_HANDOFF_ALERT + 'again:';

// The first message after a team reply queues one email to the teammate who has the chat. The key holds that reply, so more
// messages before the next reply add none.
async function waTellAgain(env, chat) {
  if (!chat.assignedTo || !crmMailBy(env)) return;
  const answered = await stmt(env.DB, `SELECT m.id FROM wa_messages m WHERE m.chat_id = ? AND m.direction = 'out' AND ${WA_TURN}
    ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`, chat.id).first();
  if (answered) await run(crmJob(env.DB, { topic: 'form-alert', refId: chat.id, recipient: chat.assignedTo, dedupe: WA_AGAIN_ALERT + answered.id, at: now() }));
}

async function waSetState(db, chat, changes) {
  const keys = Object.keys(changes);
  await run(stmt(db, `UPDATE wa_chats SET ${keys.map((key) => key + ' = ?').join(', ')}, updated_at = ?, version = version + 1 WHERE id = ?`,
    ...keys.map((key) => changes[key]), now(), chat.id));
}

// ---------- Sending ----------

// Saves the message, then sends it through the Cloud API when WhatsApp is connected. Returns the saved row.
async function waSend(env, chat, text, author, { kbEntry = null, allowOptedOut = false } = {}) {
  const id = crypto.randomUUID();
  const body = outsideWords(text);
  const at = now();
  const fresh = await waChatRow(env.DB, chat.id);
  let status = 'not-sent';
  let error = null;
  let messageId = null;
  if (fresh?.optedOut && !allowOptedOut) error = 'This person sent STOP';
  else if (!waConnected(env)) error = 'WhatsApp is not connected yet';
  else {
    try {
      const response = await fetch(WA_GRAPH + env.WHATSAPP_PHONE_NUMBER_ID + '/messages', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { authorization: 'Bearer ' + env.WHATSAPP_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: chat.waId, type: 'text', text: { preview_url: false, body } }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.messages?.[0]?.id) {
        status = 'sent';
        messageId = String(data.messages[0].id).slice(0, 200);
      } else {
        status = 'failed';
        error = String(data?.error?.message || 'WhatsApp refused the message (' + response.status + ')').slice(0, 300);
      }
    } catch (failure) {
      status = 'failed';
      error = failure?.name === 'TimeoutError' ? 'WhatsApp did not answer in time' : 'WhatsApp could not be reached';
    }
  }
  await run(stmt(env.DB, `INSERT INTO wa_messages (id, chat_id, wa_message_id, direction, author, body, status, error, kb_entry, created_at)
    VALUES (?, ?, ?, 'out', ?, ?, ?, ?, ?, ?)`, id, chat.id, messageId, author, body, status, error, kbEntry, at));
  return { id, author, body, status, error, at };
}

// ---------- Handoff alert email (rendered when the Gmail bridge claims it, crm.mjs) ----------

// Three emails: a chat waits for a person (the handoff list), a chat was given to a teammate, and the customer wrote again in a
// chat a teammate has (that teammate). A teammate who left the team is replaced by the handoff list, so no chat goes quiet.
async function waRenderHandoff(env, job, site) {
  const chat = await stmt(env.DB, `SELECT ${WA_CHAT_FIELDS}, ${WA_NEEDS_REPLY} AS needsReply FROM wa_chats c WHERE id = ?`, job.refId).first();
  if (!chat) return { skip: 'the chat was removed' };
  const again = job.dedupe.startsWith(WA_AGAIN_ALERT);
  const given = job.dedupe.startsWith(WA_GIVEN_ALERT);
  if (again || given) {
    if (chat.state !== 'human' || chat.assignedTo !== job.recipient) return { skip: 'the teammate no longer has it' };
    if (again && !chat.needsReply) return { skip: 'already answered' };
  } else if (chat.state !== 'waiting') return { skip: 'a teammate already has it' };
  const settings = await waSettings(env.DB);
  const team = await crmTeam(env);
  const known = new Set(team.map((person) => person.email));
  const toOne = (again || given) && known.has(job.recipient);
  const chosen = (settings.handoffTo || []).filter((email) => known.has(email));
  const to = toOne ? [job.recipient] : chosen.length ? chosen : await crmAlertRecipients(env, await crmSetting(env.DB, 'alerts'));
  if (!to.length) return { skip: 'no one to alert' };
  const last = await stmt(env.DB, "SELECT body FROM wa_messages WHERE chat_id = ? AND direction = 'in' ORDER BY created_at DESC, rowid DESC LIMIT 1", chat.id).first();
  const who = chat.name || waShow('+' + chat.waId);
  const [opening, subject] = again ? ['The customer wrote again in a WhatsApp chat ' + (toOne ? 'you have.' : job.recipient + ' has, and that person is no longer on the team.'), 'WhatsApp: ' + who + ' wrote again']
    : given ? ['A WhatsApp chat was given to ' + (toOne ? 'you.' : job.recipient + ', who is no longer on the team.'), 'WhatsApp chat given to ' + (toOne ? 'you' : 'someone who left') + ': ' + who]
      : ['A WhatsApp chat needs a person.', 'WhatsApp needs a person: ' + who];
  const lines = [opening, '', 'From: ' + who, ...(again || given ? [] : ['Why: ' + chat.handoffReason]), '', 'Last message:', last?.body || '',
    '', (toOne ? 'Open it' : 'Take it') + ' in Operations: ' + site.origin + '/staff#whatsapp', 'Reference: ' + chat.id, '',
    toOne ? 'You get this email because you have this chat.' : 'You get this email because you are on the WhatsApp handoff list in Operations > WhatsApp.'];
  return { payload: { to, replyTo: site.email, subject: subject.slice(0, 180), text: lines.join('\n') } };
}

// ---------- Operations routes ----------

async function waCanSettings(env, user) {
  return roleCan(await operationsRole(env, user)).includes('settings');
}

async function waOverview(env, user) {
  const settings = await waSettings(env.DB);
  const [whatsapp, team, chats, counts, library, templates, canSettings] = await Promise.all([
    companyWhatsApp(env, settings), crmTeam(env),
    all(stmt(env.DB, `SELECT ${WA_CHAT_FIELDS}, (SELECT body FROM wa_messages m WHERE m.chat_id = c.id AND m.direction = 'in' ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS lastBody, ${WA_NEEDS_REPLY} AS needsReply
      FROM wa_chats c WHERE c.shelf IS NULL ORDER BY CASE state WHEN 'waiting' THEN 0 WHEN 'human' THEN 1 WHEN 'bot' THEN 2 ELSE 3 END, needsReply DESC, updated_at DESC LIMIT 200`)),
    all(stmt(env.DB, `SELECT c.state, COUNT(*) AS n, SUM(${WA_NEEDS_REPLY}) AS needsReply FROM wa_chats c WHERE c.shelf IS NULL GROUP BY c.state`)),
    all(stmt(env.DB, "SELECT id, title, state, has_changes AS hasChanges, published, surfaces, bot_mode AS botMode, match FROM kb_entries WHERE state <> 'archived' ORDER BY sort, id")),
    knowledgeLive(env).then(({ values }) => knowledgeTemplates(env, values)), waCanSettings(env, user),
  ]);
  const replies = library.map((row) => {
    let surfaces = [];
    try { surfaces = JSON.parse(row.surfaces || '[]'); } catch { surfaces = []; }
    return { id: row.id, title: row.title, state: row.state, hasChanges: Boolean(row.hasChanges), botMode: row.botMode, words: row.match || '', onWhatsApp: surfaces.includes('bot') };
  }).filter((row) => row.onWhatsApp);
  return json({
    number: { ...whatsapp, updatedBy: settings.updatedBy, updatedAt: settings.updatedAt },
    settings: { bot: settings.bot !== false, ai: Boolean(settings.ai), handoffTo: settings.handoffTo || [], updatedAt: settings.updatedAt },
    connected: { send: waConnected(env), webhook: waWebhookReady(env), ai: waAiReady(env), mail: Boolean(crmMailBy(env)) },
    canSettings, me: user.email, team: team.map((person) => ({ email: person.email, role: person.role })),
    // needsReply: the waiting chats and the ones where the customer wrote last to a teammate. The other numbers count states.
    counts: { ...Object.fromEntries(WA_STATES.map((state) => [state, counts.find((row) => row.state === state)?.n || 0])),
      needsReply: counts.reduce((sum, row) => sum + (row.needsReply || 0), 0) },
    chats: chats.map((chat) => ({ ...chat, greeted: undefined, needsReply: Boolean(chat.needsReply), optedOut: Boolean(chat.optedOut), display: chat.name || waShow('+' + chat.waId),
      phone: waShow('+' + chat.waId), lastBody: String(chat.lastBody || '').slice(0, 140), windowOpen: waWindowOpen(chat) })),
    replies, templates: templates.filter((item) => item.channel === 'whatsapp').map((item) => ({ id: item.id, name: item.name, body: item.body })),
  });
}

const waWindowOpen = (chat) => Boolean(chat.lastInAt && Date.now() - Date.parse(chat.lastInAt) < WA_WINDOW_MS);

async function waChatView(env, id) {
  const chat = await waChatRow(env.DB, id);
  if (!chat) fail(404, 'This chat was not found.');
  const messages = await all(stmt(env.DB, `SELECT id, direction, author, body, status, error, kb_entry AS kbEntry, created_at AS at FROM wa_messages
    WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200`, id));
  return json({ chat: { ...chat, greeted: undefined, optedOut: Boolean(chat.optedOut), display: chat.name || waShow('+' + chat.waId), phone: waShow('+' + chat.waId),
    windowOpen: waWindowOpen(chat) }, messages: messages.reverse() });
}

async function waChatAction(request, env, user, id) {
  const input = await readJson(request, 8192);
  const chat = await waChatRow(env.DB, id);
  if (!chat) fail(404, 'This chat was not found.');
  if (input.version !== chat.version) fail(409, 'Someone else changed this chat. It has been reloaded.');
  const at = now();
  const team = await crmTeam(env);
  const action = String(input.action || '');
  let change = null;
  let label = '';
  if (action === 'take') {
    change = { state: 'human', assigned_to: user.email, given_by: null };
    label = 'Took a WhatsApp chat';
  } else if (action === 'assign') {
    const to = cleanEmail(input.to);
    if (!to || !team.some((person) => person.email === to)) fail(422, 'Choose a teammate from the list.');
    change = { state: 'human', assigned_to: to, given_by: user.email };
    label = 'WhatsApp chat given to a teammate';
  } else if (action === 'release') {
    change = { state: 'bot', assigned_to: null, given_by: null, handoff_reason: '', handoff_at: null };
    label = 'Handed a WhatsApp chat back to the assistant';
  } else if (action === 'close') {
    change = { state: 'closed', assigned_to: null, given_by: null };
    label = 'Closed a WhatsApp chat';
  } else if (action === 'reply') {
    const text = field(input.text, 'The reply', 4096, true);
    if (chat.optedOut) fail(422, 'This person sent STOP, so we cannot message them.');
    if (!waWindowOpen(chat)) fail(422, 'WhatsApp only allows a free reply within 24 hours of their last message. Ask them to message again.');
    // Replying takes the chat, so the assistant stays quiet.
    const updated = await run(stmt(env.DB, `UPDATE wa_chats SET state = 'human', assigned_to = COALESCE(assigned_to, ?), updated_at = ?, version = version + 1
      WHERE id = ? AND version = ?`, user.email, at, id, chat.version));
    if (!updated.meta?.changes) fail(409, 'Someone else changed this chat. It has been reloaded.');
    const sent = await waSend(env, chat, text, user.email);
    await run(auditStaff(env.DB, user, 'Replied on WhatsApp', id, at));
    return json({ sent, chat: await waChatRow(env.DB, id) });
  } else fail(422, 'Choose take, assign, reply, release or close.');
  const keys = Object.keys(change);
  const updated = await run(stmt(env.DB, `UPDATE wa_chats SET ${keys.map((key) => key + ' = ?').join(', ')}, updated_at = ?, version = version + 1
    WHERE id = ? AND version = ?`, ...keys.map((key) => change[key]), at, id, chat.version));
  if (!updated.meta?.changes) fail(409, 'Someone else changed this chat. It has been reloaded.');
  await run(trackActivity(env.DB, user.isAgent ? 'agent' : 'staff', user, label, id, at, action === 'assign' ? { details: { from: chat.assignedTo ?? null, to: change.assigned_to } } : {}));
  // A teammate who is given a chat by someone else gets one email about it, when emails for each task are on in Settings.
  if (action === 'assign' && change.assigned_to !== user.email && change.assigned_to !== chat.assignedTo && crmMailBy(env) && (await crmSetting(env.DB, 'tasks')).assignMail) {
    await run(crmJob(env.DB, { topic: 'form-alert', refId: id, recipient: change.assigned_to, dedupe: WA_GIVEN_ALERT + id + ':' + at, at }));
  }
  return json({ chat: await waChatRow(env.DB, id) });
}

// Owners only (staffNeed: 'settings'). number '' goes back to the hosting number.
async function waSaveSettings(request, env, user) {
  const input = await readJson(request, 8192);
  const current = await waSettings(env.DB);
  if ((input.updatedAt || null) !== (current.updatedAt || null)) fail(409, 'These settings changed since you opened them. They have been reloaded.');
  const raw = String(input.number ?? '').trim();
  const number = raw ? waClean(raw) : null;
  if (raw && !number) fail(422, 'Enter the number with its country code, for example starting +353.');
  const team = new Set((await crmTeam(env)).map((person) => person.email));
  if (!Array.isArray(input.handoffTo) || input.handoffTo.length > 20) fail(422, 'Choose up to 20 teammates for handoffs.');
  const handoffTo = [...new Set(input.handoffTo.map(cleanEmail).filter(Boolean))];
  if (handoffTo.some((email) => !team.has(email))) fail(422, 'Choose teammates from the list.');
  if (typeof input.bot !== 'boolean' || typeof input.ai !== 'boolean') fail(422, 'Choose on or off for the assistant.');
  const value = { number, bot: input.bot, ai: input.ai, handoffTo };
  const at = now();
  const changes = [];
  if (number !== (waClean(current.number) || null)) changes.push('number');
  if (input.bot !== (current.bot !== false)) changes.push('assistant ' + (input.bot ? 'on' : 'off'));
  if (input.ai !== Boolean(current.ai)) changes.push('AI answers ' + (input.ai ? 'on' : 'off'));
  if (JSON.stringify(handoffTo) !== JSON.stringify(current.handoffTo || [])) changes.push('handoff list');
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    WA_SETTING, JSON.stringify(value), user.email, at),
    auditStaff(env.DB, user, 'Changed WhatsApp settings' + (changes.length ? ': ' + changes.join(', ') : ''), WA_SETTING, at),
  ]);
  return waOverview(env, user);
}

async function whatsappStaffRoute(request, env, url, user) {
  const { pathname } = url;
  if (!pathname.startsWith('/api/staff/whatsapp')) return null;
  const method = request.method;
  if (pathname === '/api/staff/whatsapp') {
    if (method !== 'GET') fail(405, 'Use GET.');
    return waOverview(env, user);
  }
  if (pathname === '/api/staff/whatsapp/settings') {
    if (method !== 'PUT') fail(405, 'Use PUT to save WhatsApp settings.');
    return waSaveSettings(request, env, user);
  }
  const chat = pathname.match(/^\/api\/staff\/whatsapp\/chats\/(wa-[0-9a-f-]{36})$/);
  if (chat) {
    if (method === 'GET') return waChatView(env, chat[1]);
    if (method === 'POST') return waChatAction(request, env, user, chat[1]);
    fail(405, 'Use GET or POST for a chat.');
  }
  fail(404, 'This page was not found.');
}
