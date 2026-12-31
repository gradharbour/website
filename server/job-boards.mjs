// Which links belong to a job site: LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie. A person applies there by hand, never software. Gmail stands here too, because its password is
// kept with theirs: also for a person alone. Google's own pages for jobs (careers.google.com) are not Gmail.
// The website uses this file, and so does the ApplyJet window on a computer of the team (server/pack-computers.mjs puts it into its engine).

// A plain link (no port, no user, nothing written in another alphabet) says its host and its path without being parsed.
const PLAIN_LINK = /^https?:\/\/((?!(?:[^/?#]*\.)?xn--)(?:[a-z0-9-]+\.)+[a-z]{2,})(?=[/?#]|$)/i;

// The job boards' real domains, an explicit list (never "any short top-level domain"): a lookalike such as glassdoor.top, indeed.app or
// linkedin.com.evil.com is an employer portal, is never a job board and is never offered the customer's account. Subdomains of a listed domain
// count (ie.indeed.com, www.glassdoor.ie); a trailing dot or a user part in the link does not (the URL's hostname is matched as it is).
const CONNECTION_BOARD_DOMAINS = {
  linkedin: ['linkedin.com'],
  indeed: ['indeed.com', 'indeed.ie', 'indeed.co.uk', 'indeed.ca', 'indeed.com.au', 'indeed.de', 'indeed.fr', 'indeed.nl', 'indeed.es', 'indeed.it',
    'indeed.co.in', 'indeed.be', 'indeed.ch', 'indeed.at', 'indeed.pt', 'indeed.pl', 'indeed.se', 'indeed.jp', 'indeed.com.br', 'indeed.com.mx',
    'indeed.com.sg', 'indeed.hk', 'indeed.co.nz', 'indeed.co.za', 'indeed.ae', 'indeed.lu'],
  glassdoor: ['glassdoor.com', 'glassdoor.ie', 'glassdoor.co.uk', 'glassdoor.ca', 'glassdoor.com.au', 'glassdoor.de', 'glassdoor.fr', 'glassdoor.nl',
    'glassdoor.co.in', 'glassdoor.com.hk', 'glassdoor.sg', 'glassdoor.be', 'glassdoor.at', 'glassdoor.ch', 'glassdoor.es', 'glassdoor.it',
    'glassdoor.com.br', 'glassdoor.co.nz', 'glassdoor.com.mx'],
};
const CONNECTION_BOARD_NAME = new RegExp(Object.keys(CONNECTION_BOARD_DOMAINS).join('|'), 'i'); // every domain above has one of these names in it
const connectionDomainMatch = (domains) => new RegExp('(?:^|\\.)(?:' + domains.map((domain) => domain.replace(/\./g, '\\.')).join('|') + ')$');
const CONNECTION_SITES = [
  { key: 'job-email', label: 'Job email (Gmail)', host: null, match: null },
  { key: 'linkedin', label: 'LinkedIn', host: 'linkedin.com', match: connectionDomainMatch(CONNECTION_BOARD_DOMAINS.linkedin), board: true },
  { key: 'indeed', label: 'Indeed', host: 'indeed.com', match: connectionDomainMatch(CONNECTION_BOARD_DOMAINS.indeed), board: true },
  { key: 'glassdoor', label: 'Glassdoor', host: 'glassdoor.com', match: connectionDomainMatch(CONNECTION_BOARD_DOMAINS.glassdoor), board: true },
  { key: 'irishjobs', label: 'IrishJobs', host: 'irishjobs.ie', match: /(?:^|\.)irishjobs\.ie$/ },
  { key: 'jobs-ie', label: 'Jobs.ie', host: 'jobs.ie', match: /(?:^|\.)jobs\.ie$/ },
  { key: 'gmail', label: 'Gmail', host: 'google.com', match: /^(?:(?:(?:accounts|mail|myaccount)\.)?google|(?:(?:www|mail)\.)?(?:gmail|googlemail))\.com$/ },
];
const CONNECTION_VAULT_SITES = CONNECTION_SITES.filter((site) => site.host);
const connectionSite = (key) => CONNECTION_SITES.find((site) => site.key === key) || null;
// The named job site a host belongs to, or 'other' (an employer portal).
function connectionSiteOf(host) {
  const value = String(host || '').toLowerCase();
  return CONNECTION_VAULT_SITES.find((site) => site.match.test(value))?.key || 'other';
}
const connectionBoardHost = (host) => Boolean(connectionSite(connectionSiteOf(host))?.board);

// A LinkedIn, Indeed or Glassdoor link, any country: linkedin.com and its subdomains, indeed.com and its subdomains, other indeed.<tld>
// hosts, glassdoor.com and its country domains (glassdoor.ie, glassdoor.co.uk, glassdoor.com.au, ...): CONNECTION_SITES above.
// These are by hand only.
// The server decides the job-board route from the role's own link (never from what a client sends); route 'job-board' is also kept.
function applydeskIsBoard(...values) {
  return values.some((value) => {
    if (value === 'job-board') return true;
    if (!value) return false;
    // A plain address is not parsed: the queue asks this for up to 1,600 roles in one answer, and parsing was most of its computing time.
    const plain = PLAIN_LINK.exec(value);
    if (plain) return CONNECTION_BOARD_NAME.test(plain[1]) && connectionBoardHost(plain[1]);
    let host = '';
    try { host = new URL(String(value)).hostname.toLowerCase(); } catch { return false; }
    return connectionBoardHost(host);
  });
}
