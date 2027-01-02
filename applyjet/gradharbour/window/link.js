// The link to Operations (server/window-link.mjs): it tells GradHarbour how far each form is and what it asks, and brings back what somebody answered there and
// who wants to see a form live. The program behind the window (desk.py) carries it with this computer's key. Without a connection the window works as before.
import { ask } from '/work.js';
import { lookAt } from '/look.js';

const UNDER_WAY = ['work', 'ask', 'you', 'ready'], MOST = 60, STILL = 3 * 3600000;
export function link(desk, { names, practice, changed }) {
  const told = new Map(), answers = [], seen = new Set();
  let last = 0, late = 0, going = false, moved = 0, before = '', state = { on: null, why: '' };
  const question = ({ key, question: text, kind, options, keep, missed, answer }) => ({ key, question: text, kind, options: options || [], keep: Boolean(keep), ...(missed ? { missed } : {}), ...(answer === undefined ? {} : { answer }) });
  // While the program fills a form in, its small steps are nobody's news.
  const report = (job) => ({ form: practice() ? job.id.replace('/', ':') : job.role, person: names(job.person), company: job.company, role: job.title, state: job.state, reason: job.reason || null,
    note: ['work', 'queue'].includes(job.state) ? '' : job.note, asks: job.asks.map(question) });
  // The computer stays awake for a form that is under way or waits for somebody with a phone, until nothing has moved for three hours.
  const awake = () => {
    const now = live().map((job) => job.id + job.state + job.steps?.length + [...job.watch.keys()]).join();
    if (now !== before) { before = now; moved = Date.now(); }
    return live().some((job) => (job.state === 'queue' && !job.held) || UNDER_WAY.includes(job.state)) && Date.now() - moved < STILL;
  };
  const live = () => desk.all().filter((job) => job.state !== 'new');
  // Operations does not want this form filled in here any more: it stops, and nobody looks at it from another device.
  const halt = (job) => { desk.pause([job]); for (const end of [...job.watch.values()]) end(); };
  const jobOf = (form) => desk.all().find((job) => (practice() ? job.id.replace('/', ':') : job.role) === form);

  async function call() {
    const news = live().map((job) => [job, JSON.stringify(report(job)), job.fresh?.length || 0]).filter(([job, text, said]) => said || told.get(job.id) !== text).slice(0, MOST), looks = answers.splice(0, 5);
    going = true; last = Date.now();
    try {
      const said = await ask('link', { forms: news.map(([job, text, said]) => ({ ...JSON.parse(text), ...(said && !practice() ? { said: job.fresh.slice(0, said).map(question) } : {}) })), looks, awake: awake() });
      if (said.on !== state.on || said.why !== state.why) { state = { on: said.on, why: said.why || '' }; changed(); }
      if (!said.on) { answers.unshift(...looks); late = Date.now() + 30000; return; }
      late = 0;
      for (const [job, text, said] of news) { told.set(job.id, text); job.fresh?.splice(0, said); }
      for (const one of said.refused || []) {
        const job = jobOf(one.form);
        if (!job) continue;
        if (job.state !== 'paused' && job.note !== one.why) desk.note(job, 'Operations: ' + one.why);
        halt(job);
        if (['ask', 'you', 'ready', 'paused'].includes(job.state)) desk.off(job, one.why);
      }
      if (!practice() && said.live === false) live().forEach(halt);
      for (const one of said.answers || []) {
        const job = jobOf(one.form), by = new Map(one.answers.map((answer) => [answer.key, answer]));
        if (job?.state === 'ask' && job.asks.every((asked) => by.has(asked.key))) desk.answer(job, job.asks.map((asked) => ({ ask: { ...asked, keep: asked.keep && by.get(asked.key).keep }, answer: by.get(asked.key).answer })), 'Operations');
      }
      for (const one of said.looks || []) {
        if (seen.has(one.id)) continue; // its answer is on the way
        seen.add(one.id);
        const job = jobOf(one.form);
        lookAt(job, one, said.line, desk).then((answer) => answers.push({ id: one.id, answer }), (error) => answers.push({ id: one.id, no: error.message }));
      }
    } catch (error) { answers.unshift(...looks); late = Date.now() + 30000; if (state.on !== false) { state = { on: false, why: error.message }; changed(); } } finally { going = false; }
  }
  setInterval(() => {
    if (going || Date.now() < late || !live().length) return;
    const since = Date.now() - last, news = live().some((job) => job.fresh?.length || told.get(job.id) !== JSON.stringify(report(job)));
    if (answers.length || (news && since > 1000) || since > (live().some((job) => UNDER_WAY.includes(job.state)) ? 4000 : 20000)) call();
  }, 500);
  return { state: () => state };
}
