// One form, in the ApplyJet app on a computer. The real page stands beside it, in the customer's own Chrome: there a person reads it, does the human check and presses Submit. Here stands
// whose form it is, how far it is, what it asks and what was filled in. When it is sent, the next one that waits for a person comes by itself.
import { button, calm, chip, el, face, fold, moves, note, place, round, toast, unlisted } from '/staff-app-kit.js';
import { FORM } from '/staff-app-live.js';
import { score } from '/staff-app-turn.js';

const WAITS = ['ready', 'ask', 'you', 'stop'], NEXT_MS = 1800, BY = { AI: 'the AI, from the facts', pilot: 'the saved details, put in by the AI', you: 'you', Operations: 'somebody in Operations', details: 'the saved details', vault: 'the saved passwords' };
const clock = (at) => at.toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
// A list that grows while somebody reads it. It keeps its name, whatever its number is, so what is open stays open.
const part = (name, rows) => { const one = fold(name + ' (' + rows.length + ')', el('ul', { class: 'form-list', 'data-rolls': name }, rows)); one.dataset.keep = name; return one; };

export function formView({ desk, person, practice, turn, byHand, beside, whole }) {
  const head = el('div', { class: 'form-head' }), body = el('div', { class: 'form-body' }), picture = el('img', { alt: 'The page of the form' }), shot = el('button', { type: 'button', class: 'form-shot', hidden: true, 'aria-label': 'Show the page', on: () => stand(true) }, picture);
  const node = el('section', { class: 'form-view', 'aria-label': 'The form', hidden: true }, head, body), papers = new Map(), said = new Map(); // papers: the CV and score of a form, as "Your turn" knows them. said: what somebody has typed so far
  let job = null, near = false, page = null, timer = 0;

  // The forms that wait for a person. The same customer's come first: they stand in the same browser.
  const waits = () => desk.all().filter((one) => one !== job && WAITS.includes(one.state) && one.reason !== 'board').sort((a, b) => (b.person === job?.person) - (a.person === job?.person) || WAITS.indexOf(a.state) - WAITS.indexOf(b.state) || a.since - b.since);
  // Its picture, taken again and again. It is of the form that is open or it is not shown: the one before was of another customer.
  async function shoot() {
    const mine = job;
    if (!mine?.tab || near || document.hidden) return;
    const data = await desk.picture(mine).catch(() => null);
    if (data && mine === job) picture.src = data;
  }
  // The page beside the app. Where a computer can not do that, its picture stands in here.
  async function stand(loud = false) {
    const mine = job;
    page = mine.tab;
    try { const box = await desk.show(mine); await calm(); if (mine !== job) { if (box && !job) await whole(); return; } near = Boolean(box); beside(near); } catch (error) { if (loud) toast(error.message, 'stop'); }
    draw(); shoot();
  }
  async function open(next, paper) {
    const last = job;
    if (next !== last) { said.clear(); picture.removeAttribute('src'); }
    moves(); job = next; page = null; clearTimeout(timer);
    if (paper?.cv || paper?.score) papers.set(job.id, paper);
    document.body.classList.add('in-form'); node.hidden = false; body.scrollTop = 0; draw();
    // Whoever opens a form wants it filled in: no press on "Start" (Deepak, 2 January 2027). One that could not begin says why, and there "Start" tries again. In Practice a person looks first.
    if (job.state === 'new' && !job.note && !job.board && !practice()) desk.start([job]);
    if (last && last !== job && !job.tab) await desk.hide(last);
  }
  async function close(back = true) {
    if (!job) return;
    const last = job;
    moves(); job = null; clearTimeout(timer); node.hidden = true; document.body.classList.remove('in-form');
    await desk.hide(last);
    if (near) { near = false; beside(false); if (back) await whole(); }
  }
  function sent(one) {
    if (one !== job) return;
    draw();
    timer = setTimeout(async () => { await calm(); if (job !== one) return; const [next] = waits(); if (next) open(next); else { close(); toast('Sent. No other form waits for you.'); } }, NEXT_MS);
  }

  // ---------- What it asks ----------
  function question(one, n) {
    const last = said.get(one.key) || '', keep = (value) => said.set(one.key, value);
    const picks = (words, type) => {
      const list = el('fieldset', { class: 'ask' }, el('legend', { text: one.question }), words.map((word) => el('label', { class: 'pick' }, el('input', { type, name: 'q' + n, value: word, checked: last.split('\n').includes(word), onchange: () => keep([...list.querySelectorAll('input:checked')].map((box) => box.value).join('\n')) }), el('span', { text: word }))), unlisted(one));
      return list;
    };
    if (one.kind === 'tick') return picks(['Yes', 'No'], 'radio');
    if (one.kind === 'consent') return picks(['Yes'], 'checkbox');
    if (one.kind === 'choices') return picks(one.options, 'checkbox');
    if (one.kind === 'choice' && one.options.length <= 6) return picks(one.options, 'radio');
    const write = (event) => keep(event.currentTarget.value);
    return el('label', { class: 'field ask' }, el('span', { text: one.question }), one.kind === 'choice' ? el('select', { onchange: write }, el('option', { value: '', text: 'Choose' }), one.options.map((word) => el('option', { value: word, text: word, selected: word === last })))
      : one.kind === 'long' ? el('textarea', { rows: 4, maxlength: 4000, value: last, oninput: write }) : el('input', { type: one.kind === 'date' ? 'date' : 'text', inputmode: one.kind === 'number' ? 'decimal' : null, maxlength: 400, value: last, oninput: write }), unlisted(one));
  }
  function answer() {
    const answers = job.asks.map((one) => ({ ask: one, answer: String(said.get(one.key) || '').trim() }));
    if (answers.some((one) => !one.answer)) throw new Error('Every question needs an answer.');
    said.clear(); desk.answer(job, answers);
  }

  // ---------- What can be pressed ----------
  function acts() {
    const again = (text = 'Go on') => button(text, 'main', () => desk.start([job])), halt = button('Stop', 'soft', () => desk.pause([job])), show = job.tab && !near ? button('Show the page', 'soft', () => stand(true), { sign: 'open' }) : null;
    return { new: () => [again('Start')], queue: () => [job.held ? again() : halt], work: () => [halt, show], ready: () => [show], sent: () => [], paused: () => [again(), show], stop: () => [again(), job.reason === 'mixed' && job.other ? button('This is right', 'soft', () => desk.right(job)) : null, show],
      you: () => (job.reason === 'board' ? [button('Open it by hand', 'main', () => byHand(job.person, { url: job.url }))] : ['by-hand', 'look', 'gone'].includes(job.reason) ? [again(), show] : [show, halt]) }[job.state]?.() || [];
  }
  // Where the page is stands there from the start and always takes its line, so nothing moves under a hand that answers already.
  function draw() {
    if (!job) return;
    // Its page has just opened, or opened again: it comes beside the app as soon as it is there.
    if (job.tab && job.tab !== page) stand();
    const where = job.tab ? (near ? 'The page stands beside this window.' : 'A picture of the page stands below.') + (job.state === 'ready' ? ' Submit is yours.' : '') : '', who = person(job.person), [word, tone] = FORM[job.state], rest = waits(), paper = papers.get(job.id), typed = [...job.typed.values()], closed = !practice() && !['sent', 'work'].includes(job.state);
    place(head, [rest.length, rest[0]?.id], () => [round('back', 'Back to all customers', () => close()), el('h2', { class: 'grow', text: 'The form' }), rest.length ? button('Next, ' + rest.length + (rest.length === 1 ? ' waits' : ' wait'), 'soft', () => open(rest[0]), { sign: 'next', 'aria-label': 'The next form' }) : null]);
    place(body, [job.id, job.state, job.note, job.help, job.reason, job.asks.map((one) => one.key), typed.length, job.steps.length, near, Boolean(job.tab), who, paper?.score], () => {
      shot.hidden = near || !job.tab; // it stands beside the form, so it comes and goes with it
      return [
      el('div', { class: 'card form-card', 'data-state': job.state }, el('div', { class: 'form-who' }, face(who.name), el('div', { class: 'grow' }, el('b', { text: who.name }), el('span', { class: 'small', text: who.email })), chip(word, tone)),
        el('div', { class: 'form-what' }, el('div', { class: 'grow' }, el('h1', { text: job.company }), el('span', { class: 'small', text: job.title })), paper?.score ? score(paper.score) : null),
        el('div', { class: 'form-say ' + tone }, el('b', { text: job.state === 'sent' ? 'Sent' : job.note || 'It is filled in while you watch. You press Submit, unless an owner lets ApplyJet do it.' }), job.help || (where && ['ready', 'you', 'ask'].includes(job.state)) ? el('span', { class: 'small', text: [job.help, ['ready', 'you', 'ask'].includes(job.state) && where].filter(Boolean).join(' ') }) : null),
        job.state === 'ask' ? el('form', { class: 'form-asks', on: answer }, job.asks.map(question), el('div', { class: 'acts' }, el('button', { type: 'submit', class: 'btn main large', text: 'Fill it in' }))) : null,
        el('div', { class: 'acts' }, acts(), paper?.cv ? button('Read the CV', 'link', () => turn().read({ ...paper, id: paper.id, kind: 'decide' })) : null, closed ? button('Job is closed', 'link', async () => { const mine = job; await turn().gone({ kind: 'person', id: mine.role, customer: mine.person }); desk.pause([mine]); const [next] = waits(); if (next) open(next); else close(); }) : null)),
      shot,
      typed.length || job.steps.length ? el('div', { class: 'card' }, typed.length ? part('What it filled in', typed.map((one) => el('li', {}, el('span', { class: 'small', text: one.label }), el('b', { text: one.value.length > 240 ? one.value.slice(0, 240) + '…' : one.value }), one.by === 'details' ? null : el('span', { class: 'small', text: 'From ' + BY[one.by] + (one.proof ? ': “' + one.proof + '”' : '') })))) : null,
        job.steps.length ? part('Step by step', job.steps.map((one) => el('li', {}, el('span', { class: 'small num', text: clock(one.at) }), el('span', { text: one.text })))) : null) : null];
    });
  }
  setInterval(shoot, 1500);
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && job && !document.querySelector('dialog[open]') && !event.target.matches?.('input, textarea, select')) close(); });
  return { node, open, close, sent, draw, job: () => job };
}
