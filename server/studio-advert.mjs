// The words of one advert, for the opened job of Operations > Jobs found (docs/SCRAPE-STUDIO.md, "The advert"). They are read on the employer's own board
// when somebody of the team opens the job, shown, and forgotten: the last SA_KEPT of them stay in the memory of the object for ten minutes, and none is ever
// stored. The object asks, because it knows when each site may be asked again, and a reading that is at work then waits its turn like everybody else.
//   saParts(html)             { parts: [['h' | 'p' | 'li', text]], cut }: headings, paragraphs and lists, never markup of somebody else
//   saRead(studio, ask)       in the object: { parts, cut } or { why }. ask: { board, id, urls }, nothing else
//   saStaffRoute(env, url)    GET /api/staff/jobs-found/advert?job=<id>, for the team
const SA_KEPT = 20, SA_MS = 600000;
const SA_CALLS = 8;                   // the longest list has five pages, and there is its robots.txt
const SA_LIST = 4 * 1048576;          // a list this long or shorter is kept for ten minutes too: the next job of this employer needs no request then
const SA_WAIT = 25000;                // nobody looks at an empty box for longer
const SA_PARTS = 400, SA_LETTERS = 40000, SA_HTML = 400000;

// ---------- From HTML to parts ----------
const SA_HIDDEN = /<!--[\s\S]*?(?:-->|$)|<(script|style|noscript|svg|template|iframe|object|head|select|button)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const SA_TAG = /<(\/?)([a-z][a-z0-9]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi;
const SA_BLOCKS = new Set(['p', 'div', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tr', 'section', 'article', 'header', 'footer', 'main', 'aside', 'figure', 'blockquote', 'pre', 'address', 'center', 'hr']);
const SA_POINT = /^(?:[•●○▪■◦‣∙·➢➤✓✔✅*–—-]\s*(?=\S)|o (?=\p{Lu}))/u; // how an advert without lists writes one
const SA_HEAD = 120;                  // a line in bold type that is not longer is a heading
const SA_NAME = /^[^\n]{1,60}:$/;       // "Your duties:", when a list comes next, is one too
// Text out of a PDF has a new line or a new paragraph in the middle of a sentence: the one before is long and ends nothing, and the next begins with a small letter.
const saGoesOn = ([kind, before], text) => kind !== 'h' && /^\p{Ll}/u.test(text) && before.length > 45 && before.length < 4000 && /^[^\n]{45}[^.:;!?\n]$/.test(before.slice(-46)) && (kind === 'li' || !/^\p{Ll}/u.test(before));
function saParts(source) {
  const all = String(source ?? ''), parts = [];
  let html = all.slice(0, SA_HTML), cut = all.length > SA_HTML, full = false, letters = 0;
  if (html.includes('&lt;') && !html.includes('<')) html = ssUnescape(html); // Greenhouse sends its HTML escaped once more
  if (!/<[a-z/!]/i.test(html)) html = html.replace(/\r?\n/g, '<br>');        // plain text
  const put = (kind, text) => {
    if (full || !/[\p{L}\p{N}]/u.test(text)) return;
    if (parts.length >= SA_PARTS || letters + text.length > SA_LETTERS) { cut = full = true; return; }
    letters += text.length;
    const last = parts.at(-1);
    if (kind === 'p' && last && saGoesOn(last, text)) { last[1] += ' ' + text; return; }
    if (kind === 'li' && last?.[0] === 'p' && SA_NAME.test(last[1])) last[0] = 'h';
    parts.push([kind === 'h' && text.length > 2 * SA_HEAD ? 'p' : kind, text]);
  };
  // lines: what stands between two blocks, [text, all of it in bold type]. A line break is one, two of them are a new paragraph.
  let kind = 'p', strong = 0, lines = [], line = '', bold = true;
  const endLine = () => { lines.push([ssOne(line).replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/&amp;/g, '&').trim(), bold]); [line, bold] = ['', true]; };
  const endBlock = () => {
    endLine();
    const said = lines;
    lines = [];
    if (kind !== 'p') { put(kind, said.map(([text]) => text).filter(Boolean).join(' ').replace(kind === 'li' ? SA_POINT : /^$/, '')); return; }
    let open = [];
    const over = () => { put('p', open.join('\n')); open = []; };
    for (const [text, heavy] of said) {
      if (text && !SA_POINT.test(text) && !(heavy && text.length <= SA_HEAD)) {
        const before = open.length ? ['p', open.at(-1)] : parts.at(-1);
        if (!before || !saGoesOn(before, text)) open.push(text);
        else if (open.length) open.push(open.pop() + ' ' + text);
        else put('p', text);
        continue;
      }
      over();
      if (SA_POINT.test(text)) put('li', text.replace(SA_POINT, '')); else put('h', text);
    }
    over();
  };
  for (const [piece, close, name] of html.replace(SA_HIDDEN, ' ').matchAll(SA_TAG)) {
    if (full) break;
    const tag = name?.toLowerCase();
    if (!tag) {
      if (!strong && /[\p{L}\p{N}]/u.test(piece.replace(/&#?\w+;/g, ''))) bold = false;
      line += piece.replace(/\s+/g, ' ');
    } else if (tag === 'br' && kind === 'p') endLine();
    else if (tag === 'b' || tag === 'strong') strong = Math.max(0, strong + (close ? -1 : 1));
    else if (/^(?:h[1-6]|li|[uo]l)$/.test(tag)) { endBlock(); kind = close || tag.endsWith('l') ? 'p' : tag === 'li' ? 'li' : 'h'; }
    else if (kind === 'p' && SA_BLOCKS.has(tag)) endBlock();
    else if (SA_BLOCKS.has(tag) || ['br', 'td', 'th'].includes(tag)) line += ' '; // inside a point or a heading it is only a space
  }
  endBlock();
  return { parts, cut };
}

// ---------- In the object ----------
const SA_OPEN = ' Press Open advert to read it there.';
const SA_WHY = { none: 'This employer’s adverts can only be read on its own page.' + SA_OPEN, empty: 'The employer’s site gave no text.' + SA_OPEN, robots: 'The employer’s site asks programs to stay away.' + SA_OPEN, refused: 'The employer’s site does not let programs read it.' + SA_OPEN,
  busy: 'The employer’s site asks us to slow down.' + SA_OPEN, down: 'The employer’s site does not answer.' + SA_OPEN, odd: 'The advert could not be read.' + SA_OPEN, gone: 'The advert is not on the employer’s site any more. The next reading closes the job.', closed: 'The advert is closed.' };
// What was asked for a moment ago is not asked for again, also while its first answer is still on its way. What did not work now may work in a minute.
async function saRead(studio, { board, id, urls }) {
  const { adverts } = studio, key = board + ':' + id, at = Date.now();
  for (const [one, kept] of adverts) if (kept.until <= at) adverts.delete(one);
  if (!adverts.has(key)) {
    if (adverts.size >= SA_KEPT) adverts.delete(adverts.keys().next().value); // the oldest
    adverts.set(key, { until: at + SA_MS, said: saAsk(studio, String(board), String(id), urls || []) });
  }
  const mine = adverts.get(key), { again, ...said } = await mine.said;
  if (again && adverts.get(key) === mine) adverts.delete(key);
  return said;
}
async function saAsk(studio, board, id, urls) {
  const { store, env, hosts } = studio, [system, name] = sbCut(board), tool = Object.hasOwn(SB_SYSTEMS, system) ? SB_SYSTEMS[system] : {}, single = tool.one || tool.fill;
  if (!single && !tool.texts) return { why: SA_WHY.none };
  const reader = snNet({ hosts, store, calls: SA_CALLS, ask: env.STUDIO_FETCH || fetch }).task();
  try {
    let job = null;
    if (single) {
      const url = urls.find((one) => String(one).startsWith(tool.home(name))); // Workday finds an advert by its address
      if (system !== 'workday' || url) job = await single(name, { id, url }, reader);
    } else {
      if (!(studio.list?.board === board && studio.list.until > Date.now())) {
        const { jobs } = await tool.read(name, reader, []);
        studio.list = reader.bytes <= SA_LIST ? { board, jobs, until: Date.now() + SA_MS } : null;
        job = jobs.find((one) => String(one.id) === id);
      } else job = studio.list.jobs.find((one) => String(one.id) === id);
    }
    if (!job) return { why: SA_WHY.gone };
    const said = saParts(job.html?.());
    return said.parts.length ? said : { why: SA_WHY.empty };
  } catch (error) {
    const kind = error.kind || ([404, 410].includes(error.status) ? 'gone' : 'odd');
    if (!error.kind && !error.status) console.warn('Scrape Studio could not read an advert of', board + ':', String(error.message).slice(0, 120));
    return { why: SA_WHY[kind] || SA_WHY.odd, again: !['gone', 'robots', 'refused'].includes(kind) };
  } finally { reader.end(); }
}

// ---------- For the team ----------
async function saStaffRoute(env, url) {
  const id = url.searchParams.get('job') || '';
  if (!/^\d{1,15}$/.test(id)) fail(422, 'Choose a valid job.');
  const job = await stmt(env.DB, 'SELECT studio_id AS studio, url, apply_url AS apply, status FROM job_finds WHERE id = ? AND shelf IS NULL', Number(id)).first();
  if (!job) fail(404, 'This job is not here any more. It was deleted.');
  if (job.status !== 'open') return json({ why: SA_WHY.closed });
  const [, board, number] = /^([^:]+:[^:]+):(.+)$/.exec(job.studio || '') || []; // the board is what stands in front of the second colon
  if (!board || !env.STUDIO) return json({ why: SA_WHY.none });
  let clock;
  const late = new Promise((resolve) => { clock = setTimeout(() => resolve({ why: SA_WHY.down }), SA_WAIT); });
  const ask = env.STUDIO.get(env.STUDIO.idFromName(SR_OBJECT)).fetch('https://studio/advert', { method: 'POST', body: JSON.stringify({ board, id: number, urls: [job.url, job.apply].filter(Boolean) }) }).then((reply) => reply.json());
  try { return json(await Promise.race([ask, late])); } catch (error) {
    console.warn('Scrape Studio did not read an advert:', String(error?.message || error).slice(0, 120));
    return json({ why: SA_WHY.odd });
  } finally { clearTimeout(clock); }
}
