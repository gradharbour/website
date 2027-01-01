// Alerts on the phone of a teammate (docs/APPLYJET-WINDOW.md, "Alerts"; by email and on Telegram: telegram.mjs). Web Push without any words in it: Apple, Google, Microsoft or
// Mozilla only learn that there is something. The page behind it (dist/staff-worker.js) asks this server what it is, with the teammate's own log-in.
// Turned on by the person on their own phone, for owners and admins. On an iPhone or iPad Operations has to be on the Home Screen first: Apple wants that.
//   GET    /api/staff/push        { key, devices: [{ id, label, addedAt }], mail, about, telegram, computer }, the devices of this person and their other ways (alertWays)
//   POST   /api/staff/push        { endpoint, label } turns this device on
//   DELETE /api/staff/push/:id    turns one off
//   POST   /api/staff/push/test   { way } to their Telegram ('telegram'), by email ('mail'), to the owner's WhatsApp ('whatsapp'), else to all their devices -> { sent }
// Table: push_devices (0069). The key pair is made here the first time and kept sealed (automation_state, 'push-key').
const PUSH_KEY = 'push-key', PUSH_MOST = 10;
const PUSH_HOSTS = /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com)$/;

// The key that seals the private half: from the vault's key, else the site's own secret. For another purpose (what) another key.
async function pushSeal(env, what = PUSH_KEY, use = 'AES-GCM') {
  const secret = vaultKeys(env)?.current.secret || (typeof env.GRADHARBOUR_CONTACT_KEY === 'string' && env.GRADHARBOUR_CONTACT_KEY.length >= 32 ? env.GRADHARBOUR_CONTACT_KEY : null);
  if (!secret) return null;
  const base = await crypto.subtle.importKey('raw', jobEncoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: jobEncoder.encode(what) }, base, { name: use, length: 256, ...(use === 'HMAC' ? { hash: 'SHA-256' } : {}) }, false, use === 'HMAC' ? ['sign'] : ['encrypt', 'decrypt']);
}
// Something secret that an owner puts in on a page, such as the token of a bot: kept encrypted in automation_state, beside a name that may be shown.
async function sealedRead(env, key) {
  const row = await stmt(env.DB, 'SELECT value FROM automation_state WHERE key = ?', key).first(), kept = jsonOr(row?.value, null), seal = kept?.sealed ? await pushSeal(env, key) : null;
  if (!seal) return null;
  try { return { name: kept.name, secret: jobDecoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: jobUnbase64(kept.iv) }, seal, jobUnbase64(kept.sealed))) }; } catch { return null; } // another secret on the server: an owner puts it in again
}
async function sealedKeep(env, key, name, secret, at) {
  const seal = await pushSeal(env, key);
  if (!seal) fail(503, 'The server cannot keep this safely yet: it has no key of its own.');
  const iv = crypto.getRandomValues(new Uint8Array(12)), sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, seal, jobEncoder.encode(secret)));
  return stmt(env.DB, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', key, JSON.stringify({ name, iv: jobBase64Url(iv), sealed: jobBase64Url(sealed) }), at);
}
// { open: the public half as browsers take it, sign: the private one }. Another secret on the server: a new pair, and every phone turns alerts on again.
async function pushKeys(env) {
  const db = env.DB, seal = await pushSeal(env);
  if (!seal) return null;
  const read = async () => {
    const row = await stmt(db, 'SELECT value FROM automation_state WHERE key = ?', PUSH_KEY).first(), kept = jsonOr(row?.value, null);
    if (!kept?.sealed) return null;
    try {
      const d = jobDecoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: jobUnbase64(kept.iv) }, seal, jobUnbase64(kept.sealed))), open = jobUnbase64(kept.open);
      const jwk = { kty: 'EC', crv: 'P-256', x: jobBase64Url(open.subarray(1, 33)), y: jobBase64Url(open.subarray(33)), d };
      return { open: kept.open, sign: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
    } catch { return { broken: row.value }; }
  };
  const found = await read();
  if (found && !found.broken) return found;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), iv = crypto.getRandomValues(new Uint8Array(12));
  const [open, jwk] = await Promise.all([crypto.subtle.exportKey('raw', pair.publicKey), crypto.subtle.exportKey('jwk', pair.privateKey)]);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, seal, jobEncoder.encode(jwk.d)); // that number alone: automation_state holds 400 letters
  const value = JSON.stringify({ open: jobBase64Url(new Uint8Array(open)), iv: jobBase64Url(iv), sealed: jobBase64Url(new Uint8Array(sealed)) }), at = now();
  await batch(db, [
    ...(found ? [stmt(db, 'DELETE FROM automation_state WHERE key = ? AND value = ?', PUSH_KEY, found.broken), stmt(db, 'DELETE FROM push_devices')] : []),
    stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING', PUSH_KEY, value, at)]);
  const made = await read(); // two at the same time: the first one counts
  return made?.broken ? null : made;
}

// One alert to one device: true when its maker took it. A device that is gone is forgotten.
async function pushOne(env, keys, device) {
  const part = (value) => jobBase64Url(jobEncoder.encode(JSON.stringify(value)));
  const said = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(device.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 6 * 3600, sub: automationOrigin(env) });
  const signed = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.sign, jobEncoder.encode(said));
  try {
    const answer = await fetch(device.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `vapid t=${said}.${jobBase64Url(new Uint8Array(signed))}, k=${keys.open}`, TTL: '3600', Urgency: 'high', 'Content-Length': '0' } });
    await answer.body?.cancel();
    if (answer.status === 404 || answer.status === 410) await stmt(env.DB, 'DELETE FROM push_devices WHERE id = ?', device.id).run();
    else if (answer.ok) return true;
    else console.error('Push refused:', answer.status);
  } catch (error) { console.error('Push failed:', error?.name || 'Error'); }
  return false;
}
// The owners and admins of today: only they hear of forms. Who left the team or its admins gets no alert, whatever stands in a table.
const opsPeople = async (env) => [...new Set((await crmTeam(env)).filter((one) => roleCan(one.role).includes('ops')).map((one) => one.email))];
// To every device of these people of the team.
async function pushTo(env, emails) {
  const devices = emails.length ? await all(stmt(env.DB, 'SELECT id, endpoint FROM push_devices WHERE email IN (SELECT value FROM json_each(?)) LIMIT 25', JSON.stringify(emails))) : [];
  const keys = devices.length ? await pushKeys(env) : null;
  if (!keys) return 0;
  const good = (await Promise.all(devices.map(async (one) => (await pushOne(env, keys, one) ? one.id : null)))).filter(Boolean);
  if (good.length) await stmt(env.DB, 'UPDATE push_devices SET worked_at = ?1 WHERE id IN (SELECT value FROM json_each(?2))', now(), JSON.stringify(good)).run();
  return good.length;
}

async function staffPushRoute(request, env, url, user) {
  const db = env.DB, method = request.method, one = url.pathname.match(/^\/api\/staff\/push\/([0-9a-f-]{36})$/);
  if (url.pathname === '/api/staff/push' && method === 'GET') {
    const [keys, devices, ways] = await Promise.all([pushKeys(env), all(stmt(db, 'SELECT id, label, endpoint, added_at AS addedAt FROM push_devices WHERE email = ? ORDER BY added_at', user.email)), alertWays(env, user)]);
    return json({ key: keys?.open ?? null, devices, ...ways });
  }
  if (url.pathname === '/api/staff/push' && method === 'POST') {
    const data = await readJson(request, 3000), at = now();
    let address = null;
    try { address = new URL(data.endpoint); } catch { /* said below */ }
    // Only the four makers of browsers: the server never writes to an address that somebody made up.
    if (address?.protocol !== 'https:' || address.port || address.username || !PUSH_HOSTS.test(address.hostname) || data.endpoint.length > 1000) fail(422, 'This browser cannot get alerts.');
    if (!await pushKeys(env)) fail(503, 'Alerts are not set up on the server yet.');
    const [saved] = await batch(db, [
      stmt(db, `INSERT INTO push_devices (id, email, endpoint, label, added_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM push_devices WHERE email = ?2 AND endpoint <> ?3) < ?6
        ON CONFLICT(endpoint) DO UPDATE SET email = excluded.email, label = excluded.label RETURNING id`, crypto.randomUUID(), user.email, address.href, engineLine(data.label, 40) || 'A browser', at, PUSH_MOST),
      auditStaff(db, user, 'Turned alerts on for a device', null, at, true)]);
    if (!saved.results?.length) fail(409, 'You have alerts on ' + PUSH_MOST + ' devices. Turn one off first.');
    return json({ id: saved.results[0].id }, 201);
  }
  if (one && method === 'DELETE') {
    await batch(db, [stmt(db, 'DELETE FROM push_devices WHERE id = ? AND email = ? RETURNING id', one[1], user.email), auditStaff(db, user, 'Turned alerts off for a device', null, now(), true)]);
    return json({ removed: true });
  }
  if (url.pathname === '/api/staff/push/test' && method === 'POST') {
    const { way } = await readJson(request, 200), queue = automationOrigin(env) + '/staff#apply-queue', at = now();
    if (way === 'telegram') return json({ sent: await tgTo(env, [[[user.email], 'A test from GradHarbour. Alerts arrive here.', [['Open Operations', queue]]]]) });
    if (way === 'whatsapp') return json({ sent: user.isOwner && await waOwnerTell(env, 'A test from GradHarbour. Alerts arrive here.\n' + queue) ? 1 : 0 });
    if (way !== 'mail') return json({ sent: await pushTo(env, [user.email]) });
    const [may] = await alertMailTo(env, [user.email], at);
    if (!may) fail(409, 'You had ' + ALERT_MAILS + ' of these emails today. That is the most for one day.');
    const done = await alertMail(env, user.email, 'A test: alerts arrive here', [{ title: 'Alerts by email work.', text: 'When a form waits for a person, the button opens it live.', words: 'Open Operations', url: queue }], ['You asked for this test in Operations: the bell, then Your alerts.'], 'alert-test:' + user.email + ':' + at);
    return json({ sent: done === 'sent' ? 1 : 0 });
  }
  return staffAlertWaysRoute(request, env, url, user);
}
