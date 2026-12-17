// Apply Desk cloud browser provider on Cloudflare Browser Run (the BROWSER binding in wrangler.jsonc). It is the object
// applydesk-cloud.mjs calls env.APPLYDESK_BROWSER: open, look, fill, liveView, submit, close (docs/APPLYDESK-CLOUD.md).
// It speaks the Chrome DevTools Protocol over the binding's WebSocket, the same endpoints @cloudflare/puppeteer 2.x uses
// (POST /v1/devtools/browser?keep_alive= to start a browser, GET /v1/devtools/browser/<id> with Upgrade: websocket to drive
// it), so the site needs no npm package. Each Apply Desk session is its own remote browser: nothing is shared between roles.
// What it never does: type a password or a one-time code, solve or skip a CAPTCHA, or press Submit on its own. submit() runs
// only from applydeskCloudApprove, after a named person approved the filled page.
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

// Waits until the page has loaded (or the time is up: a slow page is looked at as it is).
async function browserSettle(cdp, sessionId, ms = 15000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if (await browserEval(cdp, sessionId, 'document.readyState', 5000) === 'complete') break; } catch { /* navigating */ }
    await browserWait(500);
  }
  await browserWait(800); // forms built by script after load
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

// Page-side helpers shared by every script, so look, fill and submit agree on what is visible, what is a code box and which
// button is the final submit. A final submit is a button with one of these exact labels inside a form (or the page, when
// the employer's page has no <form>) that holds at least two visible fillable fields. A bare "Apply" or "Apply now" never
// counts: on most careers pages that button only opens the form.
const BROWSER_HELPERS = `
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const describe = (el) => {
    const parts = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('autocomplete')];
    if (el.id) for (const l of document.querySelectorAll('label[for="' + CSS.escape(el.id) + '"]')) parts.push(l.innerText);
    const wrap = el.closest('label'); if (wrap) parts.push(wrap.innerText);
    const by = el.getAttribute('aria-labelledby'); if (by) for (const id of by.split(/\\s+/)) parts.push(document.getElementById(id)?.innerText);
    return parts.filter(Boolean).join(' ').toLowerCase();
  };
  const secret = (el) => {
    const words = describe(el);
    return el.type === 'password' || el.getAttribute('autocomplete') === 'one-time-code' || el.getAttribute('inputmode') === 'numeric'
      || (el.maxLength > 0 && el.maxLength <= 8)
      || /password|passcode|one.?time|\\botp\\b|verification|\\bcode\\b|\\bpin\\b|2fa|mfa|token|security|confirmation|captcha/.test(words);
  };
  const fillable = (el) => el.matches('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]), select, textarea') && (el.type === 'file' || shown(el));
  const buttonText = (b) => (b.innerText || b.value || b.getAttribute('aria-label') || '').trim();
  const FINAL = /^(submit|submit (my |your |this )?application|send (my )?application|complete (my )?application)$/i;
  const finalButton = () => {
    for (const b of document.querySelectorAll('button, input[type=submit], [role=button]')) {
      if (!shown(b) || !FINAL.test(buttonText(b))) continue;
      const scope = b.closest('form') || document;
      if ([...scope.querySelectorAll('input, select, textarea')].filter(fillable).length >= 2) return { button: b, scope };
    }
    return null;
  };
  const required = (el) => el.required || el.getAttribute('aria-required') === 'true' || /\\*|\\(required\\)/.test(describe(el));
  const empty = (el) => el.type === 'file' ? !(el.files && el.files.length) : !String(el.value || '').trim();
`;

// What a person must do on this page and whether the form is filled and on its last step. Runs inside the page.
// flags: captcha (a CAPTCHA widget or frame), password-field, code-field. atReview: a final submit button (above) shows and
// its form has at least one required field and none left empty. The text is what applydeskCloudCheck reads.
const BROWSER_LOOK = `(() => {${BROWSER_HELPERS}
  const flags = [];
  // Only a challenge a person can see counts. Google's invisible reCAPTCHA (corner badge, size=invisible frame, hidden challenge
  // frame) is not one: it scores the visitor in the background. Software never solves a CAPTCHA either way.
  const onScreen = (el) => {
    if (!shown(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.bottom <= 0) return false;
    for (let p = el; p && p.nodeType === 1; p = p.parentElement) if (getComputedStyle(p).opacity === '0') return false;
    return true;
  };
  const invisibleKind = (el) => /size=invisible/i.test(el.getAttribute('src') || '') || el.getAttribute('data-size') === 'invisible' || el.closest('.grecaptcha-badge');
  const challengeFrame = (f) => /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha|captcha/i.test(f.getAttribute('src') || '');
  if ([...document.querySelectorAll('iframe')].some((f) => challengeFrame(f) && !invisibleKind(f) && onScreen(f))
    || [...document.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]')].some((el) => !invisibleKind(el) && onScreen(el))
    || /i'?m not a robot|verify (that )?you(?:'re| are) (a )?human/i.test(document.body ? document.body.innerText : '')) flags.push('captcha');
  const inputs = [...document.querySelectorAll('input')].filter((el) => el.type !== 'hidden' && shown(el));
  if (inputs.some((el) => el.type === 'password')) flags.push('password-field');
  if (inputs.some((el) => el.type !== 'password' && (el.getAttribute('autocomplete') === 'one-time-code' || /one.?time|\\botp\\b|verification code|security code|enter (the )?code|code (we|was) (sent|emailed)/.test(describe(el))))) flags.push('code-field');
  const final = finalButton();
  const fields = final ? [...final.scope.querySelectorAll('input, select, textarea')].filter(fillable).filter(required) : [];
  const unchecked = final ? [...final.scope.querySelectorAll('input[type=checkbox][required], input[type=radio][required]')]
    .filter((el) => !final.scope.querySelector('input[name="' + CSS.escape(el.name) + '"]:checked')) : [];
  const text = (document.body ? document.body.innerText : '').replace(/\\s+\\n/g, '\\n').slice(0, ${BROWSER_TEXT_MAX});
  return { text, flags, atReview: Boolean(final) && fields.length > 0 && !fields.some(empty) && unchecked.length === 0, url: location.href };
})()`;

// Fills ordinary empty fields and attaches the CV. Never touches password, code or hidden fields, never ticks a box and
// never presses a button. Search and newsletter boxes outside the form are left alone. Returns { filled, cv }.
const BROWSER_FILL = (input) => `(async () => {${BROWSER_HELPERS}
  const input = ${JSON.stringify(input)};
  const NOT_THE_PERSON = /first|last|given|family|surname|user|company|employer|school|universit|referr|reference|manager|contact|emergency|preferred|nick/;
  const rules = [
    ['first-name', /first.?name|given.?name|forename/], ['last-name', /last.?name|surname|family.?name/],
    ['email', /e-?mail/], ['phone', /phone|mobile|telephone|\\btel\\b/], ['linkedin', /linkedin/],
    ['portfolio', /portfolio|website|personal site|github/], ['city', /\\bcity\\b|location|town|where do you live/],
    ['current-employer', /current (company|employer)|present employer/], ['current-title', /current (job )?title|current (role|position)/],
    ['notice-period', /notice period/], ['expected-pay', /expected (salary|pay|compensation)|salary expectation|desired salary/],
    ['full-name', /full.?name|^name\\b|your name|\\bname\\b/],
  ];
  const values = Object.fromEntries(input.fields.map((f) => [f.key, f.value]));
  const scope = finalButton()?.scope || document.querySelector('form') || document;
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    for (const name of ['input', 'change', 'focusout']) el.dispatchEvent(new Event(name, { bubbles: true }));
  };
  let filled = 0;
  const typed = []; // what was put in each field, for the audit trail (applydesk_form_entries); never a secret field
  for (const el of scope.querySelectorAll('input, textarea')) {
    const type = (el.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel', 'url', 'textarea'].includes(type) || el.readOnly || el.disabled || !shown(el) || String(el.value || '').trim() || secret(el)) continue;
    const words = describe(el);
    if (!words || /search|newsletter|subscribe|coupon|promo/.test(words)) continue;
    const rule = rules.find(([key, re]) => values[key] && re.test(words) && !(key === 'full-name' && NOT_THE_PERSON.test(words)));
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
  if (input.cv) {
    const files = [...scope.querySelectorAll('input[type=file]')].filter((el) => !el.disabled && !(el.files && el.files.length) && !/cover|letter|photo|picture|portfolio/.test(describe(el)));
    const target = files.find((el) => /resume|\\bcv\\b|curriculum/.test(describe(el))) || (files.length === 1 ? files[0] : null);
    if (target) {
      const bytes = Uint8Array.from(atob(input.cv.base64), (c) => c.charCodeAt(0));
      const box = new DataTransfer();
      box.items.add(new File([bytes], input.cv.filename, { type: input.cv.type || 'application/pdf' }));
      target.files = box.files;
      for (const name of ['input', 'change']) target.dispatchEvent(new Event(name, { bubbles: true }));
      cv = true;
      typed.push({ field: describe(target).slice(0, 200), kind: 'file', key: 'cv', value: input.cv.filename });
    }
  }
  return { filled, cv, coverLetter, typed };
})()`;

// Presses the same final submit button BROWSER_LOOK found. Only applydeskCloudApprove reaches this, after a person approved.
const BROWSER_PRESS = `(() => {${BROWSER_HELPERS}
  const final = finalButton();
  if (!final) return false;
  final.button.click();
  return true;
})()`;
// A page fingerprint: address and visible text. A submit that changes neither did not send the form.
const BROWSER_PRINT = `location.href + '\\n' + (document.body ? document.body.innerText : '')`;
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

// Cookie and consent banners (founder rule: reject or accept, get rid of it as soon as possible). Reject-first: a visible
// button with a reject label (or a known reject id) is clicked anywhere. Only if there is none, an accept or close button
// INSIDE a cookie/consent container is clicked. Never a submit button, never a button in a form that has text fields, never
// any other button. Same-origin iframes are searched too. Returns 'reject', 'accept' or null.
const BROWSER_DISMISS = `(() => {
  const REJECT_IDS = ['#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '#CybotCookiebotDialogBodyLevelButtonDecline', '#didomi-notice-disagree-button'];
  const REJECT = /^(reject all|reject|decline all|decline|only necessary|necessary only|use necessary cookies only|refuse)$/i;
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
  const fields = [...document.querySelectorAll('input, select, textarea')].filter(fillable).filter((el) => !/search|newsletter|subscribe/.test(describe(el)));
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
// The provider. transport: { acquire(keepAliveMs) -> browser id, connect(browser id) -> WebSocket-like } so the checks can
// drive a local Chrome (and an optional mapUrl(url) -> url to send the Greenhouse board address to a local page); readCv(cv) -> Uint8Array | null reads the tailored CV from the file store. The session id Apply Desk
// stores is "<browser id>|<tab id>": every later step works in the tab open() used, never a popup that opened since.
function applydeskBrowserProvider(transport, readCv) {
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
    try { if (await browserEval(cdp, page.sessionId, BROWSER_DISMISS, 5000)) await browserWait(600); } catch { /* looked at as it is */ }
  };
  const print = (cdp, page) => browserEval(cdp, page.sessionId, BROWSER_PRINT, 5000);
  const provider = {
    async open({ url }) {
      let address;
      try { address = new URL(url); } catch { throw new Error('The job link is not a web address.'); }
      if (!['https:', 'http:'].includes(address.protocol)) throw new Error('The job link is not a web address.');
      const browser = await transport.acquire(BROWSER_KEEP_ALIVE_MS);
      let targetId;
      try {
        await withPage(browser, async (cdp, page) => {
          targetId = page.targetId;
          await cdp.send('Page.enable', {}, page.sessionId);
          await navigate(cdp, page, address.href);
          // An employer page that embeds the form from an applicant-tracking host: open the form itself.
          const frame = await browserEval(cdp, page.sessionId, `([...document.querySelectorAll('iframe')].map((f) => f.src).find((src) => {
            try { return ${BROWSER_FORM_FRAMES}.test(new URL(src).hostname); } catch { return false; } }) || null)`);
          if (frame) { await navigate(cdp, page, frame); return; }
          // Greenhouse ?gh_jid= with no form on the employer page: open the board's job page from the embedded board token.
          const board = await browserEval(cdp, page.sessionId, BROWSER_GREENHOUSE(address.href));
          if (board) {
            const job = 'https://job-boards' + (board.eu ? '.eu' : '') + '.greenhouse.io/' + board.token + '/jobs/' + board.jid;
            await navigate(cdp, page, transport.mapUrl ? transport.mapUrl(job) : job);
          }
        });
      } catch (error) {
        try { await provider.close(browser); } catch { /* the keep-alive timeout ends it */ }
        throw error;
      }
      return { sessionId: browser + '|' + targetId };
    },
    look(sessionId) {
      return withPage(sessionId, async (cdp, page) => { await dismiss(cdp, page); return browserEval(cdp, page.sessionId, BROWSER_LOOK); });
    },
    // Fills the form: contact boxes, the CV and cover letter, then every question the customer's saved answers can answer
    // (applydeskFormPlan: dropdowns, radio buttons, check boxes, text boxes). A multi-step form is followed with its Next button
    // (never Submit), at most BROWSER_STEPS pages. It stops at the first page with a required question no saved answer covers:
    // { unanswered } names them, and the session pauses for a person. typed: what went into each field, for the audit trail.
    async fill(sessionId, { fields = [], cv = null, coverLetter = null, bank = null } = {}) {
      let file = null;
      if (cv) {
        const bytes = await readCv(cv);
        if (bytes && bytes.byteLength <= BROWSER_CV_MAX) {
          let binary = '';
          for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          file = { filename: cv.filename || 'cv.pdf', type: cv.contentType || 'application/pdf', base64: btoa(binary) };
        }
      }
      const safe = fields.filter((field) => field && typeof field.key === 'string' && typeof field.value === 'string' && field.value.length <= 500)
        .map((field) => ({ key: field.key, value: field.value }));
      return withPage(sessionId, async (cdp, page) => {
        await dismiss(cdp, page);
        const letter = typeof coverLetter === 'string' && coverLetter.trim() && coverLetter.length <= 6000 ? coverLetter : null;
        const total = { filled: 0, cv: false, coverLetter: false, typed: [], unanswered: [], asks: [], steps: 1 };
        for (let step = 0; step < BROWSER_STEPS; step++) {
          // A later page that asks for a sign-in, a code or a CAPTCHA is never filled: the session pauses on it (applydeskCloudDrive).
          if (step && applydeskCloudCheck(await browserEval(cdp, page.sessionId, BROWSER_LOOK))) break;
          const result = await browserEval(cdp, page.sessionId, BROWSER_FILL({ fields: safe, cv: total.cv ? null : file, coverLetter: total.coverLetter ? null : letter })) || {};
          total.filled += result.filled || 0;
          total.cv ||= Boolean(result.cv);
          total.coverLetter ||= Boolean(result.coverLetter);
          for (const t of result.typed || []) total.typed.push({ ...t, step });
          await browserWait(1500); // uploads and field checks that run on change
          let plan = { answers: [], unknown: [] };
          // Twice: an answer can show a follow-up question (a "yes" that asks which permit).
          for (let pass = 0; pass < 2; pass++) {
            const { questions = [] } = await browserEval(cdp, page.sessionId, BROWSER_QUESTIONS) || {};
            plan = applydeskFormPlan(questions, bank || {});
            if (!plan.answers.length) break;
            await browserEval(cdp, page.sessionId, BROWSER_ANSWER(plan.answers));
            for (const a of plan.answers) total.typed.push({ field: a.field, kind: a.kind, key: a.key, value: a.option ?? a.value ?? 'Ticked', step });
            await browserWait(800);
          }
          if (plan.unknown.length) { total.unanswered = plan.unknown; total.asks = plan.asks || []; break; }
          const before = await browserEval(cdp, page.sessionId, BROWSER_PAGE_MARK);
          if (!await browserEval(cdp, page.sessionId, BROWSER_NEXT)) break;
          await browserSettle(cdp, page.sessionId, 10000);
          await dismiss(cdp, page);
          if (await browserEval(cdp, page.sessionId, BROWSER_PAGE_MARK) === before) break; // the page did not move on: a person looks
          total.steps++;
        }
        return total;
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
  }, async (cv) => {
    if (!env.BUCKET) return null;
    const object = await env.BUCKET.get(cvFileKey(cv));
    return object ? new Uint8Array(await object.arrayBuffer()) : null;
  });
}
