// Scrape Studio inside GradHarbour: the website of an employer whose board we read (docs/SCRAPE-STUDIO.md, "Their website"). HR emails are looked for there,
// so a wrong website is worse than none. It is never built or guessed: it stands in the adverts or on the home page of the board, and it has to belong to
// the employer's name.
//   shOwn(source, jobs)     the website that its adverts name, or ''. No request: they were just read
//   shHome(source, net)     the website that the employer set on the home page of its board, or ''. One request
//   SH_ASKED                the systems whose home pages have a place for it. BambooHR, Workday and Rippling have none
const SH_ASKED = new Set(['ashby', 'greenhouse', 'greenhouse_eu', 'lever', 'lever_eu', 'personio', 'recruitee', 'teamtailor', 'workable']);
const SH_ADVERTS = 40, SH_LETTERS = 40000; // adverts of one board that are looked through, and how much of each

// The ways a name is written in an address: "A&L Goodbody LLP" is algoodbody, "The Volkswagen Group Ireland" also volkswagengroup and volkswagen.
const SH_AFTER = new Set('ltd limited inc llc llp plc gmbh ag sa bv nv dac clg co company corp corporation group holding holdings international global ireland irl europe emea uk usa career careers job jobs'.split(' '));
const shWords = (text) => ssOne(text).normalize('NFKD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function shNames({ name, board }) {
  const slug = sbCut(board)[1].split('/')[0], names = new Set();
  for (const text of [name, String(name || '').replace(/&/g, ' and '), slug.includes('.') ? '' : slug]) {
    let words = shWords(text);
    if (words[0] === 'the') words = words.slice(1);
    for (let more = true; more && words.length; words = words.slice(0, -1)) { names.add(words.join('')); more = SH_AFTER.has(words.at(-1)); }
  }
  const words = shWords(name).filter((word) => word !== 'the' && word !== 'and');
  return { names: [...names], first: words[0] || '', initials: words.length > 2 ? words.map((word) => word[0]).join('') : '' };
}
// Does this website belong to the name? What only stands in a text has to be the name itself, or the name with a word that companies put before or behind it
// in an address (getharbour.com, datadoghq.com). What the employer set as its website (set) may also be the beginning of its name, or its initials.
const SH_BEFORE = /^(?:get|go|hello|join|my|team|the|try|use|we|weare|with)$/, SH_BEHIND = /^(?:hq|ai|app|bank|bio|careers?|co|eu|global|group|health|ie|inc|international|io|ireland|jobs|labs?|online|pay|software|tech|technologies|uk|world)$/;
function shFits(site, { names, first, initials }, set) {
  const label = site.split('.')[0].replace(/-/g, ''), whole = site.replace(/[^a-z0-9]/g, '');
  if (names.some((name) => name.length > 1 && (label === name || whole === name || (name.length > 2 && ((label.startsWith(name) && SH_BEHIND.test(label.slice(name.length))) || (label.endsWith(name) && SH_BEFORE.test(label.slice(0, -name.length)))))))) return true;
  return Boolean(set) && label.length > 2 && (label === first || label === initials || (label.length > 3 && names.some((name) => name.startsWith(label))) || (first.length > 3 && label.startsWith(first)));
}

function shOwn(source, jobs) {
  const slug = sbCut(source.board)[1], names = shNames(source), seen = new Map();
  const home = slug.includes('.') && !slug.includes('/') ? hcRoleDomain('https://' + slug) : ''; // its board stands on its own website
  if (home) return home;
  for (const job of jobs.slice(0, SH_ADVERTS)) {
    const sites = new Set(), add = (address, set) => { const site = hcRoleDomain(address); if (site && !sites.has(site) && shFits(site, names, set)) sites.add(site); };
    add(job.url, true);
    for (const [, host] of String(job.html?.() || '').slice(0, SH_LETTERS).matchAll(/(?:\/\/|@|\bwww\.)((?:[a-z0-9-]{1,63}\.){1,5}[a-z]{2,24})(?![\w-])/gi)) add('https://' + host, false);
    for (const site of sites) seen.set(site, (seen.get(site) || 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] || '';
}

// Where the home pages have it: Ashby says it in its data, Greenhouse and Personio put it behind the logo, Lever writes "Acme Home Page", and Teamtailor
// writes the address itself. A board that sends us on to the employer's own careers page is on its website already.
function shSaid({ url, html }) {
  const links = [...html.matchAll(/<a\b([^>]{0,2000}?)\bhref\s*=\s*"(https?:\/\/[^"]{4,500})"([^>]{0,2000})>([\s\S]{0,300}?)<\/a>/gi)].map(([, before, href, after, inside]) => ({ href: ssUnescape(href), look: before + after, words: ssOne(inside.replace(/<[^>]*>/g, ' ')).toLowerCase() }));
  const plain = (text) => text.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
  return [url, /"publicWebsite"\s*:\s*"([^"]{4,500})"/.exec(html)?.[1], ...[({ look }) => /\bclass\s*=\s*"[^"]*\blogo\b/i.test(look), ({ words }) => /\bhome ?page$|^(?:home|website)$/.test(words), ({ href, words }) => words.includes('.') && plain(href.toLowerCase()) === plain(words)]
    .flatMap((fits) => links.filter(fits).map(({ href }) => href))].filter(Boolean);
}
async function shHome(source, net) {
  const [system, slug] = sbCut(source.board), names = shNames(source);
  const said = system === 'workable' ? [(await net.json(`https://apply.workable.com/api/v1/accounts/${slug}`))?.url] : shSaid(await net.page(SB_SYSTEMS[system].home(slug)));
  return said.map((address) => hcRoleDomain(address)).find((site) => site && shFits(site, names, true)) || '';
}
