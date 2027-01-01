// Labelled form answers for Operations. Fit checks, CV checks and bookings keep their answers in their own tables
// (funnel_leads, intro_calls); contact forms keep them in the message text. These helpers turn one record into
// [label, value] pairs and leave out answers that were not given, so each message reads as one clean card.

const FORM_SESSION_TITLE = 'Career session request';
// Application answers (Task 16): the customer's labels, shown to the team the same way. Visa, notice and education stand in
// applydesk-forms.mjs, because the forms of employers use the same words.
const FORM_LEVEL_LABELS = new Map([['entry', 'Entry or graduate'], ['mid', 'Mid-level'], ['senior', 'Senior'], ['lead', 'Lead or manager']]);
const FORM_SERVICE_MODES = new Map([['active', 'On'], ['paused', 'Paused'], ['withdrawn', 'Stopped']]);

// The fit check a booking shows: the one it was booked from, else the person's newest. A CV check is not a fit check.
// Use it inside a query where c is the intro_calls row.
const FORM_BOOKING_FIT_CHECK = `(SELECT x.id FROM funnel_leads x WHERE x.email = c.email AND x.source = 'fit-check'
  ORDER BY x.id = c.lead_id DESC, x.created_at DESC LIMIT 1)`;

const formPairs = (pairs) => pairs.filter((pair) => pair && pair[1] != null && pair[1] !== '').map(([label, value]) => [label, String(value)]);

// 2027-03-01 becomes 1 Mar 2027. Anything else is shown as it was saved.
function formDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return value || '';
  return new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
}

// The note at the end of a booking message ("Note: ..."). It can run over several lines.
function bookingNote(message) {
  const text = String(message || '');
  const start = text.search(/\n(?:Fit check lead: [^\n]*|No fit check on file|Customer: [^\n]*)\nNote: /);
  return start < 0 ? '' : text.slice(text.indexOf('\nNote: ', start + 1) + 7);
}

// The fix list a CV check asked us to email: one "- " line each, after the request line.
function cvFixes(message) {
  const text = String(message || '');
  const marker = 'Please email the score and this fix list:';
  const at = text.indexOf(marker);
  return at < 0 ? [] : text.slice(at + marker.length).split('\n- ').map((fix) => fix.trim()).filter(Boolean);
}

// Contact and session request messages are blocks split by a blank line: the form, then Name, Preferred time and
// Topic when given, then the visitor's own words. Only those exact blocks are read, so typed text stays the message.
function contactParts(message, name) {
  let rest = String(message || '');
  const take = (block) => {
    if (!rest.startsWith(block + '\n\n')) return false;
    rest = rest.slice(block.length + 2);
    return true;
  };
  const session = take(FORM_SESSION_TITLE);
  const enquiry = session ? '' : [...CONTACT_SERVICES.values()].find(take) || '';
  if (name) take('Name: ' + name);
  let time = '';
  const timeBlock = session ? /^Preferred time: ([^]*?)\n\n/.exec(rest) : null;
  if (timeBlock) {
    time = timeBlock[1];
    rest = rest.slice(timeBlock[0].length);
  }
  const topic = session ? [...CONTACT_SERVICES.values()].find((label) => take('Topic: ' + label)) || '' : '';
  return { session, enquiry, time, topic, text: rest };
}

// One website message as { type, title, fields, list, text } for the Messages view.
function enquiryDetails(row) {
  const lead = row.leadJson ? JSON.parse(row.leadJson) : null;
  const call = row.callJson ? JSON.parse(row.callJson) : null;
  const contact = [['Name', row.name], ['Email', row.email]];
  if (call) {
    const session = call.kind === 'session';
    return { type: session ? 'session' : 'intro-call', title: session ? '1-on-1 session' : 'Intro call', fields: formPairs([
      ['When', introCallLabel(call.startsAt)], ['Length', call.minutes + ' minutes'], ['Status', INTRO_CALL_STATES.get(call.status) || call.status],
      ...contact, ['Phone', call.phone], ['Google Meet', call.meetUrl],
      !session && ['Fit check', call.leadScore == null ? 'None on file' : 'Score ' + call.leadScore + ' of 100' + (call.leadRole ? ' · ' + call.leadRole : '')],
      ['Note', bookingNote(row.message)],
    ]) };
  }
  // No country for a CV check: that form does not ask for one (QA 23 Dec 2026, I10).
  if (lead?.source === 'cv-check') {
    return { type: 'cv-check', title: 'CV check', list: cvFixes(row.message), fields: formPairs([
      ['CV score', lead.cvScore + ' of 100'], ...contact, ['Marketing emails', lead.marketingOptIn ? 'Yes' : 'No'],
    ]) };
  }
  if (lead) {
    return { type: 'fit-check', title: 'Fit check', fields: formPairs([
      ['Score', lead.score + ' of 100'], ...contact, ['Phone', lead.phone], ['Country', funnelCountryName(lead.country, lead.visaType)],
      ['Permission (self-declared)', lead.visaType], ['Permission ends', formDate(lead.permissionEnd) || 'Not given'],
      ['Graduation', formDate(lead.graduationDate) || 'Not given'], ['Target role', lead.targetRole],
      ['Biggest blocker', FUNNEL_BLOCKERS.get(lead.blocker) || lead.blocker], ['Suggested service', FUNNEL_SERVICES.get(lead.service) || lead.service],
      ['Marketing emails', lead.marketingOptIn ? 'Yes' : 'No'], ['Campaign', [lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean).join(' / ')],
    ]) };
  }
  const parts = contactParts(row.message, row.name);
  return { type: parts.session ? 'session-request' : 'message', title: parts.session ? 'Session request' : 'Message', text: parts.text,
    fields: formPairs([['Enquiry', parts.enquiry], ...contact, ['Preferred time', parts.time], ['Topic', parts.topic]]) };
}

// The application service answers a customer saved, in the order of the dashboard form. Empty answers are left out.
function serviceAnswers(profile) {
  const p = profile || {};
  // Pay is in the money of the country it is for.
  const money = (amount, land) => (Number.isSafeInteger(amount) ? new Intl.NumberFormat('en-IE', { style: 'currency', currency: landMoney(land || 'IE') || 'EUR', maximumFractionDigits: 0 }).format(amount) : '');
  const wide = landSaid(p), yes = { yes: 'may work there', no: 'may not work there yet' }, needs = { needs: 'needs sponsorship', no: 'no sponsorship needed' };
  // A further country in one line: "Berlin; EU, EEA or UK citizen; may work there; no sponsorship needed; expects €55,000".
  const land = (row) => [row.locations || 'any place there', [FORM_VISA_LABELS.get(row.visaType), row.visaType === 'other' ? row.workRight : '', formDate(row.visaExpiry) && 'valid until ' + formDate(row.visaExpiry)].filter(Boolean).join(', '),
    yes[row.authorised], needs[row.sponsorship], money(row.expectedPay, row.country) && 'expects ' + money(row.expectedPay, row.country), money(row.minimumPay, row.country) && 'at least ' + money(row.minimumPay, row.country)].filter(Boolean).join('; ');
  return formPairs([
    ['Full name', p.name], ['Experience summary', p.experience], ['Verified skills', p.skills],
    ['Verified experience, education and achievements', p.facts], ['LinkedIn', p.linkedin],
    ['Target roles', p.roles], ['Preferred locations', p.locations], ['Industries', p.industries], ['Acceptable commute', p.commute],
    ['Work arrangements', p.workModes], ['Experience level', FORM_LEVEL_LABELS.get(p.seniority) || p.seniority], ['Employment types', p.employmentTypes],
    ['Programme types', p.programmeTypes], ['Availability to share', p.availability],
    ['Share availability with recruiters', typeof p.availabilityReplies === 'boolean' ? (p.availabilityReplies ? 'Yes' : 'No') : ''],
    ['Daily application limit', p.dailyLimit], ['Authorised to work where you are applying', { yes: 'Yes', no: 'No' }[p.authorised]],
    ['Work authorisation details', p.workRight], ['Sponsorship', { needs: 'Needs sponsorship', no: 'Does not need sponsorship' }[p.sponsorship]],
    ['Minimum annual salary', money(p.minimumPay, p.country)], ['Excluded employers', p.exclusions], ['Reusable application answers', p.answers],
    ['Phone', p.phone], ['City or county', p.city], ['Country they live in', landName(p.lives)], ['Looks for work in', wide ? landName(p.country || 'IE') : ''],
    ...(Array.isArray(p.more) ? p.more : []).map((row) => ['Also in ' + landName(row.country), land(row)]), ['Visa or residence status', FORM_VISA_LABELS.get(p.visaType)], ['Permission valid until', formDate(p.visaExpiry)],
    ['Notice period', FORM_NOTICE_LABELS.get(p.noticePeriod)], ['Earliest start date', formDate(p.startDate)],
    [detailsLabel('Expected salary (EUR per year)', p.country), money(p.expectedPay, p.country)],
    ['Current job title', p.currentTitle], ['Current employer', p.currentEmployer], ['Highest education', FORM_EDUCATION_LABELS.get(p.educationLevel)],
    ['Subject', p.educationSubject], ['College or university', p.educationSchool], ['Year finished', p.educationYear],
    ['Languages and level', Array.isArray(p.languages) ? p.languages.map((entry) => entry.language + ' (' + entry.level + ')').join(', ') : ''],
    ['Willing to relocate', { yes: 'Yes', no: 'No' }[p.relocate]], ['Full driving licence', { yes: 'Yes', no: 'No' }[p.drivingLicence]], ['Portfolio or website', p.portfolio],
    ['Diversity questions', p.diversity === 'answer-own' ? 'Answer on their own: the team asks each time' : ''],
  ]);
}
