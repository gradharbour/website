// A real Chrome for a check, driven over the DevTools protocol (no npm packages). Each person gets a small web server in front of the Worker that puts
// that person's log-in on every request, so a page behaves as it does live, with its style sheets and its security headers.
//
//   const browser = await openBrowser('customer dashboard', { worker, env, people: { ada: { 'oai-authenticated-user-id': 'ada', … } } });
//   if (!browser) …                                   no Chrome on this computer. On GitHub that is an error: the check has to run somewhere
//   const page = await browser.open('ada', '/dashboard', { width: 390, height: 844 });
//   await page.click('.c-tabs a', 'Jobs');            as a person does it: the element is in sight, stands still and nothing covers it
//   await page.until('document.title', 'a title');    waits until the expression is true, and returns its value
//   await page.quiet();                               every answer the page asked for is here and drawn
//   await page.drag('.c-tabs a', 'Jobs', 0, 90);      takes hold of it and lets it go 90 px further down: a finger on a phone, the mouse on a computer
//   await page.wheel(30, 400, 300);                   turns the wheel of the mouse 300 px down, with the mouse at 30, 400
//   await page.ask('Input.dispatchTouchEvent', …);    a command of the DevTools protocol itself, for what has no name here
//   page.problems                                     script errors, refused requests, whatever the console shows in red
//   page.dialogs                                      questions of the browser itself ("beforeunload"), each answered with yes
//   page.requests                                     what the page asked its server for: "GET /api/progress"
//   browser.answer('ada', 'GET /api/progress', 500, { error: 'Try again.' });   an answer in place of the Worker's; with no status, the Worker's again
//   browser.late('ada', 'GET /api/progress', 700);    the answer comes 700 ms later; with no time, at once again. '*' in place of the address: every answer of /api/
//   browser.hush('ada', true);                        ada's pages hear no news until hush('ada'): somebody else is faster, and her page does not know it yet. Without it the page's
//                                                     clock wins that race now and then, and a check is red for nothing
//   env.BROWSER = browser.binding();                  this Chrome as the browser that Cloudflare gives a Worker (server/cv-files.mjs prints a CV with it). It sees a tab of its own only,
//                                                     the same one for every connection with its number
//   openBrowser('…', { …, flags: ['--disable-features=…'] })   more words for the command line of Chrome
//   await browser.close();
//
//   SLOW=300 node server/check-….mjs                  every answer of /api/ comes 300 ms later, as on a slow computer: a check that reads too early fails
//   SLOW=400,20 node server/check-….mjs               one late, one early: a later answer overtakes an earlier one
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveSockets } from './socket-stand-in.mjs';

const PLACES = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const KEYS = { ' ': 32, Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
const PATIENCE = 10000; // a slow computer gets this long for each step, by performance.now(): some checks stop Date.now()
const LOOKS = 15; // and this many looks at least: beside other checks one look alone can take seconds, and then nobody has seen yet whether something stands still
const SLOW = (process.env.SLOW || '').split(',').map(Number).filter(Boolean);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const quote = (...values) => values.filter((value) => value !== undefined).map((value) => JSON.stringify(value)).join(', ');

// In every page: sight(css, text) is the first element of that selector which a person can see, with that text in it when one is given.
const SIGHT = `globalThis.sight = (css, text) => [...document.querySelectorAll(css)].find((node) => node.checkVisibility({ visibilityProperty: true }) && node.getClientRects().length
  && (text === undefined || (node.innerText ?? node.textContent).includes(text))) ?? null;
  addEventListener('gh:missed', () => { globalThis.missed = true; });`; // the ApplyJet app did not count a press: something else stood there a moment ago (dist/staff-app-kit.js)

export async function openBrowser(check, { worker, env, people, flags = [] }) {
  const program = PLACES.find((path) => path && existsSync(path));
  if (!program) {
    if (process.env.CI) throw new Error('No Chrome found for the ' + check + ' check: set CHROME_PATH.');
    return null;
  }

  // ---------- The site, once for each person ----------
  const given = new Map(); // answers in place of the Worker's
  const waits = new Map(); // answers that come later
  const servers = {};
  let ip = 0;
  let turn = 0;
  for (const [who, identity] of Object.entries(people)) {
    const server = createServer(async (request, response) => {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const origin = 'http://127.0.0.1:' + server.address().port;
        const name = who + ' ' + request.method + ' ' + request.url.split('?')[0];
        const instead = given.get(name);
        const answer = instead ? Response.json(instead.data, { status: instead.status }) : await worker.fetch(new Request(origin + request.url, { method: request.method,
          headers: { ...request.headers, ...identity, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) }, body: ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.concat(chunks) }), env);
        const wait = (waits.get(name) || 0) + (request.url.startsWith('/api/') ? waits.get(who + ' *') || (SLOW.length ? SLOW[turn++ % SLOW.length] : 0) : 0);
        if (wait) await sleep(wait);
        response.writeHead(answer.status, Object.fromEntries(answer.headers));
        response.end(Buffer.from(await answer.arrayBuffer()));
      } catch (error) {
        console.error(error);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      }
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    serveSockets(server, worker, env, identity);
    servers[who] = server;
  }
  const base = (who) => 'http://127.0.0.1:' + servers[who].address().port;

  // ---------- Chrome ----------
  const folder = await mkdtemp(join(tmpdir(), 'gh-browser-'));
  // A wide page has a mouse on every computer. GitHub's has none, and there (hover: hover) would be false. A phone page stays without one.
  const MOUSE = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';
  const chrome = spawn(program, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + folder, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
    '--disable-extensions', '--disable-background-networking', MOUSE, ...flags, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  let socket;
  async function close() {
    socket?.close();
    const ended = new Promise((resolve) => { chrome.once('exit', resolve); });
    if (chrome.exitCode === null && chrome.kill()) await Promise.race([ended, sleep(3000)]);
    for (const server of Object.values(servers)) { server.close(); server.closeAllConnections(); }
    await sleep(300); // Windows lets go of the files a moment later
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }

  try {
    let address = null;
    for (const end = performance.now() + 30000; !address && performance.now() < end; await sleep(100)) {
      try { const [port, path] = (await readFile(join(folder, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); address = 'ws://127.0.0.1:' + port + path; } catch { /* it is starting */ }
    }
    if (!address) throw new Error('Chrome did not start for the ' + check + ' check.');
    socket = await new Promise((resolve, reject) => {
      const link = new WebSocket(address);
      link.addEventListener('open', () => resolve(link), { once: true });
      link.addEventListener('error', () => reject(new Error('No connection to Chrome.')), { once: true });
    });
  } catch (error) { await close(); throw error; }
  let count = 0;
  const asked = new Map();
  const listeners = new Map(); // by session: what a page tells us
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) { asked.get(message.id)?.(message); asked.delete(message.id); } else listeners.get(message.sessionId)?.(message.method, message.params);
  });
  // A command that gets no answer (a page that hangs) stops the check with its name, in place of a check that never ends.
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = count += 1;
    const wait = setTimeout(() => { asked.delete(id); reject(new Error('no answer to ' + method + ' ' + JSON.stringify(params).slice(0, 300))); }, 3 * PATIENCE);
    asked.set(id, Object.assign((message) => { clearTimeout(wait); if (message.error) reject(new Error(method + ': ' + message.error.message)); else resolve(message.result); }, { sessionId }));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });

  // ---------- One page ----------
  // A narrow page is a phone: it has a touch screen.
  async function open(who, path, { width = 1280, height = 900, theme = 'light', phone = width < 500 } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const ask = (method, params) => send(method, params, sessionId);
    const problems = [];
    const dialogs = [];
    const requests = [];
    const open = new Map(); // questions to /api/ without an answer yet
    let helper = null; // the number Chrome gives the service worker of this page
    listeners.set(sessionId, (method, params) => {
      // Chrome ended the page, often because the computer has no memory left: whoever waits for an answer hears it now, and by its name.
      if (method === 'Inspector.targetCrashed') for (const [id, answer] of [...asked]) if (answer.sessionId === sessionId) { asked.delete(id); answer({ error: { message: 'the page crashed' } }); }
      if (method === 'ServiceWorker.workerRegistrationUpdated') helper = params.registrations.find((one) => !one.isDeleted)?.registrationId ?? helper;
      if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') problems.push(params.args.map((arg) => arg.description || arg.value).join(' '));
      // A made-up website without the line for a live look (server/live-line.mjs) says so with 503, and the look goes its other way. check-window-live.mjs has the line.
      if (method === 'Log.entryAdded' && params.entry.level === 'error' && !/looks\/line' failed: .*code: 503/.test(params.entry.text)) problems.push(params.entry.text + ' ' + (params.entry.url || '').replace(base(who), ''));
      if (method === 'Network.requestWillBeSent' && params.request.url.startsWith(base(who))) requests.push(params.request.method + ' ' + params.request.url.slice(base(who).length));
      if (method === 'Network.requestWillBeSent' && params.request.url.startsWith(base(who) + '/api/')) open.set(params.requestId, params.request.method + ' ' + params.request.url.slice(base(who).length));
      if (method === 'Page.frameNavigated' && !params.frame.parentId) open.clear(); // another page: Chrome says nothing more about what the one before had asked
      if (/^Network\.(responseReceived|loadingFinished|loadingFailed)$/.test(method)) open.delete(params.requestId); // a body nobody reads never finishes
      if (method === 'Page.javascriptDialogOpening') { dialogs.push(params.type); ask('Page.handleJavaScriptDialog', { accept: true }); } // "Leave this page?" and the like: yes
    });
    for (const domain of ['Inspector', 'Page', 'Runtime', 'Log', 'DOM', 'Network']) await ask(domain + '.enable');
    await ask('Emulation.setFocusEmulationEnabled', { enabled: true }); // every open page counts as the one in front
    await ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });
    await ask('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 1 });
    await ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: theme }] });
    await ask('Page.addScriptToEvaluateOnNewDocument', { source: SIGHT });
    if (process.env.AT_SHIFT) await ask('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const Real = Date, by = ${Number(process.env.AT_SHIFT)}; globalThis.Date = class extends Real { constructor(...args) { if (args.length) super(...args); else super(Real.now() + by); } static now() { return Real.now() + by; } }; })()` });

    async function run(expression, options = { returnByValue: true }) {
      const { result, exceptionDetails } = await ask('Runtime.evaluate', { expression, awaitPromise: true, userGesture: true, ...options });
      if (exceptionDetails) throw new Error((exceptionDetails.exception?.description || exceptionDetails.text) + '\nin ' + expression.slice(0, 200));
      return options.returnByValue ? result.value : result;
    }
    async function until(expression, label = expression, most = PATIENCE) {
      let last;
      for (let looks = 1, end = performance.now() + most; ; looks += 1, await sleep(30)) {
        try { last = await run(expression); if (last) return last; } catch (error) { last = error.message; } // a page that is loading has nothing to ask yet
        if (performance.now() > end && looks >= LOOKS) throw new Error(who + ': waited in vain for ' + label + ' (' + JSON.stringify(last) + '). The page says: ' + (await run("(document.querySelector('dialog[open]') ?? document.body).innerText").catch(() => '')).replace(/\s+/g, ' ').slice(0, 3000));
      }
    }
    // Where to press: the middle of the element, once it is in sight, stands still and nothing covers it.
    async function spotOf(css, text) {
      let before = '';
      let spot;
      for (let looks = 1, end = performance.now() + PATIENCE; ; looks += 1, await sleep(40)) {
        spot = await run(`(() => {
          const node = sight(${quote(css, text)});
          if (!node) return { why: 'is not in sight' };
          node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          const box = node.getClientRects()[0], x = box.left + box.width / 2, y = box.top + box.height / 2, top = document.elementFromPoint(x, y);
          return node.matches(':disabled') ? { why: 'is switched off' } : node.matches('[data-busy]') ? { why: 'is still at work on the press before' } : node.contains(top) ? { x, y } : { why: 'is covered by ' + (top?.className || top?.tagName) };
        })()`).catch((error) => ({ why: error.message }));
        const now = spot.why ? '' : spot.x + ' ' + spot.y;
        if (now && now === before) return spot; // twice at the same place: it does not move any more
        before = now;
        if (performance.now() > end && looks >= LOOKS) throw new Error(who + ': ' + css + (text ? ' "' + text + '"' : '') + ' ' + (spot.why || 'does not stand still'));
      }
    }
    // A press that did not count, because the page moved in the same moment, is made again a moment later, as a person does it.
    // What the page said about a press before this one is over: a check that pressed with the mouse itself left it there, and the press here was made twice.
    async function click(css, text) {
      await run('globalThis.missed = false').catch(() => {});
      for (let tries = 1; ; tries += 1) {
        const { x, y } = await spotOf(css, text);
        const at = { x, y, button: 'left', clickCount: 1 };
        await ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await ask('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
        await ask('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
        if (tries > 15 || !await run('globalThis.missed ? !(globalThis.missed = false) : false').catch(() => false)) return;
        await sleep(320);
      }
    }
    // Takes hold of an element and lets it go somewhere else, in small steps as a hand does it. halfway() runs before it is let go.
    async function drag(css, text, across, down, halfway = null) {
      const { x, y } = await spotOf(css, text), steps = 12;
      const go = (part) => { const at = { x: x + across * part, y: y + down * part }; return phone ? ask('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at] })
        : ask('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...at }); };
      if (phone) await ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      else { await ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await ask('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }); }
      for (let step = 1; step <= steps; step += 1) { await go(step / steps); await sleep(12); }
      await halfway?.();
      if (phone) await ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await ask('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + across, y: y + down, button: 'left', clickCount: 1 });
    }
    async function wheel(x, y, down) {
      await ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await ask('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: down });
    }
    async function press(key) {
      const code = { key, code: key, windowsVirtualKeyCode: KEYS[key] };
      await ask('Input.dispatchKeyEvent', { type: 'keyDown', ...code, ...({ Enter: { text: '\r' }, ' ': { text: ' ' } }[key]) });
      await ask('Input.dispatchKeyEvent', { type: 'keyUp', ...code });
    }
    const page = {
      problems, dialogs, requests, ask, run, until, click, drag, wheel, press,
      // The same page on a phone and on a tablet that somebody turned on its side, and back. look('phone-side' or 'tablet-side') runs at each.
      async sideways(look) {
        const screen = (wide, high, touch) => Promise.all([ask('Emulation.setDeviceMetricsOverride', { width: wide, height: high, deviceScaleFactor: 1, mobile: touch }),
          ask('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 })]);
        for (const [name, wide, high] of [['phone-side', 844, 390], ['tablet-side', 1024, 768]]) { await screen(wide, high, true); await page.quiet(); await look(name); }
        await screen(width, height, phone); await page.quiet();
      },
      sees: (css, text) => until(`Boolean(sight(${quote(css, text)}))`, css + (text === undefined ? '' : ' "' + text + '"')),
      async quiet() {
        // Counted in steps, not by the clock: when the whole computer stands still for a while, an answer that is here is not read yet.
        for (let left = PATIENCE / 30; ; left -= 1, await sleep(30)) {
          if (!open.size) { await run('new Promise((done) => { setTimeout(done, 60); })'); if (!open.size) return; } // the page reads and draws it
          if (left < 0) throw new Error(who + ': no answer to ' + [...open.values()].join(', '));
        }
      },
      // For 'ServiceWorker.deliverPushMessage': an alert, as Google or Apple hands it over.
      async registration() {
        await ask('ServiceWorker.enable');
        for (const end = performance.now() + PATIENCE; helper === null; await sleep(30)) if (performance.now() > end) throw new Error(who + ': the page has no service worker');
        return helper;
      },
      gone: (css, text) => until(`!sight(${quote(css, text)})`, css + (text === undefined ? '' : ' "' + text + '"') + ' to go'),
      text: (css) => run(`(sight(${quote(css)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`),
      // In place of what a box holds.
      async type(css, value) {
        await click(css);
        await run('document.activeElement.select()');
        if (value) await ask('Input.insertText', { text: value }); else await press('Backspace');
      },
      // A list or a date box.
      pick: (css, value) => page.sees(css).then(() => run(`(() => {
        const field = sight(${quote(css)});
        field.focus();
        field.value = ${quote(value)};
        if (field.value !== ${quote(value)}) throw new Error('no such choice: ' + ${quote(value)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      })()`)),
      async upload(css, name, bytes) {
        await writeFile(join(folder, name), bytes);
        await until(`Boolean(document.querySelector(${quote(css)}))`, 'the file box ' + css);
        const { objectId } = await run(`document.querySelector(${quote(css)})`, {});
        await ask('DOM.setFileInputFiles', { objectId, files: [join(folder, name)] });
      },
      async goto(next) {
        await run('globalThis.old = true');
        await ask('Page.navigate', { url: base(who) + next });
        await until(`document.readyState === 'complete' && (!globalThis.old || location.href === ${quote(base(who) + next)})`, 'the page ' + next);
      },
      async reload() {
        await run('globalThis.old = true');
        await ask('Page.reload');
        await until(`document.readyState === 'complete' && !globalThis.old`, 'the page again');
      },
      async close() { listeners.delete(sessionId); await send('Target.closeTarget', { targetId }); },
    };
    await page.goto(path);
    return page;
  }
  const answer = (who, request, status, data = {}) => { if (status) given.set(who + ' ' + request, { status, data }); else given.delete(who + ' ' + request); };
  const late = (who, request, ms = 0) => { waits.set(who + ' ' + request, ms); };
  const hush = (who, on = false) => { for (const news of ['staff/app/pulse', 'staff/changes', 'changes']) late(who, 'GET /api/' + news, on ? 2500 : 0); };
  function binding() {
    let started = 0;
    const tabs = new Map();
    const link = (session) => {
      const heard = { message: [], close: [] };
      const does = {
        'Target.getTargets': async () => {
          if (!tabs.has(session)) tabs.set(session, (await send('Target.createTarget', { url: 'about:blank', newWindow: true })).targetId); // in front, as in a browser of its own
          return { targetInfos: [{ targetId: tabs.get(session), type: 'page' }] };
        },
        'Browser.close': async () => { if (tabs.has(session)) await send('Target.closeTarget', { targetId: tabs.get(session) }); tabs.delete(session); return {}; },
      };
      return { accept() {}, addEventListener: (type, listener) => { heard[type]?.push(listener); }, close: () => { for (const listener of heard.close) listener({}); }, async send(data) {
        const { id, method, params, sessionId } = JSON.parse(data), answer = await (does[method] ? does[method]() : send(method, params, sessionId)).then((result) => ({ id, result }), (error) => ({ id, error: { message: error.message } }));
        for (const listener of heard.message) listener({ data: JSON.stringify(answer) });
      } };
    };
    return { get started() { return started; }, async fetch(address, { method = 'GET' } = {}) { if (method === 'POST') { started += 1; return Response.json({ sessionId: 'local-' + started }); } return { status: 101, webSocket: link(address.split('/').pop()) }; } };
  }
  return { open, answer, late, hush, base, binding, close };
}
