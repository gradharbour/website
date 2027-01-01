// "What runs by itself" in the ApplyJet app (docs/APPLYJET-APP.md, server/app-auto.mjs): each automation of GradHarbour with the time it ran last, and how often the job pages of all
// employers are read, chosen right here. The same is chosen in Operations > Jobs found > Requests.
import { ago, button, card, chip, dayWords, el, keep, line, many, note, place, select, sheet, timeWords, toast, when } from '/staff-app-kit.js';
import { doing } from '/staff-app-board.js';

const READING = 5000, ELSE = 60000, READS = { morning: 'Weekdays at 06:30', twice: 'Weekdays at 06:30 and 13:00', '': 'Only when asked' };
const OFTEN = { automations: 'Every 5 minutes', backup: 'Every night', retention: 'Every night', 'deletion-reminders': 'Every night', cleanup: 'Every day', 'service-emails': 'Every morning', 'founder-digest': 'Every morning', weekly: 'Every Monday', monthly: 'On the first of the month' };
const WENT = { ok: ['Went well', 'good'], part: ['In part', 'warn'], failed: ['Failed', 'stop'], skipped: ['Left out', ''] };

export function autoWindow(app, { gmail }) {
  const body = el('div', { class: 'auto' }), box = sheet('What runs by itself', body);
  let data = null;
  box.classList.add('tall-sheet');

  // ---------- The job pages of all employers ----------
  const running = (ask) => ask && ['waiting', 'taken'].includes(ask.state);
  // An alert writes its time as "2026-12-30 23:05 UTC": here it stands as everywhere else in the app.
  const said = (text) => text.replace(/(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/g, (_, day, time) => { const at = day + 'T' + time + ':00Z'; return dayWords(at) + ' at ' + timeWords(at); });
  function readsNow() {
    const { ask, last } = data.jobs, was = last ? 'Last: ' + when(last.at) + (last.found ? ', ' + many(last.found, 'job') : '') + '.' : '';
    if (ask?.state === 'taken') return 'Reads now' + (ask.total ? ': ' + (ask.done || 0) + ' of ' + many(ask.total, 'employer') : '') + '.';
    if (ask?.state === 'waiting') return 'Begins in a moment.';
    return (ask?.nextAt ? 'Next: ' + when(ask.nextAt) + (when(ask.nextAt).includes(':') ? '' : ' at ' + new Date(ask.nextAt).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Dublin' })) + '. ' : '') + (was || 'Nothing was read yet.');
  }
  async function repeat(value) {
    const { ask } = data.jobs;
    if (value) await app.api('POST', 'scrapes', { kind: 'project', repeat: value }); else if (ask) await app.api('DELETE', 'scrapes/' + ask.id);
    toast(value ? 'Saved: ' + READS[value].toLowerCase() + '. The first reading begins now.' : 'Saved: only when somebody asks.');
    await load();
  }
  async function now() { await app.api('POST', 'scrapes', { kind: 'project' }); toast('Every employer is read now.'); await load(); }

  function paint() {
    if (!data || !box.isConnected) return;
    const { jobs, runs, alerts, sending } = data, { customers, computers } = app.data, found = customers.reduce((sum, one) => sum + one.jobs.found, 0), works = customers.filter((one) => one.jobs.now), on = customers.filter((one) => one.jobs.on).length;
    // A country that a customer looks in and whose jobs nobody keeps yet: one press, and the next reading keeps them too.
    const more = (one) => async () => { await app.api('POST', 'scrape-keep', { countries: [...jobs.keep, one.code] }); toast('Saved. Jobs in ' + one.name + ' are kept from the next reading on.'); await load(); };
    const words = [jobs, runs, alerts, sending, data.gmail, computers.map((one) => [one.on, one.works, one.label]), works.map((one) => [one.id, doing(one.jobs.now)]), found, on, Math.floor(Date.now() / 60000)];
    place(body, words, () => [
      ...(alerts || []).map((one) => note(said(one.title + (one.detail ? '. ' + one.detail : '')), one.level === 'red' ? 'stop' : 'warn')),
      card('Jobs', line('The job pages of all employers are read', el('span', { class: 'small', id: 'auto-reads', text: readsNow() }), select(READS, jobs.ask?.repeat || '', repeat, { class: 'pick', 'aria-label': 'How often every employer is read' }), button('Read now', 'soft', now, { disabled: running(jobs.ask), 'aria-label': 'Read every employer now' })),
        ...jobs.abroad.map((one) => line('Jobs in ' + one.name + ' are not kept yet', one.customers.slice(0, 3).join(', ') + (one.customers.length > 3 ? ' and ' + (one.customers.length - 3) + ' more look' : one.customers.length > 1 ? ' look' : ' looks') + ' for work there.', button('Keep them', 'main', more(one), { 'aria-label': 'Keep jobs in ' + one.name }))),
        line('The best ones go to each customer', 'Every 5 minutes, for ' + many(on, 'customer') + ' switched on. Found today: ' + found + '.')),
      card('CVs and forms', computers.length ? computers.map((one) => { const mine = works.filter((each) => each.jobs.now.computer === one.label);
        return line(one.label, !one.on ? 'Last seen ' + (one.seen ? ago(one.seen) : 'never') + '. Open ApplyJet there.' : one.works === 'paused' ? 'Paused.' : mine.length ? mine.map((each) => each.name + ': ' + doing(each.jobs.now)).join('. ') : 'On. It looks every hour, and at once after a press.', chip(one.on ? (one.works === 'paused' ? 'Paused' : 'On') : 'Off', one.on ? (one.works === 'paused' ? 'warn' : 'good') : '')); })
        : line('No computer yet', 'CVs and forms need one computer of the team that is on.', button('Add', 'soft', () => { if (!app.install) return app.operations('computers'); box.close(); app.install(); }, { 'aria-label': 'Add a computer' }))),
      card('Emails', line('Gmail accounts', data.gmail.connected + ' of ' + data.gmail.customers + ' are read by themselves' + (data.gmail.read ? ', last ' + when(data.gmail.read) : '') + '. Also when every computer is off.', button('Open', 'soft', () => { box.close(); gmail(); }, { 'aria-label': 'Open Gmail accounts' })),
        line('Emails to HR', sending ? 'Started rounds go out by themselves, a few an hour.' : 'Nothing goes out until an owner allows it in Operations.', sending ? chip('On', 'good') : button('Open', 'soft', () => app.operations('outreach'), { 'aria-label': 'Open the emails to HR in Operations' }))),
      card('Every day', runs.length ? runs.map((run) => { const [text, tone] = WENT[run.status] || [run.status, '']; return line(run.label, (OFTEN[run.job] ? OFTEN[run.job] + '. ' : '') + 'Last ' + when(run.startedAt) + (run.failed?.length ? '. Not all: ' + run.failed.join(', ') : ''), chip(text, tone)); }) : line('Nothing ran yet', 'The first jobs run tonight.'))]);
  }
  async function load() { data = await app.api('GET', 'app/auto'); look.again(); paint(); }
  // While the employers are read their number is asked for often, and it is one short question. All the rest changes a few times a day.
  const reads = () => data && running(data.jobs.ask);
  const look = keep(box, async () => { if (!reads()) return load(); const { at, jobs } = await app.api('GET', 'app/auto?part=jobs'); data = { ...data, at, jobs: { ...data.jobs, ...jobs } }; paint(); }, () => (reads() ? READING : ELSE));
  body.append(el('p', { class: 'small', text: 'Loading…' }));
  load().catch((error) => body.replaceChildren(note(error.message, 'stop')));
  return box;
}
