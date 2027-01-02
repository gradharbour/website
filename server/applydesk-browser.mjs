// ApplyJet cloud browser provider on Cloudflare Browser Run (the BROWSER binding in wrangler.jsonc). It is the object
// applydesk-cloud.mjs calls env.APPLYDESK_BROWSER: open, look, fill, liveView, submit, close (docs/APPLYDESK-CLOUD.md).
// It speaks the Chrome DevTools Protocol over the binding's WebSocket, the same endpoints @cloudflare/puppeteer 2.x uses
// (POST /v1/devtools/browser?keep_alive= to start a browser, GET /v1/devtools/browser/<id> with Upgrade: websocket to drive
// it), so the site needs no npm package. Each ApplyJet session is its own remote browser: nothing is shared between roles.
// What it never does: type a password, solve or skip a CAPTCHA, or press Submit on its own. submit() runs only from
// applydeskCloudApprove, after a named person approved the filled page. code() types a code that was emailed to the customer: only
// applydeskCloudCode (applydesk-cloud.mjs) calls it, once for a session, and only when an owner turned that on.
// Limits (Browser Run, checked 15 Dec 2026): a browser closes after keep_alive with no connection, at most 20 minutes; the
// Workers Free plan gives 10 browser minutes a day and 3 at once. The 2-hour hold for a person in applydesk-cloud.mjs is
// therefore capped by the provider: an unused live view closes after 20 minutes and the team starts the role again.
const BROWSER_HOST = 'https://fake.host';
const BROWSER_KEEP_ALIVE_MS = 20 * 60000;
const BROWSER_LIVE_VIEW_MS = 30 * 60000;
const BROWSER_STEP_MS = 20000;
const BROWSER_TEXT_MAX = 20000;
const BROWSER_STEPS = 6; // pages of a multi-step form the browser follows with Next before it stops for a person
const BROWSER_CV_MAX = 700 * 1024; // one CDP message must stay under the 1 MB WebSocket limit once base64-encoded
// Job-board and applicant-tracking hosts whose form is often embedded in an employer's careers page: open the form itself.
const BROWSER_FORM_FRAMES = /(?:^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|teamtailor\.com|personio\.(?:de|com)|bamboohr\.com|recruitee\.com|jobvite\.com|breezy\.hr|pinpointhq\.com)$/i;

// A minimal CDP client over a WebSocket-like object (addEventListener + send). Flat sessions: page commands carry sessionId.
function cdpClient(socket) {
  let next = 0;
  const waiting = new Map();
  const onMessage = (event) => {
    const raw = typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data);
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    const entry = message.id !== undefined && waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error('Browser command failed: ' + (message.error.message || 'error')));
    else entry.resolve(message.result || {});
  };
  const onClose = () => { for (const [, entry] of waiting) { clearTimeout(entry.timer); entry.reject(new Error('The browser connection closed.')); } waiting.clear(); };
  socket.addEventListener('message', onMessage);
  socket.addEventListener('close', onClose);
  return {
    send(method, params = {}, sessionId, timeoutMs = BROWSER_STEP_MS) {
      const id = ++next;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error('The browser did not answer: ' + method)); }, timeoutMs);
        waiting.set(id, { resolve, reject, timer });
        try { socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); }
        catch (error) { clearTimeout(timer); waiting.delete(id); reject(error); }
      });
    },
    // Resolves once the socket has closed (or after 2 seconds), so the next step's connection is not refused as a second client.
    close() {
      return new Promise((resolve) => {
        const done = setTimeout(resolve, 2000);
        socket.addEventListener('close', () => { clearTimeout(done); resolve(); }, { once: true });
        try { socket.close(); } catch { clearTimeout(done); resolve(); }
      });
    },
  };
}

const browserWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs a page script and returns its value. The script is an expression; errors come back as a thrown Error without page text.
async function browserEval(cdp, sessionId, expression, timeoutMs = BROWSER_STEP_MS) {
  const answer = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId, timeoutMs);
  if (answer.exceptionDetails) throw new Error('The page script failed.');
  return answer.result?.value;
}

// Waits until nothing on the page has changed for `still` ms and nothing says it is uploading, at most `most` ms. A fixed wait is too
// long on a quick page and too short on a slow one, and every minute of the remote browser counts.
const BROWSER_QUIET = (still, most) => `new Promise((done) => {
  const start = Date.now(); let last = start;
  const seen = new MutationObserver(() => { last = Date.now(); });
  seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const timer = setInterval(() => {
    const over = Date.now() - start >= ${most};
    if (!over && (Date.now() - last < ${still} || /\\buploading\\b/i.test(document.body ? document.body.innerText : ''))) return;
    clearInterval(timer); seen.disconnect(); done(true);
  }, 50);
})`;
async function browserQuiet(cdp, sessionId, most = 1500, still = 300) {
  try { await browserEval(cdp, sessionId, BROWSER_QUIET(still, most), most + 5000); } catch { await browserWait(still); /* the page went on to the next one */ }
}

// A window of the page itself ("Thanks for sharing your information!") holds the whole page up until somebody presses OK. For this long its words are only kept. After that it is
// a person's again: who presses Submit has to see what the page says. A question with two answers (confirm) is never answered here.
const BROWSER_HUSH = (ms) => `(() => {
  const SAYS = Symbol.for('gh-says'), UNTIL = Symbol.for('gh-hush'), own = window.alert;
  window[SAYS] ||= []; window[UNTIL] = Date.now() + ${ms};
  if (own[SAYS]) return;
  const one = (text) => { if (Date.now() < window[UNTIL]) window[SAYS].push(String(text ?? '').replace(/\\s+/g, ' ').trim().slice(0, 300)); else own.call(window, text); };
  one[SAYS] = true; window.alert = one;
})()`;
const BROWSER_SAID = `(window[Symbol.for('gh-says')] || []).filter((one, i, all) => one && all.indexOf(one) === i)`;
// Something on the page turns or fills up: it still reads the file that it has just got.
const BROWSER_BUSY = `[...document.querySelectorAll('[aria-busy=true], [role=progressbar], [aria-label=loading i], [class*=loader i], [class*=loading i], [class*=spinner i]')].some((el) => {
  const named = [...el.classList].some((name) => /(?:^|[-_])(?:loader|loading|spinner)$/i.test(name)), r = el.getBoundingClientRect(), s = getComputedStyle(el);
  return (named || el.matches('[aria-busy=true], [role=progressbar], [aria-label=loading i]')) && r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0';
})`;
// At most this long. A page where something turns for ever is looked at as it is. Returns whether it still does.
async function browserRead(cdp, sessionId, most = 20000) {
  for (const until = Date.now() + most; Date.now() < until; await browserWait(300)) {
    try { if (!await browserEval(cdp, sessionId, BROWSER_BUSY, 5000)) return false; } catch { /* the page went on to the next one */ }
  }
  return true;
}

// Waits until the page has loaded (or the time is up: a slow page is looked at as it is).
async function browserSettle(cdp, sessionId, ms = 15000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if (await browserEval(cdp, sessionId, 'document.readyState', 5000) === 'complete') break; } catch { /* navigating */ }
    await browserWait(200);
  }
  await browserQuiet(cdp, sessionId, 1500); // forms built by script after load
}

// The page target of a session: the tab open() used, else the first tab (a new remote browser has one about:blank tab),
// attached with a flat session id.
async function browserPage(cdp, targetId = null) {
  const { targetInfos = [] } = await cdp.send('Target.getTargets');
  if (targetId && !targetInfos.some((info) => info.targetId === targetId)) throw new Error('The application tab has closed.');
  let target = targetId ? { targetId } : targetInfos.find((info) => info.type === 'page');
  if (!target) target = { targetId: (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId };
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  return { targetId: target.targetId, sessionId };
}

// What on the page needs a person, from the flags the browser reports and the visible text. Order matters: a CAPTCHA first, then a code,
// a new account (its form has a password box too), then a sign-in. A wrong guess only pauses a session, which is the safe side.
const BROWSER_CHECKS = [
  ['captcha', 'captcha', /captcha|verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|not a robot|unusual traffic|complete (?:the|this) security check|security check to (?:access|continue|proceed)|performing security verification|verif(?:y|ies|ying) (?:that )?you are not a (?:ro)?bot/i],
  ['code', 'code-field', /verification code|security code|one[- ]time (?:code|passcode|password)|enter the (?:6-digit )?code|passcode we sent/i],
  ['account', null, /create (?:an |your )?account|register (?:an account )?to apply|sign up to apply/i],
  // A sign-in wall, not a "Log in" link in the page header (audit item 50): a password box, or words that ask for a sign-in first.
  ['sign-in', 'password-field', /\b(?:sign|log)[- ]?(?:in|on) (?:to (?:apply|continue|proceed|view|access|your account|start)|first|before|required|is required)\b|\bplease (?:sign|log)[- ]?(?:in|on)\b|\byou (?:must|need to|have to|will need to) (?:be )?(?:sign(?:ed)?|log(?:ged)?)[- ]?(?:in|on)\b|\b(?:sign|log)[- ]?in (?:required|needed)\b/i],
];
// The words that Google and hCaptcha want on a page that hides their badge. They ask nobody anything.
const BROWSER_PROTECTED = /[^.\n]*\bprotected by (?:google )?\w*captcha\b[^\n]*/gi;
// A bar that names the steps of the form (Workday: "current step 2 of 6 My Information"). What it says of the other steps is not about this page:
// "Create Account/Sign In" stands in it from the first page to the last.
const BROWSER_STEP_NOW = /\bcurrent step \d+ of \d+\b/i;
const BROWSER_STEP_OTHER = /(?<!\bcurrent )\bstep \d+ of \d+\b\s*(?:(?!\b(?:current |completed )?step \d+ of \d+\b)[^\n])*/gi;
// last: at the end of a form, where its own human check is a person's too. Before that it does not stand in the way: the form is filled in first.
function applydeskCloudCheck(page, last = false) {
  const flags = Array.isArray(page?.flags) ? page.flags : [];
  // Where the form itself is, the words of the page say nothing: an advert asks for a "security check", its footer offers to "create an account".
  const said = page?.form === true || typeof page?.text !== 'string' ? '' : page.text.replace(BROWSER_PROTECTED, ' ');
  const text = BROWSER_STEP_NOW.test(said) ? said.replace(BROWSER_STEP_OTHER, ' ') : said;
  for (const [reason, flag, words] of BROWSER_CHECKS) if ((flag && flags.includes(flag)) || words.test(text)) return reason;
  return last && page?.human === true ? 'captcha' : null;
}

// Page-side helpers shared by every script, so look, fill and submit agree on what is visible, what is a code box and which
// button is the final submit. A final submit is a button with one of these exact labels inside a form (or the page, when
// the employer's page has no <form>) that holds at least two visible fillable fields. A bare "Apply" or "Apply now" never
// counts: on most careers pages that button only opens the form.
// Words with "code" or "security" in them that ask for no secret.
const BROWSER_ORDINARY = /post(?:al)?[ _-]?code|zip[ _-]?code|country[ _-]?(?:calling |phone |dial(?:l?ing)? )?code|area[ _-]?code|dial(?:l?ing)?[ _-]?code|calling[ _-]?code|phone[ _-]?code|promo[ _-]?code|discount[ _-]?code|referral[ _-]?code|source[ _-]?code|code of conduct|security clearance|cyber[ _-]?security|information security/gi;
const BROWSER_SECRET = /password|passcode|one.?time|\botp\b|verification|\bcode\b|\bpin\b|2fa|mfa|token|security|confirmation (?:code|number)|captcha/i;
const BROWSER_HELPERS = `
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  // The words of a part of the page as a person sees them: nothing that is hidden, and not the words of the boxes, lists and buttons in it.
  // before: only what stands in front of that box.
  const wordsIn = (part, before = null) => {
    const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT), range = document.createRange();
    let said = '', last = null;
    for (let text; (text = walk.nextNode());) {
      if (before && !(text.compareDocumentPosition(before) & 4)) break;
      const host = text.parentElement, inside = host.closest('select, textarea, button, svg, style, script');
      if (inside && inside !== part && part.contains(inside)) continue;
      range.selectNodeContents(text);
      if (!range.getClientRects().length || getComputedStyle(host).visibility === 'hidden') continue;
      const block = blockOf(host);
      said += (last && last !== block ? ' ' : '') + text.data;
      last = block;
    }
    return said.replace(/\\s+/g, ' ').trim();
  };
  const blockOf = (el) => { while (el.parentElement && /^(inline|contents)$/.test(getComputedStyle(el).display)) el = el.parentElement; return el; };
  // Whether an answer is needed, by the words, by a class that says so, or by a star that the style sheet draws.
  const starred = (words, parts) => /\\*|✱|\\(required\\)/i.test(words) || parts.some((one) => {
    const name = String(one.getAttribute('class') || '');
    return (/(^|[\\s_-])(is)?required([\\s_-]|$)/i.test(name) && !/optional|(not|non)[\\s_-]?required/i.test(name)) || ['::before', '::after'].some((side) => /[*✱]/.test(getComputedStyle(one, side).content));
  });
  // The question that stands beside its boxes and not in a label of theirs. Looked for in the largest part of the page that holds these boxes
  // and no others: the words in front of them that are drawn as a label or a title, that ask, or that are the only ones. { words, needed } or null.
  const CONTROLS = 'input:not([type=hidden]), select, textarea, button[aria-haspopup=listbox], [role=combobox], [role=radio], [role=checkbox]';
  const beheaded = new Map();
  const headOf = (own) => {
    const known = (beheaded.get(own[0]) || []).find((one) => one.many === own.length);
    if (known) return known.head;
    const mine = (one) => own.includes(one), names = new Set(own.map((one) => one.id).filter(Boolean));
    let head = null;
    for (let box = own[0].parentElement, i = 0; !head && box && i < 8 && !box.matches('form, body, main'); box = box.parentElement, i++) {
      if (!own.every((one) => box.contains(one))) continue;
      if ([...box.querySelectorAll(CONTROLS)].some((one) => !mine(one) && one.getAttribute('aria-hidden') !== 'true' && (one.type === 'file' || shown(one)) && !(one.type === 'checkbox' && own[0].matches('button')))
        || [...box.querySelectorAll('button')].some((one) => !mine(one) && /^(yes|no)$/i.test((one.innerText || '').trim()))) break;
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), found = new Map();
      for (let text; (text = walk.nextNode()) && text.compareDocumentPosition(own[0]) & 4;) {
        const host = text.parentElement, label = host.closest('label');
        if (!text.data.trim() || host.closest('button, option, svg, style, script') || (label && (names.has(label.htmlFor) || own.some((one) => label.contains(one))))) continue;
        const block = label && box.contains(label) ? label : box.contains(blockOf(host)) ? blockOf(host) : box; // a label is a part of its own, also where it stands in a line with other words
        if (!found.has(block)) found.set(block, []);
        for (let one = host; one && box.contains(one); one = one.parentElement) { found.get(block).push(one); if (one === block) break; }
      }
      const parts = [...found].map(([block, hosts]) => ({ words: wordsIn(block, own[0]).slice(0, 300), hosts })).filter(({ words }) => /[a-z]{2}/i.test(words) && !vague(words));
      const drawn = parts.find(({ hosts }) => hosts.some((one) => one.matches('label, legend') || /label|question|title|legend/i.test(String(one.getAttribute('class') || '') + ' ' + one.id)))
        || parts.find(({ words }) => /[?*✱]\\s*$/.test(words)) || (parts.length === 1 ? parts[0] : null)
        || (own[0].type === 'file' && parts.find(({ words }) => /r[eé]sum[eé]|\\bcv\\b|curriculum|cover.?letter/i.test(words))) || null;
      if (drawn) head = { words: drawn.words, needed: starred(drawn.words, drawn.hosts) };
    }
    beheaded.set(own[0], [...(beheaded.get(own[0]) || []), { many: own.length, head }]);
    return head;
  };
  // A file box is often called "file-input" or "Attach", with "No file selected" beside it: what it is for stands further out.
  const vague = (words) => !words.toLowerCase().replace(/attach(ed)?|upload|chosen?|choose|browse|select(ed)?|add|files?|input|drag|drop|here|and|or|your|\\b(no|a)\\b|[^a-z]/g, '');
  const describe = (el) => {
    const parts = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('autocomplete')];
    let named = false;
    if (el.id) for (const l of document.querySelectorAll('label[for="' + CSS.escape(el.id) + '"]')) { parts.push(l.innerText); named = true; }
    const wrap = el.closest('label'); if (wrap) { parts.push(wordsIn(wrap) || wrap.innerText); named = true; }
    const by = el.getAttribute('aria-labelledby'); if (by) for (const id of by.split(/\\s+/)) { parts.push(document.getElementById(id)?.innerText); named = true; }
    const said = parts.filter(Boolean).join(' ');
    return (said + ((named || el.getAttribute('aria-label')) && !(el.type === 'file' && vague(said)) ? '' : ' ' + (headOf([el])?.words || ''))).trim().toLowerCase();
  };
  // A box that no person sees is there to catch programs: whoever fills it in is thrown out.
  const trap = (el) => {
    if (el.type === 'file') return false;
    const at = el.getBoundingClientRect();
    return at.right + scrollX < 0 || at.bottom + scrollY < 0 || /leave (this|the) (field|box|input) (blank|empty)(?! if)|honey.?pot|for (ro)?bots only/.test(describe(el));
  };
  const secret = (el) => {
    if (el.type === 'password' || el.getAttribute('autocomplete') === 'one-time-code') return true;
    const all = describe(el), words = all.replace(${BROWSER_ORDINARY}, ' ');
    if (${BROWSER_SECRET}.test(words)) return true;
    // A short box or one for digits that does not say what it is for: one box of a code.
    const short = el.getAttribute('inputmode') === 'numeric' || (el.maxLength > 0 && el.maxLength <= 8);
    return short && words === all && (el.maxLength === 1 || !/[a-z]{3}/.test(words.replace(/digits?|characters?|numbers?|please|enter|input|field|text/g, ' ')));
  };
  // A list that opens on a click (a search box with options, or a button that shows them).
  const combo = (el) => !el.matches('select') && (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('aria-haspopup') === 'listbox');
  // What such a list shows as chosen: its own words, or the chosen value the page draws beside the box. '' when nothing is.
  const picked = (el) => {
    const tidy = (t) => String(t || '').replace(/\\s+/g, ' ').trim();
    const own = tidy(el.matches('input, textarea') ? el.value : el.innerText);
    if (own) return /^(?:select|choose|please select|please choose|pick|search|start typing)\\b|^[-.…]+$/i.test(own) ? '' : own;
    for (let box = el.parentElement, i = 0; box && i < 5; box = box.parentElement, i++) {
      if (box.querySelectorAll('[role=combobox], select').length > 1) break;
      const value = box.querySelector('[class*="single-value" i], [class*="singlevalue" i], [class*="multi-value" i], [class*="multivalue" i]');
      if (value && tidy(value.innerText)) return tidy(value.innerText);
    }
    return '';
  };
  const fillable = (el) => el.matches('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]), select, textarea') && el.getAttribute('aria-hidden') !== 'true' && (el.type === 'file' || shown(el)) && !trap(el);
  // A box that waits for something of ours. A box to copy from ("Link to this job") stands on an advert that has no form yet.
  // A file box is hidden on most pages: what holds it is not, once the form is there.
  const open = (el) => fillable(el) && !el.readOnly && (el.type !== 'file' || [el, el.parentElement, el.parentElement?.parentElement].some((one) => one && shown(one))) && !/^https?:\\/\\/\\S+$/.test(String(el.type === 'file' ? '' : el.value || '').trim());
  // A box for job alerts or news ("Get notified for similar jobs") stands on many adverts, in a form of its own, and its label says only "Email address".
  // It is told by the words around it, as long as no other box stands there. One that leads on to an application ("Next") is none.
  const signUp = (el) => {
    if (el.matches('select, textarea') || !/mail/.test(describe(el))) return false;
    const buttons = [...(el.form || el.parentElement).querySelectorAll('button, input[type=submit], [role=button]')].map(buttonText);
    if (buttons.some((words) => /^(next|continue|apply|start|log ?in|sign in)\\b/i.test(words))) return false;
    for (let part = el.parentElement, i = 0; part && part !== document.body && i < 8; part = part.parentElement, i++) {
      if ([...part.querySelectorAll('input, select, textarea')].some((one) => one !== el && (one.type === 'file' || fillable(one)))) return false;
      const words = (part.innerText || '').replace(/\\s+/g, ' ');
      if (words.length > 500) return false;
      if (/\\b(job|e-?mail|career) alerts?\\b|get notified|notify me|newsletter|similar jobs|talent (community|network)|stay (connected|in touch|up to date|informed)|keep me (posted|updated|informed)/i.test(words)) return true;
    }
    return false;
  };
  // Whether the form is here: a file box, a list, two boxes, or one that shares its form with a button. One box alone is often a log-in for the staff.
  // A list to press alone is one of the site itself, for its languages or countries: while a page is loading it counts, beside an "Apply" it does not.
  const openBoxes = () => [...document.querySelectorAll('input, select, textarea')].filter((el) => open(el) && !/search|newsletter|subscribe|alert|without domain/.test(describe(el)) && !signUp(el));
  const formHere = (boxes = openBoxes()) => boxes.length > 1 || boxes.some((el) => el.type === 'file' || el.form);
  // Behind "Apply" there can be a choice of ways instead of the form (Workday). Nothing more comes by waiting, and "Apply" is not pressed again.
  const waysHere = () => [...document.querySelectorAll('a, button, [role=button]')].some((b) => /^apply manually$/i.test(buttonText(b)) && shown(b));
  const formFrame = () => [...document.querySelectorAll('iframe')].map((f) => f.src).find((src) => { try { return ${BROWSER_FORM_FRAMES}.test(new URL(src).hostname); } catch { return false; } }) || null;
  // The boxes of an emailed code: one box that asks for it, or four to eight boxes of one character each.
  const codeBoxes = () => {
    const open = [...document.querySelectorAll('input')].filter((el) => shown(el) && !el.disabled && !el.readOnly && !['hidden', 'password', 'checkbox', 'radio', 'file', 'submit', 'button', 'email', 'search'].includes(el.type));
    const split = open.filter((el) => el.maxLength === 1);
    if (split.length >= 4 && split.length <= 8) return split;
    const named = open.filter((el) => el.getAttribute('autocomplete') === 'one-time-code'), boxes = named.length ? named : open.filter(secret);
    return boxes.length === 1 ? boxes : [];
  };
  const buttonText = (b) => (b.innerText || b.value || b.getAttribute('aria-label') || '').trim();
  const FINAL = /^(submit|submit (my |your |this )?application|send (my )?application|complete (my )?application)$/i;
  // Short words that are the last button only of a form that takes a file (Recruitee: "Send").
  const LAST = /^(send|apply|apply now|finish)$/i;
  const finalButton = () => {
    for (const b of document.querySelectorAll('button, input[type=submit], [role=button]')) {
      if (!shown(b) || !(FINAL.test(buttonText(b)) || (LAST.test(buttonText(b)) && b.closest('form')?.querySelector('input[type=file]')))) continue;
      const scope = b.closest('form') || document;
      if ([...scope.querySelectorAll('input, select, textarea, [role=combobox], button[aria-haspopup=listbox]')].filter((el) => fillable(el) || (combo(el) && shown(el))).length >= 2) return { button: b, scope };
    }
    return null;
  };
  // The part of the page that holds the form: that of the final button, else the form with the most boxes, else the page.
  const place = () => {
    const boxes = (form) => [...form.querySelectorAll('input, select, textarea, button[aria-haspopup=listbox]')].filter((el) => fillable(el) || combo(el)).length;
    const form = finalButton()?.scope || [...document.forms].map((one) => [one, boxes(one)]).filter(([, count]) => count).sort((a, b) => b[1] - a[1])[0]?.[0] || document;
    // The CV goes into a box in front of the form on some pages (Phenom): then the part that holds both.
    const paper = form !== document && [...document.querySelectorAll('input[type=file]')].find((el) => !el.form && !el.disabled && !form.contains(el) && /resume|\\bcv\\b|curriculum/.test(describe(el)));
    let part = form;
    while (paper && !part.contains(paper)) part = part.parentElement;
    return part;
  };
  // A list that the page draws itself often keeps its answer in a hidden box beside it, and only that one says that an answer is needed.
  const beside = (el) => {
    for (let box = el.parentElement, i = 0; box && i < 5; box = box.parentElement, i++) {
      if (box.querySelectorAll('[role=combobox], select, button[aria-haspopup=listbox]').length > 1) return false;
      if ([...box.querySelectorAll('input, select')].some((one) => one !== el && one.required && !['radio', 'checkbox', 'file'].includes(one.type) && (one.getAttribute('aria-hidden') === 'true' || !shown(one)))) return true;
    }
    return false;
  };
  const required = (el) => el.required || el.getAttribute('aria-required') === 'true' || (combo(el) && beside(el)) || /\\*|\\(required\\)/.test(describe(el));
  // Many pages take a file the moment it is chosen, show its name and empty the box again: with the name on the page the file is there.
  const onPage = (name) => Boolean(name) && (document.body.innerText || '').includes(name);
  // What a box holds. A phone box often starts with the code of the country: that alone is no number.
  const held = (el) => { const value = String(el.value || '').trim(); return /^\\(?(\\+|00)\\d{0,3}\\)?$/.test(value) && (el.type === 'tel' || /phone|mobile/.test(describe(el))) ? '' : value; };
  const empty = (el) => el.type === 'file' ? !(el.files && el.files.length) && !onPage(el.dataset.ghPut) : combo(el) ? !picked(el) : !held(el);
`;

const GONE_WORDS = /(?:could ?n[o'’]t|can ?no?['’]?t) find (?:this|that|the) (?:job|page|position|role|vacancy|posting|opening)|(?:job|position|role|vacancy|posting|opening|page)\b[^.!?\n]{0,40} (?:no longer (?:available|open|active|exists?|accepting)|(?:has been|is|was) (?:now )?(?:closed|filled|removed)|not found|does ?n[o'’]t exist)|no longer accepting applications|applications? (?:are|have|is|has)(?: now)? closed/i;

// Whether a human check stands on the page that nobody has done yet: toDo. For BROWSER_LOOK, and for the page in front of a form (applydesk-gate.mjs).
const BROWSER_HUMAN = `
  // Only a challenge a person can see counts. Google's invisible reCAPTCHA (corner badge, size=invisible frame, hidden challenge
  // frame) is not one: it scores the visitor in the background. Software never solves a CAPTCHA either way.
  const onScreen = (el) => {
    if (!shown(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.bottom <= 0) return false;
    for (let p = el; p && p.nodeType === 1; p = p.parentElement) if (getComputedStyle(p).opacity === '0') return false;
    return true;
  };
  // Nor is a button: Google's own example hangs the invisible kind on the button of the form.
  const invisibleKind = (el) => /size=invisible/i.test(el.getAttribute('src') || '') || el.getAttribute('data-size') === 'invisible' || el.closest('.grecaptcha-badge, button, a, [role=button], input') || el.getBoundingClientRect().height < 30;
  const challengeFrame = (f) => /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha|captcha/i.test(f.getAttribute('src') || '');
  // The answer of a check goes into a hidden field beside its box. The box stays on the page with its tick, so only the answer says that it is done.
  const ANSWERS = '[name="g-recaptcha-response"], [name="h-captcha-response"], [name="cf-turnstile-response"]';
  const answered = (box) => {
    for (let part = box, i = 0; part && i < 5; part = part.parentElement, i++) { const fields = [...part.querySelectorAll(ANSWERS)]; if (fields.length) return fields.some((one) => one.value); }
    return false;
  };
  // A box of a known maker: by its frame, by the class and key that a page gives it (what holds boxes or buttons of the form is no such box), or by its
  // answer field, for a page draws Turnstile with a script of its own, and its frame stands where no script finds it.
  const checks = [...[...document.querySelectorAll('iframe')].filter(challengeFrame), ...[...document.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]')].filter((el) => !el.querySelector('input:not([type=hidden]), select, button')),
    ...[...document.querySelectorAll('[name="cf-turnstile-response"]')].map((one) => one.parentElement).filter(Boolean)];
  const toDo = checks.some((el) => !invisibleKind(el) && onScreen(el) && !answered(el));
`;

// What a person must do on this page and whether the form is filled and on its last step. Runs inside the page.
// flags: captcha (a human check in front of the form), password-field, code-field. form: the form of the application is here, with a place for a file or
// its last button, and no password. human: that form has a human check of its own, and nobody has done it yet. atReview: a final submit button (above) shows
// and its form has at least one required field and none left empty. The text is what applydeskCloudCheck reads.
const BROWSER_LOOK = `(() => {${BROWSER_HELPERS}${BROWSER_HUMAN}
  const flags = [];
  const inputs = [...document.querySelectorAll('input')].filter((el) => el.type !== 'hidden' && shown(el));
  const split = codeBoxes().length > 1;
  // A place for a file is often hidden behind a button of the page. In a step that is still hidden there are other boxes beside it: that one is not here yet.
  const placed = (el) => { let part = null; for (let one = el; one && !shown(one); one = one.parentElement) part = one; return !part || part.querySelectorAll('input:not([type=hidden]), select, textarea').length < 2; };
  const final = finalButton(), form = !inputs.some((el) => el.type === 'password') && (Boolean(final) || openBoxes().some((el) => el.type === 'file' && placed(el)));
  if (!form && (toDo || /i'?m not a robot|(?:verify|confirm|prove) (that )?you(?:'re| are) (?:(?:a )?human|not a robot)/i.test(document.body ? document.body.innerText : ''))) flags.unshift('captcha');
  if (inputs.some((el) => el.type === 'password')) flags.push('password-field');
  if (split || inputs.some((el) => el.type !== 'password' && (el.getAttribute('autocomplete') === 'one-time-code' || /one.?time|\\botp\\b|verification code|security code|enter (the )?code|code (we|was) (sent|emailed)/.test(describe(el))))) flags.push('code-field');
  // The buttons Yes and No often stand on a hidden box that only Yes ticks. With No chosen the question is answered all the same.
  const saidNo = (el) => {
    let box = el.parentElement;
    for (let i = 0; i < 2 && box; i++, box = box.parentElement) {
      const pair = [...box.querySelectorAll('button, [role=button]')].filter((b) => /^(yes|no)$/i.test((b.innerText || '').trim()));
      if (pair.length) return pair.length === 2 && pair.some((b) => ['aria-checked', 'aria-pressed', 'data-gh-picked'].some((name) => b.getAttribute(name) === 'true') || /(^|[\\s_-])(active|selected|checked|chosen)([\\s_-]|$)/i.test(b.getAttribute('class') || ''));
    }
    return false;
  };
  const fields = final ? [...final.scope.querySelectorAll('input, select, textarea')].filter((el) => fillable(el) && !el.disabled).filter(required) : []; // a box that is switched off asks nothing
  const unchecked = final ? [...final.scope.querySelectorAll('input[type=checkbox][required], input[type=radio][required]')]
    .filter((el) => !final.scope.querySelector('input[name="' + CSS.escape(el.name) + '"]:checked') && !saidNo(el)) : [];
  const text = (document.body ? document.body.innerText : '').replace(/\\s+\\n/g, '\\n').slice(0, ${BROWSER_TEXT_MAX});
  // The employer's page says that the advert is over. Only where no form is: an advert may say such words of something else.
  const over = ${GONE_WORDS}.test(text.slice(0, 3000));
  return { text, flags, form, human: form && toDo, gone: over && !formHere(), atReview: Boolean(final) && fields.length > 0 && !fields.some(empty) && unchecked.length === 0, url: location.href };
})()`;

// Fills ordinary empty fields and attaches the CV. Never touches password, code or hidden fields, never ticks a box and
// never presses a button. Search and newsletter boxes outside the form are left alone. Returns { filled, cv }.
const BROWSER_FILL = (input) => `(async () => {${BROWSER_HELPERS}
  const input = ${JSON.stringify(input)};
  const NOT_THE_PERSON = /first|last|given|family|surname|user|company|employer|school|universit|referr|reference|manager|contact|emergency|preferred|nick/;
  // One box for the whole name: "First and last name", "Name and surname".
  const WHOLE_NAME = /first ?(name)? ?(and|&|\\+|\\/) ?(last|family|sur) ?name|\\bname ?(and|&|\\+|\\/) ?(surname|last name|family name)/;
  const rules = [
    ['full-name', WHOLE_NAME], ['first-name', /first.?name|given.?name|forename/], ['last-name', /last.?name|surname|family.?name/],
    ['email', /e-?mail/], ['phone', /phone|mobile|telephone|\\btel\\b/], ['linkedin', /linkedin/],
    ['portfolio', /portfolio|website|personal site|github/], ['city', /\\bcity\\b|location|town|where do you live/],
    ['current-employer', /current (company|employer)|present employer/], ['current-title', /current (job )?title|current (role|position)/],
    ['notice-period', /notice period/],
    ['full-name', /full.?name|^name\\b|your name|\\bname\\b/],
  ];
  const values = Object.fromEntries(input.fields.map((f) => [f.key, f.value]));
  // Pay is answered below, with the questions: it counts for one country and in its money (formPay, applydesk-forms.mjs).
  const scope = place();
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    for (const name of ['input', 'change', 'focusout']) el.dispatchEvent(new Event(name, { bubbles: true }));
  };
  let filled = 0;
  const typed = []; // what was put in each field, for the audit trail (applydesk_form_entries); never a secret field
  for (const el of scope.querySelectorAll('input, textarea')) {
    const type = (el.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel', 'url', 'textarea'].includes(type) || el.readOnly || el.disabled || !shown(el) || held(el) || combo(el) || el.getAttribute('aria-hidden') === 'true' || secret(el) || trap(el)) continue;
    const words = describe(el);
    if (!words || /search|newsletter|subscribe|coupon|promo/.test(words) || signUp(el)) continue;
    // A question that only has one of these words in it ("Which email tools have you used?") is no contact box: it is answered below or asked.
    if (words.includes('?') && !/\\b(what|which)( is| are|'s|’s) your\\b|where (do|are) you\\b|\\byour (full name|name|e-?mail|phone|mobile)\\b/.test(words)) continue;
    const rule = rules.find(([key, re]) => values[key] && re.test(words) && !(key === 'full-name' && NOT_THE_PERSON.test(words.replace(WHOLE_NAME, ''))) && !(key === 'portfolio' && /github/.test(words) && !/github/i.test(values[key])));
    if (el.tagName === 'TEXTAREA' && /cover.?letter|covering letter|motivation/.test(words)) continue; // the cover letter has its own step below
    if (rule) {
      setValue(el, values[rule[0]]); filled++;
      const label = (el.labels && el.labels[0] ? el.labels[0].textContent : '') || el.getAttribute('aria-label') || el.placeholder || words;
      typed.push({ field: label.replace(/\\s+/g, ' ').trim().slice(0, 200), kind: 'text', key: rule[0], value: values[rule[0]] });
    }
  }
  // The cover letter the cloud run wrote (audit item 42): only into an empty text box whose label says cover letter or motivation.
  let coverLetter = false;
  if (input.coverLetter) {
    const box = [...scope.querySelectorAll('textarea')].find((el) => !el.readOnly && !el.disabled && shown(el) && !String(el.value || '').trim()
      && /cover.?letter|covering letter|motivation|why (do you want|are you interested)/.test(describe(el)));
    if (box) { setValue(box, input.coverLetter); coverLetter = true; typed.push({ field: describe(box).slice(0, 200), kind: 'cover-letter', key: 'cover-letter', value: input.coverLetter }); }
  }
  let cv = false;
  if (input.cv && !onPage(input.cv.filename)) {
    const files = [...scope.querySelectorAll('input[type=file]')].filter((el) => !el.disabled && !(el.files && el.files.length) && !/cover|letter|photo|picture|portfolio/.test(describe(el)));
    const target = files.find((el) => /resume|\\bcv\\b|curriculum/.test(describe(el))) || (files.length === 1 && !window[Symbol.for('gh-cv')] ? files[0] : null);
    if (target) {
      const bytes = Uint8Array.from(atob(input.cv.base64), (c) => c.charCodeAt(0));
      const box = new DataTransfer();
      box.items.add(new File([bytes], input.cv.filename, { type: input.cv.type || 'application/pdf' }));
      target.files = box.files;
      target.dataset.ghPut = input.cv.filename;
      for (const name of ['input', 'change']) target.dispatchEvent(new Event(name, { bubbles: true }));
      cv = window[Symbol.for('gh-cv')] = true;
      typed.push({ field: describe(target).slice(0, 200), kind: 'file', key: 'cv', value: input.cv.filename });
    }
  }
  return { filled, cv, coverLetter, typed };
})()`;

// Attaches the cover letter as a file, where the form asks for one. Its own step: one message carries one file.
const BROWSER_LETTER = (letter) => `(() => {${BROWSER_HELPERS}
  const letter = ${JSON.stringify(letter)};
  const target = !onPage(letter.filename) && [...place().querySelectorAll('input[type=file]')].find((el) => !el.disabled && !(el.files && el.files.length) && /cover.?letter|covering letter|motivation/.test(describe(el)));
  if (!target) return null;
  const bytes = Uint8Array.from(atob(letter.base64), (c) => c.charCodeAt(0));
  const box = new DataTransfer();
  box.items.add(new File([bytes], letter.filename, { type: letter.type }));
  target.files = box.files;
  target.dataset.ghPut = letter.filename;
  for (const name of ['input', 'change']) target.dispatchEvent(new Event(name, { bubbles: true }));
  return { field: describe(target).slice(0, 200), kind: 'file', key: 'cover-letter', value: letter.filename };
})()`;

// An advert with no form on it: the address its "Apply" link leads to, or the button to press. Only on a page without a form, never a
// button that belongs to a box, so nothing can be sent by it, and only a button with one of these exact labels.
const BROWSER_APPLY = `(() => {${BROWSER_HELPERS}
  const boxes = openBoxes();
  if (formHere(boxes) || waysHere()) return null;
  const WORDS = /^(apply|apply now|apply here|apply online|apply today|start (your )?application|i'?m interested|apply (for|to) this (job|role|position|vacancy|opening))$/i;
  const found = [...document.querySelectorAll('a[href], button, [role=button]')].filter((b) => shown(b) && !b.disabled && WORDS.test(buttonText(b).replace(/[→›»>]+$/, '').trim())
    && !(b.matches('a') && !/^(https?|javascript):/.test(b.href)) && !boxes.some((box) => box.form && box.form.contains(b))); // a button in the form of a box would send it
  const link = found.find((b) => /^https?:/.test(b.href || '') && b.href.split('#')[0] !== location.href.split('#')[0]);
  if (link) return { href: link.href };
  if (!found.length) return null;
  for (const old of document.querySelectorAll('[data-gh-apply]')) old.removeAttribute('data-gh-apply');
  found[0].setAttribute('data-gh-apply', '');
  return { press: true };
})()`;
// Whether there is a box to fill or anything to choose yet: some pages build their form after they have loaded.
const BROWSER_HAS_FORM = `(() => {${BROWSER_HELPERS} return formHere() || formFrame() !== null || waysHere() || Boolean(document.querySelector('button[aria-haspopup=listbox], [role=radio]')); })()`;
const BROWSER_FRAME = `(() => {${BROWSER_HELPERS} return formFrame(); })()`;

// ---------- Lists that open on a click ----------
// Real mouse clicks and typed letters, as a person does it: these lists do not hear a value that a script puts into them.
const BROWSER_POINT = (find) => `(() => {
  const el = document.querySelector(${JSON.stringify(find)});
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'nearest' });
  const r = el.getBoundingClientRect();
  return r.width || r.height ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
})()`;
const BROWSER_OPTIONS = (id) => `(() => {${BROWSER_HELPERS}
  const el = document.querySelector('[data-gh-q="${id}"]');
  if (!el) return { options: [] };
  for (const old of document.querySelectorAll('[data-gh-i]')) old.removeAttribute('data-gh-i');
  const lists = (el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '').split(/\\s+/).map((one) => one && document.getElementById(one)).filter(Boolean);
  const inside = lists.flatMap((list) => [...list.querySelectorAll('[role=option]')]).filter(shown);
  const found = (inside.length ? inside : [...document.querySelectorAll('[role=option]')].filter(shown)).filter((o) => o.getAttribute('aria-disabled') !== 'true').slice(0, 400);
  found.forEach((o, i) => o.setAttribute('data-gh-i', i));
  const texts = found.map((o) => (o.innerText || o.textContent || '').replace(/\\s+/g, ' ').trim());
  // A long list draws only the options in sight and says how many there are.
  const size = Math.max(0, ...found.map((o) => Number(o.getAttribute('aria-setsize')) || 0));
  return { options: texts, own: inside.length > 0, part: size > found.length, busy: found.length < 2 && /^(loading|searching)/i.test(texts[0] || lists[0]?.innerText || '') };
})()`;
const BROWSER_PICKED = (id) => `(() => {${BROWSER_HELPERS} const el = document.querySelector('[data-gh-q="${id}"]'); return el ? picked(el) : ''; })()`;
// What stands in the box already ("+1 US") is written over by the search.
const BROWSER_OVER = (id) => `(() => { const el = document.querySelector('[data-gh-q="${id}"]'); if (el && el.matches('input') && el.value) el.select(); })()`;
// Closes the list and takes back what was typed to search it.
const BROWSER_UNTYPE = (id) => `(() => {
  const el = document.querySelector('[data-gh-q="${id}"]');
  if (el && el.matches('input') && el.value) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); }
})()`;
async function browserClick(cdp, sessionId, find) {
  const at = await browserEval(cdp, sessionId, BROWSER_POINT(find));
  if (!at) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId);
  return true;
}
async function browserKey(cdp, sessionId, key, keyCode) {
  for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: keyCode }, sessionId);
}
// Opens the list of a question, asks decide(options, part) which one says the answer, and clicks it. search: the words to type when the list is
// empty or does not show it. Returns { option } once the page shows it as chosen, else { options } with the list closed again, and missed when the list does not know those words.
async function browserPick(cdp, sessionId, question, search, decide) {
  const find = `[data-gh-q="${question.id}"]`, typing = question.typing === true;
  // Some lists stay open until somebody clicks elsewhere (Rippling): what stood there before the click belongs to another question.
  const left = (await browserEval(cdp, sessionId, BROWSER_OPTIONS(question.id)) || { options: [] }).options.join('|');
  const read = async (ms, ready) => {
    const until = Date.now() + ms;
    let seen = { options: [] };
    do {
      seen = await browserEval(cdp, sessionId, BROWSER_OPTIONS(question.id)) || seen;
      if (left && !seen.own && seen.options.join('|') === left) seen = { options: [] };
      if (!seen.busy && ready(seen)) break;
      await browserWait(120);
    } while (Date.now() < until);
    return seen;
  };
  if (!await browserClick(cdp, sessionId, find)) return { options: [] };
  let seen = await read(1200, (now) => now.options.length > 0);
  if (!seen.options.length && !typing) { await browserKey(cdp, sessionId, 'ArrowDown', 40); seen = await read(800, (now) => now.options.length > 0); }
  let option = decide(seen.options, seen.part);
  const first = seen;
  if (option === null && typing && search) {
    await browserEval(cdp, sessionId, BROWSER_OVER(question.id));
    await cdp.send('Input.insertText', { text: search }, sessionId);
    // The page may ask its own server for them: up to 4 seconds, and until the list has stopped changing.
    let last = '';
    seen = await read(4000, (now) => { const text = now.options.join('|'), same = text === last; last = text; option = decide(now.options, now.part); return now.options.length > 0 && text !== first.options.join('|') && (option !== null || same); });
    option = decide(seen.options, seen.part);
  }
  if (option !== null) {
    const index = seen.options.findIndex((one) => formClean(one) === option);
    if (index >= 0 && await browserClick(cdp, sessionId, `[data-gh-i="${index}"]`)) {
      await browserQuiet(cdp, sessionId, 800, 150);
      if (await browserEval(cdp, sessionId, BROWSER_PICKED(question.id))) return { option };
    }
  }
  await browserEval(cdp, sessionId, BROWSER_UNTYPE(question.id));
  await browserKey(cdp, sessionId, 'Escape', 27);
  await browserQuiet(cdp, sessionId, 500, 120);
  // All that a person can choose from, or nothing when only a part of the list was seen: they type it then.
  const all = first.options.length ? first : seen;
  return { options: all.part ? [] : all.options, ...(option === null && typing && search ? { missed: search } : {}) };
}

// ---------- The code of the country in front of a phone number ----------
// Some forms keep it in a list of its own that begins at the USA (Rippling). Our number in the box beside it would then belong to somebody in America.
// digits: our number with the code of its country. Returns what the list shows, or null when no such list stands beside our number.
const BROWSER_DIAL = (digits) => `(() => {${BROWSER_HELPERS}
  for (const old of document.querySelectorAll('[data-gh-q="dial"], [data-gh-tel]')) { if (old.getAttribute('data-gh-q') === 'dial') old.removeAttribute('data-gh-q'); old.removeAttribute('data-gh-tel'); }
  const LISTS = 'select, button[aria-haspopup=listbox], [role=combobox], [aria-haspopup=listbox]';
  const code = (el) => /\\+\\s?(\\d{1,4})\\b/.exec(el.matches('select') ? el.selectedOptions[0]?.text || '' : picked(el))?.[1];
  for (const el of place().querySelectorAll('input')) {
    if (!['tel', 'text'].includes(el.type) || combo(el) || !fillable(el) || !(el.type === 'tel' || /phone|mobile|telephone/.test(describe(el)))) continue;
    const has = el.value.replace(/\\D/g, '');
    if (has.length < 6 || !${JSON.stringify(digits)}.endsWith(has.replace(/^0+/, ''))) continue;
    for (let box = el.parentElement, i = 0; box && i < 6; box = box.parentElement, i++) {
      if ([...box.querySelectorAll('input, textarea')].some((one) => one !== el && fillable(one) && !combo(one))) break;
      const list = [...box.querySelectorAll(LISTS)].find((one) => shown(one) && !one.disabled && code(one));
      if (!list) continue;
      list.setAttribute('data-gh-q', 'dial'); el.setAttribute('data-gh-tel', '');
      return { code: code(list), kind: list.matches('select') ? 'select' : 'combobox', typing: list.matches('input') && !list.readOnly, options: list.matches('select') ? [...list.options].filter((o) => !o.disabled).map((o) => o.text.trim()) : [] };
    }
  }
  return null;
})()`;
const BROWSER_TEL = (number) => `(() => {
  const el = document.querySelector('[data-gh-tel]');
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(number)});
  for (const name of ['input', 'change', 'focusout']) el.dispatchEvent(new Event(name, { bubbles: true }));
})()`;
// Chooses the code that the number begins with and leaves the rest of the number in its box. Returns { option } when one was chosen, { wrong } when the page keeps another one, else null.
async function browserDial(cdp, sessionId, phone, from) {
  const number = String(phone || '').trim(), digits = number.replace(/\D/g, '');
  if (!number.startsWith('+')) return null;
  const at = await browserEval(cdp, sessionId, BROWSER_DIAL(digits));
  if (!at) return null;
  let chosen = null, now = at;
  if (!digits.startsWith(at.code)) {
    const which = (options, part) => { const one = formOption(options, { dial: '+' + digits, from }); return one !== null && !(part && from && !formCountries(one).includes(from)) ? one : null; };
    const dial = [...(formLands || formLandsRead()).codes.values()].map((land) => String(land.dial || '')).filter((one) => one && digits.startsWith(one)).sort((a, b) => b.length - a.length)[0];
    if (at.kind === 'select') { chosen = which(at.options); if (chosen) await browserEval(cdp, sessionId, BROWSER_ANSWER([{ id: 'dial', kind: 'select', option: chosen }])); }
    else chosen = (await browserPick(cdp, sessionId, { id: 'dial', typing: at.typing }, dial ? '+' + dial : null, which)).option || null;
    await browserQuiet(cdp, sessionId, 600, 150);
    now = await browserEval(cdp, sessionId, BROWSER_DIAL(digits));
  }
  if (!now || !digits.startsWith(now.code)) return { wrong: true };
  let rest = number.slice(1);
  for (const one of now.code) rest = rest.slice(rest.indexOf(one) + 1);
  await browserEval(cdp, sessionId, BROWSER_TEL(rest.replace(/^[\s()-]+/, '')));
  return chosen ? { option: chosen } : null;
}

// ---------- A code that was emailed to the customer ----------
const BROWSER_CODE_BOX = (index) => `(() => {${BROWSER_HELPERS}
  const boxes = codeBoxes(), box = boxes[${index}];
  if (!box) return null;
  if (box.value) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, ''); box.dispatchEvent(new Event('input', { bubbles: true })); }
  box.focus();
  return { count: boxes.length };
})()`;
// The button that sends the code: one of these exact labels, and "Submit" only where the form holds nothing but the code.
const BROWSER_CODE_SEND = `(() => {${BROWSER_HELPERS}
  const boxes = codeBoxes();
  if (!boxes.length) return false;
  const scope = boxes[0].closest('form') || document;
  const alone = ![...scope.querySelectorAll('input, select, textarea')].some((el) => fillable(el) && !boxes.includes(el));
  const SEND = /^(verify|verify (my )?(code|e-?mail|email address)|confirm|confirm (code|e-?mail|email address)|continue|next)$/i;
  const button = [...scope.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')].find((b) => shown(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
    && (SEND.test(buttonText(b)) || (alone && /^submit( code)?$/i.test(buttonText(b)))));
  if (!button) return false;
  button.click();
  return true;
})()`;

// Types a code and presses the button that sends it. false: the page has no place for this code.
async function browserCode(cdp, sessionId, code) {
  if (!/^[A-Za-z0-9]{4,10}$/.test(code || '')) return false;
  const boxes = await browserEval(cdp, sessionId, BROWSER_CODE_BOX(0));
  if (!boxes || (boxes.count > 1 && boxes.count !== code.length)) return false;
  for (let i = 0; i < boxes.count; i++) {
    if (i) await browserEval(cdp, sessionId, BROWSER_CODE_BOX(i));
    await cdp.send('Input.insertText', { text: boxes.count > 1 ? code[i] : code }, sessionId);
  }
  await browserQuiet(cdp, sessionId, 1500);
  // Some pages go on by themselves after the last character: then there is no box and nothing to press.
  try { await browserEval(cdp, sessionId, BROWSER_CODE_SEND); } catch { /* the page went on */ }
  await browserSettle(cdp, sessionId, 10000);
  return true;
}

// Presses the same final submit button BROWSER_LOOK found. Only applydeskCloudApprove reaches this, after a person approved.
const BROWSER_PRESS = `(() => {${BROWSER_HELPERS}
  const final = finalButton();
  if (!final) return false;
  final.button.click();
  return true;
})()`;
// A page fingerprint: address and visible text. A submit that changes neither did not send the form.
const BROWSER_PRINT = `[location.href, document.body ? document.body.innerText : '', ...${BROWSER_SAID}].join('\\n')`;
// After Submit: is the application form gone, and does the page show a field error (an invalid field or a shown error message)?
const BROWSER_AFTER = `(() => {${BROWSER_HELPERS}
  const invalid = [...document.querySelectorAll('input, select, textarea')].some((el) => shown(el) && (el.getAttribute('aria-invalid') === 'true'
    || (el.willValidate && typeof el.checkValidity === 'function' && !el.checkValidity())));
  const errors = [...document.querySelectorAll('[role=alert], .error, .errors, .field-error, .invalid-feedback, .error-message, [class*="error"]')]
    .some((el) => shown(el) && /\\S/.test(el.innerText || ''));
  return { formGone: !finalButton(), invalid, errors };
})()`;
// The signs that an employer's portal took the application (audit item 43): thank-you or confirmation words that were not on the
// page before Submit, a new address that names a confirmation, or the form gone with no field errors. Anything else is not proof.
const BROWSER_CONFIRM_TEXT = /\b(thank(?:s| you) for (?:applying|your application|submitting)|(?:your )?application (?:has been |was |is )?(?:successfully )?(?:submitted|received|sent|complete(?:d)?)|we(?:'ve| have) (?:received|got) your application|successfully (?:submitted|applied)|application submitted|you(?:'ve| have) (?:successfully )?applied)\b/i;
const BROWSER_CONFIRM_URL = /confirm|thank|success|submitted|complete|applied|\/done\b/i;
function applydeskSubmitConfirmed(before, after, form = {}) {
  const split = (print) => { const text = String(print || ''); const cut = text.indexOf('\n'); return cut < 0 ? [text, ''] : [text.slice(0, cut), text.slice(cut + 1)]; };
  const [beforeUrl, beforeText] = split(before);
  const [afterUrl, afterText] = split(after);
  if (BROWSER_CONFIRM_TEXT.test(afterText) && !BROWSER_CONFIRM_TEXT.test(beforeText)) return true;
  const path = (url) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return ''; } };
  if (afterUrl !== beforeUrl && BROWSER_CONFIRM_URL.test(path(afterUrl)) && !BROWSER_CONFIRM_URL.test(path(beforeUrl))) return true;
  return Boolean(form.formGone && !form.invalid && !form.errors);
}

// A cookie box in a part of the page that is closed to scripts, or has a tree of its own (Transcend at Rippling, Usercentrics): looked for from outside, and clicked with the
// mouse, because such a box hears nothing else. Only inside something that calls itself a cookie or consent box. Returns whether something was clicked.
const COOKIE_REJECT = /^(?:(?:reject|decline|refuse|deny)(?: all)?(?: (?:non[- ]?(?:necessary|essential)|unnecessary|optional|additional))?(?: cookies)?|(?:(?:use|accept|allow) )?(?:only )?(?:strictly )?(?:necessary|essential)(?: cookies)?(?: only)?)$/i;
const COOKIE_ACCEPT = /^(?:accept(?: all)?(?: cookies)?|allow all|agree|ok|got it|i agree)$/i;
const COOKIE_HOSTS = `[...document.querySelectorAll('[id*=consent i], [id*=cookie i], [id*=usercentrics i], [id*=didomi i], [class*=consent i], [class*=cookie i]')].some((el) => el.shadowRoot || !el.childElementCount)`;
async function browserShadowCookies(cdp, sessionId) {
  if (!await browserEval(cdp, sessionId, COOKIE_HOSTS, 5000)) return false;
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, sessionId, 10000);
  const buttons = [], words = (node) => (node.nodeType === 3 ? node.nodeValue : (node.children || []).map(words).join(' '));
  const walk = (node, cookies) => {
    if (cookies && node.nodeName === 'BUTTON') buttons.push({ id: node.backendNodeId, text: words(node).replace(/\s+/g, ' ').trim() });
    for (const inner of node.shadowRoots || []) walk(inner, cookies || /cookie|consent|usercentrics|didomi/i.test((node.attributes || []).join(' ') + ' ' + node.nodeName));
    for (const child of node.children || []) walk(child, cookies);
  };
  walk(root, false);
  const button = buttons.find(({ text }) => COOKIE_REJECT.test(text)) || buttons.find(({ text }) => COOKIE_ACCEPT.test(text));
  if (!button) return false;
  const { quads } = await cdp.send('DOM.getContentQuads', { backendNodeId: button.id }, sessionId, 5000);
  if (!quads?.[0]) return false;
  const [x1, y1, , , x2, y2] = quads[0], x = (x1 + x2) / 2, y = (y1 + y2) / 2;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId);
  return true;
}

// Cookie and consent banners (founder rule: reject or accept, get rid of it as soon as possible). Reject-first: a visible
// button with a reject label (or a known reject id) is clicked anywhere. Only if there is none, an accept or close button
// INSIDE a cookie/consent container is clicked. Never a submit button, never a button in a form that has text fields, never
// any other button. Same-origin iframes are searched too. Returns 'reject', 'accept' or null.
const BROWSER_DISMISS = `(() => {
  const REJECT_IDS = ['#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '#CybotCookiebotDialogBodyLevelButtonDecline', '#didomi-notice-disagree-button'];
  const REJECT = /^(?:(?:reject|decline|refuse|deny)(?: all)?(?: (?:non[- ]?(?:necessary|essential)|unnecessary|optional|additional))?(?: cookies)?|(?:(?:use|accept|allow) )?(?:only )?(?:strictly )?(?:necessary|essential)(?: cookies)? only|(?:(?:use|accept|allow) )?only (?:strictly )?(?:necessary|essential)(?: cookies)?|(?:agree to|accept|allow|use) (?:the )?(?:strictly )?(?:necessary|essential)(?: cookies)?|continue without accepting)$/i;
  const ACCEPT = /^(accept all|accept|allow all|agree|ok|got it|i agree|close)$/i;
  const CONTEXT = /cookie|consent|gdpr|cmp|onetrust|cookiebot|didomi|usercentrics|truste/i;
  const docs = [document];
  for (const f of document.querySelectorAll('iframe')) { try { if (f.contentDocument && f.contentDocument.body) docs.push(f.contentDocument); } catch (e) { /* another origin */ } }
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = el.ownerDocument.defaultView.getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const text = (b) => (b.innerText || b.value || '').replace(/\\s+/g, ' ').trim();
  const inApplicationForm = (b) => { const f = b.closest('form'); return Boolean(f) && [...f.querySelectorAll('input, textarea, select')].some((el) => !['hidden', 'checkbox', 'radio', 'submit', 'button'].includes(el.type) && shown(el)); };
  const inCookieBox = (b, doc) => { for (let p = b.parentElement; p && p !== doc.body && p !== doc.documentElement; p = p.parentElement) if (CONTEXT.test([p.id, p.getAttribute('class'), p.getAttribute('aria-label')].join(' '))) return true; return false; };
  for (const doc of docs) {
    for (const id of REJECT_IDS) { const el = doc.querySelector(id); if (el && shown(el)) { el.click(); return 'reject'; } }
    const buttons = [...doc.querySelectorAll('button, input[type=button], [role=button]')].filter((b) => (b.getAttribute('type') || '').toLowerCase() !== 'submit' && shown(b) && !b.disabled && !inApplicationForm(b));
    const reject = buttons.find((b) => REJECT.test(text(b)));
    if (reject) { reject.click(); return 'reject'; }
  }
  for (const doc of docs) {
    const accept = [...doc.querySelectorAll('button, input[type=button], [role=button]')].find((b) => (b.getAttribute('type') || '').toLowerCase() !== 'submit' && shown(b) && !b.disabled && !inApplicationForm(b)
      && (ACCEPT.test(text(b)) || /^close$/i.test(b.getAttribute('aria-label') || '')) && inCookieBox(b, doc));
    if (accept) { accept.click(); return 'accept'; }
  }
  return null;
})()`;

// Greenhouse: an employer page opened with ?gh_jid=<id> often has no form, only an embedded Greenhouse board. When the page has
// no fillable form, find the board token in its embed script, frame or links so the board's own job page can be opened.
// Returns { jid, token, eu } or null.
const BROWSER_GREENHOUSE = (openedUrl) => `(() => {${BROWSER_HELPERS}
  const jid = [${JSON.stringify(openedUrl)}, location.href].map((u) => { try { return new URL(u).searchParams.get('gh_jid'); } catch { return null; } }).find((v) => v && /^[0-9]{1,20}$/.test(v));
  if (!jid) return null;
  const fields = [...document.querySelectorAll('input, select, textarea')].filter(fillable).filter((el) => !/search|newsletter|subscribe/.test(describe(el)) && !signUp(el));
  if (finalButton() || fields.length >= 2) return null;
  const urls = [...document.querySelectorAll('script[src], iframe[src], a[href]')].map((el) => el.getAttribute('src') || el.getAttribute('href'));
  for (const raw of urls) {
    let u; try { u = new URL(raw, location.href); } catch { continue; }
    const m = /^(?:job-boards|boards)(\\.eu)?\\.greenhouse\\.io$/i.exec(u.hostname);
    if (!m) continue;
    const token = u.searchParams.get('for') || (/^\\/embed\\//.test(u.pathname) ? '' : u.pathname.split('/')[1]);
    if (token && /^[A-Za-z0-9_-]{1,100}$/.test(token) && token !== 'embed') return { jid, token, eu: Boolean(m[1]) };
  }
  return null;
})()`;
// The advert on a page that lets no program read it, as a person who opened it sees it. First what the page says of its one job for search engines
// (JobPosting: the title and the whole text), else the visible text of its main part, without menus and forms. Returns { text, words, url }.
const ADVERT_WORDS = 60; // as LEAST in applyjet/gradharbour/run.py: with fewer it is not the whole advert
const BROWSER_ADVERT = `(() => {
  const count = (text) => (text.match(/\\S+/g) || []).length;
  const clean = (text) => text.replace(/[ \\t\\u00a0]+/g, ' ').replace(/ ?\\n ?/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', bull: '•', hellip: '…', euro: '€', pound: '£' };
  const signs = (text) => text.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,6});/gi, (all, name) => { if (name[0] !== '#') return SIGNS[name.toLowerCase()] ?? all; const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1)); return code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' '; });
  const plain = (html) => { const text = String(html ?? ''), tags = /<[a-z]/i.test(text) ? text : signs(text); return signs(tags.replace(/<(?:br|\\/p|\\/li|\\/h[1-6]|\\/div|\\/tr)[^>]*>/gi, '\\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]*>/g, ' ')); };
  const jobs = [], walk = (one, deep) => {
    if (!one || typeof one !== 'object' || deep > 4) return;
    if (Array.isArray(one)) return one.forEach((x) => walk(x, deep + 1));
    if ([].concat(one['@type']).includes('JobPosting')) jobs.push(one); else walk(one['@graph'] || one.mainEntity, deep + 1);
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(script.textContent), 0); } catch (e) { /* not for us */ } }
  if (jobs.length === 1) {
    const text = clean(plain(jobs[0].title) + '\\n\\n' + ['description', 'responsibilities', 'qualifications', 'skills'].map((key) => (typeof jobs[0][key] === 'string' ? plain(jobs[0][key]) : '')).filter(Boolean).join('\\n\\n'));
    if (count(text) >= ${ADVERT_WORDS}) return { text, words: count(text), url: location.href };
  }
  if (!document.body) return { text: '', words: 0, url: location.href };
  const said = (el) => clean(el.innerText || ''), main = [...document.querySelectorAll('main, [role=main], article')].map((el) => [el, count(said(el))]).sort((a, b) => b[1] - a[1])[0];
  const root = main && main[1] >= ${ADVERT_WORDS} ? main[0] : document.body;
  let text = said(root);
  for (const el of root.querySelectorAll('nav, [role=navigation], footer, [role=contentinfo], form, dialog, [role=dialog]')) {
    const part = said(el), rest = part.length > 20 ? text.split(part).join('\\n') : text;
    if (count(rest) >= ${ADVERT_WORDS} && count(rest) * 2 > count(text)) text = rest; // a page that stands in a form or a dialog as a whole is its advert
  }
  const title = [...document.querySelectorAll('h1')].map(said).find(Boolean) || document.title || '';
  text = clean(text.includes(title) ? text : title + '\\n\\n' + text);
  return { text, words: count(text), url: location.href };
})()`;
// "Show more" in front of the rest of an advert. Never a link, and never a button that sends a form.
const BROWSER_MORE = `(() => { let n = 0;
  for (const el of document.querySelectorAll('button, [role=button], summary')) if (n < 5 && el.type !== 'submit' && el.getClientRects().length && /^(?:show|read|see|view) (?:more|all|(?:the )?full (?:job )?(?:description|advert|details))$/i.test((el.innerText || '').trim())) { el.click(); n += 1; }
  return n; })()`;
// Does the text name this job? Half of the longer words of its title are enough: pages shorten a title, and add a place or a team to it.
function advertNames(text, role) {
  const low = text.toLowerCase(), words = (String(role || '').toLowerCase().match(/[\p{L}\p{N}+#]{3,}/gu) || []);
  return !words.length || words.filter((word) => low.includes(word)).length * 2 >= words.length;
}
// The provider. transport: { acquire(keepAliveMs) -> browser id, connect(browser id) -> WebSocket-like } so the checks can
// drive a local Chrome (and an optional mapUrl(url) -> url to send the Greenhouse board address to a local page); readCv(cv) -> Uint8Array | null reads the tailored CV from the file store. The session id ApplyJet
// stores is "<browser id>|<tab id>": every later step works in the tab open() used, never a popup that opened since.
function applydeskBrowserProvider(transport, readCv, most = BROWSER_CV_MAX) {
  const split = (sessionId) => { const [browser, target] = String(sessionId).split('|'); return { browser, target: target || null }; };
  // A remote browser may take one connection at a time and frees it a moment after the last one closed: retry briefly.
  const connect = async (browser) => {
    let last;
    for (const pause of [0, 1000, 2500]) {
      if (pause) await browserWait(pause);
      try { return cdpClient(await transport.connect(browser)); } catch (error) { last = error; }
    }
    throw last;
  };
  // One short connection per step: connect, attach to the tab, run, disconnect. The remote browser stays open in between.
  const withPage = async (sessionId, work) => {
    const { browser, target } = split(sessionId);
    const cdp = await connect(browser);
    try {
      const page = await browserPage(cdp, target);
      return await work(cdp, page);
    } finally { await cdp.close(); }
  };
  const navigate = async (cdp, page, url) => {
    const answer = await cdp.send('Page.navigate', { url }, page.sessionId);
    if (answer.errorText) throw new Error('The job page did not open: ' + answer.errorText);
    await browserSettle(cdp, page.sessionId);
    await dismiss(cdp, page);
  };
  // Clears a cookie banner if there is one. Never fails a step: a page that cannot be scripted is looked at as it is.
  const dismiss = async (cdp, page) => {
    try { if (await browserEval(cdp, page.sessionId, BROWSER_DISMISS, 5000) || await browserShadowCookies(cdp, page.sessionId)) await browserWait(600); } catch { /* looked at as it is */ }
  };
  // Many pages draw their form a moment after they have loaded (Ashby, BambooHR): goes on as soon as there is a box to fill.
  const formThere = async (cdp, page, most = 8000) => {
    for (const until = Date.now() + most; Date.now() < until; await browserWait(250)) {
      try { if (await browserEval(cdp, page.sessionId, BROWSER_HAS_FORM)) return true; } catch { /* the page goes on to the next one */ }
    }
    return false;
  };
  const print = (cdp, page) => browserEval(cdp, page.sessionId, BROWSER_PRINT, 5000);
  const provider = {
    // sessionId: in the tab that is open already, as when a site has forgotten after a log-in which job it was about.
    async open({ url, sessionId = null }) {
      let address;
      try { address = new URL(url); } catch { throw new Error('The job link is not a web address.'); }
      if (!['https:', 'http:'].includes(address.protocol)) throw new Error('The job link is not a web address.');
      const browser = sessionId ? split(sessionId).browser : await transport.acquire(BROWSER_KEEP_ALIVE_MS);
      let targetId;
      try {
        await withPage(sessionId || browser, async (cdp, page) => {
          targetId = page.targetId;
          await cdp.send('Page.enable', {}, page.sessionId);
          await navigate(cdp, page, address.href);
          await formThere(cdp, page, 1500);
          // From the advert to its form, at most three steps: a page behind "Apply" can hold the form in a frame (Stripe).
          for (let step = 0; step < 3; step++) {
            // An employer page that embeds the form from an applicant-tracking host: open the form itself.
            const frame = await browserEval(cdp, page.sessionId, BROWSER_FRAME);
            if (frame) { await navigate(cdp, page, transport.mapUrl ? transport.mapUrl(frame) : frame); await formThere(cdp, page); return; }
            // Greenhouse ?gh_jid= with no form on the employer page: open the board's job page from the embedded board token.
            const board = step ? null : await browserEval(cdp, page.sessionId, BROWSER_GREENHOUSE(address.href));
            if (board) {
              const job = 'https://job-boards' + (board.eu ? '.eu' : '') + '.greenhouse.io/' + board.token + '/jobs/' + board.jid;
              await navigate(cdp, page, transport.mapUrl ? transport.mapUrl(job) : job);
              await formThere(cdp, page);
              return;
            }
            // Only the advert: go on to its form. Never to a job board, where a person signs in and applies.
            const apply = step < 2 ? await browserEval(cdp, page.sessionId, BROWSER_APPLY) : null;
            if (apply?.href && !applydeskIsBoard(null, apply.href)) await navigate(cdp, page, apply.href);
            // With the mouse, as a person does it: a tab "Apply" often hears nothing else (Recruitee).
            else if (apply?.press) {
              await browserClick(cdp, page.sessionId, '[data-gh-apply]');
              await browserSettle(cdp, page.sessionId, 10000);
              await dismiss(cdp, page);
              // Something lay on it: pressed once more by the page itself.
              if (!await formThere(cdp, page, 3000)) await browserEval(cdp, page.sessionId, "document.querySelector('[data-gh-apply]')?.click()");
            } else return;
            await formThere(cdp, page);
          }
        });
      } catch (error) {
        if (!sessionId) try { await provider.close(browser); } catch { /* the keep-alive timeout ends it */ }
        throw error;
      }
      return { sessionId: browser + '|' + targetId };
    },
    // Only reads: the advert of a role, in a browser as a person has it. { text } or { no: why }, in words for the team. Nothing is typed, and a human check or a log-in is a person's.
    async read({ url, role = '' }) {
      let address;
      try { address = new URL(url); } catch { return { no: 'Its link is not a web address.' }; }
      if (!['https:', 'http:'].includes(address.protocol)) return { no: 'Its link is not a web address.' };
      const browser = await transport.acquire(BROWSER_KEEP_ALIVE_MS);
      return withPage(browser, async (cdp, page) => {
        await cdp.send('Page.enable', {}, page.sessionId);
        // Many pages write their text a moment after they have loaded, or look at the visitor first: read until it stands still.
        const text = async (most) => {
          let last = null;
          for (const until = Date.now() + most; ; await browserWait(500)) {
            const one = await browserEval(cdp, page.sessionId, BROWSER_ADVERT, 5000).catch(() => null);
            if (one && one.words >= ADVERT_WORDS && one.text === last?.text && advertNames(one.text, role)) return one;
            last = one || last;
            if (Date.now() > until) return last || { text: '', words: 0, url: address.href };
          }
        };
        const good = (one) => one.words >= ADVERT_WORDS && advertNames(one.text, role);
        await navigate(cdp, page, address.href);
        let found = await text(12000);
        // The advert stands in a frame of the employer's applicant system, or on its board.
        if (!good(found)) {
          const frame = await browserEval(cdp, page.sessionId, BROWSER_FRAME).catch(() => null), board = frame ? null : await browserEval(cdp, page.sessionId, BROWSER_GREENHOUSE(address.href)).catch(() => null);
          const next = frame || (board && 'https://job-boards' + (board.eu ? '.eu' : '') + '.greenhouse.io/' + board.token + '/jobs/' + board.jid);
          if (next) { await navigate(cdp, page, transport.mapUrl ? transport.mapUrl(next) : next); found = await text(8000); }
        }
        if (await browserEval(cdp, page.sessionId, BROWSER_MORE).catch(() => 0)) { await browserWait(500); const whole = await text(3000); if (good(whole)) found = whole; }
        const look = await browserEval(cdp, page.sessionId, BROWSER_LOOK);
        if (applydeskIsBoard(null, look.url)) return { no: 'It leads to a job site, where a person reads it.' };
        if (look.gone) return { no: 'The page says that this job is gone.' };
        if (good(found)) return { text: found.text };
        const check = applydeskCloudCheck(look);
        if (check) return { no: check === 'captcha' ? 'The page asks whether you are human.' : 'The page asks for a log-in.' };
        return { no: found.words < ADVERT_WORDS ? 'The page shows no advert.' : 'The page does not name this job.' };
      });
    },
    look(sessionId) {
      return withPage(sessionId, async (cdp, page) => { await dismiss(cdp, page); return browserEval(cdp, page.sessionId, BROWSER_LOOK); });
    },
    // Fills the form: contact boxes, the CV and the cover letter, then every question that the customer's saved answers or a person of the
    // team answered (applydeskFormPlan: dropdowns, lists that open on a click, radio buttons, Yes and No buttons, check boxes, text, numbers and
    // days). A multi-step form is followed with its Next button (never Submit), at most BROWSER_STEPS pages. It stops at the first page with a
    // required question that nobody answered: { unanswered } names them as a person reads them, and the session waits. byHand: what the page insists
    // on and only a person can do there. said: what the page said in windows of its own. busy: it still reads the CV. typed: what went into each field, for the audit trail. As long as the page is not loaded
    // anew, the CV does not go into another box too, only because that is the one that is left ("Anything else?").
    async fill(sessionId, { fields = [], cv = null, letter = null, coverLetter = null, bank = null, given = {} } = {}) {
      const packed = async (file) => {
        const bytes = file && await readCv(file);
        if (!bytes || bytes.byteLength > most) return null;
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { filename: file.filename || 'cv.pdf', type: file.contentType || 'application/pdf', base64: btoa(binary) };
      };
      const file = await packed(cv);
      const safe = fields.filter((field) => field && typeof field.key === 'string' && typeof field.value === 'string' && field.value.length <= 500)
        .map((field) => ({ key: field.key, value: field.value }));
      return withPage(sessionId, async (cdp, page) => {
        const sid = page.sessionId;
        await dismiss(cdp, page);
        const words = typeof coverLetter === 'string' && coverLetter.trim() && coverLetter.length <= 6000 ? coverLetter : null;
        const total = { filled: 0, cv: false, coverLetter: false, typed: [], said: [], busy: false, unanswered: [], byHand: [], steps: 1 };
        for (let step = 0; step < BROWSER_STEPS; step++) {
          // A later page that asks for a sign-in, a code or a CAPTCHA is never filled: the session pauses on it (applydeskCloudDrive).
          if (step && applydeskCloudCheck(await browserEval(cdp, sid, BROWSER_LOOK))) break;
          await browserEval(cdp, sid, BROWSER_HUSH(90000));
          const result = await browserEval(cdp, sid, BROWSER_FILL({ fields: safe, cv: total.cv ? null : file, coverLetter: total.coverLetter ? null : words })) || {};
          total.filled += result.filled || 0;
          total.cv ||= Boolean(result.cv);
          total.coverLetter ||= Boolean(result.coverLetter);
          for (const t of result.typed || []) total.typed.push({ ...t, step });
          if (letter && !total.coverLetter && await browserEval(cdp, sid, `(() => {${BROWSER_HELPERS} return [...place().querySelectorAll('input[type=file]')].some((el) => /cover.?letter|covering letter|motivation/.test(describe(el))); })()`)) {
            const paper = await packed(letter), attached = paper && await browserEval(cdp, sid, BROWSER_LETTER(paper));
            if (attached) { total.coverLetter = true; total.typed.push({ ...attached, step }); }
          }
          await browserQuiet(cdp, sid, 2500); // uploads and field checks that run on change
          // Many pages read the CV and write into the boxes what they found: then what they emptied is filled in again.
          if (result.cv) {
            total.busy = await browserRead(cdp, sid);
            await browserQuiet(cdp, sid, 1500);
            const again = await browserEval(cdp, sid, BROWSER_FILL({ fields: safe })) || {};
            for (const t of again.typed || []) if (!total.typed.some((one) => one.step === step && one.field === t.field)) { total.typed.push({ ...t, step }); total.filled++; }
          }
          const dial = await browserDial(cdp, sid, [safe.find((field) => field.key === 'phone')?.value, bank && formPhoneWhole(bank)].find((one) => one && /^\+/.test(one.trim())), bank ? formLives(bank) : null);
          if (dial?.option) total.typed.push({ field: 'Country code of the phone number', kind: 'select', key: 'dial', value: dial.option, step });
          const put = new Map(), closed = new Map(); // what went into each question of this page, and the lists that need a person
          let asks = [], byHand = [];
          // Again after every round: an answer can show a follow-up question (a "yes" that asks which permit).
          for (let round = 0; round < 4; round++) {
            const { questions = [] } = await browserEval(cdp, sid, BROWSER_QUESTIONS) || {};
            const plan = applydeskFormPlan(questions.filter((q) => q.kind !== 'combobox'), bank || {}, given);
            if (plan.answers.length) await browserEval(cdp, sid, BROWSER_ANSWER(plan.answers));
            for (const a of plan.answers) put.set(a.field + '|' + (a.kind === 'checkboxes' ? a.option : ''), { field: a.field, kind: { buttons: 'radio', number: 'text', date: 'text' }[a.kind] || a.kind, key: a.key, value: a.option ?? a.value ?? 'Ticked', step });
            let chosen = 0;
            ({ asks, byHand } = plan);
            for (const q of questions) {
              if (q.kind !== 'combobox' || q.answered) continue;
              const { open, search } = applydeskFormOpens(q, bank || {}, given);
              if (!open) continue;
              if (closed.has(q.label)) { asks = asks.concat(closed.get(q.label).asks); byHand = byHand.concat(closed.get(q.label).byHand); continue; }
              const read = (options) => applydeskFormPlan([{ ...q, options }], bank || {}, given);
              const done = await browserPick(cdp, sid, q, search, (options) => read(options).answers[0]?.option ?? null);
              if (done.option) { chosen++; const { field, key } = read([done.option]).answers[0] || { field: formClean(q.label), key: null }; put.set(field + '|', { field, kind: 'select', key, value: done.option, step }); continue; }
              // Nothing of ours fits: a required one is asked, with what the list offers and what it did not know.
              const left = applydeskFormPlan([{ ...q, options: done.options }], bank || {}, { company: given.company, nothingFits: true });
              closed.set(q.label, { ...left, asks: left.asks.map((ask) => (done.missed ? { ...ask, missed: done.missed } : ask)) });
              asks = asks.concat(closed.get(q.label).asks);
              byHand = byHand.concat(closed.get(q.label).byHand);
            }
            if (!plan.answers.length && !chosen) break;
            await browserQuiet(cdp, sid, 1000);
          }
          total.typed.push(...put.values());
          total.unanswered = [...new Map(asks.map((ask) => [ask.key, ask])).values()];
          total.byHand = [...new Set(byHand)];
          for (const text of await browserEval(cdp, sid, BROWSER_SAID) || []) if (!total.said.includes(text)) total.said.push(text);
          if (dial?.wrong) total.byHand.push('Phone number: the code of the country');
          if (asks.length || byHand.length || dial?.wrong) break;
          const before = await browserEval(cdp, sid, BROWSER_PAGE_MARK);
          if (!await browserEval(cdp, sid, BROWSER_NEXT)) break;
          await browserSettle(cdp, sid, 10000);
          await dismiss(cdp, page);
          if (await browserEval(cdp, sid, BROWSER_PAGE_MARK) === before) break; // the page did not move on: a person looks
          total.steps++;
        }
        await browserEval(cdp, sid, BROWSER_HUSH(total.busy ? 20000 : 0)).catch(() => {});
        return total;
      });
    },
    // Whose email address, phone and name stand in the page now (formStranger tells whether they are this customer's).
    who(sessionId) {
      return withPage(sessionId, (cdp, page) => browserEval(cdp, page.sessionId, FORM_WHO));
    },
    // Types the code that was emailed to the customer and presses the button that sends it. false: the page has no place for this code. The
    // code is typed and forgotten: it is in no answer, no log and no table.
    code(sessionId, code) {
      if (!/^[A-Za-z0-9]{4,10}$/.test(code || '')) return Promise.resolve(false);
      return withPage(sessionId, async (cdp, page) => {
        const typed = await browserCode(cdp, page.sessionId, code);
        if (typed) await dismiss(cdp, page);
        return typed;
      });
    },
    liveView(sessionId) {
      return withPage(sessionId, async (cdp, page) => {
        const params = { mode: 'tab', expiresInMs: BROWSER_LIVE_VIEW_MS, targetId: page.targetId };
        // A browser-level command naming the tab; older sessions answered it on the tab's own session.
        let answer;
        try { answer = await cdp.send('Cloudflare.getLiveView', params); } catch { answer = await cdp.send('Cloudflare.getLiveView', params, page.sessionId); }
        const link = answer.devtoolsFrontendUrl;
        if (typeof link !== 'string' || !link.startsWith('https://')) throw new Error('The browser gave no live view link.');
        return link;
      });
    },
    submit(sessionId) {
      return withPage(sessionId, async (cdp, page) => {
        const before = await print(cdp, page);
        await browserEval(cdp, page.sessionId, BROWSER_HUSH(40000)); // what the page says in a window of its own counts as its words (BROWSER_PRINT)
        if (!await browserEval(cdp, page.sessionId, BROWSER_PRESS)) throw new Error('No submit button on the page.');
        // Wait for the confirmation: a new address or new page text, up to 20 seconds. No change means nothing was sent.
        const until = Date.now() + 20000;
        let changed = false;
        while (!changed && Date.now() < until) {
          await browserWait(1000);
          try { changed = await print(cdp, page) !== before; } catch { /* the next page is loading */ }
        }
        if (!changed) throw new Error('The page did not change after Submit.');
        await browserSettle(cdp, page.sessionId, 8000);
        // A change is not proof: the portal must show that it took the application (applydeskSubmitConfirmed).
        let after = '';
        let form = { formGone: false, invalid: true, errors: true };
        try { after = await print(cdp, page); form = await browserEval(cdp, page.sessionId, BROWSER_AFTER, 5000) || form; } catch { /* read as unconfirmed */ }
        await browserEval(cdp, page.sessionId, BROWSER_HUSH(0), 5000).catch(() => {});
        const confirmed = applydeskSubmitConfirmed(before, after, form);
        // JPEG keeps the answer well under the 1 MB WebSocket message limit on image-heavy pages.
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: false }, page.sessionId, 30000);
        return { screenshot: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), contentType: 'image/jpeg', confirmed };
      });
    },
    async close(sessionId) {
      const cdp = await connect(split(sessionId).browser);
      try { await cdp.send('Browser.close', {}, undefined, 10000); } catch { /* closing drops the connection before the answer */ }
      finally { await cdp.close(); }
    },
  };
  return provider;
}

// The Cloudflare transport over the BROWSER binding.
function applydeskCloudflareBrowser(env) {
  const binding = env.BROWSER;
  if (!binding || typeof binding.fetch !== 'function') return null;
  return applydeskBrowserProvider({
    async acquire(keepAliveMs) {
      const response = await binding.fetch(BROWSER_HOST + '/v1/devtools/browser?keep_alive=' + keepAliveMs, { method: 'POST' });
      if (response.status === 429) throw new Error('The cloud browser limit is reached. Try again later.');
      if (!response.ok) throw new Error('The cloud browser did not start: ' + response.status);
      const { sessionId } = await response.json();
      if (!sessionId) throw new Error('The cloud browser did not start.');
      return sessionId;
    },
    async connect(sessionId) {
      const response = await binding.fetch(BROWSER_HOST + '/v1/devtools/browser/' + encodeURIComponent(sessionId), { headers: { Upgrade: 'websocket' } });
      const socket = response.webSocket;
      if (!socket) throw new Error('The cloud browser session has ended.');
      socket.accept();
      return socket;
    },
  }, (cv) => applydeskFileBytes(env, cv));
}
// The CV or letter that goes into a form, from the file store.
async function applydeskFileBytes(env, cv) {
  if (!env.BUCKET) return null;
  const object = await env.BUCKET.get(cv.fileKey || cvFileKey(cv));
  return object ? new Uint8Array(await object.arrayBuffer()) : null;
}
