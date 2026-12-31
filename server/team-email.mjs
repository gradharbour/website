// Operations > Team > Email the team (Akshay, 28 Dec 2026): an owner writes one update to teammates, with pictures. It comes from updates@ the
// site's domain, through Resend with the key of the log-in codes (docs/HOSTING.md, GRADHARBOUR_RESEND_KEY).
//   GET  /api/staff/team-email   { ready, from, people: [{ email, role, company }], sent: [{ at, by, subject, people }], left }
//   POST /api/staff/team-email   { id, test, to, subject, title, intro, points: [{ title, text }], pictures: [{ type, data, about }] } -> { sent, test }
// Rules: owners only (staffNeed 'team'). It goes only to people who are on the team at that moment, never to a customer or another address. A test
// goes to the owner who asks. The same id is never sent twice. Pictures are not kept here: they travel inside the email. The activity log
// keeps who sent what to whom, not the words.
const TEAM_MAIL_DAY = 20; // a UTC day, tests too: the Resend free plan sends 100 emails, and log-in codes and customer emails need the rest
const TEAM_MAIL = { people: 20, points: 8, pictures: 3, bytes: 1000000 }; // bytes: all pictures together, as the letters they are sent in
const TEAM_MAIL_SENT = 'Team email sent', TEAM_MAIL_TEST = 'Team email test sent';
const TEAM_MAIL_TYPES = { 'image/jpeg': ['jpg', '/9j/'], 'image/png': ['png', 'iVBORw0KGgo'] }; // how a file of this kind begins, in base64

const teamMailHost = (env) => new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
const teamMailFrom = (env) => 'updates@' + teamMailHost(env);
const teamMailCount = async (env, at) => (await stmt(env.DB, 'SELECT COUNT(*) AS n FROM staff_activity WHERE action IN (?1, ?2) AND occurred_at >= ?3', TEAM_MAIL_SENT, TEAM_MAIL_TEST, at.slice(0, 10)).first())?.n || 0;

function teamMailInput(data) {
  const { id, test = false, to, subject, title, intro = '', points = [], pictures = [], ...more } = data;
  if (Object.keys(more).length || typeof test !== 'boolean' || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) fail(422, 'Reload the page and write the email again.');
  if (!Array.isArray(points) || points.length > TEAM_MAIL.points) fail(422, 'Use at most ' + TEAM_MAIL.points + ' points.');
  if (!Array.isArray(pictures) || pictures.length > TEAM_MAIL.pictures) fail(422, 'Use at most ' + TEAM_MAIL.pictures + ' pictures.');
  if (!test && (!Array.isArray(to) || !to.length || to.length > TEAM_MAIL.people || !to.every((email) => typeof email === 'string') || new Set(to).size !== to.length)) fail(422, 'Choose who gets the email.');
  const mail = { id, test, to, subject: field(subject, 'The subject', 120, true).replace(/\s+/g, ' '), title: field(title, 'The title', 120, true), intro: field(intro, 'The first lines', 1500),
    points: points.map((point) => ({ title: field(point?.title, 'The name of a point', 80, true), text: field(point?.text, 'The text of a point', 500) })),
    pictures: pictures.map((picture, index) => {
      const [ending, start] = TEAM_MAIL_TYPES[picture?.type] || fail(422, 'A picture must be a JPG or a PNG.');
      if (typeof picture.data !== 'string' || !picture.data.startsWith(start) || !/^[A-Za-z0-9+/]+={0,2}$/.test(picture.data)) fail(422, 'One picture could not be read. Choose it again.');
      return { cid: 'picture-' + (index + 1), filename: 'picture-' + (index + 1) + '.' + ending, data: picture.data, about: field(picture.about, 'The words for a picture', 160) || 'Picture ' + (index + 1) };
    }) };
  if (mail.pictures.reduce((sum, { data: letters }) => sum + letters.length, 0) > TEAM_MAIL.bytes) fail(413, 'The pictures are too big together. Take one out.');
  return mail;
}

// The page of an email to the team. Tables and inline styles: mail programs know nothing else.
const teamMailLines = (text) => outreachHtml(text).replace(/\r?\n/g, '<br>');
const teamMailRow = (inside, space = '0 28px 20px') => '<tr><td style="padding:' + space + '">' + inside + '</td></tr>';
const teamMailButton = (url, words) => '<a href="' + outreachHtml(url) + '" style="display:inline-block;background:#0066cc;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">' + outreachHtml(words) + '</a>';
const teamMailPoint = ({ title, text }) => '<strong style="color:#111111">' + outreachHtml(title) + '</strong>' + (text ? '<br>' + teamMailLines(text) : '');
const teamMailPage = (subject, title, rows) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + outreachHtml(subject) + '</title></head>'
  + '<body style="margin:0;background:#f2f3f7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">'
  + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:20px;font:16px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#444444">'
  + teamMailRow('<p style="margin:0 0 6px;color:#0066cc;font-weight:700">GradHarbour</p>' + (title ? '<h1 style="margin:0;font-size:26px;line-height:1.2;color:#111111">' + outreachHtml(title) + '</h1>' : ''), title ? '28px 28px 12px' : '24px 28px 6px')
  + rows.join('') + '</table></td></tr></table></body></html>';
const teamMailFoot = (lines) => '<p style="margin:18px 0 0;font-size:13px;color:#6b6b70">' + lines.map(outreachHtml).join('<br>') + '</p>';
// The first picture stands under the first lines, the others under the points.
function teamMailHtml(mail, { site, by }) {
  const shown = ({ cid, about }) => teamMailRow('<img src="cid:' + cid + '" width="544" alt="' + outreachHtml(about) + '" style="display:block;width:100%;height:auto;border-radius:14px">');
  const [first, ...rest] = mail.pictures;
  return teamMailPage(mail.subject, mail.title, [mail.intro ? teamMailRow(teamMailLines(mail.intro)) : '', first ? shown(first) : '', ...mail.points.map((point) => teamMailRow(teamMailPoint(point), '0 28px 14px')), ...rest.map(shown),
    teamMailRow(teamMailButton(site + '/staff', 'Open Operations') + teamMailFoot(['Sent to the team by ' + by + '.']), '8px 28px 30px')]);
}
// An alert (alertMail in telegram.mjs): each item with its own button, so that on a phone one tap opens it.
const teamAlertHtml = (subject, items, foot) => teamMailPage(subject, '', [...items.map((item) => teamMailRow(teamMailPoint(item) + '<div style="padding-top:12px">' + teamMailButton(item.url, item.words) + '</div>', '8px 28px 16px')), teamMailRow(teamMailFoot(foot), '0 28px 26px')]);
const teamMailText = (mail, { site, by }) => [mail.title, mail.intro, ...mail.points.map(({ title, text }) => title + (text ? '\n' + text : '')), 'Open Operations: ' + site + '/staff', 'Sent to the team by ' + by + '.'].filter(Boolean).join('\n\n');

async function teamMailSend(env, user, data) {
  const key = opsResendKey(env), at = now();
  if (!key) fail(409, 'No email sender is set up, so nothing can be sent (docs/HOSTING.md).');
  const mail = teamMailInput(data), team = new Set((await crmTeam(env)).map(({ email }) => email));
  const gone = mail.test ? null : mail.to.find((email) => !team.has(email));
  if (gone) fail(422, gone + ' is not on the team any more. Nobody got the email.');
  const to = mail.test ? [user.email] : mail.to, action = mail.test ? TEAM_MAIL_TEST : TEAM_MAIL_SENT;
  if (await stmt(env.DB, 'SELECT 1 FROM staff_activity WHERE action = ?1 AND subject_id = ?2 LIMIT 1', action, mail.id).first()) fail(409, 'This email was sent already.');
  if (await teamMailCount(env, at) >= TEAM_MAIL_DAY) fail(429, 'The team got ' + TEAM_MAIL_DAY + ' emails today. Send this one tomorrow.');
  const about = { site: automationOrigin(env), by: user.email };
  let status = 0;
  try {
    // A second try with the same words is one email for Resend, also when its first answer was lost.
    const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': 'team-email:' + (mail.test ? 'test:' : '') + mail.id },
      body: JSON.stringify({ from: 'GradHarbour <' + teamMailFrom(env) + '>', to, reply_to: user.email, subject: (mail.test ? '[Test] ' : '') + mail.subject, html: teamMailHtml(mail, about), text: teamMailText(mail, about),
        ...(mail.pictures.length ? { attachments: mail.pictures.map(({ cid, filename, data: content }) => ({ filename, content, content_id: cid })) } : {}) }) });
    status = response.status;
    if (!response.ok) console.warn('Team email: Resend answered ' + status);
  } catch (error) { console.warn('Team email: Resend failed (' + String(error?.name || 'Error').slice(0, 40) + ')'); }
  if (status < 200 || status > 299) fail(502, 'The email was not accepted, so nobody got it. Try again in a few minutes.');
  await run(workLog(env.DB, user, action, mail.id, at, { details: { subject: mail.subject, to, pictures: mail.pictures.length } }));
  return json({ sent: to.length, test: mail.test });
}

async function teamMailRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/team-email') return null;
  if (request.method === 'POST') { user.tracked = true; return teamMailSend(env, user, await readJson(request, TEAM_MAIL.bytes + 60000)); }
  if (request.method !== 'GET') fail(405, 'Use GET or POST for the emails to the team.');
  const [team, sent, count] = await Promise.all([crmTeam(env), all(stmt(env.DB, 'SELECT occurred_at AS at, actor_email AS sender, details FROM staff_activity WHERE action = ?1 ORDER BY id DESC LIMIT 5', TEAM_MAIL_SENT)), teamMailCount(env, now())]);
  return json({ ready: Boolean(opsResendKey(env)), from: teamMailFrom(env), by: user.email, left: Math.max(0, TEAM_MAIL_DAY - count), people: team.map(({ email, role }) => ({ email, role, company: isCompanyEmail(env, email) })),
    sent: sent.map(({ at, sender, details }) => { const { subject = '', to = [] } = JSON.parse(details || '{}'); return { at, by: sender, subject, people: to.length }; }) });
}
