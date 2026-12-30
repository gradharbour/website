// Scrape Studio inside GradHarbour: the work addresses of people who hire, as an employer prints them on its own pages (docs/SCRAPE-STUDIO.md). Rules:
//   - Only an address that stands on the page, in the employer's own domain. Never one that was built or guessed, and none that a page hides from programs.
//   - An inbox for applications (careers@, hr@), or a person whose name and hiring job stand beside the address. Nobody else.
//   - Never an inbox for privacy, complaints or legal matters. The do-not-contact list is kept where the contacts are stored (hcTake).
const SE_PAGES = 8;
const SE_NEVER = /accommodat|accessib|disabilit|(?:^|[._-])ada(?:$|[._-])|(?:^|[._-])eeo|ethic|whistle|fraud|scam|complain|grievance|privacy|gdpr|dpo|legal|unsubscribe|abuse|security|data.?controller|data.?protection|data.?request|dsar|subject.?access|compliance|no.?reply|postmaster|mailer.?daemon/i;
const SE_INBOX = /^(?:(?:the)?(?:hr|human[._-]?resources?|careers?|jobs?|recruit(?:er|ers|ment|ing)?|talent(?:[._-]?(?:team|acquisition))?|people(?:[._-]?(?:team|ops|operations))?|hiring|resourcing|vacanc(?:y|ies)|cvs?|resumes?|appl(?:y|ications?)|(?:join|work)(?:[._-]?(?:us|with[._-]?us|the[._-]?team|for[._-]?us))?|graduates?|employment|staffing))(?:[._-]?(?:ie|irl|ireland|irish|dublin|cork|galway|limerick|uk|eu|emea|europe|team|office|info|desk|dept|department))?$/i;
const SE_HIRES = /\btalent\b|recruit|\bsourcer\b|resourcing|\bhr\b(?!\s*(?:tech\w*|solutions?|software|platforms?|products?))|hrbp|human resources|people\s*(?:&|and)?\s*(?:business partner|culture|experience|partner|ops|operations|lead|team|director|manager|advis[oe]r|officer|coordinator|generalist|specialist|administrator|associate)|chief people|\b(?:director|head|vp|vice[- ]president),?\s+(?:of\s+)?(?:talent|people|recruit\w*|hr)\b|employer brand|hiring manager/i;
const SE_LINK = /career|jobs?\b|vacanc|join[-_ ]?us|join[-_ ]?(?:the|our)[-_ ]?team|work[-_ ]?(?:with|for|at)|recruit|opportunit|open[-_ ]?(?:roles|positions)|hiring|contact|\bhr\b/i;
const SE_TEAM = /team|people|about|staff|leadership/i;
const SE_NAME = /(?:\p{Lu}[\p{L}'’-]+(?:[^\S\n]+(?:de|van|von|der|di|la|mac|mc|o['’]?))?[^\S\n]+){1,2}\p{Lu}[\p{L}'’-]+/gu;

// The links of a page on the employer's own site, the ones about jobs first: [{ url, words }].
function seLinks({ url, html }, site) {
  const seen = new Map();
  for (const [, , address, words] of html.matchAll(/<a\b[^>]{0,2000}?\bhref\s*=\s*(["'])([^"'#]+)[^"']*\1[^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    let to;
    try { to = new URL(ssUnescape(address), url); } catch { continue; }
    if (to.protocol === 'http:') to.protocol = 'https:';
    if (hcSite(to.hostname) !== site || !snHost(to.href) || /\.(?:pdf|docx?|xlsx?|jpe?g|png|gif|zip|mp4|ics)$/i.test(to.pathname)) continue;
    to.hash = '';
    if (!seen.has(to.href)) seen.set(to.href, ssOne(ssPlain(words, 200)));
  }
  const rank = ({ url: one, words }) => { const said = new URL(one).pathname + ' ' + words; return SE_LINK.test(said) ? (/contact/i.test(said) ? 1 : 0) : SE_TEAM.test(said) ? 2 : 3; };
  return [...seen].map(([one, words]) => ({ url: one, words })).map((one) => ({ ...one, rank: rank(one) })).filter((one) => one.rank < 3).sort((a, b) => a.rank - b.rank || a.url.length - b.url.length);
}
// "jane.murphy" and "jmurphy" belong to Jane Murphy, "careers" to nobody.
function seOwns(local, name) {
  const words = name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').split(/[\s-]+/), [first, last] = [words[0], words.at(-1)], plain = local.toLowerCase().replace(/[._-]/g, '');
  return [first + last, last + first, first[0] + last, first + last[0], last + first[0], ...(first.length > 2 ? [first] : [])].includes(plain);
}
// The addresses of one page: [{ email, full_name, title, kind }]. roles: also people with one of these words in their job title.
function seContacts({ html }, site, roles = []) {
  const found = new Map();
  // Block ends become line ends and every mailto stands in the text as its address, so that a name and a job are looked for beside it.
  const text = ssPlain(html.replace(/<a\b[^>]{0,2000}?\bhref\s*=\s*["']mailto:([^"'?]+)[^"']*["'][^>]*>([\s\S]{0,300}?)<\/a>/gi, (all, address, words) => { let plain = address; try { plain = decodeURIComponent(address); } catch { /* as it stands */ } return ` ${words} ${plain} `; }), 200000);
  const hits = [...text.matchAll(/(?<![\w.+-])[A-Za-z0-9][\w.+'-]{0,63}@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![\w-])/g)];
  for (const [n, hit] of hits.entries()) {
    const email = hit[0].toLowerCase(), local = email.split('@')[0];
    if (found.has(email) || hcSite(email.split('@')[1]) !== site || SE_NEVER.test(local)) continue;
    if (SE_INBOX.test(local)) { found.set(email, { email, full_name: null, title: null, kind: 'inbox' }); continue; }
    // Only between the address before this one and the next: beyond them stands somebody else.
    const end = hit.index + email.length, before = text.slice(Math.max(0, hit.index - 220, n ? hits[n - 1].index + hits[n - 1][0].length : 0), hit.index), after = text.slice(end, Math.min(end + 160, hits[n + 1]?.index ?? Infinity));
    const own = (part) => (part.match(SE_NAME) || []).map(ssOne).find((one) => seOwns(local, one)), name = own(before) || own(after);
    if (!name) continue;
    const jobIn = (part) => part.split(/[\n|•·;]|\s[-–—]\s|,\s/).map((one) => ssOne(one.replace(name, ' '))).find((one) => one && one.length <= 90 && !one.includes('@') && (SE_HIRES.test(one) || roles.some((role) => jfWords(one).includes(jfWords(role)))));
    const title = own(before) ? jobIn(before) || jobIn(after.trimStart().split('\n')[0]) : jobIn(after);
    if (title) found.set(email, { email, full_name: name, title, kind: /talent|recruit|sourc/i.test(title) ? 'talent' : SE_HIRES.test(title) ? 'hr' : 'hiring-manager' });
  }
  return [...found.values()];
}
// How a site calls itself.
const seCompany = ({ html }) => ssOne(ssUnescape(/<meta\b[^>]{0,500}?property\s*=\s*["']og:site_name["'][^>]{0,500}?content\s*=\s*["']([^"']{2,80})["']/i.exec(html)?.[1] || /<meta\b[^>]{0,500}?content\s*=\s*["']([^"']{2,80})["'][^>]{0,500}?property\s*=\s*["']og:site_name["']/i.exec(html)?.[1] || ''));

// Every page of one employer that may name somebody who hires. Returns { contacts, pages, company, stop }: stop says why nothing could be read.
async function sePeople(site, net, { roles = [] } = {}) {
  const waiting = [`https://${site}/`], seen = new Set(), contacts = new Map(), out = { pages: 0, company: '', stop: null, irish: /\.ie$/.test(site) };
  for (let tries = 0; waiting.length && out.pages < SE_PAGES && tries < SE_PAGES + 3; tries++) {
    const url = waiting.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let page;
    try { page = await net.page(url); } catch (error) {
      if (error.kind === 'room' || !error.kind) throw error;
      out.stop ??= error;
      if (!out.pages && url === `https://${site}/`) waiting.push(`https://www.${site}/`);
      if (['robots', 'refused', 'busy'].includes(error.kind) && !out.pages) break;
      continue;
    }
    out.pages += 1;
    seen.add(page.url);
    out.company ||= seCompany(page);
    out.irish ||= /\+353|\b[A-Z]\d{2}\s?[A-Z\d]{4}\b[^<]{0,40}ireland|eircode/i.test(page.html);
    for (const one of seContacts(page, site, roles)) if (!contacts.has(one.email)) contacts.set(one.email, { ...one, source_url: page.url });
    if (hcSite(new URL(page.url).hostname) === site) waiting.push(...seLinks(page, site).map((one) => one.url).filter((one) => !seen.has(one) && !waiting.includes(one)).slice(0, SE_PAGES));
  }
  return { ...out, contacts: [...contacts.values()] };
}
