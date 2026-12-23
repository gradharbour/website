// GradHarbour funnel email content and renderer.
// No email here sends on its own. server/customer-mail.mjs makes drafts from some of them, only while an owner has
// switched funnel drafts on, and a team member approves each one (docs/FUNNEL.md).
//
// Copy rules (checked by server/check-funnel.mjs):
//  - write as the team ("we"), plain English, GradHarbour spelling
//  - no prices; link to {{servicesUrl}} instead
//  - never promise a job, an interview, a visa or sponsorship
//  - no immigration advice: permission details are "as you told us", with official links
//  - no exclamation marks, no emoji
//  - marketing emails carry {{unsubscribeUrl}} and {{postalAddress}}; service emails do not sell

const INK = '#122c2a';
const PAPER = '#f9fcfa';
const ACTION = '#0c5046';
const MUTED = '#425e59';
const FONT = "system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
const VAR_RE = /\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g;
const LINK_RE = /\[([^\]]+)\]\((\{\{[A-Za-z][A-Za-z0-9]*\}\})\)/g;
const SAFE_URL_RE = /^(https?:\/\/|mailto:)/i;
const SIGN_OFF = 'Thanks,\nThe GradHarbour team';
const BOOK = { button: 'Book a free intro call', url: '{{bookUrl}}' };
const OFFICIAL = 'For your own permission, the official source is the [Irish Immigration Service]({{irishImmigrationUrl}}). We are not immigration advisers and we do not give immigration advice.';
const REASON_FIT = 'You are getting this because you took the GradHarbour fit check and asked for tips and offers.';
const REASON_CALL = 'You are getting this because you had an intro call with GradHarbour and asked for tips and offers.';
const REASON_CLIENT = 'You are getting this because you are a GradHarbour customer and asked for tips and offers.';

export function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const escapeCopy = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inlineText = (text) => text.replace(LINK_RE, '$1 ($2)');
const inlineHtml = (text) => escapeCopy(text)
  .replace(LINK_RE, `<a href="$2" style="color:${ACTION};text-decoration:underline;">$1</a>`).replace(/\n/g, '<br>');

function blockText(block) {
  if (typeof block === 'string') return inlineText(block);
  if (block.list) return block.list.map((item) => '- ' + inlineText(item)).join('\n');
  if (block.steps) return block.steps.map((item, n) => `${n + 1}. ${inlineText(item)}`).join('\n');
  return `${block.button}: ${block.url}`;
}

function blockHtml(block) {
  if (typeof block === 'string') return `<p style="margin:0 0 16px;">${inlineHtml(block)}</p>`;
  if (block.list || block.steps) {
    const tag = block.list ? 'ul' : 'ol';
    return `<${tag} style="margin:0 0 16px;padding:0 0 0 22px;">${(block.list || block.steps)
      .map((item) => `<li style="margin:0 0 8px;">${inlineHtml(item)}</li>`).join('')}</${tag}>`;
  }
  return `<p style="margin:4px 0 20px;"><a href="${block.url}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:${ACTION};color:#ffffff;font-weight:600;text-decoration:none;">${escapeCopy(block.button)}</a></p>`;
}

function footer(draft) {
  return draft.kind === 'marketing'
    ? [draft.reason || REASON_FIT, 'If you would rather not get these emails, [unsubscribe here]({{unsubscribeUrl}}).', 'GradHarbour, {{postalAddress}}']
    : ['This is a service email about your GradHarbour fit check, booking or account.', 'GradHarbour, {{postalAddress}}'];
}

function wrap(preheader, body, foot) {
  return `<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GradHarbour</title></head>
<body style="margin:0;padding:0;background:${PAPER};"><div style="display:none;max-height:0;overflow:hidden;">${escapeCopy(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAPER};"><tr><td align="center" style="padding:28px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 0 20px;font-family:${FONT};font-size:15px;font-weight:700;color:${INK};">GradHarbour</td></tr>
<tr><td style="font-family:${FONT};font-size:16px;line-height:1.6;color:${INK};">
${body}
</td></tr>
<tr><td style="padding:20px 0 0;border-top:1px solid #d9e1d5;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED};">
${foot}
</td></tr></table></td></tr></table></body></html>`;
}

function variablesOf(...parts) {
  const found = new Set();
  for (const part of parts) for (const match of String(part || '').matchAll(VAR_RE)) found.add(match[1]);
  return [...found].sort();
}

function build(draft) {
  const foot = footer(draft);
  const bodyText = [...draft.blocks.map(blockText), '--', ...foot.map(inlineText)].join('\n\n');
  const bodyHtml = wrap(draft.preheader, draft.blocks.map(blockHtml).join('\n'),
    foot.map((line) => `<p style="margin:0 0 6px;">${inlineHtml(line)}</p>`).join('\n'));
  const { blocks, reason, ...rest } = draft;
  return { ...rest, bodyText, bodyHtml, variables: variablesOf(draft.subject, draft.subjectB, draft.preheader, bodyText, bodyHtml) };
}

const FIT = 'Fit check submitted';
const CALL = 'Intro call booked';
const CALL_DONE = 'Intro call marked done, not yet a customer';
const drafts = [
  // (a) Fit check result and follow-up. Only the result goes without a marketing opt-in.
  { id: 'fit-result', sequence: 'fit-check', kind: 'service', trigger: FIT, delayHours: 0,
    subject: 'Your GradHarbour fit check, {{firstName}}', preheader: 'Your timeline as you told it to us, and a suggested next step.',
    blocks: ['Hi {{firstName}},', 'Thanks for taking the GradHarbour fit check. Here is what you told us and what we suggest.',
      // country is funnelCountryName(lead.country, lead.visa_type) (funnel.mjs): the column alone says Ireland for a person who lives elsewhere.
      { list: ['Where you live: {{country}}', 'Permission, as you told us: {{visaType}}', 'Your timeline: {{timelineText}}', 'Target role: {{targetRole}}'] },
      'Based on your answers, the service that fits best is {{serviceName}}. You can read what it includes on our [services page]({{servicesUrl}}).',
      OFFICIAL, 'The next step is a free 30-minute intro call. We go through your goals, your CV and the roles you want to target.', BOOK,
      'If you have a question first, reply to this email.', SIGN_OFF] },
  { id: 'fit-nurture-1-no-replies', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 24, segment: { blocker: 'no_replies' },
    subject: 'Applying and hearing nothing back', subjectB: 'Why applications go quiet', preheader: 'Three usual causes, in the order worth checking.',
    blocks: ['Hi {{firstName}},', 'In the fit check you said you apply and hear nothing back. There are three usual causes, worth checking in this order.',
      { steps: ['The advert asks for something your CV does not show clearly, such as a tool, a qualification or the right to work without a permit.',
        'Your CV does not use the wording of the advert, so a recruiter searching for those words does not find you.',
        'The same CV goes to every job.'] },
      'Our Career Launch Package works on the second and third: a CV and LinkedIn profile written around the roles you want, plus a cover letter for one real vacancy.',
      'If you book an intro call, bring two or three adverts you applied to. We will tell you which of the three causes we think it was.', BOOK, SIGN_OFF] },
  { id: 'fit-nurture-1-sponsorship', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 24, segment: { blocker: 'sponsorship' },
    subject: 'Finding employers that may sponsor', subjectB: 'The sponsorship question', preheader: 'Where to look, and what we can and cannot do.',
    blocks: ['Hi {{firstName}},', 'In the fit check you said you are not sure which employers can sponsor. That is the most common question we hear.',
      'One place is worth knowing. In Ireland, the Department of Enterprise publishes statistics on employment permits issued to companies.',
      'These statistics show what employers have done before. They do not tell you whether a particular employer will sponsor you. Only the employer can say that.',
      OFFICIAL, 'What we can do is help you prepare strong applications for the employers you choose to target.', BOOK, SIGN_OFF] },
  { id: 'fit-nurture-1-resume', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 24, segment: { blocker: 'resume' },
    subject: 'What a recruiter reads first on your CV', subjectB: 'Your CV in six seconds', preheader: 'A short checklist before your next application.',
    blocks: ['Hi {{firstName}},', 'In the fit check you said your CV is not getting through. Before your next application, check these three things.',
      { list: ['The most relevant experience for this advert is near the top.', 'Each bullet names the action, the tool or skill, and what it achieved.', 'The exported PDF has selectable text and familiar section headings.'] },
      'You can also try the free CV check on our home page. Your file stays in your browser.',
      'If you would like us to rewrite it, our CV Rewrite gives you an editable CV for your target role with one round of revisions.', BOOK, SIGN_OFF] },
  { id: 'fit-nurture-1-no-time', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 24, segment: { blocker: 'no_time' },
    subject: 'A job search that fits around study and work', subjectB: 'No time to apply', preheader: 'How to keep a search moving in a few hours a week.',
    blocks: ['Hi {{firstName}},', 'In the fit check you said you have no time to search and apply. A search can keep moving in a few focused hours a week.',
      { steps: ['Pick one or two role titles and stick to them for a month.', 'Keep one CV per role title, not one per advert.', 'Set a fixed weekly slot to review new adverts and apply.'] },
      'Our Application Support can take some of this on. Our team picks roles within the job titles and places you set, and a named team member checks each application before it is sent.', BOOK, SIGN_OFF] },
  { id: 'fit-nurture-1-other', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 24, segment: { blocker: 'other' },
    subject: 'Tell us what is in the way', subjectB: 'Your job search, in your words', preheader: 'Reply with one line and we will point you in the right direction.',
    blocks: ['Hi {{firstName}},', 'In the fit check you said something else is getting in the way. Reply to this email with a line or two about it.',
      'We read every reply and will tell you honestly whether one of our services fits, or whether something else would help more.', BOOK, SIGN_OFF] },
  { id: 'fit-nurture-2-week', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 72,
    subject: 'What working with GradHarbour looks like', subjectB: 'A week with GradHarbour', preheader: 'From the intro call to your first tailored CV.',
    blocks: ['Hi {{firstName}},', 'Here is what happens after an intro call.',
      { steps: ['You tell us the job titles and places you want.', 'You log in, set your preferences and upload your CV.', 'Our team decides which roles to apply for within them, and a named team member checks each role and CV before we apply. A CV Rewrite or LinkedIn work comes to you when it is ready, with one round of changes for a CV.', 'You follow progress in your dashboard. You can pause or stop applications, or stop a single one, at any time.'] },
      'Hiring decisions are made by employers alone, so we cannot promise a job offer. If Application Support brings you no interview invitation in your agreed period, you can ask for a refund: our [refunds page]({{refundsUrl}}) explains how.', BOOK, SIGN_OFF] },
  { id: 'fit-nurture-3-timeline', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 168,
    subject: 'Plan your search backwards from your end date', subjectB: 'Your dates, week by week', preheader: 'A simple way to plan the months you have.',
    blocks: ['Hi {{firstName}},', 'A useful way to plan is to start from the date your current permission ends, as you know it, and work backwards.',
      { list: ['Leave time at the end for an employer to complete any steps they need to take.', 'Keep the middle months for steady applications and interviews.', 'Use the first weeks to get your CV and LinkedIn right.'] },
      OFFICIAL, BOOK, SIGN_OFF] },
  { id: 'fit-nurture-4-last', sequence: 'fit-check', kind: 'marketing', trigger: FIT, delayHours: 336,
    subject: 'Our last email about your fit check', subjectB: 'Still looking, {{firstName}}?', preheader: 'We will stop here. The door stays open.',
    blocks: ['Hi {{firstName}},', 'This is our last email about your fit check. If now is not the right time, that is fine.',
      'When you are ready, you can book an intro call or reply to this email.', BOOK, SIGN_OFF] },

  // (b) Intro call. Service emails: no selling.
  { id: 'intro-call-confirmation', sequence: 'intro-call', kind: 'service', trigger: CALL, delayHours: 0,
    subject: 'Your GradHarbour intro call is booked', preheader: '{{callTime}}, 30 minutes.',
    blocks: ['Hi {{firstName}},', 'Your free intro call is booked for {{callTime}}. It lasts 30 minutes.',
      'We will email you the call link before the call. To move or cancel it, reply to this email.',
      'It helps to have your CV and one or two job adverts you are interested in. Please do not send identification or payment details by email.', SIGN_OFF] },
  { id: 'intro-call-reminder-24h', sequence: 'intro-call', kind: 'service', trigger: CALL, delayHours: -24,
    subject: 'Reminder: your GradHarbour call tomorrow', preheader: '{{callTime}}.',
    blocks: ['Hi {{firstName}},', 'A reminder that your intro call is on {{callTime}}.', 'If you need to move it, reply to this email.', SIGN_OFF] },
  { id: 'intro-call-reminder-1h', sequence: 'intro-call', kind: 'service', trigger: CALL, delayHours: -1,
    subject: 'Your GradHarbour call starts in one hour', preheader: '{{callTime}}.',
    blocks: ['Hi {{firstName}},', 'Your intro call starts at {{callTime}}. Join here: [call link]({{callUrl}}).', SIGN_OFF] },
  { id: 'intro-call-no-show', sequence: 'intro-call', kind: 'service', trigger: CALL, delayHours: 1,
    subject: 'We missed you at your intro call', preheader: 'Pick another time if you still want the call.',
    blocks: ['Hi {{firstName}},', 'We were ready for your intro call on {{callTime}} but did not see you. These things happen.',
      'If you would still like a call, pick another time.', { button: 'Pick another time', url: '{{bookUrl}}' }, SIGN_OFF] },

  // (c) After the call, for people who did not go ahead yet.
  { id: 'post-call-1-recap', sequence: 'post-call', kind: 'marketing', reason: REASON_CALL, trigger: CALL_DONE, delayHours: 2,
    subject: 'Notes from our call', subjectB: 'Your next steps, {{firstName}}', preheader: 'What we discussed and what we suggested.',
    blocks: ['Hi {{firstName}},', 'Thanks for talking to us. As discussed, the service we suggested is {{serviceName}}. You can read what it includes on our [services page]({{servicesUrl}}).',
      'When you are ready, reply to this email and we will send you a written quote.', SIGN_OFF] },
  { id: 'post-call-2-questions', sequence: 'post-call', kind: 'marketing', reason: REASON_CALL, trigger: CALL_DONE, delayHours: 72,
    subject: 'Any questions after our call', subjectB: 'Questions people often ask us', preheader: 'Answers to the questions we hear most.',
    blocks: ['Hi {{firstName}},', 'People often ask us these questions after an intro call.',
      { list: ['Are you a recruitment agency? No. We are a career support service. You set the job titles and places, and our team decides which roles to apply for within them.', 'Can you promise a job? No. Hiring decisions are made by employers alone.', 'Who checks my applications? A named team member checks each role and CV before we apply. You can pause or stop applications, or stop a single one, at any time.'] },
      'If Application Support brings you no interview invitation in your agreed period, you can ask for a refund: our [refunds page]({{refundsUrl}}) explains how. Reply to this email if your question is not here.', SIGN_OFF] },
  { id: 'post-call-3-close', sequence: 'post-call', kind: 'marketing', reason: REASON_CALL, trigger: CALL_DONE, delayHours: 168,
    subject: 'Should we keep your notes open', subjectB: 'Closing your notes soon', preheader: 'One reply keeps things open.',
    blocks: ['Hi {{firstName}},', 'We will close the notes from our call next week. If you would like to go ahead later, reply to this email any time.', SIGN_OFF] },

  // (d) Customer onboarding. The portal already sends its own welcome; this is only the CV nudge.
  { id: 'onboarding-cv-reminder', sequence: 'onboarding', kind: 'service', trigger: 'Account created, no CV after 48 hours', delayHours: 48,
    subject: 'One step left: upload your CV', preheader: 'We need it before we can start.',
    blocks: ['Hi {{firstName}},', 'You have opened your GradHarbour account. The next step is to set your target roles and locations and upload your current CV as a PDF.',
      { button: 'Open my dashboard', url: '{{dashboardUrl}}' }, 'If something is not working, reply to this email.', SIGN_OFF] },

  // (h) Referral ask, after the customer says they had a first interview.
  { id: 'referral-ask', sequence: 'referral', kind: 'marketing', reason: REASON_CLIENT, trigger: 'Customer reports a first interview', delayHours: 24,
    subject: 'Know someone in the same position', subjectB: 'A small favour, {{firstName}}', preheader: 'Share the fit check with a friend.',
    blocks: ['Hi {{firstName}},', 'Good luck with your interview. If you know someone looking for work who might find GradHarbour useful, you can share our [fit check]({{fitCheckUrl}}) with them.', SIGN_OFF] },
];

export const FUNNEL_EMAILS = drafts.map(build);

export function renderFunnelEmail(id, vars, options = {}) {
  const template = FUNNEL_EMAILS.find((item) => item.id === id);
  if (!template) throw new Error(`Unknown email template: ${id}`);
  const values = {};
  const missing = [];
  for (const name of template.variables) {
    const raw = vars?.[name];
    const value = raw === null || raw === undefined ? '' : String(raw).trim();
    if (!value) missing.push(name); else values[name] = value;
  }
  if (missing.length) throw new Error(`Missing variable${missing.length > 1 ? 's' : ''} for ${id}: ${missing.join(', ')}`);
  for (const [name, value] of Object.entries(values)) {
    if (name.endsWith('Url') && !SAFE_URL_RE.test(value)) throw new Error(`Variable ${name} for ${id} must be an http(s) or mailto link`);
  }
  const fill = (source, transform) => source.replace(VAR_RE, (_, name) => transform(values[name]));
  const oneLine = (value) => value.replace(/[\r\n]+/g, ' ').trim();
  const subject = options.subjectVariant === 'B' && template.subjectB ? template.subjectB : template.subject;
  return { id, kind: template.kind, subject: fill(subject, oneLine), preheader: fill(template.preheader, oneLine),
    text: fill(template.bodyText, (value) => value), html: fill(template.bodyHtml, escapeHtml) };
}
