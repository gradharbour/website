// Scrape Studio inside GradHarbour: how it asks other sites (docs/SCRAPE-STUDIO.md). One request at a time to a site, at least a second apart, and a
// site that says no is left alone:
//   - robots.txt is read first and kept for a day. A 4xx means there is none; one that cannot be read closes the site for this time.
//   - 401, 403 and a bot check are a refusal: reported, never tried again harder and never worked around.
//   - 429 makes the site slower and puts the board at the end of the queue. A Retry-After is waited out.
//   - Only public https addresses. No sign-in, no cookies, and nothing about GradHarbour or a customer in any request.
const SN_NAME = 'ScrapeStudio/5.0 (reads public job boards; obeys robots.txt)', SN_AGENT = 'scrapestudio';
const SN_GAP = 1000, SN_SLOWEST = 30000; // milliseconds between two requests to one site; one that asks for more is not read
const SN_WAIT = 25000, SN_HOPS = 4, SN_RETRY = 120000;
const SN_BYTES = 24 * 1048576, SN_PAGE_BYTES = 3 * 1048576, SN_HELD = 24 * 1048576; // one answer, one page, and all answers at the same time
const SN_ROBOTS_MS = 86400000;
const snSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// What stops a reading. kind: robots, refused, busy, gone, down, odd, big or room (this step has no request left: the board waits for the next one).
const snStop = (kind, message, more = {}) => Object.assign(new Error(message), { kind, ...more });

// ---------- robots.txt, read as its author means it (RFC 9309) ----------
// Of all rules that fit an address the longest counts, and an Allow wins over a Disallow of the same length. Where a file is unclear the stricter
// reading is taken: a group for "scrape" counts for us too, and a path without its first slash is read as if it had one.
const snPath = (path) => path.replace(/%([0-9A-Fa-f]{2})/g, (all, code) => { const one = String.fromCharCode(parseInt(code, 16)); return /[A-Za-z0-9._~-]/.test(one) ? one : all.toUpperCase(); })
  .toWellFormed().replace(/[^A-Za-z0-9%/?:@!$&'()*+,;=[\]\-._~#]/gu, encodeURIComponent);
function snRuleFits(rule, path) {
  const end = rule.endsWith('$'), [first, ...more] = (end ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (!more.length) return !end || at === path.length;
  for (const [n, piece] of more.entries()) {
    if (end && n === more.length - 1) return path.endsWith(piece) && path.length - piece.length >= at;
    at = path.indexOf(piece, at);
    if (at < 0) return false;
    at += piece.length;
  }
  return true;
}
// { rules: [[path, allowed]], delay }: what one file says to a program of this name.
function snRobots(text, agent = SN_AGENT) {
  const groups = [];
  let open = false; // the last line was a User-agent, so another one joins its group
  for (const line of String(text || '').slice(0, 512000).replace(/^\ufeff/, '').split(/\r\n|[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]/)) {
    const said = /^([^:#]*):([^#]*)/.exec(line);
    if (!said) continue;
    const key = said[1].trim().toLowerCase(), value = said[2].trim(), group = groups.at(-1);
    if (key === 'user-agent' || key === 'useragent') {
      if (!open) groups.push({ names: new Set(), rules: [], delay: null });
      groups.at(-1).names.add(/^[A-Za-z0-9_-]+/.exec(value)?.[0].toLowerCase() || '*');
      open = true;
    } else if (group && ['allow', 'disallow', 'crawl-delay', 'request-rate'].includes(key)) {
      open = false;
      if (key === 'crawl-delay') {
        const wait = /^\d+(?:\.\d+)?/.exec(value);
        if (wait) group.delay = Math.max(group.delay || 0, Number(wait[0]));
      } else if (key === 'request-rate') {
        const rate = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*([smh]?)/.exec(value);
        if (rate && Number(rate[1])) group.delay = Math.max(group.delay || 0, Number(rate[2]) * ({ m: 60, h: 3600 }[rate[3]] || 1) / Number(rate[1]));
      } else if (value) { // "Disallow:" with nothing behind it closes nothing
        const path = value.replace(/^https?:\/\/[^/]*/i, '') || '/';
        group.rules.push([snPath(/^[/*]/.test(path) ? path : '/' + path), key === 'allow']);
      }
    }
  }
  const named = (name) => groups.filter((group) => group.names.has(name));
  let mine = named(agent);
  if (!mine.length) mine = named(groups.flatMap((group) => [...group.names]).filter((name) => name !== '*' && agent.includes(name)).sort((a, b) => b.length - a.length)[0] || '*');
  const delays = mine.map((group) => group.delay).filter((delay) => delay !== null);
  return { rules: mine.flatMap((group) => group.rules), delay: delays.length ? Math.max(...delays) : null };
}
function snAllowed({ rules }, url) {
  const { pathname, search } = new URL(url), path = snPath(pathname + search);
  if (path === '/robots.txt') return true;
  let best = null;
  for (const [rule, allow] of rules) if (snRuleFits(rule, path) && (!best || rule.length > best[0].length || (rule.length === best[0].length && allow))) best = [rule, allow];
  return best ? best[1] : true;
}

// ---------- One request ----------
const SN_CHALLENGE = /just a moment|attention required|access denied|are you a robot|verify you are human|pardon our interruption/i;
const SN_CHALLENGE_MARK = /cf[-_]chl|\/cdn-cgi\/challenge-platform\/h\/[bg]\/orchestrate\/|px-captcha|captcha-delivery/i;
// A page of a bot check instead of the real one. A real page that only mentions such words has far more of them.
const snChallenge = (html) => (SN_CHALLENGE.test(/<title[^>]*>([^<]*)/i.exec(html)?.[1] || '') || SN_CHALLENGE_MARK.test(html)) && ssPlain(html, 6000).split(/\s+/).length < 300;
const snHost = (url) => { const { protocol, hostname, port, username, password } = new URL(url); return protocol === 'https:' && !port && !username && !password && /^(?=.{4,253}$)(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z]$/.test(hostname) && !/\.(?:local|localhost|internal|lan|home|test|invalid)$/.test(hostname) ? hostname : null; };

// hosts: a Map that lives as long as the object (when a site may be asked again, how slowly). store: its storage, for robots.txt. calls: the most
// requests of this step. ask: fetch, so that a check can answer itself.
function snNet({ hosts, store, calls, ask = fetch }) {
  const net = { calls: 0, held: 0, left: () => calls - net.calls };
  const host = (name) => hosts.get(name) || hosts.set(name, { next: 0, gap: SN_GAP, robots: null }).get(name);
  const count = () => { if (net.calls >= calls) throw snStop('room', 'no request left in this step'); net.calls += 1; };
  // Its turn: taken at once, so that two readers of one site come one after the other.
  const turn = async (site) => {
    const due = Math.max(Date.now(), site.next);
    site.next = due + site.gap;
    if (due > Date.now()) await snSleep(due - Date.now());
  };
  // task: the board that asks. What it has read counts against all of them until it is through (end).
  const body = async (reply, most, task) => {
    // Others hold too much: wait until they are through, ten seconds at most. Two that wait for each other would wait for ever, so one of them gives
    // back what it holds and comes again in the next step.
    for (let n = 0; net.held > SN_HELD; n++) {
      if (n >= 100) { await reply.body?.cancel(); throw snStop('room', 'too much is being read at the same time'); }
      await snSleep(100);
    }
    const reader = reply.body?.getReader(), decoder = new TextDecoder();
    let text = '', size = 0;
    if (!reader) return text;
    try {
      for (let part; !(part = await reader.read()).done;) {
        size += part.value.byteLength;
        net.held += part.value.byteLength;
        if (size > most) { await reader.cancel(); throw snStop('big', 'its answer is longer than ' + Math.round(most / 1048576) + ' MB'); }
        text += decoder.decode(part.value, { stream: true });
      }
    } catch (error) {
      net.held -= size;
      throw error.kind ? error : snStop('down', 'its answer broke off');
    }
    task.bytes += size;
    return text + decoder.decode();
  };
  const send = async (url, init) => {
    count();
    try {
      return await ask(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(SN_WAIT), headers: { 'User-Agent': SN_NAME, 'Accept-Language': 'en', ...init?.headers } });
    } catch { throw snStop('down', 'it did not answer'); }
  };
  async function robots(name, task) {
    const site = host(name);
    if (site.robots && site.robots.at > Date.now() - SN_ROBOTS_MS) return site.robots;
    const kept = await store.get('robots:' + name);
    if (kept && kept.at > Date.now() - SN_ROBOTS_MS) return (site.robots = kept);
    let url = `https://${name}/robots.txt`, said = null;
    for (let hop = 0; hop <= SN_HOPS && !said; hop++) {
      await turn(host(new URL(url).hostname));
      const reply = await send(url);
      const to = reply.status >= 300 && reply.status < 400 ? reply.headers.get('location') : null;
      if (reply.status >= 500) throw snStop('down', 'its robots.txt could not be read');
      if (reply.status === 200) said = snRobots(await body(reply, SN_PAGE_BYTES, task));
      else await reply.body?.cancel();
      if (!to) break;
      try { url = new URL(to, url).href; } catch { break; }
      if (!snHost(url)) break;
    }
    site.robots = { at: Date.now(), rules: [], delay: null, ...said };
    if (JSON.stringify(site.robots).length < 100000) await store.put('robots:' + name, site.robots);
    return site.robots;
  }
  // init.json: posted as JSON. stay: the only site it may be sent on to. most: bytes.
  async function get(task, address, { json: said, headers = {}, stay = null, most = SN_BYTES, accept = 'application/json' } = {}) {
    let url = address;
    for (let hop = 0; ; hop++) {
      const name = snHost(url);
      if (!name) throw snStop('odd', 'that is no public https address');
      if (stay && name !== stay) throw snStop('gone', 'it sends us to another site', { status: 404 });
      const rules = await robots(name, task), site = host(name);
      if (!snAllowed(rules, url)) throw snStop('robots', 'its robots.txt asks programs to stay away');
      if ((rules.delay || 0) * 1000 > SN_SLOWEST) throw snStop('robots', 'its robots.txt asks for more than ' + SN_SLOWEST / 1000 + ' seconds between two requests');
      site.gap = Math.max(site.gap, (rules.delay || 0) * 1000);
      await turn(site);
      const reply = await send(url, { method: said ? 'POST' : 'GET', headers: { Accept: accept, ...(said ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(said ? { body: JSON.stringify(said) } : {}) });
      const { status } = reply, close = () => reply.body?.cancel();
      if (status >= 300 && status < 400 && !said && reply.headers.get('location')) {
        await close();
        if (hop >= SN_HOPS) throw snStop('odd', 'it sends us on again and again');
        try { url = new URL(reply.headers.get('location'), url).href; } catch { throw snStop('odd', 'it sends us to no address'); }
        continue;
      }
      if (/challenge/i.test(reply.headers.get('cf-mitigated') || '') || status === 401 || status === 403) { await close(); throw snStop('refused', 'it does not let programs read this', { status }); }
      if (status === 429) {
        await close();
        const after = reply.headers.get('retry-after'), wait = /^\d+$/.test(after || '') ? Number(after) * 1000 : Date.parse(after || '') - Date.now() || 0;
        site.gap = Math.min(SN_SLOWEST, site.gap * 2);
        if (wait > SN_RETRY) throw snStop('refused', 'it asks us to come back much later', { status });
        site.next = Math.max(site.next, Date.now() + Math.max(wait, site.gap));
        throw snStop('busy', 'it asks us to slow down', { status, until: site.next });
      }
      if (status === 404 || status === 410) { await close(); throw snStop('gone', 'there is nothing at this address any more', { status }); }
      if (status >= 500) { await close(); throw snStop('down', 'it answered with an error', { status }); }
      if (status !== 200) { await close(); throw snStop('odd', 'it answered with code ' + status, { status }); }
      return { url, type: reply.headers.get('content-type') || '', text: await body(reply, most, task) };
    }
  }
  // What the reader of one board asks with.
  net.task = () => {
    const task = { bytes: 0 };
    return Object.assign(task, {
      end() { net.held -= task.bytes; task.bytes = 0; },
      async json(url, { body: said, ...more } = {}) {
        const { text } = await get(task, url, { json: said, ...more });
        try { return JSON.parse(text); } catch { throw /^\s*</.test(text) && snChallenge(text) ? snStop('refused', 'it does not let programs read this') : snStop('odd', 'its answer is no list'); }
      },
      text: async (url, more = {}) => (await get(task, url, { accept: 'application/xml, text/xml;q=0.9, */*;q=0.5', ...more })).text,
      // A page of a website: { url, html }. The page before it is done with.
      async page(url) {
        task.end();
        const reply = await get(task, url, { accept: 'text/html,application/xhtml+xml', most: SN_PAGE_BYTES });
        if (snChallenge(reply.text)) throw snStop('refused', 'it does not let programs read this');
        return { url: reply.url, html: /html|text\/plain|^$/i.test(reply.type) ? reply.text : '' };
      },
    });
  };
  return net;
}
