// What our words may say, in one place (docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md, 5.2.5). The publish gate
// (knowledge.mjs) runs these rules on library entries; check-funnel.mjs, check-funnel-growth.mjs and
// check-knowledge-drift.mjs run the same ones on pages and emails, so an edit in Operations cannot get round them.

// Public pages that carry the page rule, and the two agreed sentences about the application service.
// oxlint-disable-next-line no-unused-vars -- only the checks read it
const COPY_PAGES = ['index.html', 'about.html', 'services.html', 'contact.html', 'book.html', '404.html', 'fit-check.html', 'book-call.html'];
const COPY_PAGE_ALLOWED = ['The automated application service is being prepared for Ireland.', 'Automated applications are being piloted in Ireland.'];
// An employer's "automatic reply" (the Interview Guarantee on /refunds) is not about how we apply.
const COPY_AUTOMATED = [/\bautomat(?!ic repl)|\bbots?\b/i, 'Do not say applications are automated or sent by a bot'];
const COPY_MONEY_SIGN = [/[€£$]/, 'Take out the currency sign'];
const COPY_PHRASES = [/guarantee|we will find you|visa check/i, 'Take out the promise ("guarantee", "we will find you", "visa check")'];
const COPY_RULES = {
  page: [COPY_AUTOMATED],
  email: [[/!/, 'Take out the exclamation mark'], COPY_MONEY_SIGN, COPY_PHRASES],
  whatsapp: [COPY_AUTOMATED, COPY_MONEY_SIGN, COPY_PHRASES],
};

// Plain-English problems with a text on one surface: page, email or whatsapp. None when it is fine.
function copyProblems(text, surface) {
  const rules = COPY_RULES[surface];
  if (!rules) throw new Error('Unknown copy surface: ' + surface);
  let copy = String(text ?? '');
  if (surface === 'page') for (const allowed of COPY_PAGE_ALLOWED) copy = copy.replace(allowed, '');
  return rules.filter(([pattern]) => pattern.test(copy)).map(([, problem]) => problem);
}

// ---------- Live values typed by hand ----------
const COPY_DAYS = [['monday', 'mon'], ['tuesday', 'tue'], ['wednesday', 'wed'], ['thursday', 'thu'], ['friday', 'fri'], ['saturday', 'sat'], ['sunday', 'sun']];
const copyEscape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// '17:00' also reads as 17.00, 5pm and 5:00 p.m.
function copyClock(time) {
  const [hour, minute] = time.split(':');
  const twelve = Number(hour) % 12 || 12;
  const half = Number(hour) < 12 ? 'a' : 'p';
  return `(?<![\\d:.])(?:0?${Number(hour)}[:.]${minute}(?![\\d])|0?${twelve}${minute === '00' ? '(?:[:.]00)?' : '[:.]' + minute}\\s?${half}\\.?m\\b)`;
}

// Each run of two or more open days, Monday first: "Tuesday to Friday", "Tue-Fri".
function copyDayRuns(days) {
  const open = COPY_DAYS.map((_, index) => days.includes((index + 1) % 7));
  const runs = [];
  for (let first = 0; first < 7; first++) {
    if (!open[first]) continue;
    let last = first;
    while (last < 6 && open[last + 1]) last++;
    const name = (index) => `(?:${COPY_DAYS[index][0]}|${COPY_DAYS[index][1]})`;
    if (last > first) runs.push(`\\b${name(first)}\\s*(?:to|-|–|until|through)\\s*${name(last)}\\b`);
    first = last;
  }
  return runs;
}

// An Irish number is found by its national digits, so every way of writing the country code and the 0 matches.
function copyPhone(number) {
  const gap = '[\\s().-]*';
  const irish = /^\+353(\d+)$/.exec(number);
  const digits = (irish ? irish[1] : number.replace(/\D/g, '')).split('').join(gap);
  return `(?<!\\d)${irish ? `(?:(?:\\+|00)?353${gap})?0?${gap}` : '(?:00)?'}${digits}(?!\\d)`;
}

// The patterns that find a live value typed into a text: [{ names, pattern }], names being the placeholders to use instead.
// facts: { callMinutes, booking, support, whatsapp, email, retentionDays, replyTime }; booking and support are lists of
// { days, start, end }. A value that is not set is not looked for.
function copyOwned({ callMinutes, booking = [], support = [], whatsapp, email, retentionDays, replyTime } = {}) {
  const owned = [];
  const add = (names, source) => owned.push({ names, pattern: new RegExp(source, 'gi') });
  if (callMinutes) add(['call_minutes'], `\\b${callMinutes}[\\s-]*min(?:ute)?s?\\b`);
  for (const [name, rows] of [['booking_hours', booking], ['support_hours', support]]) {
    const sources = new Set(rows.flatMap(({ days, start, end }) => [copyClock(start), copyClock(end), ...copyDayRuns(days)]));
    for (const source of sources) add([name], source);
  }
  if (whatsapp) add(['whatsapp_number', 'whatsapp_link'], copyPhone(whatsapp));
  if (email) add(['company_email'], `(?<![\\w.+-])${copyEscape(email)}(?![\\w-]|\\.\\w)`);
  // "90-day search plan" is the free plan on the Services page, not how long data is kept.
  if (retentionDays) add(['retention_days'], `\\b${retentionDays}[\\s-]*days?\\b(?![\\s-]+(?:search\\s+)?plan\\b)`);
  if (replyTime) add(['reply_time'], `(?<![\\w-])${replyTime.trim().split(/\s+/).map(copyEscape).join('\\s+')}(?![\\w-])`);
  return owned;
}

// Every typed live value in a text: [{ text, index, names }], the same words once per place.
function copyOwnedFound(text, owned) {
  const found = new Map();
  for (const { names, pattern } of owned) {
    for (const hit of String(text ?? '').matchAll(pattern)) {
      const key = hit.index + ':' + hit[0];
      if (!found.has(key)) found.set(key, { text: hit[0], index: hit.index, names: [] });
      for (const name of names) if (!found.get(key).names.includes(name)) found.get(key).names.push(name);
    }
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}
