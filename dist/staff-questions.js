// The questions of employers' forms that no saved answer covers, answered with a tap: at the top of the Apply queue and of My work, made for an
// iPad (docs/AUTO-APPLY.md, step 3). One card for each customer. After Save the forms go on by themselves, one after the other, and each says
// how far it came. What somebody typed or tapped and did not save stays while the list is read again. Server: server/form-questions.mjs.
//   const box = questionsBox({ only: () => new Set(matchIds) }); await box.read();     only: the roles to show, or nothing for all of them
import { api } from '/portal-shared.js';
import { REASONS } from '/staff-apply-queue-rules.js';
import { checkLine, chip, customerChanged, el, plural } from '/staff-customer-kit.js';
import { pick } from '/staff-pick.js';
import { whenShown } from '/staff-views.js';

const BASE = '/api/staff/apply-queue/';
const FEW = 8; // up to so many answers are buttons, a longer list is searched
const CLOUD_WAIT = 150000; // a step of the cloud browser fills a whole form and may wait for an emailed code
export const drafts = new Map(); // question id -> { answer, keep }, not saved yet
let known = []; // the customers with their questions, as last read
const went = new Map(); // matchId -> [tone, text, small] of the forms that went on

const today = () => new Date().toISOString().slice(0, 10);
const rolesOf = (questions) => [...new Map(questions.flatMap(({ roles }) => roles).map((role) => [role.matchId, role])).values()];
// The words for "Ask the customer", at most the 500 letters that email takes. Consent is not among them.
function askedText(matchId) {
  const words = known.flatMap(({ questions }) => questions).filter(({ kind, roles }) => kind !== 'consent' && roles.some((role) => role.matchId === matchId)).map(({ question }) => '- ' + question);
  let text = 'The application form asks:';
  for (const line of words) if (text.length + line.length < 499) text += '\n' + line;
  return words.length ? text : '';
}

function openRole({ matchId, company }, text = company) {
  const href = '#apply-queue?match=' + encodeURIComponent(matchId);
  return el('a', { class: 'gh-link-button', href, text, 'aria-label': 'Open the role at ' + company, onclick: () => { if (location.hash === href) dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { match: matchId } })); } });
}

// One question with the control its form has. changed() after every answer.
export function questionBox(question, several, changed) {
  const { id, kind, options, keep, roles, missed } = question, name = 'fq-' + id;
  // What was typed into the list of the page and is not in it: nobody writes the same again.
  const unlisted = missed ? el('p', { class: 'cd-ws-sub', text: `The page’s list has no “${missed}”. ` + (options.length ? 'Choose one of these.' : 'Try other words.') }) : null;
  const draft = drafts.get(id) || { answer: '', keep };
  drafts.set(id, draft);
  const say = (answer) => { draft.answer = answer; changed(); };
  const names = several ? roles.map(({ company }) => company).join(', ') : '';
  // Under the answer, on one line: which forms ask it, and whether the next ones get the same answer.
  const about = names || keep ? el('div', { class: 'fq-about' }, keep ? el('label', { class: 'fq-keep' }, el('input', { type: 'checkbox', checked: draft.keep, onchange: ({ target }) => { draft.keep = target.checked; } }), 'Use it for later forms too') : null, names ? el('small', { text: names }) : null) : null;
  const buttons = (type, choices, chosen, onchange) => el('fieldset', { class: 'fq-q' }, el('legend', { text: kind === 'consent' ? 'The form asks you to agree: ' + question.question : question.question }),
    el('div', { class: 'fq-options' }, choices.map(([value, text]) => el('label', {}, el('input', { type, name, value, checked: chosen.includes(value), onchange }), el('span', { text })))), unlisted, about);
  if (kind === 'choice' && options.length > FEW) {
    const list = pick(question.question, name, { value: draft.answer, choices: options });
    list.field.addEventListener('change', () => say(list.field.value));
    return el('div', { class: 'fq-q' }, list, unlisted, about);
  }
  if (kind === 'choice' || kind === 'tick') return buttons('radio', kind === 'tick' ? [['Yes', 'Tick it'], ['No', 'Leave it empty']] : options.map((option) => [option, option]), [draft.answer], ({ target }) => say(target.value));
  if (kind === 'consent') return buttons('checkbox', [['Yes', 'Tick it for this form']], [draft.answer], ({ target }) => say(target.checked ? 'Yes' : ''));
  if (kind === 'choices') {
    const chosen = new Set(draft.answer.split('\n'));
    return buttons('checkbox', options.map((option) => [option, option]), [...chosen], ({ target }) => { target.checked ? chosen.add(target.value) : chosen.delete(target.value); say(options.filter((option) => chosen.has(option)).join('\n')); });
  }
  const box = el(kind === 'long' ? 'textarea' : 'input', { name, maxlength: '4000', autocomplete: 'off', value: draft.answer, oninput: ({ target }) => say(target.value.trim()),
    ...({ long: { rows: '3' }, date: { type: 'date', min: today() }, number: { type: 'number', step: 'any', inputmode: 'decimal' } }[kind] || { type: 'text' }) });
  return el('div', { class: 'fq-q' }, el('label', { class: 'fq-ask' }, question.question, box), unlisted, about);
}

export function questionsBox({ only = null } = {}) {
  const title = el('h3'), print = el('p', { class: 'cd-ws-sub' }), news = el('ul', { class: 'ck-list', role: 'status', hidden: true }), cards = el('div', { class: 'fq-cards' });
  const box = el('section', { class: 'fq', hidden: true, 'aria-label': 'Questions from forms' }, title, print, news, cards);
  const opened = new Map(); // customer -> whether their card is open, once somebody pressed it
  let drawn = '', later = false;

  const mine = () => {
    const roles = only?.();
    return known.map((customer) => ({ ...customer, questions: customer.questions.filter((question) => !roles || question.roles.some(({ matchId }) => roles.has(matchId))) })).filter(({ questions }) => questions.length);
  };
  function tellNews() {
    news.replaceChildren(...[...went.values()].map(([tone, text, small, role]) => checkLine(tone, text, { small, side: role && tone !== 'now' ? openRole(role, 'Open') : null })));
    news.hidden = !went.size;
    box.hidden = !went.size && !cards.childElementCount;
  }
  function draw() {
    const list = mine(), now = JSON.stringify(list);
    if (now === drawn) return tellNews();
    // Somebody is typing: the cards wait until the box is left.
    if (cards.contains(document.activeElement) && /^(?:text|number|date|)$/.test(document.activeElement.getAttribute('type') || '') && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { later = true; return tellNews(); }
    [drawn, later] = [now, false];
    const count = list.reduce((sum, { questions }) => sum + questions.length, 0);
    title.textContent = count ? 'Forms ask for ' + plural(count, 'answer') : 'Forms';
    print.textContent = count ? 'The saved details do not say this. Tap the answers and the forms go on by themselves.' : '';
    print.hidden = !print.textContent;
    cards.replaceChildren(...list.map((customer, index) => cardOf(customer, opened.get(customer.id) ?? !index)));
    tellNews();
  }

  function cardOf(customer, open) {
    const { questions } = customer, roles = rolesOf(questions);
    const answered = () => questions.filter(({ id }) => drafts.get(id)?.answer);
    const said = el('p', { class: 'cd-said', role: 'alert', hidden: true });
    const save = el('button', { type: 'submit', class: 'button primary compact' });
    const paint = () => { const count = answered().length; save.disabled = !count; save.textContent = count && count < questions.length ? 'Save ' + count + ' of ' + questions.length : 'Save and go on'; };
    const form = el('form', { class: 'fq-form', novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      const sent = answered();
      if (!sent.length || save.disabled) return;
      save.disabled = true;
      save.textContent = 'Saving…';
      said.hidden = true;
      try {
        const answer = await api(BASE + 'questions', { method: 'POST', data: { answers: sent.map(({ id, keep }) => ({ id, answer: drafts.get(id).answer, ...(keep ? { keep: drafts.get(id).keep } : {}) })) } });
        for (const { id } of sent) drafts.delete(id);
        const done = new Set(sent.map(({ id }) => id));
        known = known.map((one) => (one.id === customer.id ? { ...one, questions: one.questions.filter(({ id }) => !done.has(id)) } : one)).filter((one) => one.questions.length);
        await goOn(customer, roles, answer);
      } catch (error) { said.textContent = error.message; said.hidden = false; paint(); }
    } }, questions.map((question) => questionBox(question, roles.length > 1, paint)), said,
    el('div', { class: 'fq-foot' }, save, el('span', { class: 'cd-ws-sub' }, 'Open ', roles.flatMap((role, index) => [index ? ', ' : '', openRole(role)]))));
    paint();
    const card = el('details', { class: 'fq-card', 'data-customer': customer.id, open }, el('summary', {}, el('strong', { text: customer.name }), el('span', { class: 'cd-ws-sub', text: roles.map(({ company }) => company).join(', ') }), chip(plural(questions.length, 'question'), 'warn')), form);
    card.addEventListener('toggle', () => opened.set(customer.id, card.open));
    return card;
  }

  // The forms that have all their answers go on, one after the other: the cloud browser has ten minutes a day, and two at once would share them.
  async function goOn(customer, roles, { saved, left, goOn: next }) {
    went.clear();
    const role = (id) => roles.find(({ matchId }) => matchId === id) || { matchId: id, company: 'Another form' }; // an answer can also finish a form that is not on this card
    if (!next.length) went.set('', ['good', plural(saved, 'answer') + ' saved', left ? 'The form waits for the rest.' : '']);
    for (const { matchId, how } of next) went.set(matchId, how ? ['wait', role(matchId).company + ' is next', ''] : ['good', role(matchId).company + ' is ready to apply', 'Every question has its answer.', role(matchId)]);
    draw();
    if (!cards.contains(document.activeElement)) { news.tabIndex = -1; news.focus({ preventScroll: true }); }
    if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: 'start' }); // the card was long: how far the forms are stands at its top
    for (const { matchId, how } of next.filter((one) => one.how)) {
      const at = role(matchId);
      went.set(matchId, ['now', at.company + ': the form goes on', '']);
      tellNews();
      try {
        const { session } = await api(BASE + encodeURIComponent(matchId) + '/cloud/' + how, { method: 'POST', data: {}, timeout: CLOUD_WAIT });
        went.set(matchId, session.state === 'review' ? ['good', at.company + ': the form is filled', 'Look at it before anything is sent.', at]
          : session.answering ? ['now', at.company + ' asks more, the AI answers it', 'You are asked only for what the customer’s facts do not say.', at]
            : session.asks ? ['warn', at.company + ' asks for something more', '', at]
            : session.pauseReason ? ['warn', at.company + ' needs a person', REASONS[session.pauseReason] || '', at] : ['good', at.company + ' went on', '', at]);
      } catch (error) { went.set(matchId, ['bad', at.company + ' did not go on', error.message, at]); }
      tellNews();
    }
    customerChanged(customer.id);
    await box.read().catch(() => {});
  }

  box.addEventListener('focusout', () => setTimeout(() => { if (later) draw(); }));
  box.textFor = askedText;
  // Whether this role's form asks for something this person may answer.
  box.asks = (matchId) => mine().some(({ questions }) => questions.some(({ roles }) => roles.some((role) => role.matchId === matchId)));
  // Opens the card of one customer and goes to its first question.
  box.show = (customer) => {
    const card = [...cards.children].find((one) => one.getAttribute('data-customer') === customer);
    if (!card) return;
    card.open = true;
    whenShown(() => card.scrollIntoView({ block: 'start' }));
    card.querySelector('input, textarea, .pick-open')?.focus({ preventScroll: true });
  };
  box.read = async () => {
    ({ customers: known } = await api(BASE + 'questions'));
    const open = new Set(known.flatMap(({ questions }) => questions.map(({ id }) => id)));
    for (const id of drafts.keys()) if (!open.has(id)) drafts.delete(id);
    draw();
  };
  return box;
}
