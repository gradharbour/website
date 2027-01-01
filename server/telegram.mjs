// Alerts on Telegram, and by email, that a form waits for a person (docs/APPLYJET-WINDOW.md, "Alerts"). Telegram reads what is sent there, so an alert names the
// employer and what is needed, never the customer. The link in it opens Operations, which asks for the log-in as always.
// An owner makes a bot at Telegram's @BotFather and gives its token here once. Each owner and admin then connects their own chat with a link that is good once.
//   PUT    /api/staff/push/mail          { on }     emails about forms that wait, for this person
//   PUT    /api/staff/push/about         { about: 'you' | 'ask' | 'ready', on }  what this person hears of, whatever the way
//   POST   /api/staff/push/telegram      { url }    the link that connects the chat of this person
//   DELETE /api/staff/push/telegram                 disconnects it
//   PUT    /api/staff/push/telegram/bot  { token }  owners: the bot. DELETE takes it away
//   PUT    /api/staff/push/whatsapp      { number } owners: the number that alerts on WhatsApp go to, '' for none (waOwnerTell)
//   POST   /api/telegram/webhook                    what people write to the bot, from Telegram: /start with a code, /stop
// Tables: staff_alerts (0076). The token is kept sealed (automation_state, 'telegram-bot').
const TG_KEY = 'telegram-bot', TG_API = 'https://api.telegram.org/bot', TG_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/, TG_CODE_MS = 15 * 60000;
const TG_OWN_BROWSER = 'So that the log-in works, let links open in your own browser. Android: Settings > Chat Settings > In-App Browser off. iPhone: Settings > Data and Storage > Open Links In > Safari.';

// What people hear of: the state of a form and its column.
const ALERT_ABOUT = { you: 'hear_check', ask: 'hear_question', ready: 'hear_ready' };
const ALERT_HEARD = Object.entries(ALERT_ABOUT).map(([state, column]) => column + ' AS ' + state).join(', ');
const alertAbout = (row) => Object.fromEntries(Object.keys(ALERT_ABOUT).map((state) => [state, row?.[state] !== 0]));
const alertHeard = async (env, email) => alertAbout(await stmt(env.DB, `SELECT ${ALERT_HEARD} FROM staff_alerts WHERE email = ?`, email).first());
// A form that is filled in, with its own human check left, is about both: the check and Submit.
const alertsOf = ({ state, reason }) => (state === 'ready' && reason === 'captcha' ? ['ready', 'you'] : [state]);
// Who wants to hear of which of these forms ({ id, state, reason }). Who wants the same ones stands together: [[emails, forms]].
async function alertWants(env) {
  const said = new Map((await all(stmt(env.DB, `SELECT email, ${ALERT_HEARD} FROM staff_alerts`))).map((row) => [row.email, alertAbout(row)]));
  return (emails, forms) => {
    const groups = new Map();
    for (const email of emails) {
      const mine = forms.filter((form) => alertsOf(form).some((about) => said.get(email)?.[about] ?? true)), mark = mine.map(({ id }) => id).join();
      if (!mine.length) continue;
      if (!groups.has(mark)) groups.set(mark, [[], mine]);
      groups.get(mark)[0].push(email);
    }
    return [...groups.values()];
  };
}
// Emails about forms: who of these people gets one now, counted. Not who switched them off or had the most for today.
const ALERT_MAILS = 15; // for each person in a UTC day. Log-in codes go by the same service
const alertMailTo = (env, emails, at, most = ALERT_MAILS) => all(stmt(env.DB, `INSERT INTO staff_alerts (email, mail_day, mails) SELECT value, ?2, 1 FROM json_each(?1) WHERE true
  ON CONFLICT(email) DO UPDATE SET mails = CASE WHEN staff_alerts.mail_day = excluded.mail_day THEN staff_alerts.mails + 1 ELSE 1 END, mail_day = excluded.mail_day
    WHERE staff_alerts.mail = 1 AND (staff_alerts.mail_day IS NOT excluded.mail_day OR staff_alerts.mails < ?3) RETURNING email, mails`, JSON.stringify(emails), at.slice(0, 10), most));
// One such email. items: [{ title, text, words, url }], each with a button. It says 'sent', 'failed' or 'off' (applydeskTeamMail).
function alertMail(env, email, subject, items, foot, key) {
  const text = items.map((item) => [item.title, item.text, item.words + ': ' + item.url].filter(Boolean).join('\n')).join('\n\n') + '\n\n' + foot.join('\n');
  return applydeskTeamMail(env, email, subject, text, key, teamAlertHtml(subject, items, foot));
}

async function tgBot(env) {
  const kept = await sealedRead(env, TG_KEY);
  return kept && { name: kept.name, token: kept.secret };
}
// What Telegram has to send along, so that nobody else can speak for it. Made from the token and the server's own secret, kept nowhere.
async function tgHook(env, token) {
  const key = await pushSeal(env, 'telegram-hook', 'HMAC');
  return jobBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, jobEncoder.encode(token))));
}
// The address holds the token, so neither it nor an error with it is ever logged.
async function tgCall(token, method, data = {}) {
  try {
    const answer = await fetch(TG_API + token + '/' + method, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) console.error('Telegram refused:', method, answer.status);
    return { ok: answer.ok && said?.ok === true, status: answer.status, result: said?.result };
  } catch (error) { console.error('Telegram failed:', method, error?.name || 'Error'); return { ok: false, status: 0 }; }
}
// Messages to the chats of people on the team (opsPeople): how many arrived. letters: [[emails, text, [[words, address]]]], the words are buttons under the text.
// One for each chat. A chat that blocked the bot is forgotten.
async function tgTo(env, letters) {
  const chats = letters.length ? await all(stmt(env.DB, 'SELECT telegram_chat AS id, MIN(email) AS email FROM staff_alerts WHERE telegram_chat IS NOT NULL AND email IN (SELECT value FROM json_each(?)) GROUP BY telegram_chat LIMIT 15', JSON.stringify(letters.flatMap(([emails]) => emails)))) : [];
  const bot = chats.length ? await tgBot(env) : null;
  if (!bot) return 0;
  const sent = await Promise.all(chats.map(async ({ id, email }) => {
    const [, text, buttons] = letters.find(([emails]) => emails.includes(email));
    const { ok, status } = await tgCall(bot.token, 'sendMessage', { chat_id: id, text: text.slice(0, 3500), reply_markup: { inline_keyboard: buttons.map(([words, url]) => [{ text: words.slice(0, 60), url }]) } });
    if (status === 403) await stmt(env.DB, 'UPDATE staff_alerts SET telegram_chat = NULL, telegram_name = NULL, telegram_since = NULL WHERE telegram_chat = ?', id).run();
    return ok;
  }));
  return sent.filter(Boolean).length;
}

// How this person hears of forms, for the window "Your alerts".
async function alertWays(env, user) {
  const [row, bot, relay, settings, computer] = await Promise.all([stmt(env.DB, `SELECT mail, telegram_chat AS chat, telegram_name AS name, telegram_since AS since, ${ALERT_HEARD} FROM staff_alerts WHERE email = ?`, user.email).first(), tgBot(env), user.isOwner ? windowRelay(env) : null,
    user.isOwner && waConnected(env) ? applydeskSettings(env.DB) : null,
    // Their own computer, the one that was on last: the forms stand there ("Try the whole way").
    stmt(env.DB, 'SELECT label, last_seen_at AS seenAt, last_seen_at > ?2 AS "on" FROM agent_keys WHERE holder = ?1 AND revoked_at IS NULL ORDER BY last_seen_at DESC LIMIT 1', user.email, computerSince(now())).first()]);
  return { computer: computer && { ...computer, on: Boolean(computer.on) }, mail: row?.mail !== 0, about: alertAbout(row), telegram: { bot: bot?.name ?? null, ...(bot && row?.chat ? { name: row.name || 'Your chat', since: row.since } : {}) }, ...(user.isOwner ? { owner: true, whatsapp: settings && { to: settings.ownerWhatsapp && waShow(settings.ownerWhatsapp) }, relay: relay ? (relay.fixed ? 'settings' : 'here') : null } : {}) };
}

async function staffAlertWaysRoute(request, env, url, user) {
  const db = env.DB, method = request.method, path = url.pathname.slice('/api/staff/push'.length), at = now();
  if (path === '/mail' && method === 'PUT') {
    const { on } = await readJson(request, 200);
    if (typeof on !== 'boolean') fail(422, 'Send on as true or false.');
    await batch(db, [stmt(db, 'INSERT INTO staff_alerts (email, mail) VALUES (?1, ?2) ON CONFLICT(email) DO UPDATE SET mail = excluded.mail', user.email, on ? 1 : 0), auditStaff(db, user, 'Turned alerts by email ' + (on ? 'on' : 'off'), null, at, true)]);
    return json({ mail: on });
  }
  if (path === '/about' && method === 'PUT') {
    const { about, on } = await readJson(request, 200), column = Object.hasOwn(ALERT_ABOUT, about) ? ALERT_ABOUT[about] : null;
    if (!column || typeof on !== 'boolean') fail(422, 'Choose what you want to hear of.');
    await batch(db, [stmt(db, `INSERT INTO staff_alerts (email, ${column}) VALUES (?1, ?2) ON CONFLICT(email) DO UPDATE SET ${column} = excluded.${column}`, user.email, on ? 1 : 0),
      auditStaff(db, user, 'Turned alerts about ' + { you: 'human checks', ask: 'questions', ready: 'forms ready to submit' }[about] + (on ? ' on' : ' off'), null, at, true)]);
    return json({ about, on });
  }
  if (path === '/telegram' && method === 'POST') {
    const bot = await tgBot(env);
    if (!bot) fail(409, 'An owner has to set up the Telegram bot first.');
    const code = jobBase64Url(crypto.getRandomValues(new Uint8Array(24)));
    await stmt(db, 'INSERT INTO staff_alerts (email, telegram_code, telegram_code_at) VALUES (?1, ?2, ?3) ON CONFLICT(email) DO UPDATE SET telegram_code = excluded.telegram_code, telegram_code_at = excluded.telegram_code_at', user.email, await serviceHex(jobEncoder.encode(code)), at).run();
    return json({ url: 'https://t.me/' + bot.name + '?start=' + code });
  }
  if (path === '/telegram' && method === 'DELETE') {
    await batch(db, [stmt(db, 'UPDATE staff_alerts SET telegram_chat = NULL, telegram_name = NULL, telegram_since = NULL, telegram_code = NULL, telegram_code_at = NULL WHERE email = ?', user.email), auditStaff(db, user, 'Turned alerts on Telegram off', null, at, true)]);
    return json({ removed: true });
  }
  if (path === '/whatsapp' && method === 'PUT') {
    if (!user.isOwner) fail(403, 'Only an owner can change this number.');
    const { number } = await readJson(request, 200), own = number === '' ? null : waClean(number);
    if (number !== '' && !own) fail(422, 'Put the number in with its country code, such as +353 85 123 4567.');
    await batch(db, [stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', json_object('ownerWhatsapp', ?1), ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = json_set(crm_settings.value, '$.ownerWhatsapp', ?1), updated_by = excluded.updated_by, updated_at = excluded.updated_at`, own, user.email, at),
    auditStaff(db, user, 'Turned alerts on WhatsApp ' + (own ? 'on' : 'off'), null, at, true)]);
    return json({ to: own && waShow(own) });
  }
  if (path !== '/telegram/bot' || !['PUT', 'DELETE'].includes(method)) return null;
  if (!user.isOwner) fail(403, 'Only an owner can change the Telegram bot.');
  const before = await tgBot(env), forget = stmt(db, 'UPDATE staff_alerts SET telegram_chat = NULL, telegram_name = NULL, telegram_since = NULL, telegram_code = NULL, telegram_code_at = NULL');
  if (method === 'DELETE') {
    if (before) await tgCall(before.token, 'deleteWebhook');
    await batch(db, [stmt(db, 'DELETE FROM automation_state WHERE key = ?', TG_KEY), forget, auditStaff(db, user, 'Turned alerts on Telegram off for everybody', null, at, true)]);
    return json({ bot: null });
  }
  const data = await readJson(request, 500), token = typeof data.token === 'string' ? data.token.trim() : '';
  if (!TG_TOKEN.test(token)) fail(422, 'This is not the token of a bot. BotFather sends it: numbers, a colon and a long row of letters.');
  const me = await tgCall(token, 'getMe');
  if (!me.ok || !/^\w{3,40}$/.test(me.result?.username || '')) fail(422, me.status === 401 || me.status === 404 ? 'Telegram does not know this token. Copy it again from BotFather.' : 'Telegram did not answer. Try again in a moment.');
  const hook = await tgCall(token, 'setWebhook', { url: automationOrigin(env) + '/api/telegram/webhook', secret_token: await tgHook(env, token), allowed_updates: ['message'], drop_pending_updates: true });
  if (!hook.ok) fail(502, 'Telegram did not take our address. Try again in a moment.');
  if (before && before.token !== token) await tgCall(before.token, 'deleteWebhook');
  await batch(db, [await sealedKeep(env, TG_KEY, me.result.username, token, at),
    ...(before?.name === me.result.username ? [] : [forget]), auditStaff(db, user, 'Turned alerts on Telegram on for the team', null, at, true)]);
  return json({ bot: me.result.username });
}

// Telegram posts here what people write to the bot. The answer to the post is the bot's answer to them.
async function telegramWebhook(request, env) {
  const said = request.headers.get('x-telegram-bot-api-secret-token') || '';
  const bot = request.method === 'POST' && /^[\w-]{43}$/.test(said) ? await tgBot(env) : null;
  if (!bot || !accountEmailSame(said, await tgHook(env, bot.token))) fail(403, 'This address is for Telegram.');
  const update = await readJson(request, 60000).catch(() => null), chat = update?.message?.chat, text = update?.message?.text;
  if (chat?.type !== 'private' || typeof text !== 'string' || !/^\d{1,20}$/.test(String(chat.id))) return json({});
  const db = env.DB, id = String(chat.id), at = now(), answer = (words) => json({ method: 'sendMessage', chat_id: id, text: words });
  const code = text.match(/^\/start ([\w-]{32})$/)?.[1];
  if (code) {
    const hash = await serviceHex(jobEncoder.encode(code)), row = await stmt(db, 'SELECT email FROM staff_alerts WHERE telegram_code = ? AND telegram_code_at > ?', hash, new Date(Date.parse(at) - TG_CODE_MS).toISOString()).first();
    if (!row || !(await opsPeople(env)).includes(row.email)) return answer('This link is not good any more. Open Operations, press the bell, then Your alerts, and press Connect Telegram again.');
    await batch(db, [stmt(db, 'UPDATE staff_alerts SET telegram_chat = ?1, telegram_name = ?2, telegram_since = ?3, telegram_code = NULL, telegram_code_at = NULL WHERE telegram_code = ?4', id, engineLine(chat.first_name, 60) || 'Your chat', at, hash),
      auditStaff(db, { id: 'telegram', email: row.email }, 'Turned alerts on Telegram on', null, at, true)]);
    return answer('Connected. When a form waits for a person, you read it here, with a button that opens it.\n\n' + TG_OWN_BROWSER + '\n\nSend /stop to end this.');
  }
  if (/^\/stop\b/.test(text)) {
    await stmt(db, 'UPDATE staff_alerts SET telegram_chat = NULL, telegram_name = NULL, telegram_since = NULL WHERE telegram_chat = ?', id).run();
    return answer('Alerts are off here. Connect again in Operations: the bell, then Your alerts.');
  }
  return answer('This bot only sends alerts to the team of GradHarbour. Connect it in Operations: the bell, then Your alerts.');
}
