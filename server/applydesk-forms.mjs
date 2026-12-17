// Apply Desk forms, declines and results (audit items 45 and 56).
//   Form questions (45): the cloud browser lists the questions on an employer's form (dropdowns, radio buttons, check boxes, text
//   boxes), applydeskFormPlan answers each one from the customer's saved answers and the answer bank only, and the browser sets those
//   answers. A required question with no saved answer is never guessed: the session pauses and the role goes to Needs a person with
//   the questions named, which makes a task for the team. Consents (job engine v2, from the team's portal playbook): a required
//   consent box (privacy notice, terms, "the information is true") is ticked, because the form cannot be sent without it and a
//   person approves the final submit; an optional consent and every opt-in (newsletter, marketing, job alerts, talent community,
//   SMS) stays unticked. Answer memory (job engine v2): a question a team member answered for this customer before is answered
//   the same way, only when the question text is exactly the same, and for a dropdown only when the approved answer is one of the
//   form's real options. Every required question nothing covers is returned in `asks` and kept as waiting in applydesk_answers.
//   Multi-step forms: the browser presses Next or Continue only (never Submit) and answers the next page the same way.
//   Typed answers (56): what the browser put in each field is saved in applydesk_form_entries for the audit trail. Never a password,
//   a code or anything from a secret field (the browser never fills those, and applydeskFormEntries drops any that look like one).
//   Declines (56): the team's reason for declining a role is kept on the match (decline_reason) and goes to the cloud run, which ranks
//   similar roles lower (apply-desk fit.py declined_penalty).
//   Results (56): GET /api/staff/apply-queue/results -> { since, days, bySource, bySystem, declineReasons } since RESULTS_DAYS ago.

// Decline reasons the team picks from, with the words the staff page shows.
const APPLYDESK_DECLINE_REASONS = { level: 'Wrong level', field: 'Wrong kind of role', location: 'Wrong place', employer: 'Not this employer',
  pay: 'Pay too low', permission: 'Right-to-work wording', language: 'Needs another language', other: 'Other' };

// ---------- Form questions: rules ----------
// Order matters: a sponsorship question also says "to work", so it is read before the right-to-work rule.
const FORM_YES = /^\s*(?:yes|y|true|i am|i do|i have|i will)\b/i;
const FORM_NO = /^\s*(?:no|n|false|i am not|i do not|i don'?t|i have not|i will not)\b/i;
const FORM_DECLINE = /prefer not|decline to|do not wish|don'?t wish|not to (?:say|disclose|answer|self-identify)|rather not|choose not|not disclosed|i don'?t want to answer/i;
const FORM_CONSENT = /privacy|consent|i agree|agree to|terms|gdpr|data protection|acknowledge|i confirm|confirm that|i certify|i declare|accurate and complete|true and complete/i;
// Opt-ins are never ticked, required or not (a required "marketing" box is a person's call).
const FORM_OPTIN = /newsletter|marketing|promotion|job alerts?|talent (?:community|network|pool)|future (?:roles|jobs|opportunities|vacancies|openings)|keep (?:me|my (?:cv|details|data)) (?:informed|updated|on file|in mind)|\bsms\b|text messages?|whatsapp|subscribe|mailing list|events and news/i;
const FORM_DIVERSITY = /\bgender\b|\bsex\b|pronoun|ethnic|\brace\b|racial|disabilit|veteran|sexual orientation|transgender|religio|belief/i;
const FORM_RULES = [
  ['sponsorship', /sponsor/i, (b) => ({ yesNo: { needs: true, no: false }[b.sponsorship] })],
  ['right-to-work', /(?:authori[sz]ed|eligible|entitled|permitted|allowed|legally able|right) to (?:live and )?work|work authori[sz]ation|right to work|legally work/i,
    (b) => ({ yesNo: { yes: true, no: false }[b.authorised] })],
  ['relocate', /relocat/i, (b) => ({ yesNo: { yes: true, no: false }[b.relocate] })],
  ['driving-licence', /driv(?:ing|er'?s)?\s*licen[cs]e/i, (b) => ({ yesNo: { yes: true, no: false }[b.drivingLicence] })],
  ['notice-period', /notice period|when (?:can|could) you start|availability to start/i, (b) => ({ text: b.notice })],
  ['education-level', /highest (?:level of )?(?:education|qualification|degree)|education level|level of education/i, (b) => ({ text: b.education })],
  ['visa-type', /visa (?:type|status)|immigration status|residen(?:ce|cy) (?:status|permission)|which stamp|type of (?:work )?permit|current permit/i, (b) => ({ text: b.visa })],
  ['heard', /how did you (?:hear|find|learn|come across)|where did you (?:hear|see|find)|referral source|application source|source of (?:your|this) application/i, () => ({ heard: true })],
  ['diversity', FORM_DIVERSITY, (b) => ({ decline: b.diversity !== 'answer-own' })],
];
const formClean = (text) => String(text ?? '').replace(/\s+/g, ' ').replace(/\s*[*✱]\s*$/, '').replace(/\s*\(required\)\s*$/i, '').trim();

// The customer's saved answers in the words forms use (application_permissions.profile_json). Nothing is invented: an answer the
// customer did not give is left out, and a question that needs it stops the session.
function applydeskFormBank(profile = {}) {
  const pick = (map, key) => (map.get(profile[key]) ?? null);
  return { authorised: profile.authorised ?? null, sponsorship: profile.sponsorship ?? null, relocate: profile.relocate ?? null,
    drivingLicence: profile.drivingLicence ?? null, notice: pick(FORM_NOTICE_LABELS, 'noticePeriod'), education: pick(FORM_EDUCATION_LABELS, 'educationLevel'),
    visa: pick(FORM_VISA_LABELS, 'visaType'), diversity: profile.diversity ?? 'prefer-not' };
}

// The option that says the same as the answer: a yes/no option, a "prefer not to say" option, the label itself, or one that
// contains it (or that it contains). null when no option fits: the question then waits for a person.
function formOption(options, want) {
  const list = (options || []).map(formClean).filter(Boolean);
  if (want.yesNo === true) return list.find((o) => FORM_YES.test(o)) ?? null;
  if (want.yesNo === false) return list.find((o) => FORM_NO.test(o)) ?? null;
  if (want.decline) return list.find((o) => FORM_DECLINE.test(o)) ?? null;
  if (want.heard) return list.find((o) => /company(?:'s)? (?:website|careers?)|careers? (?:page|site|website)|employer(?:'s)? website|corporate website/i.test(o))
    ?? list.find((o) => /job board|job site|online (?:job|advert)|internet|website/i.test(o)) ?? null;
  if (typeof want.text === 'string' && want.text) {
    const t = want.text.toLowerCase();
    return list.find((o) => o.toLowerCase() === t) ?? list.find((o) => o.toLowerCase().includes(t) || (o.length >= 3 && t.includes(o.toLowerCase()))) ?? null;
  }
  return null;
}

// questions: [{ id, kind: select|radio|checkbox|checkboxes|text|combobox|file, label, required, options, answered }] from the page.
// Returns { answers: [{ id, kind, option? | check? | value?, field, key }], unknown: [label], asks: [{ question, kind, options }] }.
// Only saved answers, the team's approved answers (bank.memory: [{ question, answer }]) and the bank's rules are used; a required
// question none of them answers goes to `unknown` for a person, and to `asks` so the team can approve an answer for next time.
function applydeskFormPlan(questions, bank = {}) {
  const answers = [];
  const unknown = [];
  const asks = [];
  const memory = new Map((Array.isArray(bank.memory) ? bank.memory : []).filter((m) => m && typeof m.question === 'string' && typeof m.answer === 'string')
    .map((m) => [m.question, m.answer]));
  for (const q of Array.isArray(questions) ? questions : []) {
    if (!q || q.answered) continue;
    const label = formClean(q.label).slice(0, 200);
    const required = q.required === true;
    const ask = () => {
      if (!required) return;
      unknown.push(label || 'A question with no label');
      if (label && q.kind !== 'file') asks.push({ question: label, kind: q.kind, options: (q.options || []).map(formClean).filter(Boolean).slice(0, 50) });
    };
    if (q.kind === 'file' || q.kind === 'combobox') { ask(); continue; }
    if (q.kind === 'checkbox' && FORM_OPTIN.test(label)) continue; // an opt-in stays unticked
    if (q.kind === 'checkbox' && FORM_CONSENT.test(label)) {
      // A required consent is ticked (the form needs it; a person approves the final submit); an optional one stays empty.
      if (required) answers.push({ id: q.id, kind: 'checkbox', check: true, field: label, key: 'consent' });
      continue;
    }
    if (label && memory.has(label)) {
      // The team's approved answer to this exact question. A dropdown takes it only if the form offers it word for word.
      const saved = memory.get(label);
      if (q.kind === 'select' || q.kind === 'radio' || q.kind === 'checkboxes') {
        const option = (q.options || []).map(formClean).find((o) => o === formClean(saved));
        if (option == null) { ask(); continue; }
        answers.push({ id: q.id, kind: q.kind, option, field: label, key: 'memory' });
      } else if (q.kind === 'checkbox') {
        if (/^yes$/i.test(saved)) answers.push({ id: q.id, kind: 'checkbox', check: true, field: label, key: 'memory' });
        else if (required) ask();
      } else if (q.kind === 'text') answers.push({ id: q.id, kind: 'text', value: saved.slice(0, 500), field: label, key: 'memory' });
      else ask();
      continue;
    }
    const rule = FORM_RULES.find(([, words]) => words.test(label));
    const want = rule ? rule[2](bank) : null;
    if (!rule || !want || (want.yesNo === undefined && !want.decline && !want.heard && !want.text)) { ask(); continue; }
    const key = rule[0];
    if (q.kind === 'select' || q.kind === 'radio' || q.kind === 'checkboxes') {
      const option = formOption(q.options, want);
      if (option == null) { ask(); continue; }
      answers.push({ id: q.id, kind: q.kind, option, field: label, key });
    } else if (q.kind === 'checkbox') {
      // A single box states something ("I will need sponsorship"): tick it only when the saved answer is yes. A no leaves it empty,
      // which is only an answer when the box is optional.
      if (want.yesNo === true) answers.push({ id: q.id, kind: 'checkbox', check: true, field: label, key });
      else if (!(want.yesNo === false && !required)) ask();
    } else if (q.kind === 'text') {
      const value = want.yesNo === true ? 'Yes' : want.yesNo === false ? 'No' : want.heard ? 'Company website' : want.text || null;
      if (!value || want.decline) { ask(); continue; }
      answers.push({ id: q.id, kind: 'text', value, field: label, key });
    } else ask();
  }
  const seen = new Set();
  return { answers, unknown: [...new Set(unknown)].slice(0, 20), asks: asks.filter((a) => !seen.has(a.question) && seen.add(a.question)).slice(0, 20) };
}

// ---------- Form questions: page scripts (run inside the employer's page by applydesk-browser.mjs) ----------
// Lists the form's questions and marks each control with data-gh-q so the answer step finds the same one. Secret fields
// (password, code) are never listed. Text boxes the contact filler already filled count as answered.
const BROWSER_QUESTIONS = `(() => {${BROWSER_HELPERS}
  const scope = finalButton()?.scope || document.querySelector('form') || document;
  const labelOf = (el) => {
    const parts = [];
    if (el.id) for (const l of document.querySelectorAll('label[for="' + CSS.escape(el.id) + '"]')) parts.push(l.innerText);
    // A label that wraps the control: its own words only, not a dropdown's option texts.
    const wrap = el.closest('label');
    if (wrap) { const copy = wrap.cloneNode(true); for (const c of copy.querySelectorAll('select, input, textarea, option')) c.remove(); parts.push(copy.textContent); }
    const by = el.getAttribute('aria-labelledby'); if (by) for (const id of by.split(/\\s+/)) parts.push(document.getElementById(id)?.innerText);
    parts.push(el.getAttribute('aria-label'));
    if (!parts.filter(Boolean).length && el.type !== 'radio' && el.type !== 'checkbox') parts.push(el.placeholder, el.name);
    return parts.filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
  };
  // A group's question: its legend, its radiogroup label, else the text around the options that is not an option.
  const groupLabel = (inputs, optionText) => {
    const fs = inputs[0].closest('fieldset');
    const legend = fs && fs.querySelector('legend');
    if (legend && legend.innerText.trim()) return legend.innerText;
    const rg = inputs[0].closest('[role=radiogroup], [role=group]');
    if (rg) { const by = rg.getAttribute('aria-labelledby'); const t = (by && document.getElementById(by)?.innerText) || rg.getAttribute('aria-label'); if (t) return t; }
    let box = inputs[0].parentElement;
    while (box && !inputs.every((i) => box.contains(i))) box = box.parentElement;
    for (let i = 0; box && i < 4; i++, box = box.parentElement) {
      let t = ' ' + (box.innerText || '') + ' ';
      for (const o of optionText) if (o) t = t.split(o).join(' ');
      t = t.replace(/\\s+/g, ' ').trim();
      if (t.length >= 3) return t.slice(0, 300);
    }
    return '';
  };
  const needed = (el, label) => el.required || el.getAttribute('aria-required') === 'true' || /\\*|✱|\\(required\\)/i.test(label);
  const out = [];
  let n = 0;
  const mark = (el) => { const id = 'q' + (n++); el.setAttribute('data-gh-q', id); return id; };
  for (const el of scope.querySelectorAll('select')) {
    if (el.disabled || !shown(el)) continue;
    const label = labelOf(el);
    const options = [...el.options].filter((o) => !o.disabled && String(o.value).trim() !== '').map((o) => o.text.trim());
    const answered = el.selectedIndex >= 0 && String(el.value).trim() !== '' && !el.options[el.selectedIndex].disabled;
    out.push({ id: mark(el), kind: 'select', label, required: needed(el, label), options, answered });
  }
  const groups = new Map();
  for (const el of scope.querySelectorAll('input[type=radio], input[type=checkbox]')) {
    if (el.disabled) continue; // a choice box never holds a password or a code
    const box = el.closest('label') || el.parentElement;
    if (!shown(el) && !(box && shown(box))) continue;
    const key = el.type + ':' + (el.name || ('#' + (el.id || Math.random())));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(el);
  }
  for (const [key, inputs] of groups) {
    const optionText = inputs.map((i) => labelOf(i) || i.value || '');
    const radio = key.startsWith('radio:');
    if (!radio && inputs.length === 1) {
      const label = optionText[0];
      out.push({ id: mark(inputs[0]), kind: 'checkbox', label, required: needed(inputs[0], label), options: [], answered: inputs[0].checked });
      continue;
    }
    const label = groupLabel(inputs, optionText);
    const id = 'q' + (n++);
    inputs.forEach((el, i) => { el.setAttribute('data-gh-q', id); el.setAttribute('data-gh-o', optionText[i]); });
    out.push({ id, kind: radio ? 'radio' : 'checkboxes', label, required: inputs.some((el) => needed(el, label)), options: optionText, answered: inputs.some((el) => el.checked) });
  }
  for (const el of scope.querySelectorAll('input, textarea')) {
    const type = (el.type || 'text').toLowerCase();
    if (['hidden', 'submit', 'button', 'radio', 'checkbox', 'password', 'image', 'reset'].includes(type) || el.disabled || el.readOnly || secret(el)) continue;
    if (type === 'file') { if (!el.disabled) { const label = labelOf(el); out.push({ id: mark(el), kind: 'file', label, required: needed(el, label), options: [], answered: Boolean(el.files && el.files.length) }); } continue; }
    if (!shown(el) || /search|newsletter|subscribe|coupon|promo/.test(describe(el))) continue;
    const label = labelOf(el);
    const combo = el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list';
    out.push({ id: mark(el), kind: combo ? 'combobox' : 'text', label, required: needed(el, label), options: [], answered: String(el.value || '').trim() !== '' });
  }
  return { questions: out.slice(0, 120) };
})()`;

// Sets the planned answers. A select gets the option with that text, a radio button or a check box is clicked (so the page's own
// script sees it), a text box gets the value. Returns the number set.
const BROWSER_ANSWER = (answers) => `(() => {
  const answers = ${JSON.stringify(answers)};
  const fire = (el, names) => { for (const name of names) el.dispatchEvent(new Event(name, { bubbles: true })); };
  let set = 0;
  for (const a of answers) {
    const els = [...document.querySelectorAll('[data-gh-q="' + CSS.escape(a.id) + '"]')];
    if (!els.length) continue;
    if (a.kind === 'select') {
      const el = els[0];
      const option = [...el.options].find((o) => o.text.replace(/\\s+/g, ' ').trim() === a.option);
      if (!option) continue;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value);
      fire(el, ['input', 'change', 'focusout']);
      set++;
    } else if (a.kind === 'radio' || a.kind === 'checkboxes') {
      const el = els.find((e) => (e.getAttribute('data-gh-o') || '').replace(/\\s+/g, ' ').trim().replace(/\\s*[*✱]\\s*$/, '') === a.option);
      if (!el || el.checked) { if (el) set++; continue; }
      el.click();
      if (!el.checked) { el.checked = true; fire(el, ['input', 'change']); }
      set++;
    } else if (a.kind === 'checkbox' && a.check) {
      const el = els[0];
      if (!el.checked) { el.click(); if (!el.checked) { el.checked = true; fire(el, ['input', 'change']); } }
      set++;
    } else if (a.kind === 'text' && typeof a.value === 'string') {
      const el = els[0];
      if (String(el.value || '').trim()) continue;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a.value);
      fire(el, ['input', 'change', 'focusout']);
      set++;
    }
  }
  return set;
})()`;

// A multi-step form's Next button: pressed only when the page has no final submit, and only a button with one of these exact labels.
// Never Submit, Apply or Send. Returns true when pressed.
const BROWSER_NEXT = `(() => {${BROWSER_HELPERS}
  if (finalButton()) return false;
  // Never on a sign-in or code page: Continue there would send the customer's email to a sign-in form.
  if ([...document.querySelectorAll('input')].some((el) => shown(el) && (el.type === 'password' || el.getAttribute('autocomplete') === 'one-time-code'))) return false;
  const NEXT = /^(next|next step|continue|save and continue|save & continue|proceed|next page)$/i;
  for (const b of document.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')) {
    if (!shown(b) || b.disabled || b.getAttribute('aria-disabled') === 'true' || !NEXT.test(buttonText(b))) continue;
    const scope = b.closest('form') || document;
    if (![...scope.querySelectorAll('input, select, textarea')].some(fillable)) continue;
    b.click();
    return true;
  }
  return false;
})()`;

// What the page is: its address and the names of its visible fields. The same mark after Next means the page did not move on (a
// field error, a button that does nothing): the browser stops pressing.
const BROWSER_PAGE_MARK = `(() => {${BROWSER_HELPERS}
  return location.href + '|' + [...document.querySelectorAll('input, select, textarea')].filter((el) => shown(el) && el.type !== 'hidden')
    .map((el) => el.tagName + ':' + (el.name || el.id || el.type)).join(',');
})()`;

// ---------- Typed answers (audit trail) ----------
const FORM_ENTRY_KINDS = ['text', 'select', 'radio', 'checkbox', 'checkboxes', 'file', 'cover-letter'];
const FORM_SECRET_WORDS = /password|passcode|one.?time|\botp\b|verification|\bcode\b|\bpin\b|2fa|mfa|token|captcha|security answer/i;
// The entries worth keeping: known kinds, a label, a value, nothing that looks like a secret. Values are cut to 500 characters.
function applydeskFormEntries(typed) {
  if (!Array.isArray(typed)) return [];
  return typed.filter((t) => t && FORM_ENTRY_KINDS.includes(t.kind) && typeof t.value === 'string' && t.value.trim())
    .filter((t) => !FORM_SECRET_WORDS.test(String(t.field || '')) && !FORM_SECRET_WORDS.test(String(t.key || '')) && !/^\d{4,8}$/.test(t.value.trim()))
    .slice(0, 200).map((t) => ({ field: formClean(t.field).slice(0, 200) || 'A field with no label', kind: t.kind,
      key: typeof t.key === 'string' && t.key ? t.key.slice(0, 40) : null, value: t.value.length > 500 ? t.value.slice(0, 499) + '…' : t.value,
      step: Number.isInteger(t.step) && t.step >= 0 && t.step < 20 ? t.step : 0 }));
}

async function applydeskFormSave(db, row, typed, at = now()) {
  const entries = applydeskFormEntries(typed);
  if (!entries.length) return 0;
  await batch(db, entries.map((e) => stmt(db, `INSERT INTO applydesk_form_entries (id, session_id, match_id, candidate_id, step, field, kind, answer_key, value, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, crypto.randomUUID(), row.id, row.match_id, row.candidate_id, e.step, e.field, e.kind, e.key, e.value, at)));
  return entries.length;
}

// ---------- Results by source and job-site system ----------
// The job-site system behind a job link, from its address.
const APPLYDESK_SYSTEMS = [['Greenhouse', /(?:^|\.)greenhouse\.io$/], ['Lever', /(?:^|\.)lever\.co$/], ['Ashby', /(?:^|\.)ashbyhq\.com$/],
  ['Workday', /(?:^|\.)(?:myworkdayjobs\.com|myworkdaysite\.com|workday\.com)$/], ['Workable', /(?:^|\.)workable\.com$/], ['Personio', /(?:^|\.)personio\.(?:de|com)$/],
  ['SmartRecruiters', /(?:^|\.)smartrecruiters\.com$/], ['Teamtailor', /(?:^|\.)teamtailor\.com$/], ['iCIMS', /(?:^|\.)icims\.com$/], ['Taleo', /(?:^|\.)taleo\.net$/],
  ['SuccessFactors', /(?:^|\.)successfactors\.(?:com|eu)$/], ['LinkedIn', /(?:^|\.)linkedin\.com$/], ['Indeed', /(?:^|\.)indeed\.(?:com|ie)$/]];
function applydeskSystemOf(url) {
  const host = applydeskHostOf(url);
  if (!host) return 'Unknown';
  return APPLYDESK_SYSTEMS.find(([, re]) => re.test(host))?.[0] || 'Employer site';
}
const APPLYDESK_SOURCE_NAMES = ['Greenhouse', 'Ashby', 'Lever', 'Workday', 'Workable', 'Personio', 'LinkedIn', 'Indeed', 'Firecrawl', 'Career page', 'GradHarbour'];
// The source an agent sends with a match: one of the known names (any case), else "Other". Missing: null.
function applydeskSourceName(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40) fail(422, 'Send source as up to 40 characters.');
  return APPLYDESK_SOURCE_NAMES.find((name) => name.toLowerCase() === value.trim().toLowerCase()) || 'Other';
}

const RESULTS_DAYS = 90;
async function applydeskResults(env, user) {
  const db = env.DB;
  const since = new Date(Date.now() - RESULTS_DAYS * 86400000).toISOString();
  const rows = await all(stmt(db, `SELECT m.url, m.source, m.decision, m.decline_reason AS declineReason, a.status AS status
    FROM matches m LEFT JOIN applications a ON a.match_id = m.id WHERE m.created_at >= ? ORDER BY m.created_at DESC LIMIT 20000`, since));
  const tally = (keyOf) => {
    const groups = new Map();
    for (const row of rows) {
      const name = keyOf(row);
      const g = groups.get(name) || { name, found: 0, approved: 0, declined: 0, applied: 0, interviews: 0, offers: 0, rejected: 0 };
      g.found++;
      if (row.decision === 'approved') g.approved++;
      if (row.decision === 'declined') g.declined++;
      if (row.status) g.applied++;
      if (row.status === 'interview') g.interviews++;
      if (row.status === 'offer') g.offers++;
      if (row.status === 'rejected') g.rejected++;
      groups.set(name, g);
    }
    return [...groups.values()].sort((a, b) => b.found - a.found || a.name.localeCompare(b.name));
  };
  const reasons = new Map();
  for (const row of rows) if (row.decision === 'declined') { const r = row.declineReason || 'not-recorded'; reasons.set(r, (reasons.get(r) || 0) + 1); }
  return json({ since: since.slice(0, 10), days: RESULTS_DAYS,
    bySource: tally((row) => row.source || 'Not recorded'), bySystem: tally((row) => applydeskSystemOf(row.url)),
    declineReasons: [...reasons].map(([reason, count]) => ({ reason, label: APPLYDESK_DECLINE_REASONS[reason] || 'Not recorded', count })).sort((a, b) => b.count - a.count) });
}
