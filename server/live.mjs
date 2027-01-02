// What is new, told by the numbers of the activity log (staff_activity.id), which only grow. The tool compares the newest number today
// (the roster and the beat). Open pages ask here whether something changed, and read only that again (dist/live.js):
//   GET /api/staff/changes?since=<id>   { id, all, changes: [{ area, customer, subject, own }], runs: [{ customer, id, step, done, total, at }], fresh }
//   GET /api/changes                    { id }: a number that is another one after something the customer's own page shows changed
// Answers hold ids only: no name, no email, no text of the log. own: this person's own change, so the screen that made it can skip it.
const LIVE_LAST = 'SELECT MAX(id) AS id FROM staff_activity';
const liveLastNumber = async (db) => (await stmt(db, LIVE_LAST).first())?.id || 0;
const LIVE_LINES = 50; // more news than this: the screen reads itself again

// The one table from the first words of a log line to its area. The longest words win. need: who may get the line ('ops' when it does not
// say). page: the customer's own page shows what these are about, so they move the customer's number. A line without an area changes
// nothing on a screen. check-live.mjs fails when the server writes an action that is not here.
const LIVE_AREAS = [
  { area: 'queue', words: ['ApplyJet', 'Match added', 'Tailored Word CV added', 'Cover letter file added', 'Changed CV checked', 'Changed CV not kept', 'Interview page written', 'Interview page not written', 'Interview page saved', 'Roles evaluated', 'Hiring contact', 'Jobs found added to the list', 'Jobs found taken off the list', 'Role closed with its advert', 'Role put back on the list',
    'Note added to a role', 'Note taken off a role', 'Advert kept', 'Advert pasted', 'Employer email waits', 'Employer email answered', 'Outreach', 'LinkedIn work: ', 'LinkedIn texts given to the customer', 'Several roles declined',
    'People for HR emails read', 'HR email written by hand', 'Round of HR emails planned'],
    page: ['ApplyJet team approved a role', 'ApplyJet team rule approved a role', 'ApplyJet team declined a role', 'ApplyJet skipped a role', 'ApplyJet moved a role to', 'ApplyJet recorded', 'Tailored CV added', 'Cover letter added', 'Job closed', 'Past application imported', 'Applications from before added',
      'Application recorded', 'Application updated', 'Application submitted by the engine', 'Application withdrawn', 'Application emailed to the employer', 'Employer update', 'Employer email taken back', 'Customer stopped the application', 'Interview page shown', 'Interview page taken back', 'Interview page changed', 'Interview date saved'] },
  { area: 'engine', words: ['ApplyJet started', 'ApplyJet paused', 'ApplyJet daily cap', 'Changed ApplyJet settings', 'Changed the engine settings', 'Writer’s rules: ', 'CV template: ', 'Rules of the Rooms saved', 'Asked the engine', 'Took an order back from the engine', 'Run summary',
    'Facts drafted', 'Facts confirmed', 'Facts changed', 'Agent key', 'Computer', 'Engine integration switched', 'Resumed integration', 'Paused integration'] },
  { area: 'jobs', words: ['Jobs received from Scrape Studio', 'Scrape Studio answered a request', 'Asked Scrape Studio', 'Cancelled a Scrape Studio request', 'Scrape Studio reads an employer again', 'Scrape Studio stopped reading an employer',
    'Changed what Scrape Studio reads and keeps', 'Kept a job search', 'Took a job search off', 'Jobs found suggested for customers', 'Jobs found skipped', 'Jobs found suggested again', 'Jobs found decided', 'Link scored for a customer', 'Link could not be scored'] },
  { area: 'messages', need: 'bookings', words: ['Website message', 'Reopened website message', 'Closed website message', 'Marked website message', 'Deleted website message', 'Booking enquiry received', 'Fit check received',
    'CV check request received', 'Intro call booked', 'Intro call changed by the visitor', 'Replied on WhatsApp', 'Took a WhatsApp chat', 'WhatsApp chat given to a teammate', 'Handed a WhatsApp chat', 'Closed a WhatsApp chat'] },
  { area: 'messages', words: ['Email draft'], page: ['Support message sent', 'Support reply sent', 'Support message answered by the customer', 'Support mail receipt', 'Asked the customer to update', 'Update of the details asked for', 'Email draft approved and sent: support-answer'] },
  { area: 'tasks', need: 'tasks', words: ['Created task', 'Updated task', 'Deleted task', 'Commented on task', 'Task moved to', 'Automation: created task', 'ApplyJet: created'] },
  // Who does what (team-work.mjs): for the team only.
  { area: 'work', need: 'bookings', words: ['Website message given to a teammate', 'Task given to a teammate', 'Work of a teammate given on', 'Work settings of a teammate changed', 'Team work settings changed'] },
  { area: 'work', words: ['Roles given to a teammate', 'Responsible teammate changed', 'Customer message given to a teammate', 'Call given to a teammate'] },
  { area: 'other', words: ['Job mailbox: ', 'Account opened', 'Application service email sent', 'Service email sent', 'Account set-up email sent', 'Email sent', 'Email not sent', 'Team email sent', 'Team email test sent', 'Email closed unsent', 'Booking email closed unsent',
    'Early access sign-up', 'Employer emails read now', 'Several customers changed', 'Report by email asked for', 'Note in Contacts saved', 'File with people read', 'Starter texts of the library', 'Knowledge entry saved', 'POST /', 'PUT /', 'PATCH /', 'DELETE /', 'Lead status changed', 'Marked fit check lead', 'Reopened fit check lead', 'Closed fit check lead', 'Call outcome', 'Quote sent',
    'Log-ins on career pages', 'Login collect link', 'Portal password saved', 'Portal password deleted', '* login received from the customer', '* account marked', 'Automation rule', 'Automation test run',
    'Added a person to Contacts', 'Added a company to Contacts', 'Changed a person in Contacts', 'Changed people in Contacts', 'Changed a company in Contacts', 'Merged two people in Contacts', 'Erased a person from Contacts',
    'Removed a timeline entry', 'Removed a company from Contacts', 'Removed a Contacts list', 'Saved a Contacts list', 'Imported people into Contacts',
    'Undid an import in Contacts', 'Contacts feed sent people', 'Changed CRM settings', 'Changed WhatsApp settings', 'Changed company details', 'Ticked a launch task', 'Unticked a launch task', 'Funnel email drafts', 'AI draft answers',
    'Published knowledge entry', 'Rolled back knowledge entry', 'Archived knowledge entry', 'Acknowledged changed code facts', 'Loaded starter library', 'Copied reply templates', 'Saved workflow layout', 'CV cleanup run',
    'Granted admin access', 'Granted applications access', 'Granted booking access', 'Removed admin access', 'Removed applications access', 'Removed booking access', 'Account deleted on its day'],
    page: ['Account kept', 'Account left for now', 'Account in use again', 'CV uploaded', 'CV deleted', 'Session booked', 'Application service', 'Data deletion requested', 'Account data deletion approved', 'Job mailbox', 'Email for applications', 'Personal email', 'Deliverable saved', 'Details saved', 'Customer set-up', 'Customer marked',
      'Customer cleared', 'Marked job email added', 'Cleared job email added', 'Set the weekly goal', 'Removed the weekly goal', 'LinkedIn link', 'Weekly report', 'Monthly report', 'Unsubscribed from tips and offers', 'Said yes to tips and offers', 'Said no to tips and offers'] },
  { area: 'mailings', words: ['Marketing email'] },
  { area: null, words: ['Signed in', 'Signed out', 'Own alerts chosen', 'Own Telegram link made', 'Own news read', 'Test alert sent', 'Record looked through', 'Link for the own address', 'Password ', 'Wrong password entered', 'Sign-in paused', 'Emailed code locked', 'Account created with email', 'Customer file opened', 'Customer dashboard viewed', 'CV downloaded', 'Cover letter downloaded',
    'Base CV read', 'Employer email opened', 'News for the team', 'Exported CRM data', 'Portal password viewed', 'Portal password limit reached', '* password viewed', 'Portal code viewed', 'LinkedIn code shown', 'Turned alerts'] },
];
// Services and the team's work on them are named in their lines, and so is each kind of record on the Database page (data-kinds.mjs). Their lists stand in other
// files, so the table is put together on first use.
let liveWords;
function liveTable() {
  return liveWords ??= [...LIVE_AREAS, ...Object.values(DP_KINDS).filter((kind) => kind.area).map((kind) => ({ area: kind.area, need: kind.need, [kind.page ? 'page' : 'words']: [dpLogWords(kind)] })), { area: 'other', page: [...[...SERVICE_ACCESS.values()].flatMap((name) => ['Gave ', 'Changed ', 'Removed '].map((verb) => verb + name + ' access')),
    ...[...DELIVERABLES.values()].map((name) => 'Updated ' + name + ' to')] }]
    .flatMap(({ area, need = 'ops', words = [], page = [] }) => [...words, ...page].map((start) => ({ start, area, need, page: page.includes(start) })))
    // The tool is called ApplyJet and older lines of the log say Apply Desk: both names stand for the same area.
    .flatMap((entry) => entry.start.includes('ApplyJet') ? [entry, { ...entry, start: entry.start.replace('ApplyJet', 'Apply Desk') }] : [entry])
    .sort((a, b) => b.start.length - a.start.length);
}
// "*" stands for the name of a job site. An action nobody listed is news for the team and none for the customer.
const liveArea = (action) => liveTable().find(({ start }) => start[0] === '*' ? action.includes(start.slice(1)) : action.startsWith(start)) || { area: 'other', need: 'ops', page: false, unknown: true };

async function liveStaffRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/changes') return null;
  if (request.method !== 'GET') fail(405, 'Use GET to ask what is new.');
  const asked = url.searchParams.get('since') || '';
  if (asked && !/^\d{1,15}$/.test(asked)) fail(422, 'Send since as the number of the last answer.');
  const since = asked ? Number(asked) : null;
  const sight = await noticeSight(env, user), { can } = sight;
  const { one, list } = readTogether(env.DB);
  const [newest, lines, runs, bell] = await Promise.all([
    one(LIVE_LAST),
    since === null ? [] : list('SELECT action, actor_id AS who, candidate_id AS customer, subject_id AS subject FROM staff_activity WHERE id > ?1 ORDER BY id LIMIT ' + (LIVE_LINES + 1), since),
    can.includes('ops') ? list("SELECT candidate_id AS customer, id, step, done, total, beat_at AS at FROM engine_runs WHERE state = 'working' ORDER BY candidate_id LIMIT 200") : [],
    one(...noticeCounted(sight, user)),
  ]);
  const id = newest?.id || 0, fresh = bell.n; // fresh: the number on the bell (notices.mjs)
  // A number from before a restored copy of the database says nothing any more, and the line of a deleted account no longer says whose it was.
  if (since !== null && (since > id || lines.length > LIVE_LINES || lines.some(({ action }) => action === 'Account data deletion approved'))) return json({ id, all: true, changes: [], runs, fresh });
  const changes = new Map();
  for (const line of lines) {
    const { area, need } = liveArea(line.action);
    // Somebody who only applies learns that the queue or somebody's work moved, and not whose.
    if (!area || !(can.includes(need) || (can.includes('apply') && ['queue', 'work'].includes(area)))) continue;
    // The booking role gets the messages it answers. Of a task it learns that something moved: whose task it is, it may not know. The same
    // holds for a task that is given to somebody. An email address never passes: who changed their days away stays out.
    const full = can.includes('ops');
    const change = { area, customer: full ? line.customer : null, subject: (full || (need === 'bookings' && line.action !== WORK_GIVEN.task)) && /^[\w:.-]{1,120}$/.test(line.subject) ? line.subject : '' };
    const key = JSON.stringify(change);
    changes.set(key, { ...change, own: line.who === user.id && changes.get(key)?.own !== false });
  }
  return json({ id, all: false, changes: [...changes.values()], runs, fresh });
}

// The customer gets a number and nothing else. It moves only with a line about something their own page shows, so what our team does behind
// it is not to be seen here either. It is made of the line's random code: the number of the log itself would tell by its jumps how much is
// done for everybody. Two reads at the most: the newest lines, and further back when none of them counts.
const liveNumber = ({ id, code }) => [...String(code || id)].reduce((sum, letter) => Math.imul(sum ^ letter.charCodeAt(0), 16777619) >>> 0, 2166136261) || 1;
async function liveCustomerRoute(request, env, url, user) {
  if (url.pathname !== '/api/changes') return null;
  if (request.method !== 'GET') fail(405, 'Use GET to ask what is new.');
  let before = Number.MAX_SAFE_INTEGER;
  for (const most of [40, 400]) {
    const lines = await all(stmt(env.DB, `SELECT id, action, tracking_id AS code FROM staff_activity WHERE candidate_id = ?1 AND id < ?2 AND action NOT IN (${workActions()}) ORDER BY id DESC LIMIT ?3`, user.id, before, most));
    const found = lines.find((line) => liveArea(line.action).page);
    if (found) return json({ id: liveNumber(found) });
    if (lines.length < most) break;
    before = lines.at(-1).id;
  }
  return json({ id: 0 });
}
