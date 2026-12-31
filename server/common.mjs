const MAIL_LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new ApiError(status, message);
}

// The text of an answer made here, kept with it, so the last gate (outsideAnswer) reads it without taking the answer apart.
const ANSWER_TEXT = new WeakMap();
function json(body, status = 200) {
  const text = JSON.stringify(body);
  const response = new Response(text, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  ANSWER_TEXT.set(response, text);
  return response;
}

// How we find jobs and apply is ours alone (Deepak, 23 Dec 2026: "its our secret automation"). A teammate's note, a reply or an
// old message can name one of our tools. This is the last gate before it leaves: what a customer reads or gets by email or
// WhatsApp says "our team" instead. It works on plain text and on JSON (where a new line is the two characters \n).
const TOOL_NAMES = /(^|\\[nrt]|[^A-Za-z0-9])apply(?:\\n|[\s_-])?(?:desk|jet)(?![A-Za-z0-9])/gi;
function outsideWords(text) {
  return String(text ?? '').replace(TOOL_NAMES, (all, before, offset, whole) => {
    const inside = /^[ \t(,;-]$/.test(before) && !(offset && '.!?:'.includes(whole[offset - 1]));
    return before + (inside ? 'our team' : 'Our team');
  });
}
// The same for a whole answer of the server. Files (a CV, a picture) go out as they are.
async function outsideAnswer(response) {
  if (!response.body || !/^(?:application\/json|text\/)/i.test(response.headers.get('Content-Type') || '')) return response;
  const kept = ANSWER_TEXT.get(response);
  const text = kept ?? await response.text();
  const words = outsideWords(text);
  return kept === words ? response : new Response(words, response);
}
// Texts saved before 25 December 2026 (tasks, notes, lines of the log) call the tool Apply Desk. The team reads ApplyJet everywhere; what is saved stays as it was.
const toolWords = (text) => String(text ?? '').replaceAll('Apply Desk', 'ApplyJet');
async function teamAnswer(response, pathname) {
  if (!response.body || pathname.startsWith('/api/staff/cvs/') || !/^(?:application\/json|text\/csv)/i.test(response.headers.get('Content-Type') || '')) return response; // a CV has the words of its customer
  const kept = ANSWER_TEXT.get(response), text = kept ?? await response.text(), words = toolWords(text);
  return kept === words ? response : new Response(words, response);
}

// Smooth fade between pages. It must sit inline in each page's <head>: Chrome decides on the fade as soon as it reaches
// <body>, usually before external stylesheets arrive. The pages in dist/ carry the same line; pages built here add it.
const PAGE_FADE = '<style>@media (prefers-reduced-motion: no-preference) and (scripting: enabled) { @view-transition { navigation: auto; } }</style>';

function cleanEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return null;
  const [local, domain, extra] = email.split('@');
  if (!domain || extra !== undefined || local.length > 64 || !MAIL_LOCAL.test(local)) return null;
  const labels = domain.split('.');
  return labels.length > 1 && labels.every((label) => DOMAIN_LABEL.test(label)) ? email : null;
}

function contentType(request) {
  return request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
}

// Cross-site request forgery: changes are accepted only from this site's own pages. Browsers send Sec-Fetch-Site and
// Origin with form posts and fetch calls: Sec-Fetch-Site must be same-origin (not same-site, cross-site or none) and
// Origin, when sent, must be this site. A request that carries a GradHarbour cookie but neither header is refused too,
// because current browsers always send at least one of them.
function checkOrigin(request) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if ((site !== null && site !== 'same-origin') || (origin !== null && origin !== new URL(request.url).origin) ||
      (site === null && origin === null && /(?:^|;)\s*__Host-gh_/.test(request.headers.get('Cookie') || ''))) {
    console.warn('Security: request from another site blocked', { path: new URL(request.url).pathname, site });
    fail(403, 'The request must come from this site.');
  }
}

function isRetiredOperator(env, email) {
  return String(env.GRADHARBOUR_RETIRED_OPERATOR_EMAILS ?? '').split(',').some((value) => cleanEmail(value) === email);
}

function getUser(request, env) {
  const id = request.headers.get('oai-authenticated-user-id');
  const email = cleanEmail(request.headers.get('oai-authenticated-user-email'));
  if (!id || id.length > 200 || !email) return null;
  let name = email;
  if (request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try {
      const encoded = request.headers.get('oai-authenticated-user-full-name');
      if (encoded && encoded.length <= 1200) name = decodeURIComponent(encoded).trim().slice(0, 120) || email;
    } catch {
      // Use the verified email when the optional name cannot be decoded.
    }
  }
  return accountIdentity(env,id,email,name);
}

// GRADHARBOUR_OWNER_EMAIL holds one owner email or several separated by commas. Every listed owner has full access.
function ownerEmails(env) {
  return String(env.GRADHARBOUR_OWNER_EMAIL ?? '').split(',').map((email) => cleanEmail(email)).filter(Boolean);
}

function isOwnerEmail(env, email) {
  return Boolean(email) && ownerEmails(env).includes(email);
}

function accountIdentity(env,id,email,name) {
  const retired = isRetiredOperator(env, email);
  const isOwner = !retired && isOwnerEmail(env, email);
  const pilots = String(env.GRADHARBOUR_PILOT_EMAILS ?? '').split(',').map(cleanEmail);
  return { id, email, name, isOwner, canUsePilot: !retired && (isOwner || pilots.includes(email)) };
}

async function readBody(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) fail(413, 'The request is too large.');
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        fail(413, 'The request is too large.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readJson(request, limit = 8192) {
  if (contentType(request) !== 'application/json') fail(415, 'Send the request as JSON.');
  const raw = new TextDecoder().decode(await readBody(request, limit));
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Malformed JSON is handled the same way as other invalid request shapes.
  }
  fail(400, 'We could not read your request.');
}

function field(value, label, max, required = false) {
  if (value == null) value = '';
  if (typeof value !== 'string') fail(422, `${label} must be text.`);
  const normalized = value.trim();
  if (normalized.length > max) fail(422, `${label} must be at most ${max} characters.`);
  if (required && !normalized) fail(422, `${label} is required.`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(normalized)) fail(422, `${label} contains invalid characters.`);
  return normalized;
}

function httpsUrl(value, label, required = false) {
  const input = field(value, label, 2048, required);
  if (!input) return '';
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // A malformed or unsafe URL gets the same validation message.
  }
  fail(422, `${label} must be a valid HTTPS link.`);
}

function stmt(db, sql, ...params) {
  const query = db.prepare(sql);
  return params.length ? query.bind(...params) : query;
}

async function all(query) {
  const result = await query.all();
  if (result.success === false) throw new Error('Database read failed');
  return result.results;
}

async function run(query) {
  const result = await query.run();
  if (result.success === false) throw new Error('Database write failed');
  return result;
}

async function batch(db, queries) {
  const results = await db.batch(queries);
  if (results.some((result) => result.success === false)) throw new Error('Database transaction failed');
  return results;
}

// Reads asked for at the same time go to D1 as one batch: a batch counts as one query against the Free plan's 50 per request, and is
// one trip to the database. list gives every row, one the first row or null. Used like the plain helpers, inside one Promise.all:
//   const { one, list } = readTogether(db);  const [person, jobs] = await Promise.all([one('SELECT ...', id), list('SELECT ...', id)]);
function readTogether(db) {
  let waiting = [];
  const send = async () => {
    const reads = waiting;
    waiting = [];
    try {
      const results = await batch(db, reads.map((read) => read.query));
      reads.forEach((read, index) => read.resolve(read.pick(results[index].results || [], results[index].meta)));
    } catch (error) {
      reads.forEach((read) => read.reject(error));
    }
  };
  const reader = (pick) => (sql, ...params) => new Promise((resolve, reject) => {
    const query = stmt(db, sql, ...params);
    if (!waiting.length) queueMicrotask(send);
    waiting.push({ query, pick, resolve, reject });
  });
  return { one: reader((rows) => rows[0] || null), list: reader((rows) => rows), size: reader((rows, meta) => meta?.size_after || null) }; // size: how many bytes the whole database holds
}

// Text search: searchIn(column, place) is the condition, searchWays(typed) its value (null for an empty box), and the place is numbered, like ?3.
// D1 refuses a LIKE pattern over 50 bytes, so it looks with instr(). SQLite's lower() knows only A to Z: "Ömer" keeps its "Ö". So
//   * the marks below are taken off on both sides: "orla" finds "Órla" and "omer" finds "Ömer" (capitals only where a name starts with them);
//   * the typed text is looked for as typed, small, in capitals and like a name: "иван" finds "Иван", in any language.
// D1 takes an expression of at most 100 levels (scripts/d1-limits.mjs). Every letter below is one, so is every AND and ||, and a nested SELECT
// counts all that is around it again. So this condition comes last in its WHERE, and a query with it is not put inside another SELECT.
const SEARCH_FOLDS = Object.entries({ a: 'áÁâÂàãÃäÄåÅąă', c: 'çÇćĆčČ', e: 'éÉèêëęě', g: 'ğ', i: 'íÍîïıİ', l: 'łŁ', n: 'ñńň', o: 'óÓôõöÖøØő',
  r: 'ř', s: 'śŚšŠşŞșȘ', ss: 'ß', t: 'țȚ', u: 'úÚüÜů', y: 'ý', z: 'żŻźžŽ' }).flatMap(([to, letters]) => [...letters].map((from) => [from, to]));
const searchFold = (text) => SEARCH_FOLDS.reduce((out, [from, to]) => out.replaceAll(from, to), text);
const searchText = (text) => searchFold(searchFold(text).toLowerCase());
const searchWays = (typed) => {
  if (!typed) return null;
  const text = typed.normalize('NFC'), small = text.toLowerCase();
  const ways = [text, small, text.toUpperCase(), small.replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase())];
  return JSON.stringify([...new Set(ways.map((way) => searchFold(way).replace(/[A-Z]+/g, (letters) => letters.toLowerCase())))]);
};
const searchIn = (column, place) => {
  const text = SEARCH_FOLDS.reduce((sql, [from, to]) => `replace(${sql}, '${from}', '${to}')`, `lower(${column})`);
  const [first, second, third, fourth] = [0, 1, 2, 3].map((n) => `instr(${text}, json_extract(${place}, '$[${n}]')) > 0`);
  return `(${first} OR (json_array_length(${place}) > 1 AND (${second} OR ${third} OR ${fourth})))`;
};

const now = () => new Date().toISOString();

// Activity log (table staff_activity): one row per major change or sign-in, with a tracking id (T<yymmdd>-<8 characters>),
// who did it (customer, staff, agent, system or website visitor), what, on whose data and when (UTC). The person is taken
// from the subject (match, application, CV version, uploaded CV, support message or candidate) when it is not given.
// Options: afterWrite logs only when the statement before it in the batch changed a row; onceSince logs only when the
// same actor has no row with the same action after that time; newCandidate logs only before that candidate exists.
const TRACKING_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function trackingId(at) {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return 'T' + at.slice(2, 4) + at.slice(5, 7) + at.slice(8, 10) + '-' + Array.from(random, (byte) => TRACKING_ALPHABET[byte & 31]).join('');
}

function trackActivity(db, kind, actor, action, subjectId, at, { candidateId = null, details = null, afterWrite = false, onceSince = null, newCandidate = null } = {}) {
  actor.tracked = true;
  // Somebody who works in the app on their computer: the line says which computer it was (app-person.mjs).
  const about = actor.computer ? { ...details, computer: actor.computer } : details, text = about ? JSON.stringify(about) : null;
  const params = [trackingId(at), kind, actor.id, actor.email, action, String(subjectId ?? ''), at, candidateId,
    text && text.length > 4000 ? '{"truncated":true}' : text];
  const conditions = [afterWrite ? 'changes() > 0' : '1'];
  if (onceSince) {
    conditions.push('NOT EXISTS (SELECT 1 FROM staff_activity WHERE actor_id = ?3 AND action = ?5 AND occurred_at > ?10)');
    params.push(onceSince);
  } else if (newCandidate) {
    conditions.push('NOT EXISTS (SELECT 1 FROM candidates WHERE id = ?10)');
    params.push(newCandidate);
  }
  return stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, COALESCE(?8, (SELECT candidate_id FROM matches WHERE id = ?6),
      (SELECT m.candidate_id FROM applications a JOIN matches m ON m.id = a.match_id WHERE a.id = ?6),
      (SELECT candidate_id FROM application_cv_versions WHERE id = ?6), (SELECT candidate_id FROM support_messages WHERE id = ?6),
      (SELECT candidate_id FROM candidate_cvs WHERE id = ?6 LIMIT 1),
      (SELECT id FROM candidates WHERE id = ?6)), ?9
    WHERE ${conditions.join(' AND ')}`, ...params);
}

function ensureCandidate(db, user) {
  return stmt(db, `INSERT INTO candidates(id, email, created_at) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET email = excluded.email WHERE candidates.email <> excluded.email`, user.id, user.email, now());
}

// A customer message that asks for a refund or raises a billing complaint: a founder decides (Operations support inbox,
// the team's help-message alert, crm.mjs).
const SUPPORT_REFUND_PATTERN = /\b(?:refunds?|complaint|charged|chargeback|cancel my plan)\b/i;
