// "Can we apply here?" (job engine v2, spec section 3): a staff-only tool. A team member pastes a job link and gets the route the
// application needs before any work starts: portal (the employer's own form), account (the portal needs an account first, e.g.
// Workday), job-board (LinkedIn, Indeed, Glassdoor: a team member applies by hand in the customer's own account) or closed. The team
// takes every decision; the answer only informs it. Nothing is written (no customer data is involved), so nothing is audited.
//   POST /api/staff/apply-queue/route-check  body { url } -> { route, why, host, checked, finalUrl }
// The page is read politely: robots.txt first (a page it disallows is not read, and the answer comes from the address alone),
// one request per host per second, retries after 1, 4 and 15 seconds on 429, a 5xx answer or a network error, an honest user agent.
// Never a sign-in, a cookie, a proxy or a CAPTCHA. https links to public host names only.
const ROUTE_UA = 'GradHarbour-ApplyDesk/2.0 (+https://gradharbour.com; reads public job pages only)';
const ROUTE_RETRIES = [1000, 4000, 15000];
const ROUTE_GAP_MS = 1000;
const ROUTE_PAGE_BYTES = 600000;
const ROUTE_ROUTES = ['portal', 'account', 'job-board', 'closed'];
// Application systems that ask for a new account before the form (route 'account').
const ROUTE_ACCOUNT_HOSTS = /(?:^|\.)(?:myworkdayjobs\.com|myworkdaysite\.com|icims\.com|taleo\.net|successfactors\.(?:com|eu)|oraclecloud\.com|brassring\.com|avature\.net|jobs\.sap\.com)$/;
const ROUTE_ACCOUNT_TEXT = /create (?:an |your )?account|register (?:an account )?to apply|sign up to apply|(?:sign|log)[- ]?in to apply|already have an account/i;
const ROUTE_CLOSED_TEXT = /no longer (?:accepting applications|available|open|active)|(?:position|role|job|vacancy) (?:has been |is )?(?:filled|closed)|(?:job|posting|advert|vacancy) (?:has )?expired|applications? (?:are |is )?(?:now )?closed|(?:job|page|posting) not found|the job you are looking for|this job is no longer|we are no longer recruiting/i;
const ROUTE_HOME_PATH = /^\/?(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:careers?|jobs?|vacancies|join-us|work-with-us|search|en)?\/?$/i;
const ROUTE_WHY = {
  'job-board': 'A job board role: a team member applies by hand in the customer\'s own account. Software never applies there.',
  account: 'The employer\'s system asks for an account first: a team member makes it with the customer\'s job email.',
  portal: 'The employer\'s own application form. The team can apply here once the role is approved.',
};

// A public host name only: no IP address, no localhost, no internal names.
function routePublicHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h || !h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost') || h === 'localhost') return false;
  if (/^\d+(?:\.\d+){3}$/.test(h) || h.startsWith('[') || h.includes(':')) return false;
  return /^[a-z0-9.-]+$/.test(h);
}

// robots.txt rules for any user agent ('*') and ours: the longest matching Allow or Disallow wins. Missing (404/410): all allowed.
function routeRobotsAllow(text, path) {
  let applies = false;
  let rules = [];
  const groups = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^(user-agent|allow|disallow)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'user-agent') {
      if (!applies || rules.length) { applies = false; rules = []; groups.push(rules); }
      const agent = m[2].trim().toLowerCase();
      if (agent === '*' || ROUTE_UA.toLowerCase().startsWith(agent)) applies = true;
      groups[groups.length - 1].applies = groups[groups.length - 1].applies || applies;
    } else if (groups.length) {
      groups[groups.length - 1].push({ allow: key === 'allow', path: m[2].trim() });
    }
  }
  let best = null;
  for (const group of groups) {
    if (!group.applies) continue;
    for (const rule of group) {
      if (!rule.path) continue;
      const pattern = new RegExp('^' + rule.path.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));
      if (pattern.test(path) && (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow))) best = rule;
    }
  }
  return !best || best.allow;
}

async function routeFetch(env, url, options = {}) {
  const fetcher = env.APPLYDESK_FETCH || fetch;
  const sleep = env.APPLYDESK_SLEEP || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let last = null;
  let error = null;
  for (const pause of [0, ...ROUTE_RETRIES]) {
    if (pause) await sleep(pause);
    try {
      last = await fetcher(url, { redirect: 'follow', headers: { 'user-agent': ROUTE_UA, accept: options.accept || 'text/html,*/*' } });
      error = null;
    } catch (caught) { last = null; error = caught; continue; }
    if (last.status !== 429 && last.status < 500) return last;
  }
  if (error) throw error;
  return last;
}

async function routeText(response) {
  const text = await response.text();
  return text.length > ROUTE_PAGE_BYTES ? text.slice(0, ROUTE_PAGE_BYTES) : text;
}

// The route from what the page shows. Pure, for the checks.
function applydeskRouteOf(asked, page) {
  const host = applydeskHostOf(asked);
  if (applydeskIsBoard(asked) || (page?.finalUrl && applydeskIsBoard(page.finalUrl))) return { route: 'job-board', why: ROUTE_WHY['job-board'] };
  if (page) {
    if (page.status === 404 || page.status === 410) return { route: 'closed', why: 'The page is gone (' + page.status + ').' };
    const final = page.finalUrl ? new URL(page.finalUrl) : null;
    const start = new URL(asked);
    if (final && (final.host !== start.host || final.pathname.replace(/\/$/, '') !== start.pathname.replace(/\/$/, ''))
      && ROUTE_HOME_PATH.test(final.pathname) && !ROUTE_HOME_PATH.test(start.pathname)) return { route: 'closed', why: 'The link now opens the careers home page: the job is gone.' };
    const words = String(page.text || '').replace(/<[^>]+>/g, ' ');
    const until = /"validThrough"\s*:\s*"(\d{4}-\d{2}-\d{2})/.exec(page.text || '');
    if (until && until[1] < todayInDublin()) return { route: 'closed', why: 'The advert says it closed on ' + until[1] + '.' };
    if (ROUTE_CLOSED_TEXT.test(words)) return { route: 'closed', why: 'The page says the role is closed.' };
    if (ROUTE_ACCOUNT_HOSTS.test(applydeskHostOf(page.finalUrl || asked)) || ROUTE_ACCOUNT_TEXT.test(words)) return { route: 'account', why: ROUTE_WHY.account };
    return { route: 'portal', why: ROUTE_WHY.portal };
  }
  if (ROUTE_ACCOUNT_HOSTS.test(host)) return { route: 'account', why: ROUTE_WHY.account };
  return { route: 'portal', why: ROUTE_WHY.portal };
}

async function applydeskRouteCheck(request, env) {
  if (request.method !== 'POST') fail(405, 'Use POST to check a job link.');
  const data = await readJson(request, 3000);
  const url = httpsUrl(data.url, 'Job link', true);
  const parsed = new URL(url);
  if (!routePublicHost(parsed.hostname)) fail(422, 'Use the public job link from the employer or the job board.');
  const host = parsed.hostname.toLowerCase();
  // A job board is answered from the link alone: its pages are never read here.
  if (applydeskIsBoard(url)) return json({ ...applydeskRouteOf(url, null), host, checked: false, finalUrl: null });
  let robots = '';
  try {
    const answer = await routeFetch(env, parsed.origin + '/robots.txt', { accept: 'text/plain' });
    if (answer && answer.status === 200) robots = await routeText(answer);
    else if (answer && ![404, 410].includes(answer.status)) robots = 'User-agent: *\nDisallow: /';
  } catch { robots = 'User-agent: *\nDisallow: /'; }
  if (!routeRobotsAllow(robots, parsed.pathname + parsed.search)) {
    const guess = applydeskRouteOf(url, null);
    return json({ ...guess, why: guess.why + ' The site\'s robots.txt does not let us read this page, so open it by hand to confirm it is still open.', host, checked: false, finalUrl: null });
  }
  await (env.APPLYDESK_SLEEP || ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(ROUTE_GAP_MS); // one request per host per second
  let page = null;
  try {
    const answer = await routeFetch(env, url);
    page = { status: answer.status, finalUrl: answer.url || url, text: answer.status < 400 ? await routeText(answer) : '' };
  } catch { page = null; }
  if (!page || (page.status >= 400 && ![404, 410].includes(page.status))) {
    const guess = applydeskRouteOf(url, null);
    return json({ ...guess, why: guess.why + ' The page could not be read' + (page ? ' (' + page.status + ')' : '') + ': open it by hand to confirm it is still open.', host, checked: false, finalUrl: null });
  }
  const answer = applydeskRouteOf(url, page);
  return json({ ...answer, host, checked: true, finalUrl: page.finalUrl && page.finalUrl !== url ? page.finalUrl : null });
}
