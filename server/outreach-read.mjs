// What people who hire answer to our emails (server/outreach.mjs). Rules read it, no model. A "no" is never missed: every doubt stops the follow-up, asks a person and sends nothing.
//   outreachRead        the words of one mail -> what it is. Pure: check-outreach.mjs reads 80 made-up answers with it
//   outreachArrived     every mail that reaches a job mailbox comes here first (job-inbox.mjs). true: it was an answer to us, and nobody else reads it
//   outreachDecide      a person says what an answer means, or answers it
//   outreachLinkPage    /w/<token>, the link under every email: who holds the address, from where, and one button. Opening it changes nothing, because mail scanners open links
const OUTREACH_ANSWERS = { stop: 'No more emails', notnow: 'Not now', somebody: 'Ask somebody else', interested: 'Interested', unclear: 'Unclear', away: 'Out of office', left: 'Has left', bounced: 'Did not arrive' };
const OUTREACH_WAITS = "m.shelf IS NULL AND m.answer IN ('somebody', 'interested', 'unclear') AND m.answered_by IS NULL";
const OUTREACH_REST_DAYS = 180, OUTREACH_HEARD_DAYS = 90;

const OUTREACH_AWAY = /^\s*(?:re:\s*)?(?:\[?auto(?:matic)?(?:[ -]?(?:reply|response|replied))?\]?\s*[:\-]|automatic reply|auto[- ]?reply|out[ -]of[ -](?:the )?office|ooo\b|away from (?:the )?office|(?:on|i am on) (?:annual |maternity |paternity |parental )?leave)/i;
const OUTREACH_GONE = /\b(?:no longer (?:works?|working|with|employed|at|part of|monitored|in use|active)|(?:has|have) left (?:the|our|us|acme|\w+(?: \w+)?$)|(?:has|have) left the (?:company|business|firm|organi[sz]ation|team)|left the (?:company|business|firm|organi[sz]ation)|doesn'?t work here|does not work here|isn'?t with us any ?more|is not with us any ?more|(?:mailbox|address|inbox) is (?:no longer|not) (?:monitored|in use|active))\b/i;
// "no" and its like, as the whole answer or its whole first sentence.
const OUTREACH_NO = /^(?:no+|nope|nah|no,? (?:thanks|thank you|thank u|thx|ty|tks|cheers|sorry)(?: [\p{L}'-]+)?|no *[-:]+ *(?:thanks|thank you)|no,? please|no way|(?:absolutely|definitely|certainly) not|not for (?:us|me)(?:,? (?:thanks|thank you))?|enough|go away|(?:please )?delete(?: this| it)?|nein,? danke|non,? merci|no,? gra(?:cias|zie)|no many thanks|sorry,? no|thanks,? (?:but )?no(?: thanks| thank you)?|thank you,? (?:but )?no(?: thanks| thank you)?|not? interested|stop|stop it|stop this|stop please|please stop|remove|unsubscribe)$/iu;
const OUTREACH_STOPS = [/\bno,? thanks?\b(?! (?:needed|necessary|required))/i, /\bno,? thank you\b/i, /\bnot (?:really |at all |currently |that |currently at all )?interested\b/i, /\bno interest\b/i, /\bremove\b/i, /\bunsubscribe\b/i, /\bun-subscribe\b/i, /\bopt(?:ed|ing)?[ -]?(?:me )?out\b/i, /\btake (?:me|us|my|our|this)\b[^.!?\n]{0,40}\boff\b/i,
  /(?:^|[.!?\n;]\s*|\bplease,? |\band |\bmust |\bshould |\bto |\bkindly )stop\b(?! by\b)/i, /\bstop (?:e-?mail|contact|writ|send|messag|spam|bother|this|these|it\b)/i, /\b(?:do not|don'?t|never|not to|cease to) (?:ever )?(?:e-?mail|contact|write|message|mail|send|bother|approach|spam)\b(?!\s+(?:your|the|a) cv)[^.!?\n]{0,30}\b(?:me|us|again|any ?more|anything|here|this|these|any)\b/i, /\bno (?:more|further) (?:e-?mails?|mails?|messages?|contact|correspondence|communications?)\b/i,
  /\bwhere (?:did|do|have|had) you (?:get|got|find|found|obtain|obtained|have|take)\b/i, /\bhow (?:did|do|have) you (?:get|got|find|found|obtain|obtained|come by|have|come across) (?:my|this|our|me|us|these)\b/i, /\bwho gave you (?:my|this|our)\b/i, /\b(?:delete|erase|forget|destroy) (?:me\b|us\b|(?:all )?(?:of )?(?:my|our|the|any) (?:data|details|address|e-?mail|contact|information|records?))/i, /\bgdpr\b(?! (?:notice|policy|statement|compliant)\b)/i, /\bdata protection\b(?! (?:notice|policy|statement)\b)/i, /\bunsolicited\b/i, /\b(?:is|as|this|your|reported?(?: \w+)?(?: as)?|pure|sending(?: me| us)?) spam\b/i, /\bspam(?:ming|mer)\b/i, /\bcease\b/i, /\bleave (?:me|us) alone\b/i, /\bnot (?:wish|want|like)(?:ing)? (?:to )?(?:be contacted|receive|hear|get)\b/i, /\b(?:do not|don'?t|wouldn'?t|would not) (?:wish|want|like) (?:to )?(?:be contacted|receive|hear|get|any)\b/i, /\bnever (?:contact|write|e-?mail|again)\b/i, /\bblock(?:ed|ing) (?:you|this|your)\b/i,
  /\b(?:refrain|desist)\b/i, /\bobject to\b/i, /\b(?:prefer|rather)\b[^.!?\n]{0,20}\b(?:not|didn'?t)\b[^.!?\n]{0,15}\b(?:contact|e-?mail|writ|receiv|get|hear|messag)/i, /\b(?:no|not|never|without|didn'?t|haven'?t)\b[^.!?\n]{0,25}\b(?:consent(?:ed)?|permission|subscribed?|agree(?:d)? to (?:this|be|get|receive))\b/i, /\bno longer (?:wish|want|like)\b/i, /^no (?:e-?mails?|mails?|spam|contact|cold)\b/i,
  /\bnot for (?:us|me)\b/i, /\b(?:do not|don'?t) want (?:this|these|your|it)\b/i, /\b(?:do not|don'?t|never) (?:call|ring|phone) (?:me|us|here|this)\b/i, /\bwhy (?:do|did|does|are|is|have|has) \p{L}+ (?:have|hold|keep|got|get|writing|contacting|e-?mailing|messaging|sending)\b/iu];
// The lines a company puts under every email: "delete the email" and "data protection" in them are not an answer.
const OUTREACH_FOOTER = /\n[\s*_-]*(?:disclaimer|confidentiality|private (?:and|&) confidential|(?:this|the) [^.\n]{0,60}\b(?:e-?mail|message|communication)\b[^.\n]{0,120}\b(?:confidential|privileged|intended (?:solely|only|for))|if you (?:are not the intended|(?:have )?received? (?:this|it)[^.\n]{0,20} in error)|please consider the environment)[\s\S]*$/i;
const OUTREACH_US = /\b(?:us|we|our (?:company|firm|team|staff|people|organi[sz]ation|business|domain|addresses|colleagues|employees)|any(?:one|body) (?:here|at|in|from)|the (?:whole )?company)\b/i;
const OUTREACH_DATA = /\bwhere (?:did|do|have|had) you (?:get|got|find|found|obtain|obtained|have|take)\b|\bhow (?:did|do|have) you (?:get|got|find|found|obtain|obtained|come)\b|\bwho gave you\b|\bgdpr\b|\bdata protection\b|\b(?:my|our|personal) data\b|\b(?:delete|erase|forget|destroy) (?:me|us|my|our|all|the|any)\b|\bdata (?:access|subject)\b|\bwhy (?:do|did|does|have|has) [a-z]+ (?:have|hold|keep|got|get)\b/i;
const OUTREACH_NOT_NOW = /\bnot (?:(?:currently|presently|actively|really|now|yet) )*(?:hiring|recruiting|looking (?:for|to)|taking on)\b|\b(?:isn'?t|aren'?t|is not|are not) (?:(?:currently|presently|actively) )*(?:hiring|recruiting|looking (?:for|to))\b|\bno (?:(?:current|open|suitable|other|immediate|more|further|live|plans?(?: to)?) )*(?:vacanc(?:y|ies)|openings?|positions?|roles?|jobs?|opportunit(?:y|ies)|hire|headcount)\b|\b(?:have|has|got) (?:nothing|no need)\b|\bnothing (?:open|available|suitable|at the moment|right now)\b|\b(?:position|role|job|vacancy|post)\b[^.!?\n]{0,30}\b(?:filled|closed|gone|taken|cancelled|withdrawn)\b|\bfilled (?:the|this|that|it|our)\b|\b(?:keep|hold|kept|have|put)\b[^.!?\n]{0,40}\bon (?:file|record)\b|\bkeep you in mind\b|\bno (?:recruitment )?(?:agenc(?:y|ies)|recruiters?|third part(?:y|ies))\b|\b(?:don'?t|do not|not) (?:work with|use|deal with|accept|engage)[^.!?\n]{0,20}\b(?:agenc(?:y|ies)|recruiters?|third part(?:y|ies))\b|\bhiring freeze\b|\bnot (?:at|right|for) (?:this|the|now|present)\b|\b(?:unsuccessful|not (?:be )?(?:moving|progress\w*|proceeding|selected|shortlisted|taking))\b/i;
const OUTREACH_OTHER = /\bnot the (?:right|best|correct) (?:person|contact|one|address)\b|\bwrong (?:person|contact|address|department|e-?mail)\b|\b(?:write|speak|talk|e-?mail) to (?!me\b|us\b|you\b)\p{L}+|\b(?:contact|e-?mail|try|ask|reach out to|get in touch with) (?:my colleagues?|our (?:hr|talent|recruitment|people|hiring|careers)|the (?:hr|talent|recruitment|hiring|people)|hr\b|\S+@\S+)|\b(?:apply|applications?|upload)\b[^.!?\n]{0,40}\b(?:on|through|via|at|using)\b[^.!?\n]{0,20}\b(?:our|the|website|site|page|portal|careers?|link)\b|\b(?:forwarded|passed|sent|shared|pass(?:ing)?|forward(?:ing)?)\b[^.!?\n]{0,40}\b(?:to|on to|with) (?:my|our|the|hr|\p{Lu}\p{L}+)|\bbetter (?:placed|person|to (?:ask|contact|speak))\b|\b(?:cc'?d|copied|copying|looping) (?:in )?/iu;
const OUTREACH_YES = /\?|\bsend (?:me |us |on |over |it |through |along )*(?:your |the |a |an |his |her |updated |latest |copy of )*(?:cv|resume|r\u00e9sum\u00e9|portfolio|details|it|availability|phone|number)\b|\b(?:call|ring|phone) (?:me|us)\b|\blet'?s (?:talk|chat|speak|meet|have|arrange|set|do)\b|\b(?:happy|glad|love|like|delighted|keen|available|free) (?:to )?(?:talk|chat|speak|meet|discuss|hear|connect|learn|see|have a|arrange|invite)\b|\b(?:i am|i'?m|we are|we'?re|very|definitely|would be) (?:very )?interested\b|\b(?:come in|drop in|meet (?:up|you)|zoom|teams (?:call|meeting)|google meet|phone call|quick call|short call|interview)\b|\b(?:sounds|looks) (?:good|great|interesting|perfect)\b|\bavailab(?:le|ility)\b/i;

const outreachStraight = (text) => String(text || '').replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'").replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"').replace(/\u00a0/g, ' ').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\r\n?/g, '\n');
// Our own sentences are taken out of what came back, however their mail program broke the lines and marked the quote. Our 'answer "no"' would count as theirs else.
function outreachWithoutOurs(text, ours) {
  let out = text;
  for (const sentence of outreachStraight(ours).split(/(?<=[.?!])\s+|\n+|https?:\/\/\S+/)) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length < 4) continue;
    out = out.replace(new RegExp(words.map(outreachEscape).join('[\\s>|*_]+'), 'gi'), '\n');
  }
  return out;
}
// subject and body as they came, ours: the text we had sent. auto: the heads say a machine answered. Returns { answer, text, company, data, day }.
function outreachRead(mail, at = now()) {
  const read = outreachReadOwn(mail, at);
  if (read.answer === 'stop' || mail.auto || !['unclear', 'interested', 'somebody', 'notnow'].includes(read.answer)) return read;
  // Some write below our text. A "no" there counts too; anything else only when nothing stands above, and then a person reads it.
  const below = outreachWithoutOurs(outreachStraight(mail.body).slice(0, MAIL_LETTERS).replace(/^[\s>]*on [^\n]{5,200}(?:\n[^\n]{0,80})?wrote:[ \t]*$/gim, ''), mail.ours)
    .split('\n').filter((line) => line.trim() && !/^\s*(?:[>|]|-{2,}|_{2,}|\*?(?:from|sent|to|cc|date|subject)\*?:)/i.test(line)).join('\n');
  if (!below) return read;
  const under = outreachReadOwn({ ...mail, subject: '', body: below }, at);
  return under.answer === 'stop' ? under : read.text ? read : { ...read, text: under.text };
}
function outreachReadOwn({ subject = '', body = '', ours = '', ourSubject = '', auto = false, sender = '' }, at) {
  const whole = outreachStraight(body).slice(0, MAIL_LETTERS), own = outreachWithoutOurs(mailOwnText(subject, whole), ours).split('\n').map((line) => line.replace(/^[\s>|]+/, '').trim()).filter(Boolean).filter((line) => !/^(?:--+|__+|sent from my|get outlook for)/i.test(line)).join('\n').replace(OUTREACH_FOOTER, '');
  // The subject counts only when it is theirs: ours comes back with "Re:".
  const about = outreachStraight(subject).trim(), topic = about.replace(/^(?:\s*(?:re|aw|fw|fwd)\s*:)+\s*/i, ''), theirs = topic && topic.toLowerCase() !== outreachStraight(ourSubject).trim().toLowerCase() ? topic : '';
  const text = (theirs ? theirs + '\n' : '') + own, out = (answer, more = {}) => ({ answer, text: mailHideCodes(own || theirs).slice(0, 700), company: false, data: false, day: null, ...more });
  if (auto || OUTREACH_AWAY.test(about)) {
    if (OUTREACH_GONE.test(text)) return out('left');
    const days = mailDays(text, at).map((one) => one.day).sort();
    return out('away', { day: days.at(-1) || null });
  }
  // A greeting is no sentence: "Hi, no thanks".
  const plain = text.replace(/^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))\b[^\n,.!?]{0,40}[,.!\n]+\s*/i, ''), first = (/[^.!?\n]+/.exec(plain)?.[0] || '').replace(/[\s,;:"'()-]+$/, '').replace(/^[\s,;:"'()-]+/, '').trim();
  const sentences = text.split(/(?<=[.!?])\s+|\n+/), hits = sentences.filter((one) => OUTREACH_STOPS.some((stop) => stop.test(one)));
  if (OUTREACH_GONE.test(text) && !hits.length) return out('left');
  if (OUTREACH_NO.test(first) || (theirs && OUTREACH_NO.test(theirs.trim())) || hits.length) return out('stop', { company: hits.some((one) => OUTREACH_US.test(one)), data: OUTREACH_DATA.test(text) });
  const later = OUTREACH_NOT_NOW.test(text), yes = OUTREACH_YES.test(text) || mailDays(text, at).length > 0 || mailClocks(text).length > 0, read = mailRead({ sender, subject: theirs, body: own }, {});
  if (later || read.label === 'rejection') return out(/\bsend (?:me |us |on |over )*(?:your|the|a) (?:cv|resume)|\bcall me\b|\bhappy to (?:talk|chat|meet)/i.test(text) ? 'unclear' : 'notnow');
  if (OUTREACH_OTHER.test(text)) return out('somebody');
  return out(yes || ['interview', 'assessment', 'offer'].includes(read.label) ? 'interested' : 'unclear');
}

// ---------- Mail that arrives ----------
// box: the mailbox (MAILBOX_ROW). mail: { headers, rest, whole, author, sender, subject, proven, spam }. seen marks the mail as known. Returns true when it was an answer to us.
async function outreachArrived(env, box, mail, { at, seen }) {
  const db = env.DB, { headers, sender, subject } = mail, header = (name) => String(headers.first(name) || '').slice(0, 4000), robot = /^(?:mailer-daemon|postmaster|mail-daemon)@/i.test(sender || '');
  if (!sender || [box.email, box.jobsEmail].some((own) => sameMailbox(own, sender))) return false;
  const wrote = await all(stmt(db, `SELECT m.id, m.parent_id AS parent, m.step, m.email, m.company, m.site, m.company_key AS key, m.contact_id AS contact, m.subject, m.rfc_id AS rfc, m.kind, m.match_id AS matchId, m.state, m.answer, m.sent_at AS sentAt, m.token
    FROM outreach_mails m WHERE m.candidate_id = ?1 AND m.taken_at >= ?2 AND m.state IN ('sent', 'sending', 'unsure', 'bounced') ORDER BY m.taken_at DESC LIMIT 300`, box.id, outreachDaysAgo(at, OUTREACH_HEARD_DAYS)));
  if (!wrote.length) return false;
  const names = (header('in-reply-to') + ' ' + header('references')).toLowerCase(), named = wrote.find((one) => one.rfc && names.includes(one.rfc.toLowerCase())), report = robot || /multipart\/report/i.test(header('content-type'));
  let hit = named, by = 'reply', read = null;
  if (report) {
    // The bounce names the address, and the code stands in its second part. 4.x is only late.
    const raw = String(mail.rest || '').slice(0, 200000), low = raw.toLowerCase();
    hit = hit || wrote.find((one) => low.includes(one.email.toLowerCase()));
    if (!hit) return false;
    const code = /^\s*Status:\s*([245])\.(\d{1,3})\.(\d{1,3})\b/im.exec(raw) || /(?<![\d.])([245])\.(\d{1,3})\.(\d{1,3})(?![\d.]*\d)/.exec(raw);
    if (code?.[1] === '2') return false;
    // Their mail program says that the email was read: no answer, and the address works.
    if (/disposition-notification/i.test(header('content-type'))) { await seen.run(); return true; }
    await seen.run();
    if (code?.[1] === '5' && code[2] === '7' || /message blocked|limit for sending|sending limit|reached a limit|rate limit/i.test(raw)) { await outreachStopMailbox(env, box.id, 'Google or the other side blocked an email.', at); return true; }
    if (code?.[1] === '4' || (!code && /delay|temporar|will (?:keep trying|retry)/i.test(raw) && !/address not found|not (?:be )?delivered|undeliverable|does not exist/i.test(raw))) return true;
    await outreachBounced(env, box.id, hit, at);
    return true;
  }
  if (!hit) { hit = wrote.find((one) => one.email.toLowerCase() === sender.toLowerCase()); by = 'address'; }
  const site = hcSite(sender.split('@')[1]), machine = /^(?:auto-replied|auto-generated)/i.test(header('auto-submitted')) || Boolean(header('x-autoreply') || header('x-autorespond') || /auto_reply/i.test(header('precedence')));
  if (!hit && !hcWebmail(site) && !header('list-id') && !header('list-unsubscribe') && !machine && !OUTREACH_NO_DESK.test(sender.split('@')[0])) {
    hit = wrote.find((one) => one.site === site && one.step > 0);
    by = 'site';
  }
  if (!hit) return false;
  const state = {}, { body } = mailOpen({ payload: mailboxPart(headers, mail.rest, state, !mail.whole) }), root = hit.step >= 2 ? wrote.find((one) => one.id === hit.parent) || hit : hit;
  // The texts themselves only of this person: a mailbox has up to 300 emails, and every mail that arrives comes through here.
  const ours = await all(stmt(db, 'SELECT body FROM outreach_mails WHERE candidate_id = ?1 AND email = ?2 AND taken_at IS NOT NULL ORDER BY taken_at DESC LIMIT 10', box.id, hit.email));
  read = outreachRead({ subject, body, ours: ours.map((one) => one.body).join('\n'), ourSubject: hit.subject, auto: machine, sender: mail.author });
  if (by === 'site') {
    // Somebody at a company with an application of this customer writes about that application, as a rule. Only a clear "no" counts for us then.
    const own = (await all(stmt(db, OUTREACH_APPS_SQL, JSON.stringify([box.id])))).some((app) => outreachAppSite(app) === site || hcCompanyKey(app.company) === hit.key);
    if (own && read.answer !== 'stop') return false;
    if (read.answer !== 'stop') read.answer = 'unclear';
  }
  // Known by the address alone, and its subject is not ours: what p17 understands (a receipt, a no, an invitation for the application) belongs to the application.
  if (by === 'address' && hit.matchId && read.answer !== 'stop' && !subject.toLowerCase().includes(hit.subject.toLowerCase()) && !['other', 'unclear'].includes(mailRead({ sender: mail.author, subject, body }, {}).label)) return false;
  // Whoever the server cannot prove may be a stranger. A "no" always counts; of the rest nothing follows by itself.
  if (!mail.proven && read.answer !== 'stop') read = { ...read, answer: 'unclear' };
  await seen.run();
  await outreachTook(env, { ...root, customer: box.id }, { ...read, from: sender + (mail.proven ? '' : ' (sender not proven)'), sender }, at);
  return true;
}
// The address does not work: never used again, no follow-up. Two in one day stop the mailbox; more than 4 in 100 of a week stop everything.
async function outreachBounced(env, customerId, mail, at) {
  const db = env.DB, [done] = await batch(db, [stmt(db, "UPDATE outreach_mails SET state = 'bounced', updated_at = ?2 WHERE id = ?1 AND state <> 'bounced' RETURNING id", mail.id, at), stmt(db, "UPDATE hiring_contacts SET mail_state = 'bounced', updated_at = ?2 WHERE email = ?1 AND ?3 > 0", mail.email, at, mail.step),
    stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = 'The address does not work', updated_at = ?2 WHERE email = ?1 AND state IN ('planned', 'held') AND step > 0", mail.email, at), trackActivity(db, 'system', applydeskSystem(), 'Outreach email came back', mail.id, at, { candidateId: customerId })]);
  if (!done.results.length || !mail.step) return;
  const n = await stmt(db, `SELECT (SELECT COUNT(*) FROM outreach_mails WHERE candidate_id = ?1 AND state = 'bounced' AND step > 0 AND updated_at >= ?2) AS mine, (SELECT COUNT(*) FROM outreach_mails WHERE step IN (1, 2) AND taken_at >= ?3 AND state IN ('sent', 'bounced')) AS out,
    (SELECT COUNT(*) FROM outreach_mails WHERE step IN (1, 2) AND taken_at >= ?3 AND state = 'bounced') AS back`, customerId, dublinMidnight(todayInDublin(Date.parse(at))), outreachDaysAgo(at, 7)).first();
  if (n.mine >= 2) await outreachStopMailbox(env, customerId, 'Two emails came back on one day.', at);
  if (n.out >= 25 && n.back / n.out > 0.04 && (await outreachSettings(db)).on) {
    const why = n.back + ' of ' + n.out + ' emails of the last 7 days came back.';
    await batch(db, [outreachSwitch(db, { on: false, by: 'the website', at, why }, 'system', at), trackActivity(db, 'system', applydeskSystem(), 'Outreach sending stopped', 'outreach', at)]);
    await applydeskKeyedTask(env, db, at, 'outreach-bounces:' + at.slice(0, 10), 'All HR emails are stopped: too many came back', why + ' Look at the list those people came from, then allow sending again in Control.', todayInDublin(), {});
  }
}

const OUTREACH_TASKS = { interested: ['Interested: ', 'Answer today.'], somebody: ['They name somebody else: ', 'Look who it is. Nobody is added by itself.'], unclear: ['What does this answer say? ', 'One press says what it means.'] };
// What follows from an answer, in one batch. person: the teammate who said what it means; else the rules read it. Nothing replaces a stop, and an out of office never replaces a person's words.
async function outreachTook(env, mail, read, at, person = null) {
  const db = env.DB, owner = await applydeskNotifyOwner(db, env), { answer } = read, test = mail.step === 0, id = mail.id, writes = [], system = person || applydeskSystem();
  writes.push(stmt(db, `UPDATE outreach_mails SET answer = ?2, answer_text = COALESCE(?3, answer_text), answer_from = COALESCE(?4, answer_from), answer_at = CASE WHEN ?5 IS NULL THEN ?6 ELSE COALESCE(answer_at, ?6) END, answered_by = ?5, updated_at = ?6
      WHERE id = ?1 AND answer IS NOT 'stop' AND (?2 <> 'away' OR answer IS NULL OR answer = 'away')`, id, answer, read.text ?? null, read.from ?? null, person?.email ?? null, at),
  trackActivity(db, person ? 'staff' : 'system', system, person ? 'Outreach answer decided' : 'Outreach answer read', id, at, { candidateId: mail.customer, afterWrite: true, details: { answer } }));
  const over = (why) => writes.push(stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = ?2, updated_at = ?3 WHERE parent_id = ?1 AND step = 2 AND state IN ('planned', 'held')", id, why, at));
  if (!test && answer === 'away') { if (read.day) writes.push(stmt(db, "UPDATE outreach_mails SET not_before = MAX(COALESCE(not_before, ''), ?2), updated_at = ?3 WHERE parent_id = ?1 AND step = 2 AND state IN ('planned', 'held')", id, outreachOpening(outreachOpening(read.day + 'T12:00:00.000Z', 1), 1), at)); }
  else if (!test) over('They answered');
  if (!test && answer === 'left') writes.push(stmt(db, "UPDATE hiring_contacts SET mail_state = 'left', updated_at = ?2 WHERE email = ?1", mail.email, at), stmt(db, "UPDATE outreach_mails SET state = 'stopped', why = 'They have left the company', updated_at = ?2 WHERE email = ?1 AND state IN ('planned', 'held')", mail.email, at));
  if (!test && answer === 'notnow') writes.push(stmt(db, 'UPDATE hiring_contacts SET rest_until = ?2, updated_at = ?3 WHERE email = ?1', mail.email, outreachDaysAgo(at, -OUTREACH_REST_DAYS), at));
  if (!test && answer === 'stop') writes.push(...outreachNeverStatements(db, { emails: [mail.email, ...(read.sender && !hcWebmail(read.sender.split('@')[1]) ? [read.sender] : [])], site: read.company ? mail.site : null, reason: person ? 'They said no, read by ' + person.email : 'They said no', by: person?.email || 'agent:applydesk', at }));
  const task = !test && !person && OUTREACH_TASKS[answer], key = 'outreach-' + id;
  if (task) writes.push(stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id, checklist, position, created_by, created_at, updated_at, done_at, candidate_id, match_id)
      SELECT ?1, NULL, ?2, ?3, 'todo', 'high', CASE WHEN EXISTS (SELECT 1 FROM candidates WHERE id = ?6 AND lead_email IS NOT NULL) THEN NULL ELSE ?4 END, ?5, NULL, NULL, '[]', ?7, 'applydesk', ?8, ?8, NULL, ?6, ?9 WHERE EXISTS (SELECT 1 FROM outreach_mails WHERE id = ?10 AND answer = ?11)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, notes = excluded.notes, status = 'todo', done_at = NULL, due_on = excluded.due_on, updated_at = excluded.updated_at`, key, (task[0] + mail.company).slice(0, 160), (task[1] + ' Open it: ' + automationOrigin(env) + '/staff#hiring-contacts?answer=' + id).slice(0, 2000), owner, todayInDublin(), mail.customer, Date.parse(at), at, mail.matchId ?? null, id, answer));
  else if (person || ['stop', 'notnow', 'left'].includes(answer)) writes.push(outreachTaskDone(db, id, at));
  await batch(db, writes);
  if (!test && answer === 'stop' && read.data) await applydeskKeyedTask(env, db, at, 'outreach-data:' + id, 'A question about personal data: answer today', 'Somebody who got an HR email asks where we have the address from, or wants their data deleted. Nobody writes to them any more. Open the answer: ' + automationOrigin(env) + '/staff#hiring-contacts?answer=' + id, todayInDublin(), {});
}
const outreachTaskDone = (db, id, at) => stmt(db, "UPDATE staff_tasks SET status = 'done', done_at = ?2, updated_at = ?2 WHERE id = 'outreach-' || ?1 AND status <> 'done'", id, at);

// ---------- The team ----------
async function outreachAnswers(env, url) {
  const db = env.DB, ask = url.searchParams, page = Math.max(0, Math.min(400, Number(ask.get('page')) || 0)), { list, one } = readTogether(db), where = `m.answer IS NOT NULL AND (m.shelf IS NULL OR m.id = ?1) AND (?1 IS NULL OR m.id = ?1) AND (?2 IS NULL OR m.answer = ?2) AND (?3 IS NULL OR m.candidate_id = ?3)`;
  const values = [ask.get('answer') || null, OUTREACH_ANSWERS[ask.get('show')] ? ask.get('show') : null, ask.get('customer') || null];
  const [rows, count, waiting] = await Promise.all([list(`SELECT ${OUTREACH_MAIL_VIEW} WHERE ${where} ORDER BY (${OUTREACH_WAITS}) DESC, m.answer_at DESC, m.id LIMIT 50 OFFSET ${page * 50}`, ...values), one(`SELECT COUNT(*) AS n FROM outreach_mails m WHERE ${where}`, ...values), one(`SELECT COUNT(*) AS n FROM outreach_mails m WHERE ${OUTREACH_WAITS} AND (?1 IS NULL OR m.candidate_id = ?1)`, values[2])]);
  return json({ answers: rows.map((row) => ({ ...row, waits: ['somebody', 'interested', 'unclear'].includes(row.answer) && !row.answeredBy })), count: count.n, waiting: waiting.n, words: OUTREACH_ANSWERS });
}
async function outreachDecide(request, env, user, id) {
  const db = env.DB, sent = await readJson(request, 10000), at = now(), mail = await stmt(db, 'SELECT *, candidate_id AS customer, match_id AS matchId FROM outreach_mails WHERE id = ? AND answer IS NOT NULL', id).first() || fail(404, 'This answer was not found.');
  user.tracked = true;
  if (mail.answer === 'stop') fail(409, 'They said no. Only an owner takes an address off the list again, with a reason.');
  if (sent.version && sent.version !== mail.updated_at) fail(409, 'This answer has changed. Look at it again.');
  const view = async () => json({ answer: await stmt(db, `SELECT ${OUTREACH_MAIL_VIEW} WHERE m.id = ?`, id).first() });
  if (sent.act === 'mean') {
    if (!['stop', 'notnow', 'somebody', 'interested', 'unclear', 'left'].includes(sent.answer)) fail(422, 'Choose what the answer means.');
    const sender = cleanEmail(String(mail.answer_from || '').split(' ')[0]);
    await outreachTook(env, mail, { answer: sent.answer, company: sent.company === true, sender }, at, user);
    return view();
  }
  if (sent.act === 'done') {
    await batch(db, [stmt(db, 'UPDATE outreach_mails SET answered_by = ?2, updated_at = ?3 WHERE id = ?1', id, user.email, at), outreachTaskDone(db, id, at), trackActivity(db, 'staff', user, 'Outreach answer decided', id, at, { candidateId: mail.customer })]);
    return view();
  }
  if (sent.act !== 'send') fail(422, 'Choose what to do.');
  // Our own answer: a person wrote it and presses Send, so it needs no round. Everything else is asked as for each other email.
  if (!mail.customer) fail(409, 'This customer was deleted.');
  const to = cleanEmail(String(mail.answer_from || '').split(' ')[0]) || mail.email, press = field(sent.id, 'Number', 60, true), body = String(sent.text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  const [row, settings, names, may] = await Promise.all([stmt(db, OUTREACH_CUSTOMER_SQL + ' WHERE c.id = ?', mail.customer).first(), outreachSettings(db), outreachNamesOf(db), applydeskEligibleFor(db, [mail.customer])]), customer = outreachCustomer(row, at), why = outreachLeftOut(customer, may.get(mail.customer)) || customer.waits;
  if (!body) fail(422, 'Write the answer first.');
  if (!settings.on) fail(409, OUTREACH_OFF + ' Copy the text and send it by hand.');
  if (why) fail(409, why + '. Copy the text and send it by hand.');
  if ((await outreachStopped(env, db, [to.toLowerCase()])).size) fail(409, 'This address is on the list of people we never write to.');
  const cv = sent.cv === true ? customer.cv : null, wrong = outreachCheck({ subject: mail.subject, body }, { step: 3, lines: [body, mail.subject], names: [mail.company, mail.subject], mailbox: customer.mailbox, links: [], others: outreachNames(names.filter((one) => one.id !== customer.id).map((one) => one.name)), file: cv });
  if (wrong.length) fail(422, wrong.join('. ') + '.');
  if (!/^[\w-]{8,60}$/.test(press)) fail(422, 'Send it again, please.');
  await batch(db, [stmt(db, `INSERT INTO outreach_mails (id, candidate_id, contact_id, email, company, company_key, site, kind, step, known, match_id, job_id, parent_id, subject, body, reason, cv_id, state, thread_id, made_at, changed_by, updated_at)
      SELECT ?2, candidate_id, contact_id, ?3, company, company_key, site, 'answer', 3 + (SELECT COUNT(*) FROM outreach_mails o WHERE o.parent_id = ?1 AND o.step > 2), 1, match_id, job_id, id, subject, ?4, 'Our answer', ?5, 'planned', thread_id, ?6, ?7, ?6 FROM outreach_mails WHERE id = ?1 AND answer IS NOT 'stop' ON CONFLICT(id) DO NOTHING`, id, press, to, body, cv, at, user.email),
    stmt(db, 'UPDATE outreach_mails SET answered_by = ?2, updated_at = ?3 WHERE id = ?1', id, user.email, at), outreachTaskDone(db, id, at), trackActivity(db, 'staff', user, 'Outreach answer decided', id, at, { candidateId: mail.customer })]);
  return view();
}

// ---------- The public link ----------
const outreachHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (one) => '&#' + one.charCodeAt(0) + ';');
async function outreachLinkPage(request, env, url) {
  const token = /^\/w\/([a-z0-9]{20,60})$/.exec(url.pathname)?.[1], db = env.DB, page = (status, title, ...lines) => mailLinkPage(request, status, title, lines);
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  const contact = 'Write to <a href="mailto:' + serviceMailReplyTo(env) + '">' + serviceMailReplyTo(env) + '</a>';
  const mail = token && await stmt(db, 'SELECT m.id, m.email, m.site, m.step, m.sent_at AS sentAt, h.source_url AS sourceUrl, h.source_on AS sourceOn, h.created_at AS since, EXISTS (SELECT 1 FROM hiring_contact_optouts o WHERE o.email = m.email) AS off FROM outreach_mails m LEFT JOIN hiring_contacts h ON h.email = m.email WHERE m.token = ?', token).first();
  if (!mail) return page(404, 'We hold nothing for this link', '<p>There is no work contact behind this link any more. ' + contact + ' when you have a question about your data.</p>');
  const settings = await outreachSettings(db), firm = outreachHtml([settings.firm, settings.legal, settings.address].filter(Boolean).join(', ') || 'GradHarbour');
  if (request.method === 'POST') {
    try { await limitPublicForm(request, db, env.GRADHARBOUR_CONTACT_KEY, 'outreach-no', 10); } catch (error) { if (error?.status === 429) return page(429, 'Please wait a moment', '<p>Too many presses from your network. Try again in 15 minutes, or answer "no" to the email.</p>'); }
    const at = now();
    if (mail.step > 0) await batch(db, [...outreachNeverStatements(db, { emails: [mail.email], reason: 'Pressed the button behind the link', by: 'visitor', at }), stmt(db, "UPDATE outreach_mails SET answer = 'stop', answer_at = ?2, updated_at = ?2 WHERE id = COALESCE((SELECT x.parent_id FROM outreach_mails x WHERE x.id = ?1), ?1) AND answer IS NOT 'stop'", mail.id, at),
      stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?2, updated_at = ?2 WHERE status <> 'done' AND id = 'outreach-' || COALESCE((SELECT x.parent_id FROM outreach_mails x WHERE x.id = ?1), ?1)`, mail.id, at), trackActivity(db, 'visitor', { ...ACTIVITY_VISITOR }, 'Outreach address said no by link', mail.id, at)]);
    return page(200, 'You will get no more emails', '<p>Your address is on the list of people we never write to, for everybody we help. We keep it there only for that.</p><p>' + contact + ' when you want a copy of your data or want it deleted.</p>');
  }
  const from = /^https?:\/\//i.test(mail.sourceUrl || '') ? '<p>We have it from <a rel="noreferrer nofollow" href="' + outreachHtml(mail.sourceUrl) + '">' + outreachHtml(mail.sourceUrl) + '</a>' + (mail.sourceOn ? ', on ' + outreachHtml(formDate(mail.sourceOn)) : '') + '.</p>' : '';
  return page(200, 'Your work contact', '<p>' + firm + ' holds your work address, name and job title' + (mail.since ? ' since ' + outreachHtml(formDate(mail.since.slice(0, 10))) : '') + '. We help people with their applications and use it to ask about a job at your company.</p>', from,
    '<p>You can ask for a copy, a correction or the deletion of your data, and object to its use at any time. ' + contact + '. You can also complain to the Data Protection Commission in Ireland.</p>',
    mail.off ? '<p>Your address is already on the list of people we never write to.</p>' : '<form method="post" action="/w/' + token + '"><button type="submit">No more emails to me</button></form>');
}
