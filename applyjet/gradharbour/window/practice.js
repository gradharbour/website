// Practice in the ApplyJet app: three made-up customers and seventeen made-up employers (people.json, server/practice-forms). The app shows them in the same rooms as real ones. What GradHarbour
// answers for a real customer is answered here, from the forms on this computer: a job is found, its CV waits for Approve, the form is filled in, a person presses Submit. Nothing leaves this computer.
const NEEDS = ['ask', 'you', 'ready', 'stop'], LINE = ['queue', 'work', 'paused'], GOALS = Array.from({ length: 20 }, (_, index) => index + 1), WITH_CV = 4; // so many jobs of each customer have their CV at the start
const today = (back = 0) => new Date(Date.now() - back * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });

// rests: somebody pressed Pause. Nothing begins then: what is approved meanwhile stands in the line, as a real form does.
export function rehearsal(desk, people, changed, rests = () => false) {
  const stage = new Map(), rules = new Map(), off = new Set(); // stage: form -> found, cv, go or gone. rules: customer -> goal and the two doors
  const ruleOf = (id) => { if (!rules.has(id)) rules.set(id, { goal: 5, pass: 'person', jobs: 'suggest' }); return rules.get(id); };
  const jobs = (id) => desk.jobs(id).filter((job) => stage.get(job.id) !== 'gone'), all = () => people().flatMap((one) => jobs(one.id)), job = (id) => desk.all().find((one) => one.id === id) || no('This job is not on the list any more.');
  const no = (text) => { throw new Error(text); }, is = (some, one) => some.includes(one.state), scoreOf = (one) => 86 + (one.role.length * 7) % 12;
  const at = (one) => (one.state !== 'new' ? 'go' : stage.get(one.id)), begin = (one) => { stage.set(one.id, 'go'); if (!rests()) desk.start([one]); }, soon = (one) => one.state === 'new' && at(one) === 'go', lines = (one) => is(LINE, one) || soon(one);
  // The two doors: found jobs get a CV by themselves, and good CVs go to their form until the goal of the day is covered.
  function flow() {
    for (const person of people()) {
      const own = jobs(person.id), rule = ruleOf(person.id);
      own.forEach((one, index) => { if (!stage.has(one.id)) stage.set(one.id, index < WITH_CV ? 'cv' : 'found'); if (rule.jobs === 'add' && stage.get(one.id) === 'found') stage.set(one.id, 'cv'); });
      if (rests()) continue;
      own.filter(soon).forEach(begin);
      if (rule.pass === 'auto' && !off.has(person.id)) own.filter((one) => at(one) === 'cv').slice(0, Math.max(0, rule.goal - own.filter((one) => one.state !== 'new').length)).forEach(begin);
    }
  }
  const sent = (id) => jobs(id).filter((one) => one.state === 'sent').length, computers = () => [{ name: 'practice', label: 'This computer', holder: '', works: 'auto', seen: new Date().toISOString(), next: null, on: true }];
  function board() {
    const list = people();
    return { at: new Date().toISOString(), day: today(), news: 1, me: { email: '', name: 'Practice', owner: true }, real: list.map((one) => one.id), gpt: [], floor: 85, sending: true, computers: computers(),
      customers: list.map(({ id, name, email }) => { const own = jobs(id), count = (test) => own.filter(test).length; return { id, name, email, version: 1, any: true, floor: 85, linkedin: { has: false }, hr: { has: false }, people: { has: false }, cv: { facts: 'confirmed', today: 0, good: count((one) => at(one) !== 'found'), week: 0, score: 90 },
        jobs: { has: true, on: !off.has(id), paused: null, real: true, cap: ruleOf(id).goal, goal: ruleOf(id).goal, sent: sent(id), week: sent(id), found: own.length, judged: own.length, decide: count((one) => at(one) === 'cv'), write: 0, fill: count(lines), person: count((one) => is(NEEDS, one)), now: null, asked: false, last: null } }; }),
      turn: all().filter((one) => is(NEEDS, one) || at(one) === 'cv').map((one) => ({ kind: at(one) === 'cv' ? 'decide' : one.state === 'ready' ? 'submit' : 'person', id: one.id, customer: one.person, company: one.company, role: one.title, cv: one.id, score: scoreOf(one), reason: one.reason, note: one.note, form: one.state === 'new' ? null : { id: one.id, state: one.state, form: one.id } })),
      days: Array.from({ length: 14 }, (_, index) => ({ day: today(13 - index), sent: index === 13 ? all().filter((one) => one.state === 'sent').length : 0, by: index === 13 ? Object.fromEntries(list.map((one) => [one.id, sent(one.id)]).filter(([, count]) => count)) : {} })) };
  }
  function rooms(only) {
    const card = (one, kind) => ({ id: one.id, customer: one.person, company: one.company, role: one.title, place: '', kind, note: one.note, reason: one.reason, at: new Date(one.since).toISOString(), fit: null, cv: one.id, score: at(one) === 'found' ? null : scoreOf(one), job: one.id, form: one.state === 'new' ? null : { id: one.id, form: one.id, state: one.state } });
    const own = all().filter((one) => !only || one.person === only), room = (test, kind) => { const cards = own.filter(test).map((one) => card(one, kind(one))); return { count: cards.length, cards: cards.slice(0, 24) }; };
    return { at: new Date().toISOString(), day: today(), floor: 85, goals: GOALS, customers: people().map(({ id, name }) => ({ id, name, floor: 85, on: !off.has(id), paused: null, days: 7, fit: 70, only: '', never: '', old: 0, ...ruleOf(id), sent: sent(id), line: jobs(id).filter((one) => lines(one) || is(NEEDS, one)).length, real: true, facts: 'confirmed', now: null })),
      rooms: { found: room((one) => at(one) === 'found', () => 'suggested'), cv: room((one) => at(one) === 'cv', () => 'good'), apply: room(lines, (one) => (soon(one) ? 'turn' : one.state)), you: room((one) => is(NEEDS, one), (one) => one.state), sent: room((one) => one.state === 'sent', () => 'sent') } };
  }
  const STATE = (one) => ({ found: 'ready-to-decide', cv: 'ready-to-decide' })[at(one)] || (one.state === 'sent' ? 'applied' : is(NEEDS, one) ? 'needs-person' : 'ready-to-apply');
  const item = (one) => ({ matchId: one.id, candidateId: one.person, company: one.company, role: one.title, state: STATE(one), reason: one.reason, note: one.note, jobUrl: one.url, cvId: at(one) === 'found' ? null : one.id, atsScore: at(one) === 'found' ? null : scoreOf(one), fills: 'on' });
  const autopilot = (id) => ({ autopilot: { version: 1, state: off.has(id) ? 'off' : 'on', running: !off.has(id), missing: [], dailyCap: ruleOf(id).goal, forms: { on: true, mayChange: false }, mailbox: null } });
  const linked = new Set();
  // What the app asks: [method, path, answer].
  const ANSWERS = [
    ['GET', /^app(?:\?part=now)?$/, board],
    // Is there something new? Always: the numbers are counted here, and that costs nothing.
    ['GET', /^app\/pulse(?:\?.*)?$/, () => ({ id: 1, moved: true, runs: [], computers: computers(), forms: '' })],
    ['GET', /^app\/rooms(?:\?customer=(.*))?$/, (_, only) => rooms(only)],
    ['PUT', /^app\/rooms$/, ({ customers, goal, pass, jobs: door, ...filter }) => { for (const id of customers || []) Object.assign(ruleOf(id), goal && { goal }, pass && { pass }, door && { jobs: door }, filter); flow(); return { changed: (customers || []).length, refused: [], passed: 0 }; }],
    ['GET', /^app\/list\?what=(\w+)/, (_, what) => ({ roles: all().filter({ good: (one) => at(one) !== 'found', decide: (one) => at(one) === 'cv', fill: lines, person: (one) => is(NEEDS, one), sent: (one) => one.state === 'sent' }[what] || (() => false)).map((one) => ({ customer: one.person, name: people().find((person) => person.id === one.person).name, company: one.company, role: one.title, score: scoreOf(one) })) })],
    ['POST', /^job-fits$/, ({ action, jobs: some }) => { for (const id of some) stage.set(id, action === 'skip' ? 'gone' : 'cv'); flow(); return {}; }],
    ['POST', /^apply-queue\/(.+)\/decide$/, ({ decision }, id) => { if (decision === 'approve') begin(job(id)); else stage.set(id, 'gone'); return {}; }],
    ['POST', /^apply-queue\/(.+)\/(?:gone|skip)$/, (_, id) => { stage.set(id, 'gone'); return {}; }],
    ['GET', /^apply-queue\?(?:old=\d&)?customer=([^&]+)/, (_, id) => { const items = jobs(id).map(item), counts = {}; for (const one of items) counts[one.state] = (counts[one.state] || 0) + 1; return { items, counts }; }],
    ['GET', /^apply-queue\/([^?]+)$/, (_, id) => ({ item: item(job(id)) })],
    ['GET', /^candidates\/([^/]+)\/autopilot$/, (_, id) => autopilot(id)],
    ['PUT', /^candidates\/([^/]+)\/autopilot$/, ({ action, dailyCap }, id) => { if (action === 'cap') ruleOf(id).goal = dailyCap; else if (action === 'pause') { off.add(id); desk.pause(jobs(id)); } else { off.delete(id); desk.start(jobs(id).filter((one) => one.state === 'paused')); } flow(); return autopilot(id); }],
    ['POST', /^engine\/orders$/, ({ customers, kind, matchId }) => { for (const id of customers) for (const one of jobs(id)) if (kind === 'cv' ? one.id === matchId : at(one) === 'found') stage.set(one.id, 'cv'); flow(); return {}; }],
    // The Gmail accounts: the first customer is connected, the others are as soon as somebody presses. The practice mail takes any password.
    ['GET', /^app\/gmail$/, () => ({ at: new Date().toISOString(), ready: true, used: 1, most: 100, customers: people().map(({ id, name, email }, index) => { const on = !index || linked.has(id); return { id, name, address: email, state: on ? 'connected' : 'none', word: on ? 'Connected' : 'Not connected', by: on ? 'google' : null, read: on ? new Date().toISOString() : null, left: null, code: on ? 'same' : null, sent: null }; }) })],
    ['POST', /^candidates\/([^/]+)\/connect-here$/, (_, id) => { linked.add(id); return { address: people().find((one) => one.id === id).email }; }],
    ['GET', /^candidates\/[^/]+\/portal-accounts$/, () => ({ accounts: [{ id: 'mail', site: 'gmail' }] })], ['POST', /^candidates\/[^/]+\/portal-accounts\/mail\/reveal$/, () => ({ password: 'practice' })],
    ['GET', /^cvs\/(.+)$/, (_, id) => ({ cv: { id }, role: { jobUrl: job(id).url }, score: { value: scoreOf(job(id)), matched: [], missing: [] } })],
    ['GET', /^roles\/(.+)\/advert$/, (_, id) => ({ body: job(id).title + ' at ' + job(id).company + '\n\nA made-up job of a made-up employer, for practice. Nothing is sent to anybody.' })],
  ];
  return {
    flow,
    answer(method, path, body = {}) {
      for (const [wanted, test, work] of ANSWERS) {
        const found = wanted === method && test.exec(path);
        if (found) { const said = work(body, ...found.slice(1).map((one) => one && decodeURIComponent(one))); if (method !== 'GET') changed(); return said; }
      }
      return no('That is for real customers. Practice has the jobs, their CVs and the forms.');
    },
    file: (path) => { const one = job(decodeURIComponent(path.split('/').at(-1))); return '/file?' + new URLSearchParams({ person: one.person, role: one.role, kind: 'cv' }); },
  };
}
