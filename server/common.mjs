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

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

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

function checkOrigin(request) {
  const origin = request.headers.get('Origin');
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
      (origin !== null && origin !== new URL(request.url).origin)) {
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
  const retired = isRetiredOperator(env, email);
  const isOwner = !retired && cleanEmail(env.GRADHARBOUR_OWNER_EMAIL) === email;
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

const now = () => new Date().toISOString();

function ensureCandidate(db, user) {
  return stmt(db, `INSERT INTO candidates(id, email, created_at) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET email = excluded.email WHERE candidates.email <> excluded.email`, user.id, user.email, now());
}
