// "Rooms" in the ApplyJet app (docs/APPLYJET-APP.md, "Rooms"): the way of every job of every customer from found to sent, side by side. At the top the goal of the day of each customer,
// over the first two rooms the rule of the door to the next one. A card that goes on flies to its next room. What the server says comes from server/app-rooms.mjs; the forms, live, from the host.
import { ago, button, chip, dayWords, el, empty, face, firstName, icon, many, meter, moves, note, place, round, sheet, sure, timeWords, toast, toggle, uncounted } from '/staff-app-kit.js';
import { agePick, changeLands, jobFilter } from '/staff-app-lands.js';
import { lowestSaid } from '/staff-apply-queue-rules.js';
import { score } from '/staff-app-turn.js';

const ROOMS = { found: ['1', 'Jobs found', 'Found'], cv: ['2', 'CV for each job', 'CVs'], apply: ['3', 'Applying', 'Applying'], you: ['4', 'Needs you', 'You'], sent: ['5', 'Sent today', 'Sent'] }; // number, name, and the short one for a phone
const EMPTY = { found: ['No job waits here', 'The computer looks for jobs every hour while a customer is switched on.'], cv: ['No CV waits here', 'Each one is written for one job and measured on ATS Hound.'], apply: ['No form is open', 'An approved job comes here, and its form fills itself in.'],
  you: ['Nothing needs you', 'A human check, a question or Submit appears here, and you get an alert.'], sent: ['Nothing sent yet today', 'You press Submit, then it stands here.'] };
const PARTS = ['Advert', 'Fit', 'CV', 'Check', 'Files'], PART = { read: 0, evaluate: 1, judge: 1, write: 2, build: 3, check: 3, letter: 4, push: 4, send: 4 }, DOES = ['Reads the advert', 'Judges the fit', 'Writes the CV', 'Checks it on ATS Hound', 'Makes the files'];
const LOOKS = { find: 'Looks for jobs', shortlist: 'Chooses adverts', 'open-check': 'Checks which are open', read: 'Reads adverts', evaluate: 'Judges adverts', judge: 'Judges adverts' };
const HANDS = { captcha: 'Human check', 'sign-in': 'Sign in', account: 'Make an account', code: 'Code from an email', unreadable: 'Fill in by hand', 'by-hand': 'Fill in by hand', look: 'Have a look', board: 'Apply by hand' };
const FORMS = { queue: 'apply', work: 'apply', paused: 'apply', answered: 'apply', ask: 'you', you: 'you', ready: 'you', stop: 'you', sent: 'sent' }, WAITS = ['ask', 'you', 'ready'];
const WHY = 300000, TOLD = 30000; // why a role has no CV is asked for every five minutes at most; whether the alert of a waiting form went out, every half minute
const SAVE = 700, REST = 600, LATEST = 3000, STILL = 500; // a goal is saved so long after its last press. For the other three see "Drawing"

const put = (node, name, value) => { if (node.getAttribute(name) !== String(value)) node.setAttribute(name, value); }, say = (node, text) => { if (node.textContent !== text) node.textContent = text; }, flag = (node, name, yes) => { if (node[name] !== yes) node[name] = yes; };
// The children of a box become these nodes, in this order. What stands right is not touched, so nothing flickers, and the keyboard stays where it was.
function arrange(box, nodes) {
  const at = document.activeElement, wanted = new Set(nodes);
  for (const one of [...box.children]) if (!wanted.has(one)) one.remove();
  nodes.forEach((one, index) => { if (box.children[index] !== one) box.insertBefore(one, box.children[index] || null); });
  if (at !== document.activeElement && at?.isConnected) at.focus({ preventScroll: true });
}

export function rooms(app) {
  const strip = el('ul', { class: 'strip' }), trouble = el('div', { role: 'alert', hidden: true }), own = el('div', { class: 'own' }), hall = el('div', { class: 'room-row' });
  const picks = new Map(Object.entries(ROOMS).map(([key, [, , text]]) => { const count = el('b', { class: 'num', text: '–' }); return [key, { count, node: el('button', { type: 'button', role: 'tab', 'data-tab': key, on: () => turnTo(key) }, count, el('span', { text })) }]; }));
  const pick = el('div', { class: 'room-tabs is-sticky' }, el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Rooms' }, [...picks.values()].map((one) => one.node))), node = el('div', { class: 'part rooms', 'data-part': 'rooms' }, strip, trouble, pick, hall);
  const parts = new Map(), cards = new Map(), tiles = new Map(), tones = new Map(), steppers = new Map(), goals = new Map(), moved = new Map(), reasons = {}, whyAt = new Map(); // goals, moved: what was pressed here, until the server has it too
  let data = null, whole = null, chosen = '', insight = '', room = 'you', going = null, again = false, wrong = '', stale = false, old = false, helped = false, pressed = 0, readAt = 0, heard = '', formsSeen = '', saves = 0, saving = Promise.resolve(), repaint = () => {};
  for (const [key, [number, text]] of Object.entries(ROOMS)) {
    const one = { count: el('span', { class: 'count' }), door: el('div', { class: 'door' }), list: el('ul'), end: el('div', { class: 'room-end', hidden: true }) };
    one.node = el('section', { class: 'room', 'data-room': key, 'aria-label': number + '. ' + text }, el('header', {}, el('i', { class: 'no', text: number }), el('h2', { class: 'grow', text }), one.count), one.door, one.list, one.end);
    parts.set(key, one); hall.append(one.node);
  }
  // On a phone one room at a time. Its row stays at the top while a list goes by, and the next room begins at its first card.
  function turnTo(key) {
    room = key; turnRooms();
    const over = pick.getBoundingClientRect().bottom - hall.getBoundingClientRect().top;
    if (over > 0) node.scrollTop -= over + 8;
  }
  const turnRooms = () => { for (const [key, one] of parts) { one.node.classList.toggle('here', key === room); put(picks.get(key).node, 'aria-selected', key === room); } };
  // A mouse has one wheel: over the goals it goes sideways.
  strip.addEventListener('wheel', (event) => {
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const at = strip.scrollLeft;
    strip.scrollLeft += event.deltaY * (event.deltaMode ? 30 : 1);
    if (strip.scrollLeft !== at) event.preventDefault();
  }, { passive: false });
  turnRooms();
  const shown = () => node.checkVisibility() && !document.hidden, who = (id) => data?.customers.find((one) => one.id === id), nameOf = (id) => who(id)?.name || app.customer(id)?.name || '', owner = () => Boolean(app.data?.me.owner);
  // Every customer has a colour, the same one as long as the page is open.
  const toneOf = (id) => { if (!tones.has(id)) tones.set(id, tones.size % 8); return tones.get(id); }, faceOf = (id) => el('span', { class: 'toned', 'data-tone': String(toneOf(id)) }, face(nameOf(id), 'little'));
  const restOf = (one) => (!one ? '' : !one.on ? 'switched off' : one.paused ? 'paused to ' + dayWords(one.paused) : ''), goalOf = (one) => goals.get(one.id) ?? one.goal, sum = (list, count) => list.reduce((all, one) => all + count(one), 0);

  // ---------- News ----------
  // The frame asks every few seconds whether something moved (staff-app.js, news) and calls open() or runs(), so there is no timer here. The mark of the last answer goes along: while nothing
  // happened the server says so in a few rows. stale: something was pressed, so everything is read. old: something moved while nobody looked at the rooms. helped: somebody went to add facts or to
  // paste an advert, so why a role has no CV is asked for again.
  async function read() {
    if (going) { again = true; return going; }
    going = (async () => {
      do {
        again = false;
        const id = chosen, all = stale || data?.customer !== id, why = !all && waits() && Date.now() - (whyAt.get(id) || 0) > WHY, done = [...moved].filter(([, one]) => one.done);
        const ask = [id && 'customer=' + encodeURIComponent(id), why ? 'words=1' : !all && data.mark && 'mark=' + data.mark].filter(Boolean).join('&');
        stale = old = false; readAt = Date.now();
        try {
          const news = await app.api('GET', 'app/rooms' + (ask && '?' + ask));
          wrong = '';
          if (again && stale) continue; // asked before the last press here: older than what the page shows, and read again right now
          if (news.words) { whyAt.set(id, Date.now()); for (const { id: role } of news.rooms.found.cards) if (id || reasons[role]?.kind !== 'full') delete reasons[role]; Object.assign(reasons, news.words); }
          if (news.same) further(news.now); else {
            const full = { ...news, customer: id };
            if (!id) whole = full; else if (whole) fold(full, id);
            data = id === chosen || !whole ? full : whole; // another one may be chosen by now
            for (const [key, one] of done) if (moved.get(key) === one) moved.delete(key);
          }
          if (chosen && !who(chosen)) { chosen = ''; again = true; } // the service of this customer ended
          if (!news.words && waits() && data.mark && Date.now() - (whyAt.get(id) || 0) > WHY) again = true;
        } catch (error) { wrong = error.message; stale ||= all && Boolean(data); }
        (all || wrong ? draw : soon)();
      } while (again && !wrong);
    })();
    try { await going; } finally { going = null; }
  }
  // The answer for everybody is kept while one customer is chosen, with the newest cards of that customer in it: so the next customer, or all of them, stands there at once and not after empty rooms.
  function fold(news, id) {
    const known = new Set(Object.values(whole.rooms).flatMap((one) => one.cards.map((card) => card.id)));
    for (const [key, one] of Object.entries(whole.rooms)) {
      const now = new Map(news.rooms[key].cards.map((card) => [card.id, card])), kept = one.cards.filter((card) => card.customer !== id || now.has(card.id)), here = new Set(kept.map((card) => card.id));
      const list = [...kept.map((card) => now.get(card.id) || card), ...[...now.values()].filter((card) => known.has(card.id) && !here.has(card.id))];
      one.count += list.length - one.cards.length; one.cards = list;
    }
    whole.customers = news.customers;
  }
  const waits = () => data?.rooms.found.cards.some((card) => card.kind === 'next' && !card.asked);
  // Only how far the computers are: onto the customers, and onto the card that each of them has in hand.
  function further(runs) {
    for (const { id, now } of data.customers) {
      const run = now && runs[id];
      if (!run || (run.note !== undefined && run.note !== now.note)) continue;
      const { step, done, total } = run, card = now.role && data.rooms.cv.cards.find((one) => one.id === now.role);
      Object.assign(now, { step, done, total }); if (card?.now) Object.assign(card.now, { step, done, total });
    }
  }
  const open = () => { if (!shown()) { old = true; return null; } return going && !data ? going : read(); };
  // What the computers do just now, by customer. Another role, another computer, a run that began or ended: read again. Further with the same: onto the page, and nothing is asked.
  function runs(map) {
    if (!data || !shown()) return;
    const word = (of) => JSON.stringify(data.customers.map((one) => { const run = of(one); return run ? [run.note, run.computer] : 0; })), news = word((one) => map.get(one.id)), other = news !== heard && news !== word((one) => one.now);
    heard = news;
    if (old || wrong || other || (Date.now() - readAt > TOLD && data.rooms.you.cards.some((card) => WAITS.includes(card.kind) && !card.told))) { open(); return; }
    further(Object.fromEntries(map)); soon();
  }
  // After a press here everything is read again, by the frame as well.
  async function fresh() {
    if (app.presses === pressed) app.changed();
    pressed = app.presses; stale = true;
    await read();
  }

  // ---------- Rules ----------
  async function rule(ids, change, said) {
    const { refused, passed } = await app.api('PUT', 'app/rooms', { customers: ids, ...change });
    if (refused.length) toast(nameOf(refused[0].id) + ': ' + refused[0].why, 'stop'); else if (said) toast(said + (passed ? ' ' + many(passed, 'CV goes', 'CVs go') + ' on now.' : ''));
    return refused;
  }
  // Everybody whose number is changed in one go is saved together, a moment after the last press.
  function goal(id, by) {
    const now = goalOf(who(id)), next = by > 0 ? data.goals.find((one) => one > now) : data.goals.findLast((one) => one < now);
    if (next === undefined) return;
    goals.set(id, next); draw(); clearTimeout(saves); saves = setTimeout(() => { saving = saving.then(save); }, SAVE);
  }
  async function save() {
    const wanted = [...goals], refused = [];
    try {
      for (const [number, some] of Map.groupBy(wanted, ([, number]) => number)) refused.push(...await rule(some.map(([id]) => id), { goal: number }));
      if (!refused.length) toast('Saved: ' + (wanted.length === 1 ? many(wanted[0][1], 'application') + ' a day for ' + firstName(nameOf(wanted[0][0])) : 'the goals of ' + wanted.length + ' customers') + '.');
    } catch (error) { toast(error.message, 'stop'); }
    await fresh();
    for (const [id, number] of wanted) if (goals.get(id) === number) goals.delete(id);
    draw();
  }
  // The number changes in place, so the button stays under the finger however fast it is pressed.
  function stepper(id) {
    const less = el('button', { type: 'button', on: () => goal(id, -1) }, '−'), number = el('b', { class: 'num', 'aria-live': 'polite' }), more = el('button', { type: 'button', on: () => goal(id, 1) }, icon('plus')), box = el('span', { class: 'stepper', role: 'group' }, less, number, more);
    const show = () => {
      const one = who(id), now = one && goalOf(one);
      if (!one) return;
      put(box, 'aria-label', 'Goal a day for ' + one.name); put(less, 'aria-label', 'One less a day for ' + one.name); put(more, 'aria-label', 'One more a day for ' + one.name);
      say(number, String(now)); flag(less, 'disabled', now <= data.goals[0]); flag(more, 'disabled', now >= data.goals.at(-1));
    };
    steppers.set(box, show); show();
    return box;
  }
  const DOORS = { found: ['jobs', 'add', 'suggest', 'Best jobs get a CV', 'The best jobs get a CV by themselves.', 'You choose which jobs get a CV.'], cv: ['pass', 'auto', 'person', '85+ goes to the form', 'From 85 on a CV goes to its form by itself, up to the goal of the day.', 'A person decides about every CV.'] };
  // Of one customer alone with their own lowest score.
  const ownScore = (text, some) => (some.length === 1 ? text.replace('85', some[0].floor) : text);
  function doorSwitch(key, some) {
    const [name, yes, no, title, on, off] = DOORS[key].map((text) => ownScore(text, some)), count = some.filter((one) => one[name] === yes).length, all = count === some.length;
    const it = toggle(title + (some.length === 1 ? ' for ' + some[0].name : ' for all customers'), all, async () => {
      if (some.length > 1 && !await sure(title + '?', (all ? off : on) + ' This is for all ' + some.length + ' customers.', all ? 'Switch off for all' : 'Switch on for all')) return;
      await rule(some.map((one) => one.id), { [name]: all ? no : yes }, all ? off : on); await fresh();
    });
    if (count && !all) it.setAttribute('aria-checked', 'mixed');
    return it;
  }
  // A switch shows its new place in the moment in which that is said: the one that was pressed is closed until everything is read again, and a press on it would be lost without a word.
  const shift = (id, change) => { for (const part of new Set([data, whole])) Object.assign(part?.customers.find((one) => one.id === id) || {}, change); draw(); };
  async function real(one, on) {
    await app.api('PUT', 'applydesk/window', { customer: one.id, on });
    shift(one.id, { real: on });
    toast(on ? 'Real forms are on for ' + firstName(one.name) + '. You press Submit.' : 'Real forms are off for ' + firstName(one.name) + '.');
    await fresh();
  }
  const realSwitch = (one) => toggle('Real forms for ' + one.name, one.real, (on) => real(one, on), { disabled: !owner() });
  async function ages(some, days) {
    const { changed } = await app.api('PUT', 'app/rooms', { customers: some.map((one) => one.id), days });
    for (const one of some) shift(one.id, { days });
    toast(!changed ? 'It stands like this already.' : 'Older jobs are left out from now on.'); await fresh();
  }
  const filter = () => jobFilter(app, data.customers, chosen, fresh), filterButton = (text = 'Filter') => button(text, 'link', filter, { 'aria-label': text === 'Filter' ? 'Job filter' : null });
  const lookWhere = (one) => button(one.places ? one.places.split(',')[0].trim() + (one.places.includes(',') || one.more ? ' +' : '') : 'Choose', 'link', () => changeLands(app, one), { 'aria-label': 'Where ' + one.name + ' looks for work', title: one.places || 'No place written down yet' });
  // Goals and rules of everybody, in one window.
  function rules() {
    const box = el('div', { class: 'rules' }), window = sheet('Goals and rules', el('p', { class: 'small', text: ['Submit is always yours. A CV under 85 never goes on.', ...data.customers.filter((one) => one.floor < data.floor).map((one) => one.name + ': under ' + one.floor + '.')].join(' ') }), box), cell = (label, ...kids) => el('span', { 'data-label': label }, kids);
    window.classList.add('tall-sheet');
    repaint = () => {
      if (!window.open) return;
      place(box, [data.customers.map(({ id, name, jobs, pass, real: on, days, places, more }) => [id, name, jobs, pass, on, days, places, more]), owner()], () => [
        el('div', { class: 'rule heads', 'aria-hidden': 'true' }, ['Customer', 'Goal a day', 'Jobs from', 'Where', DOORS.found[3], DOORS.cv[3], 'Real forms'].map((text) => el('span', { text }))),
        data.customers.length > 1 ? el('div', { class: 'rule everybody' }, el('b', { text: 'All ' + data.customers.length + ' customers' }), el('span'), cell('Jobs from', agePick({ name: 'all customers' }, new Set(data.customers.map((one) => one.days)).size === 1 ? data.customers[0].days : '', (days) => ages(data.customers, days))), el('span'), ['found', 'cv'].map((key) => cell(DOORS[key][3], doorSwitch(key, data.customers))), el('span')) : null,
        data.customers.map((one) => el('div', { class: 'rule', 'data-customer': one.id }, el('span', { class: 'whose' }, faceOf(one.id), el('b', { text: one.name })), cell('Goal a day', stepper(one.id)), cell('Jobs from', agePick(one, one.days, (days) => ages([one], days))), cell('Where', lookWhere(one)), cell(DOORS.found[3], doorSwitch('found', [one])), cell(ownScore(DOORS.cv[3], [one]), doorSwitch('cv', [one])), cell('Real forms', realSwitch(one)))),
      ]);
    };
    repaint();
  }

  // ---------- The goals at the top ----------
  const allOpen = el('button', { type: 'button', class: 'open', on: () => choose('') }), allBar = meter(0), allTile = el('li', { class: 'goal all is-sticky' }, allOpen, round('rules', 'Goals and rules', rules), allBar);
  // sent: what went out today. way: what is on its way, a lighter part of the same line.
  const fill = (line, sent, way, whole) => { for (const [name, value] of [['--part', sent], ['--way', sent + way]]) { const part = String(whole ? Math.min(1, value / whole) : 0); if (line.style.getPropertyValue(name) !== part) line.style.setProperty(name, part); } line.classList.toggle('good', whole > 0 && sent >= whole); };
  function tile(one) {
    if (!tiles.has(one.id)) { const head = el('button', { type: 'button', class: 'open', on: () => choose(chosen === one.id ? '' : one.id) }), line = meter(0); tiles.set(one.id, { head, line, step: stepper(one.id), node: el('li', { class: 'goal', 'data-customer': one.id }) }); }
    const it = tiles.get(one.id), mine = chosen === one.id, rest = restOf(one), way = one.line ? ', ' + one.line + ' on the way' : '', said = one.sent + ' of ' + goalOf(one) + ' sent', words = said + (mine ? way : ''), long = one.name + ': ' + (rest || said + ' today' + way);
    it.node.classList.toggle('rests', Boolean(rest)); it.node.classList.toggle('here', mine); put(it.head, 'aria-pressed', mine); put(it.head, 'aria-label', long); put(it.head, 'title', long);
    place(it.head, [one.name, Boolean(one.now), rest || words], () => [faceOf(one.id), el('span', { class: 'grow' }, el('b', { text: one.name }), el('span', { class: 'small num' }, one.now ? el('i', { class: 'pulse work' }) : null, rest ? rest[0].toUpperCase() + rest.slice(1) : words))]);
    fill(it.line, one.sent, one.line, goalOf(one));
    if (mine) drawOwn(one);
    arrange(it.node, [it.head, it.step, ...(mine ? [own] : []), it.line]);
    return it.node;
  }
  function drawStrip() {
    const list = data.customers, sent = sum(list, (one) => one.sent), whole = sum(list.filter((one) => !restOf(one)), goalOf);
    put(allOpen, 'aria-pressed', !chosen);
    place(allOpen, [sent, whole], () => el('span', { class: 'grow' }, el('b', { text: 'All customers' }), el('span', { class: 'small num', text: sent + ' of ' + whole + ' sent today' })));
    fill(allBar, sent, sum(list, (one) => one.line), whole);
    arrange(strip, [allTile, ...list.map(tile)]);
    for (const id of tiles.keys()) if (!who(id)) tiles.delete(id);
  }
  function choose(id) { chosen = id; if (data?.customer && data.customer !== id && whole) { data = whole; stale = true; } for (const { list } of parts.values()) list.scrollTop = 0; insight = id; draw(); read(); }
  // The one customer that is chosen: is the computer at work for them, and may it fill in real forms? It stands in their tile, which grows for it.
  function drawOwn(one) {
    place(own, [one.id, one.name, one.on, one.paused, one.real, one.facts, owner()], () => [one.facts !== 'confirmed' ? button(one.facts === 'check' ? 'Confirm the facts' : 'Facts are missing', 'main', () => toFacts(one.id)) : null,
      el('label', { class: 'say' }, 'Works for them', toggle('Work for ' + one.name, !restOf(one), async (on) => { await app.turnOn(one, on, false, () => shift(one.id, { on, ...(on ? { paused: null } : {}) })); await fresh(); })),
      el('label', { class: 'say', title: owner() ? null : 'An owner of GradHarbour switches this' }, 'Real forms', realSwitch(one)),
      button('Open', 'soft', () => app.go(one.id), { 'aria-label': 'Open the page of ' + one.name })]);
  }

  // ---------- What stands in a room ----------
  // The forms on the computers are newer than what the server knows, and a press here counts at once. Two forms of one role: the one that the server names, else the one at work.
  function where(card, key, live) {
    const forms = live.get(card.id) || [], form = forms.find((one) => one.id === card.form?.form) || forms.find((one) => one.state === 'work') || forms[0], kind = form?.state === 'ask' && card.form?.state === 'answered' ? 'answered' : form?.state;
    if (FORMS[kind]) return { ...card, room: FORMS[kind], kind, note: form.note ?? null, reason: form.reason ?? null, live: form };
    return { ...card, room: key, ...moved.get(card.id) };
  }
  function all() {
    const forms = app.forms.list(), live = Map.groupBy(forms.filter((one) => !one.practice), (one) => one.match), list = Object.entries(data.rooms).flatMap(([key, one]) => one.cards.map((card) => where(card, key, live)));
    if (!chosen) for (const form of forms) if (form.practice && FORMS[form.state] && form.state !== 'sent') list.push({ id: 'practice:' + form.id, customer: '', person: form.person, company: form.company, role: form.role, room: FORMS[form.state], kind: form.state, note: form.note, reason: form.reason, live: form, practice: true });
    const shown_ = list.filter((card) => card.room !== 'gone' && (!chosen || card.customer === chosen));
    if (!orders.size) return shown_;
    return [...Map.groupBy(shown_, (card) => card.room).values()].flatMap((some) => { const [set, rest] = [[], []]; for (const card of some) (mayMove(card) && ownOf(card) ? set : rest).push(card); const busy = rest.filter((card) => !mayMove(card)); return [...busy, ...set.sort((a, b) => ownOf(a) - ownOf(b)), ...rest.filter(mayMove)]; });
  }
  // ---------- An order of your own ----------
  // A card is dragged by any part of it that is no button, with a finger by its handle, and with the arrow keys on the handle. What stands above the place where it was let go keeps that place too, so an order
  // is always a whole one from the top; everything below goes on by the best. The server keeps it (roomsOrder in server/app-rooms.mjs), and the computers work by it.
  const orders = new Map(), NEXT = { found: 'CVs are written in this order.', cv: 'They go to their forms in this order.', apply: 'The forms open in this order.', you: 'This is your order.' }; // orders: what was put in an order here, until the server has it
  let lining = Promise.resolve(), turns = 0, drag = null;
  const ownOf = (card) => (orders.has(card.id) ? orders.get(card.id) : card.own), mayMove = (card) => card.room !== 'sent' && !card.practice && card.kind !== 'now' && !(card.room === 'apply' && (card.live || card.form));
  const inLine = (key) => [...parts.get(key).list.children].map((one) => cards.get(one.dataset.job)).filter((it) => it?.card && mayMove(it.card));
  function keep(ask, said) {
    const mine = turns += 1;
    draw(); toast(said);
    lining = lining.then(async () => {
      try { await app.api('PUT', 'app/rooms', ask); } catch (error) { toast(error.message, 'stop'); orders.clear(); }
      if (mine === turns) await fresh();
      if (mine === turns && orders.size) { orders.clear(); draw(); }
    });
  }
  function arrange_(key, id, to) {
    const before = inLine(key).map((it) => it.card), from = before.findIndex((card) => card.id === id), list = before.filter((card) => card.id !== id);
    list.splice(to, 0, before[from]);
    if (from < 0 || list.every((card, n) => card === before[n])) return;
    const line = list.slice(0, Math.max(to, list.findLastIndex((card) => ownOf(card))) + 1);
    line.forEach((card, n) => orders.set(card.id, n + 1));
    keep({ order: line.map((card) => card.id) }, NEXT[key]);
  }
  const usual = (key) => { const some = inLine(key).map((it) => it.card); for (const card of some) orders.set(card.id, null); keep({ best: some.map((card) => card.id) }, key === 'you' ? 'Who waits longest stands first again.' : 'The best stands first again.'); };
  const grip = (card) => el('button', { type: 'button', class: 'grip', 'aria-label': 'Move ' + card.company + ', ' + card.role, title: 'Drag it to its place. Or press the arrow keys.', onkeydown: (event) => {
    const it = cards.get(card.id), list = inLine(it.room), at = list.indexOf(it), to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: list.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault(); if (to >= 0 && to < list.length) arrange_(it.room, card.id, to);
  } });
  hall.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.grip'), it = cards.get(event.target.closest('.slot[data-job]')?.dataset.job);
    if (drag || event.button || !it?.card || !mayMove(it.card) || (!handle && (event.pointerType !== 'mouse' || event.target.closest('.acts, .screen')))) return;
    drag = { it, pointer: event.pointerId, x: event.clientX, y: event.clientY, at: event.clientY };
  });
  addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const [x, y] = [event.clientX - drag.x, event.clientY - drag.y];
    if (!drag.ghost) { if (Math.hypot(x, y) < 6) return; lift(); }
    event.preventDefault(); drag.at = event.clientY; drag.ghost.style.transform = `translate(${x}px, ${y}px) rotate(1deg)`; aim();
  }, { passive: false });
  function lift() {
    const { node: card } = drag.it, at = card.getBoundingClientRect(), list = parts.get(drag.it.room).list;
    drag.ghost = card.cloneNode(true); drag.ghost.classList.add('flies'); drag.ghost.setAttribute('aria-hidden', 'true'); drag.ghost.inert = true;
    for (const key of ['left', 'top', 'width', 'height']) drag.ghost.style.setProperty(key, at[key] + 'px');
    drag.mark = el('li', { class: 'drop', 'aria-hidden': 'true' }); drag.scroll = list.scrollHeight > list.clientHeight + 1 && getComputedStyle(list).overflowY === 'auto' ? list : node;
    document.body.append(drag.ghost); card.classList.add('lifted'); document.documentElement.classList.add('dragging'); getSelection()?.removeAllRanges();
    const roll = () => { // near an end the list goes on
      if (!drag?.ghost) return;
      const box = drag.scroll.getBoundingClientRect(), by = drag.at < box.top + 48 ? -9 : drag.at > box.bottom - 48 ? 9 : 0;
      if (by) { drag.scroll.scrollTop += by; aim(); }
      requestAnimationFrame(roll);
    };
    requestAnimationFrame(roll);
  }
  // Where it would stand if it was let go now: a line between two cards.
  function aim() {
    const others = inLine(drag.it.room).filter((it) => it !== drag.it), to = others.findIndex(({ node: one }) => { const box = one.getBoundingClientRect(); return drag.at < box.top + box.height / 2; });
    drag.to = to < 0 ? others.length : to;
    if (others.length) { if (to < 0) { if (others.at(-1).node.nextSibling !== drag.mark) others.at(-1).node.after(drag.mark); } else if (others[to].node.previousSibling !== drag.mark) others[to].node.before(drag.mark); }
  }
  function letGo(yes) {
    const { it, ghost, mark, to } = drag;
    drag = null;
    if (!ghost) return;
    ghost.remove(); mark.remove(); it.node.classList.remove('lifted'); document.documentElement.classList.remove('dragging');
    const no = (event) => { event.preventDefault(); event.stopPropagation(); }; addEventListener('click', no, { capture: true, once: true }); setTimeout(() => removeEventListener('click', no, true), 60); // the press that ends here opens nothing
    held = false;
    if (yes && to !== undefined) arrange_(it.room, it.card.id, to);
    if (late) draw();
  }
  addEventListener('pointerup', (event) => { if (drag && event.pointerId === drag.pointer) letGo(true); });
  addEventListener('pointercancel', (event) => { if (drag && event.pointerId === drag.pointer) letGo(false); });
  addEventListener('keydown', (event) => { if (drag?.ghost && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); letGo(false); } }, true);
  addEventListener('blur', (event) => { if (event.target === window && drag) letGo(false); });
  // A card goes on at once. If that did not work it is back where it was, and the message says why.
  async function press(card, change, work) {
    const mine = { at: new Date().toISOString(), ...change, done: false };
    moved.set(card.id, mine); draw();
    try { await work(); } catch (error) { if (moved.get(card.id) === mine) moved.delete(card.id); draw(); throw error; }
    mine.done = true; delete reasons[card.id];
    await fresh();
  }
  const path = (card, rest = '') => 'apply-queue/' + encodeURIComponent(card.id) + rest, asTurn = (card, kind) => ({ ...card, kind, score: card.score ?? '–', form: card.live || card.form });
  const jobs = (card, action, change, said) => press(card, change, async () => {
    const { added, left } = await app.api('POST', 'job-fits', { customer: card.customer, action, jobs: [card.job] });
    if (left?.length && !added?.length) throw new Error(left[0].why);
    toast(said);
  });
  // "12 of 12 keywords · Goes by itself"
  const aside = (card, why) => {
    const of = card.matched && card.matched + ' of ' + (card.matched + (card.lacks || 0));
    return of || why ? el('span', { class: 'small aside', title: of ? 'Its CV has ' + of + ' words that the advert looks for' : null }, of ? [el('b', { class: 'num', text: of }), ' keywords'] : null, of && why ? ' · ' : null, why) : null;
  };
  const steps = ({ now }) => { const at = PART[now.step] ?? 0; return el('div', { class: 'making' }, el('div', { class: 'ticks', 'aria-hidden': 'true' }, PARTS.map((text, index) => el('span', { 'data-state': index < at ? 'done' : index === at ? 'now' : 'next', text }))), el('span', { class: 'small work' }, el('i', { class: 'pulse work' }), DOES[at])); };
  const row = (text, ...buttons) => el('div', { class: 'acts' }, text ? el('span', { class: 'small', text }) : null, buttons);
  const hand = (title, card = {}) => el('div', { class: 'needs' }, el('b', { text: title }), card.note && card.note !== title ? el('span', { class: 'small', text: card.note }) : null, card.told ? el('span', { class: 'small' }, icon('bell'), 'Alert sent ' + timeWords(card.told)) : null);

  // The buttons that more than one kind of card has.
  const reading = (card, look = 'soft') => button('Read', look, () => app.turn.read(asTurn(card, 'decide'))), toFacts = (id) => { helped = true; app.go(id, 'cv'); }, facts = (card, text = 'Add facts') => button(text, 'soft', () => toFacts(card.customer));
  const see = (card, look = 'main') => button(app.here === 'computer' ? 'Open the form' : 'See it live', look, () => app.forms.show(card.live || card.form, card), { sign: 'live' });
  const answer = (card, look) => button('Answer', look, () => app.turn.answer(asTurn(card, 'ask')));
  // At once, without asking the server first: a phone opens no window that comes after a wait.
  const pageOf = ({ url }) => (/^https?:\/\//i.test(url || '') ? url : ''), page = (card, look = 'main') => button(look === 'link' ? 'Job page' : 'Open the job', look, () => { if (!pageOf(card)) throw new Error('This job has no address of its page.'); return app.open(pageOf(card), card.customer); }, { 'aria-label': 'Open the job page', ...(look === 'link' ? {} : { sign: 'open' }) });
  const paste = (card, look) => button('Paste the advert', look, () => { helped = true; app.turn.paste(asTurn(card, 'person')); }), closed = (card) => button('Closed', 'link', () => press(card, { room: 'gone' }, () => app.turn.gone(asTurn(card, 'person'))), { 'aria-label': 'This job is closed' });
  const approve = (card, look) => button('Approve', look, () => press(card, card.hand ? { room: 'you', kind: 'hand' } : { room: 'apply', kind: who(card.customer)?.real ? 'turn' : 'off' }, () => app.turn.approve(asTurn(card, 'decide'))), { sign: 'check' });
  // A new CV for one role, by the next computer that is free. It takes an approval back: the new CV waits at the door again.
  const write = (card, text, look = 'soft') => button(text, look, () => press(card, { asked: true, at: card.at }, async () => {
    const { refused } = await app.api('POST', 'engine/orders', { kind: 'cv', customers: [card.customer], matchId: card.id, ...(card.approved ? { takeBack: true } : {}) });
    if (refused?.length) throw new Error(refused[0].why);
    app.wake(); toast(app.soon('Ordered. The computer writes it next.'));
  }));
  // A form that a person had to stop begins anew. Only where a form begins by itself: an employer's own page, a CV that scores enough, real forms on.
  const refill = (card) => { const one = who(card.customer); return one?.real && !restOf(one) && !card.hand && card.score >= one.floor ? button('Fill in again', 'main', () => press(card, { room: 'apply', kind: 'turn' }, async () => { await app.api('PUT', 'app/rooms', { again: card.id }); app.wake(); toast('In line again. Its form opens by itself.'); })) : null; };
  // A person applied on the page of the employer. An owner writes it down at once; anybody else has to have the role in hand first (applydeskTake).
  const sentIt = (card) => button('I sent it', 'link', async () => {
    if (!await sure('Did you send it to ' + card.company + '?', 'It is written down as sent today for ' + nameOf(card.customer) + '.', 'Yes, it is sent')) return;
    await press(card, { room: 'sent', kind: 'sent' }, async () => {
      if (!owner()) { await app.api('POST', path(card, '/open'), {}); await app.api('POST', path(card, '/take'), {}); }
      await app.api('POST', path(card, '/move'), { to: 'applied', screenSeen: true }); toast('Written down: sent to ' + card.company + '.');
    });
  });
  const byHand = (card) => { const anew = refill(card); return row('', anew, page(card, anew ? 'link' : 'main'), sentIt(card), closed(card)); };

  // Why a role has no CV yet, and what helps.
  function withoutCv(card) {
    const one = who(card.customer), rest = restOf(one), { kind, text } = reasons[card.id] || {}, reach = /(?:it can reach|the CV has) (\d+)/.exec(text)?.[1];
    if (card.asked) return row('Asked for: it comes next');
    if (rest) return row('Waits: ' + rest);
    if (one?.facts === 'check') return row('Waits for confirmed facts', facts(card, 'Read them'));
    if (one?.facts === 'none') return row('Waits for the facts', facts(card, 'Add them'));
    if (kind === 'form' || kind === 'login') return row('No program can read its page', paste(card, 'soft'), page(card, 'link'));
    if (kind === 'cv') return row(/did not take/.test(text) ? text : 'No version passed our checks', write(card, 'Write it again')); // run.py, not_taken
    if (kind === 'fact') return row(reach ? 'The facts reach ' + reach + ' of ' + lowestSaid(text) : 'The facts are too thin for it', facts(card));
    return text ? row((kind === 'full' ? 'Waits: ' : '') + text) : row('Its CV comes next', write(card, 'Write it now', 'link'));
  }
  // What a card says and what can be pressed on it, by kind (roomOf, server/app-rooms.mjs). One without a word here says everything with its first two lines.
  const SAYS = {
    suggested: (card) => { const rest = restOf(who(card.customer)); return [card.asked ? row('On the list: its CV comes next') : row(rest && 'Waits: ' + rest, rest ? null : button('Write a CV', 'soft', () => jobs(card, 'add', { asked: true, at: card.at }, 'On the list. Its CV comes next.')), null)]; },
    next: (card) => [withoutCv(card)],
    now: (card) => [steps(card)],
    good: (card) => {
      const one = who(card.customer), rest = restOf(one), auto = one?.pass === 'auto', full = one && one.sent + one.line >= goalOf(one);
      const why = card.asked ? 'A new CV comes next' : rest ? 'Waits: ' + rest : card.waits === 'held' ? 'A teammate has it in hand' : card.waits === 'twice' ? card.note : card.waits === 'format' ? 'Not in format 1: read it and choose' : card.waits === 'facts' ? (one?.facts === 'confirmed' ? 'Older than the facts: read it first' : 'Nobody confirmed the facts yet') : card.waits ? 'Needs your decision' : !auto ? '' : full ? 'The goal is covered' : 'Goes by itself';
      return [aside(card, why), row('', rest ? null : approve(card, auto && !card.waits ? 'soft' : 'main'), reading(card))];
    },
    low: (card) => [el('span', { class: 'small warn', text: card.wrong || 'Under ' + (who(card.customer)?.floor ?? data.floor) + ': it does not go out' }), card.missing && !card.wrong ? el('span', { class: 'small', text: 'Not in the facts: ' + card.missing.slice(0, 3).join(', ') }) : null, card.asked ? row('A new CV comes next', reading(card, 'link')) : card.wrong ? row('', write(card, 'Write again'), facts(card, 'The facts'), reading(card, 'link')) : row('', facts(card), write(card, 'Write again', 'link'), reading(card, 'link'))],
    read: (card) => [card.asked ? row('A new CV comes next', reading(card, 'link')) : row('Not measured on ATS Hound', write(card, 'Write it again'), reading(card, 'link'))],
    cv: (card) => [card.asked ? row('Asked for: it comes next') : row('Approved, but without a CV', write(card, 'Write it again'))],
    turn: () => { const on = app.data?.computers.filter((one) => one.on) || []; return [row(!on.length && app.here !== 'computer' ? 'Starts when a computer is on' : on.length && on.every((one) => one.works === 'paused') ? 'The computer is paused' : 'Next in line')]; },
    off: (card) => [row('Real forms are off', owner() ? button('Switch on', 'soft', async () => { const one = who(card.customer); if (await sure('Real forms for ' + one.name + '?', 'The form of every approved job is filled in with their details and CV. You read it and press Submit yourself.', 'Switch on')) await real(one, true); }) : null)],
    queue: () => [row('Next in line')],
    work: (card) => [el('span', { class: 'small work' }, el('i', { class: 'pulse work' }), card.note || 'Fills in the form'), row('', see(card, 'soft'))],
    paused: (card) => [row(card.note || 'Stopped', see(card, 'soft'))],
    ask: (card) => [hand('A question', card), app.here === 'computer' ? row('', see(card), answer(card, 'soft')) : row('', answer(card, 'main'), see(card, 'soft'))], // on another device it is answered there
    answered: (card) => [row('Answered: the form goes on by itself', see(card, 'link'))],
    you: (card) => [hand(HANDS[card.reason] || 'Your hand', card), row('', see(card))],
    ready: (card) => [hand(card.reason === 'captcha' ? 'Human check, then Submit' : 'Read it, press Submit', card), row('', see(card))],
    stop: (card) => [hand('Have a look', card), row('', see(card))],
    person: (card) => {
      if (card.cv || card.reason !== 'unreadable') return [hand(HANDS[card.reason] || 'A person is needed', card), byHand(card)];
      // The window of a computer opens such a page in the customer's browser and reads it there (window-link.mjs). What it found instead of an advert stands in the note.
      const tried = /^In the browser: (.+)$/s.exec(card.note || '')?.[1], comes = !tried && !card.hand && who(card.customer)?.real;
      return [comes ? hand('Reads the page next', { note: app.data?.computers.some((one) => one.on && one.works !== 'paused') ? 'The computer opens it in its own browser.' : 'When a computer is on, it opens it in its own browser.' }) : hand('Advert to paste', { note: tried || 'No program can read its page.' }), row('', paste(card, comes ? 'soft' : 'main'), page(card, 'link'), closed(card))];
    },
    stopped: (card) => (card.score === null ? [hand('Its CV has no score', { note: 'Only a CV measured on ATS Hound goes to a form.' }), card.asked ? row('A new CV comes next') : row('', write(card, 'Write it again', 'main'), page(card, 'link'), closed(card))] : [hand('Its form was stopped', card), byHand(card)]),
    over: (card) => [hand('Is the job still open?', { note: 'Its advert was seen closed.' }), row('', page(card), button('Still open', 'link', () => press(card, { room: 'cv', kind: 'good' }, async () => { await app.api('POST', path(card, '/open'), {}); toast('Good. It counts as open for a day.'); })), closed(card))],
    hand: (card) => [hand('Apply by hand', { note: 'On this job site a person applies.' }), row('', page(card), sentIt(card), closed(card))],
    customer: (card) => [hand('Waits for the customer', card)],
  };
  // Skip, on every card that no computer has in hand. The card goes at once, and the server hears of it when "Undo" is gone: after a moment, with the next Skip, or when the page is left.
  const UNDO = 6000, maySkip = (card) => mayMove(card) && !card.live && !card.form;
  let skipping = null;
  function skip(card) {
    skipping?.();
    const mine = { at: new Date().toISOString(), room: 'gone', done: false }, back = () => { if (moved.get(card.id) === mine) moved.delete(card.id); draw(); };
    const send = async () => {
      clearTimeout(ends); if (skipping === send) skipping = null;
      try {
        if (card.job) { const { left } = await app.api('POST', 'job-fits', { customer: card.customer, action: 'skip', jobs: [card.job] }); if (left?.length) throw new Error(left[0].why); } else await app.api('POST', path(card, '/skip'), {});
        mine.done = true; await fresh();
      } catch (error) { back(); toast(error.message, 'stop'); }
    }, ends = setTimeout(send, UNDO);
    skipping = send; moved.set(card.id, mine); draw();
    toast('Skipped: ' + card.company + '.', '', { text: 'Undo', ms: UNDO, work: () => { if (skipping !== send) return; clearTimeout(ends); skipping = null; back(); } });
  }
  addEventListener('pagehide', () => skipping?.());
  function withSkip(card, says) {
    if (!maySkip(card)) return says;
    const it = button('Skip', 'link', () => skip(card), { 'aria-label': 'Skip ' + card.company + ', ' + card.role }), acts = says.findLast((one) => one?.classList?.contains('acts'));
    if (!acts) return [...says, row('', it)];
    acts.append(it);
    return says;
  }
  // The CV that goes with the form, and its letter: on every card from "Applying" to "Sent".
  function withCv(card, says) {
    if (!card.cv || !['apply', 'you', 'sent'].includes(card.room)) return says;
    const it = button('Read the CV', 'link', () => app.turn.read(asTurn(card, 'decide')), { 'aria-label': 'Read the CV for ' + card.company + ', ' + card.role }), acts = says.findLast((one) => one?.classList?.contains('acts'));
    if (!acts) return [...says, row('', it)];
    acts.append(it);
    return says;
  }
  const age = (iso) => ago(iso).replace(' ago', '');
  // The first two lines of every card: whose it is and since when, the job and its number. The name of a job opens what happened with it; that of a suggested one opens its advert.
  function body(card, it) {
    const name = card.person || nameOf(card.customer), number = card.room === 'found' ? null : card.score, advert = card.job ? pageOf(card) : '', picture = app.forms.picture && card.live && ['work', ...WAITS].includes(card.kind);
    it.time = card.at && card.room !== 'sent' ? el('time', { class: 'small', datetime: card.at, text: age(card.at) }) : null;
    if (picture && it.form !== card.live.id) { it.form = card.live.id; it.screen = el('button', { type: 'button', class: 'screen', 'aria-label': 'Open the form of ' + card.company, on: () => app.forms.show(it.card.live, it.card) }, icon('live')); }
    return [el('div', { class: 'whose' }, card.customer ? faceOf(card.customer) : face(name || '?', 'little'), el('span', { class: 'grow', text: card.practice ? 'Practice · ' + name : name }), card.room === 'sent' ? el('span', { class: 'small good' }, icon('check'), timeWords(card.at)) : it.time, mayMove(card) ? grip(card) : null),
      el('div', { class: 'what' }, el('button', { type: 'button', class: 'job-name grow', disabled: card.practice || (Boolean(card.job) && !advert), 'aria-label': card.company + ', ' + card.role + (card.job ? ': open the advert' : ': what happened so far'), on: () => (card.job ? app.open(advert, card.customer) : story(card)) }, el('b', { text: card.company }), el('span', { class: 'small', text: card.role })),
        number ? score(number, 'little', who(card.customer)?.floor) : card.fit ? chip('Fit ' + card.fit) : null), picture ? it.screen : null, ...withSkip(card, withCv(card, (SAYS[card.kind] || (() => []))(card)))];
  }

  // ---------- What happened with a job so far ----------
  const DID = { 'applydesk@system': 'The rule', Software: 'The computer' };
  async function story(card) {
    const undecided = ['next', 'good', 'low', 'read'].includes(card.kind), box = el('div', { class: 'story' }, note('Loading…')), window = sheet(card.company, el('p', { class: 'small', text: [card.role, card.place].filter(Boolean).join(', ') + ' · for ' + nameOf(card.customer) }), box,
      row('', card.cv ? button('Read the CV and the advert', 'main', () => { window.close(); app.turn.read(asTurn(card, 'decide')); }) : null, page(card, 'soft'), undecided ? button('Not this one', 'link', () => { window.close(); app.turn.decline(asTurn(card, 'decide')); }) : null));
    try {
      const said = await app.api('GET', 'roles/' + encodeURIComponent(card.id)), why = [].concat(said.why || []).map((one) => (typeof one === 'string' ? one : one?.text)).filter(Boolean);
      box.replaceChildren(...why.length ? [el('p', { class: 'small', text: why.slice(0, 3).join(' ') })] : [], el('ol', {}, said.entries.map((one) => el('li', {}, el('time', { class: 'small num', text: one.timed ? timeWords(one.at) : '' }), el('div', {}, el('b', { text: one.title }), one.text ? el('span', { class: 'small', text: one.text }) : null, el('span', { class: 'small', text: [ago(one.at), DID[one.who] || one.who].filter(Boolean).join(' · ') }))))));
    } catch (error) { box.replaceChildren(note(error.message, 'stop')); }
  }

  // ---------- Drawing ----------
  // Nothing goes away from under a finger. While one is down nothing is drawn. News waits until the pointer over the rooms rests (REST), at most a moment (LATEST); what was pressed here is
  // drawn at once. And when another button came under a pointer that did not move, a press in the next moment (STILL) was meant for the one before, like a double click on Approve: it does not count.
  let held = false, downs = 0, late = false, used = 0, since = 0, timer = 0, spot = null, shifted = -STILL;
  const release = () => { const mine = downs; setTimeout(() => { if (mine !== downs || !held) return; held = false; if (late) draw(); }, 80); };
  addEventListener('pointerdown', (event) => { held = true; downs += 1; spot = [event.clientX, event.clientY]; }, true);
  addEventListener('pointermove', (event) => {
    if (held && !event.buttons) release();
    if (spot && Math.hypot(event.clientX - spot[0], event.clientY - spot[1]) < 4) return;
    spot = [event.clientX, event.clientY]; shifted = -STILL;
  }, { capture: true, passive: true });
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, release, true);
  addEventListener('blur', (event) => { if (event.target === window) release(); });
  for (const move of ['pointermove', 'wheel', 'scroll']) node.addEventListener(move, () => { used = Date.now(); }, { capture: true, passive: true });
  node.addEventListener('click', (event) => { if (event.detail && performance.now() - shifted < STILL) uncounted(event); }, true);
  const under = () => { const it = spot && document.elementFromPoint(...spot), box = it?.closest('.slot, .goal'); return box && node.contains(box) ? [box.dataset.job, box.dataset.customer, box.matches('.slot') && it.closest('button')?.textContent].join('|') : ''; };
  function soon() {
    since ||= Date.now(); clearTimeout(timer);
    if (Date.now() - used >= REST || Date.now() - since >= LATEST) draw(); else timer = setTimeout(soon, 100);
  }
  const rects = () => new Map([...cards].filter(([, one]) => one.node.isConnected && one.node.checkVisibility()).map(([id, one]) => [id, { room: one.room, at: one.node.getBoundingClientRect() }]));
  // A card that went on flies from where it stood to its new place, in front of everything.
  function fly(before) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !shown()) return;
    let n = 0;
    for (const [id, one] of cards) {
      const from = before.get(id);
      if (!from || from.room === one.room || !one.node.isConnected || !one.node.checkVisibility() || n >= 6) continue;
      const to = one.node.getBoundingClientRect(), ghost = one.node.cloneNode(true);
      n += 1;
      for (const [key, value] of Object.entries({ left: to.left, top: to.top, width: to.width, height: to.height })) ghost.style.setProperty(key, value + 'px');
      ghost.classList.add('flies'); ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true; document.body.append(ghost); one.node.classList.add('lands');
      const go = ghost.animate([{ transform: `translate(${from.at.left - to.left}px, ${from.at.top - to.top}px)` }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.3, 1.1, .4, 1)' });
      go.finished.catch(() => {}).finally(() => { ghost.remove(); one.node.classList.remove('lands'); });
    }
  }
  // How many stand in a room: what the server counted, and what went in or out here since. Of a customer who was chosen just now only the cards on the page are known.
  const countOf = (key, list) => (data.customer === chosen ? Math.max(list.length, data.rooms[key].count + list.length - data.rooms[key].cards.length) : list.length);
  const slot = (id, make) => { if (!cards.has(id)) cards.set(id, { node: make() }); const it = cards.get(id); it.seen = true; return it; };
  function drawDoor(key, door, some) {
    if (DOORS[key]) { const [name, yes, , title] = DOORS[key].map((text) => ownScore(text, some)), on = some.filter((one) => one[name] === yes).length; place(door, some.map((one) => [one.id, one.name, one[name], one.floor]), () => (some.length ? [el('span', { class: 'grow', text: title + (on && on < some.length ? ': ' + on + ' of ' + some.length : '') }), filterButton(), doorSwitch(key, some)] : [])); }
    else if (key === 'apply') { const on = some.filter((one) => one.real).length; place(door, [on, some.length, owner()], () => [el('span', { class: 'grow', text: !on ? 'Real forms are off' : on === some.length ? 'Forms fill themselves in' : 'Real forms: ' + on + ' of ' + some.length }), on < some.length && owner() ? button('Rules', 'link', rules) : null]); }
    else if (key === 'you') place(door, 'alerts', () => [el('span', { class: 'grow', text: 'You get an alert' }), button('Alerts', 'link', () => app.operations('alerts'))]);
    else { const whole = sum(some.filter((one) => !restOf(one)), goalOf), sent = sum(some, (one) => one.sent); place(door, [sent, whole], () => [el('span', { class: 'grow num', text: sent + ' of ' + whole + ' today' }), meter(whole ? sent / whole : 0, '', whole && sent >= whole ? 'good' : '')]); }
  }
  // Jobs, CVs and forms come from a computer of the team. When none is on, the first empty room of these says so, on the website with the way to one (staff-app-install.js).
  const alone = (by) => (app.install && app.data && !app.data.computers.some((one) => one.on) ? ['found', 'cv', 'apply'].find((key) => !by.get(key)?.length) : '');
  function drawRoom(key, list, offers) {
    const { count: number, door, list: box, end } = parts.get(key), some = chosen ? [who(chosen)].filter(Boolean) : data.customers, count = countOf(key, list), many_ = app.data?.computers.filter((one) => one.on).length > 1;
    say(number, String(count)); number.classList.toggle('warn', key === 'you' && count > 0);
    const tab = picks.get(key); say(tab.count, String(count)); tab.node.classList.toggle('warn', key === 'you' && count > 0);
    drawDoor(key, door, some);
    const nodes = key !== 'found' ? [] : some.filter((one) => one.now && !one.now.role).map((one) => {
      const it = slot('run:' + one.id, () => el('li', { class: 'slot run', 'data-customer': one.id })), { step, done, total, computer } = one.now;
      it.room = key; place(it.node, [one.name, step, done, total, many_ && computer], () => [faceOf(one.id), el('span', { class: 'grow' }, el('b', { text: one.name }), el('span', { class: 'small work' }, el('i', { class: 'pulse work' }), (LOOKS[step] || 'At work') + (total ? ', ' + done + ' of ' + total : '')), many_ ? el('span', { class: 'small', text: computer }) : null)]);
      return it.node;
    });
    for (const card of list) {
      const it = slot(card.id, () => el('li', { class: 'slot', 'data-job': card.id, 'data-customer': card.customer })), one = who(card.customer), { live, at, now, done, own: place_, ...rest } = card;
      it.card = card; it.room = key; put(it.node, 'data-kind', card.kind); it.node.classList.toggle('placed', mayMove(card) && Boolean(ownOf(card)));
      place(it.node, [rest, live?.id, now?.step, key === 'sent' ? at : Boolean(at), one && [one.name, restOf(one), one.pass, one.real, one.facts, one.sent + one.line >= goalOf(one)], reasons[card.id], owner(), app.data?.computers.map((each) => each.on && each.works)], () => body(card, it));
      if (it.time && at) { put(it.time, 'datetime', at); say(it.time, age(at)); }
      nodes.push(it.node);
    }
    if (!nodes.length && offers) { const some_ = app.data.computers.length > 0; nodes.push(slot('offer:' + some_, () => el('li', { class: 'none' }, empty(some_ ? 'No computer is on' : 'No computer yet', 'A computer of the team looks for jobs, writes the CVs and fills in the forms. ' + (some_ ? 'Open ApplyJet there, or add one.' : 'Any PC can do it.'), button('Add a computer', 'soft', app.install)))).node); }
    if (!nodes.length) nodes.push(slot('none:' + key, () => el('li', { class: 'none' }, empty(...EMPTY[key]))).node);
    arrange(box, nodes);
    const more = count - list.length, left = key === 'found' ? some.reduce((sum, one) => sum + one.old, 0) : 0;
    const mine = list.some((card) => mayMove(card) && ownOf(card));
    flag(end, 'hidden', more <= 0 && !left && !mine);
    if (more > 0 || left || mine) place(end, [more, chosen, left, mine], () => [mine ? button(key === 'you' ? 'Longest wait first' : 'Best first', 'link', () => usual(key), { title: 'Takes your own order away' }) : null, more > 0 ? el('span', { class: 'small', text: more + ' more.' + (chosen ? '' : ' Choose a customer to see all.') }) : null, left ? filterButton(left + ' left out by the filter') : null]);
  }
  function draw() {
    clearTimeout(timer); since = 0; late = held;
    if (held || !node.classList.contains('here')) return;
    flag(trouble, 'hidden', !wrong); for (const one of [hall, pick]) flag(one, 'hidden', !data && Boolean(wrong));
    if (wrong) place(trouble, [wrong, !data], () => (data ? note(wrong, 'stop') : empty('The rooms do not open', wrong, button('Try again', 'main', () => read()))));
    if (!data) return;
    const at = under(), before = rects(), by = Map.groupBy(all(), (card) => card.room);
    moves(); // a card that goes on takes the others along
    for (const one of cards.values()) one.seen = false;
    drawStrip();
    if (insight) { tiles.get(insight)?.node.scrollIntoView({ block: 'nearest', inline: 'nearest' }); insight = ''; }
    const first = alone(by);
    for (const key of Object.keys(ROOMS)) drawRoom(key, by.get(key) || [], key === first);
    for (const [id, one] of cards) if (!one.seen) { one.node.remove(); cards.delete(id); }
    repaint();
    for (const [box, show] of steppers) if (box.isConnected) show(); else steppers.delete(box);
    fly(before); pictures();
    if (at && at !== under()) shifted = performance.now();
  }
  // The pictures of the forms at work, on a computer of the team.
  async function pictures() {
    if (!app.forms.picture || !shown()) return;
    for (const { card, screen } of [...cards.values()]) {
      const picture = card?.live && screen?.isConnected && await app.forms.picture(card.live).catch(() => null);
      if (!picture) continue;
      const before = screen.querySelector('img'), image = before || el('img', { alt: '' });
      if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
      image.src = picture; if (!before) screen.prepend(image);
    }
  }
  if (app.forms.picture) setInterval(pictures, 4000);
  queueMicrotask(() => { if (['', '#rooms'].includes(location.hash)) read(); }); // the app begins here, so the rooms are read while the frame reads its own numbers
  return { node, open, runs, choose, count: () => 0,
    // Called for everything that the frame hears. Read first when nothing is there yet, when something was pressed elsewhere in the app, or when a form on a computer is another one.
    draw() {
      soon();
      if (!shown()) return;
      const forms = app.forms.list().map((one) => one.id + ' ' + one.state).join(), elsewhere = app.presses !== pressed;
      if (elsewhere) { pressed = app.presses; stale = Boolean(data); if (helped) { helped = false; whyAt.clear(); } }
      if (data ? elsewhere || forms !== formsSeen : !going) read();
      formsSeen = forms;
    } };
}
