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
        socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });
    },
    close() { try { socket.close(); } catch { /* already closed */ } },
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

// The page target of a session (a new remote browser has one about:blank tab), attached with a flat session id.
async function browserPage(cdp) {
  const { targetInfos = [] } = await cdp.send('Target.getTargets');
  let target = targetInfos.find((info) => info.type === 'page');
  if (!target) target = { targetId: (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId };
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  return { targetId: target.targetId, sessionId };
}

// What a person must do on this page and whether the form is filled and on its last step. Runs inside the page.
// flags: captcha (a CAPTCHA widget or frame), password-field, code-field. atReview: a final submit button is showing and
// every visible required field has a value. The text is what applydeskCloudCheck reads, cut to BROWSER_TEXT_MAX.
const BROWSER_LOOK = `(() => {
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const flags = [];
  const frames = [...document.querySelectorAll('iframe')].map((f) => f.src || '');
  if (frames.some((src) => /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha|captcha/i.test(src))
    || document.querySelector('.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]')) flags.push('captcha');
  if ([...document.querySelectorAll('input[type=password]')].some(shown)) flags.push('password-field');
  if ([...document.querySelectorAll('input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i]')].some(shown)) flags.push('code-field');
  const buttons = [...document.querySelectorAll('button, input[type=submit], [role=button]')].filter(shown);
  const label = (b) => (b.innerText || b.value || b.getAttribute('aria-label') || '').trim();
  const submit = buttons.find((b) => /^(submit|submit (my |your )?application|send (my )?application|apply|apply now|complete (my )?application|finish)$/i.test(label(b)));
  const required = [...document.querySelectorAll('input[required], select[required], textarea[required], [aria-required=true]')]
    .filter((el) => el.type !== 'hidden' && (el.type === 'file' || shown(el)));
  const empty = required.filter((el) => el.type === 'checkbox' || el.type === 'radio'
    ? !document.querySelector('input[name="' + CSS.escape(el.name) + '"]:checked') : el.type === 'file' ? !(el.files && el.files.length) : !String(el.value || '').trim());
  const text = (document.body ? document.body.innerText : '').replace(/\\s+\\n/g, '\\n').slice(0, ${BROWSER_TEXT_MAX});
  return { text, flags, atReview: Boolean(submit) && empty.length === 0, url: location.href };
})()`;

// Fills ordinary empty fields and attaches the CV. Never touches password, code or hidden fields, never ticks a consent
// box and never presses a button. Returns how many fields were filled and whether the CV was attached.
const BROWSER_FILL = (input) => `(async () => {
  const input = ${JSON.stringify(input)};
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const describe = (el) => {
    const parts = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('autocomplete')];
    if (el.id) for (const l of document.querySelectorAll('label[for="' + CSS.escape(el.id) + '"]')) parts.push(l.innerText);
    const wrap = el.closest('label'); if (wrap) parts.push(wrap.innerText);
    const by = el.getAttribute('aria-labelledby'); if (by) for (const id of by.split(/\\s+/)) parts.push(document.getElementById(id)?.innerText);
    return parts.filter(Boolean).join(' ').toLowerCase();
  };
  const rules = [
    ['first-name', /first.?name|given.?name|forename/], ['last-name', /last.?name|surname|family.?name/],
    ['email', /e-?mail/], ['phone', /phone|mobile|telephone|\\btel\\b/], ['linkedin', /linkedin/],
    ['portfolio', /portfolio|website|personal site|github/], ['city', /\\bcity\\b|location|town|where do you live/],
    ['current-employer', /current (company|employer)|present employer/], ['current-title', /current (job )?title|current (role|position)/],
    ['notice-period', /notice period|notice/], ['expected-pay', /expected (salary|pay|compensation)|salary expectation|desired salary/],
    ['full-name', /full.?name|^name$|your name|\\bname\\b/],
  ];
  const values = Object.fromEntries(input.fields.map((f) => [f.key, f.value]));
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  let filled = 0;
  for (const el of document.querySelectorAll('input, textarea')) {
    const type = (el.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel', 'url', 'search', 'textarea'].includes(type) || el.readOnly || el.disabled || !shown(el) || String(el.value || '').trim()) continue;
    const words = describe(el);
    if (!words || /password|passcode|one.?time|otp|verification code|captcha/.test(words)) continue;
    const rule = rules.find(([key, re]) => values[key] && re.test(words) && !(key === 'full-name' && /company|employer|school|universit|referr|reference|manager/.test(words)));
    if (rule) { setValue(el, values[rule[0]]); filled++; }
  }
  let cv = false;
  if (input.cv) {
    const files = [...document.querySelectorAll('input[type=file]')].filter((el) => !el.disabled && !(el.files && el.files.length));
    const target = files.find((el) => /resume|\\bcv\\b|curriculum/.test(describe(el))) || (files.length === 1 ? files[0] : null);
    if (target) {
      const bytes = Uint8Array.from(atob(input.cv.base64), (c) => c.charCodeAt(0));
      const box = new DataTransfer();
      box.items.add(new File([bytes], input.cv.filename, { type: 'application/pdf' }));
      target.files = box.files;
      target.dispatchEvent(new Event('input', { bubbles: true })); target.dispatchEvent(new Event('change', { bubbles: true }));
      cv = true;
    }
  }
  return { filled, cv };
})()`;

// Presses the final submit button that BROWSER_LOOK found. Only applydeskCloudApprove reaches this, after a person approved.
const BROWSER_PRESS = `(() => {
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const label = (b) => (b.innerText || b.value || b.getAttribute('aria-label') || '').trim();
  const button = [...document.querySelectorAll('button, input[type=submit], [role=button]')].filter(shown)
    .find((b) => /^(submit|submit (my |your )?application|send (my )?application|apply|apply now|complete (my )?application|finish)$/i.test(label(b)));
  if (!button) return false;
  button.click();
  return true;
})()`;

// The provider. transport: { acquire(keepAliveMs) -> sessionId, connect(sessionId) -> WebSocket-like, liveView? } so the checks
// can drive a local Chrome; readCv(cv) -> Uint8Array | null reads the tailored CV from the file store.
function applydeskBrowserProvider(transport, readCv) {
  // One short connection per step: connect, attach to the tab, run, disconnect. The remote browser stays open in between.
  const withPage = async (sessionId, work) => {
    const cdp = cdpClient(await transport.connect(sessionId));
    try {
      const page = await browserPage(cdp);
      return await work(cdp, page);
    } finally { cdp.close(); }
  };
  const provider = {
    async open({ url }) {
      let target;
      try { target = new URL(url); } catch { throw new Error('The job link is not a web address.'); }
      if (!['https:', 'http:'].includes(target.protocol)) throw new Error('The job link is not a web address.');
      const sessionId = await transport.acquire(BROWSER_KEEP_ALIVE_MS);
      try {
        await withPage(sessionId, async (cdp, page) => {
          await cdp.send('Page.enable', {}, page.sessionId);
          await cdp.send('Page.navigate', { url: target.href }, page.sessionId);
          await browserSettle(cdp, page.sessionId);
          // An employer page that embeds the form from an applicant-tracking host: open the form itself.
          const frame = await browserEval(cdp, page.sessionId, `([...document.querySelectorAll('iframe')].map((f) => f.src).find((src) => {
            try { return ${BROWSER_FORM_FRAMES}.test(new URL(src).hostname); } catch { return false; } }) || null)`);
          if (frame) { await cdp.send('Page.navigate', { url: frame }, page.sessionId); await browserSettle(cdp, page.sessionId); }
        });
      } catch (error) {
        try { await provider.close(sessionId); } catch { /* the keep-alive timeout ends it */ }
        throw error;
      }
      return { sessionId };
    },
    look(sessionId) {
      return withPage(sessionId, (cdp, page) => browserEval(cdp, page.sessionId, BROWSER_LOOK));
    },
    async fill(sessionId, { fields = [], cv = null } = {}) {
      let file = null;
      if (cv) {
        const bytes = await readCv(cv);
        if (bytes && bytes.byteLength <= BROWSER_CV_MAX) {
          let binary = '';
          for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          file = { filename: cv.filename || 'cv.pdf', base64: btoa(binary) };
        }
      }
      const safe = fields.filter((field) => field && typeof field.key === 'string' && typeof field.value === 'string' && field.value.length <= 500)
        .map((field) => ({ key: field.key, value: field.value }));
      return withPage(sessionId, async (cdp, page) => {
        const result = await browserEval(cdp, page.sessionId, BROWSER_FILL({ fields: safe, cv: file }));
        await browserWait(1500); // uploads and field checks that run on change
        return result;
      });
    },
    liveView(sessionId) {
      return withPage(sessionId, async (cdp, page) => {
        const answer = await cdp.send('Cloudflare.getLiveView', { mode: 'tab', expiresInMs: BROWSER_LIVE_VIEW_MS, targetId: page.targetId }, page.sessionId);
        const link = answer.devtoolsFrontendUrl;
        if (typeof link !== 'string' || !link.startsWith('https://')) throw new Error('The browser gave no live view link.');
        return link;
      });
    },
    submit(sessionId) {
      return withPage(sessionId, async (cdp, page) => {
        const before = await browserEval(cdp, page.sessionId, 'location.href + "\\n" + (document.body ? document.body.innerText.length : 0)');
        if (!await browserEval(cdp, page.sessionId, BROWSER_PRESS)) throw new Error('No submit button on the page.');
        // Wait for the confirmation: a new address or new page text, up to 20 seconds.
        const until = Date.now() + 20000;
        while (Date.now() < until) {
          await browserWait(1000);
          let after;
          try { after = await browserEval(cdp, page.sessionId, 'location.href + "\\n" + (document.body ? document.body.innerText.length : 0)', 5000); } catch { continue; }
          if (after !== before) break;
        }
        await browserSettle(cdp, page.sessionId, 8000);
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, page.sessionId, 30000);
        return { screenshot: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) };
      });
    },
    async close(sessionId) {
      const cdp = cdpClient(await transport.connect(sessionId));
      try { await cdp.send('Browser.close', {}, undefined, 10000); } catch { /* closing drops the connection before the answer */ }
      finally { cdp.close(); }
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
    const object = await env.BUCKET.get(cvKey(cv.id));
    return object ? new Uint8Array(await object.arrayBuffer()) : null;
  });
}
