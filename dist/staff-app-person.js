// One customer in the ApplyJet app: who it is, the switch, and the five services as tabs. A tab is a file of its own that exports draw(app, customer, box): it fills the box,
// is called again when something changed, and keeps what somebody is writing. It is loaded when somebody opens it.
import { button, chip, el, face, firstName, note, place, round, select, tabs, toggle } from '/staff-app-kit.js';
import { SERVICES, cells } from '/staff-app-board.js';

const LOAD = { jobs: () => import('/staff-app-jobs.js'), cv: () => import('/staff-app-cv.js'), linkedin: () => import('/staff-app-linkedin.js'), hr: () => import('/staff-app-hr.js'), people: () => import('/staff-app-people.js') };
const CAPS = [5, 8, 10, 12, 15, 20];

export function person(app) {
  const head = el('section', { class: 'card person' }), bar = el('div'), hold = el('div'), node = el('div', { class: 'part', 'data-part': 'customers', id: 'person', hidden: true }, head, bar, hold);
  let shown = '', box = null;
  async function draw(id, tab) {
    const one = app.customer(id);
    node.hidden = !one;
    if (!one) return;
    const { jobs } = one, all = cells(one);
    place(head, [one.id, one.name, one.email, jobs.on, jobs.paused, jobs.cap, jobs.has, Boolean(jobs.now || jobs.asked)], () => [round('back', 'Back', () => app.back()), face(one.name), el('div', { class: 'grow' }, el('h1', { text: one.name }), el('span', { class: 'small', text: one.email })), app.extra(one),
      jobs.has ? [button('Run now', 'soft', () => app.run([one]), { sign: 'play', disabled: !jobs.on || Boolean(jobs.now || jobs.asked) }), el('label', { class: 'acts small' }, 'CVs a day', select(Object.fromEntries([...new Set([...CAPS, jobs.cap])].sort((a, b) => a - b).map((cap) => [cap, cap])), jobs.cap, (cap) => app.cap(one, Number(cap)), { class: 'pick' })),
        el('span', { class: 'acts' }, el('span', { class: 'small', text: jobs.paused ? 'Paused' : jobs.on ? 'On' : 'Off' }), toggle('Apply for jobs for ' + one.name, jobs.on, (on) => app.turnOn(one, on)))] : chip('No job applications')]);
    place(bar, [tab, Object.entries(all).map(([key, cell]) => [key, cell.tone === 'warn', cell.off])], () => tabs('Services of ' + one.name, Object.entries(SERVICES).map(([key, [sign, text]]) => ({ id: key, text, sign, count: all[key].tone === 'warn' ? '!' : '' })), tab, (key) => app.go(id, key)));
    if (shown !== id + '/' + tab) {
      shown = id + '/' + tab; box = el('div', { class: 'tab', role: 'tabpanel', 'aria-label': SERVICES[tab][3] }); hold.replaceChildren(box); node.scrollTop = 0;
      if (all[tab].off) return void box.append(el('section', { class: 'card' }, el('h3', { text: SERVICES[tab][3] + ' is not booked for ' + firstName(one.name) }), note('Give the service in Operations. It appears here at once.'), el('div', { class: 'acts' }, button('Give it in Operations', 'main', () => app.operations('services', one.id)))));
      box.append(el('section', { class: 'card' }, el('p', { class: 'small', text: 'Loading…' })));
    }
    if (all[tab].off) return;
    const mine = box;
    try {
      const part = await LOAD[tab]();
      if (mine !== box) return;
      if (!mine.dataset.begun) { mine.dataset.begun = '1'; mine.replaceChildren(); }
      await part.draw(app, one, mine);
    } catch (error) { if (mine === box && (!mine.dataset.begun || !mine.children.length)) { delete mine.dataset.begun; mine.replaceChildren(el('section', { class: 'card' }, note(error.message || 'This could not be loaded.', 'stop'), button('Try again', 'soft', () => { shown = ''; app.changed(); }))); } }
  }
  return { node, draw };
}
