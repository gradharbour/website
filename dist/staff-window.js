// "On the computers": the forms that stand open in the ApplyJet window on a computer of the team, over the Apply queue (server/window-link.mjs). What waits
// for a person has a card: answer it, or see it live. The rest is one line each. A practice form says that it is one; it is answered here. The questions of a
// real role stand above, with those of every other form (staff-questions.js).
//   const box = windowBox(); await box.read(); box.show(id)
import { api } from '/portal-shared.js';
import { act, checkLine, chip, el, fold, plural } from '/staff-customer-kit.js';
import { shortWhen } from '/staff-desk.js';
import { workName } from '/staff-give.js';
import { FORM_STATE } from '/staff-apply-queue-rules.js';
import { openAlerts } from '/staff-phone.js';
import { drafts, questionBox } from '/staff-questions.js';
import { whenShown } from '/staff-views.js';

const BASE = '/api/staff/window';
const WAITS = ['ask', 'you', 'ready', 'stop'], TONE = { queue: 'wait', work: 'now', paused: 'wait', sent: 'good' };
const EVERY = 5000; // while the page is looked at and a form is under way

export function windowBox() {
  const title = el('h3'), print = el('p', { class: 'cd-ws-sub' }), cards = el('div', { class: 'fq-cards' }), rest = el('div', { class: 'fw-rest' });
  const box = el('section', { class: 'fq fw', hidden: true, 'aria-label': 'Forms on the computers' },
    el('div', { class: 'fw-head' }, el('div', {}, title, print), act('Your alerts', openAlerts)), cards, rest);
  const opened = new Map();
  let known = [], drawn = '', later = false, timer = 0;

  function body(form) {
    const where = el('span', { class: 'cd-ws-sub', text: (form.on ? 'On ' : 'The window is closed on ') + form.computer + ', ' + workName(form.holder) + (form.on ? '' : '. Last news ' + shortWhen(form.seenAt)) });
    const live = act('See it live', async () => { (await import('/staff-live-look.js')).liveLook(form, () => box.read()); }, { disabled: !form.on, ...(form.state !== 'ask' ? { class: 'button primary compact' } : {}) });
    const role = form.matchId ? act('Open the role', () => dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { match: form.matchId } }))) : null;
    const said = el('p', { class: 'cd-said', role: 'alert', hidden: true });
    if (form.state !== 'ask' || form.matchId || form.answered) {
      const text = form.answered ? 'Answered. The computer fills it in now.' : form.state === 'ask' ? 'Its questions stand above, under “Forms ask for an answer”. After that it goes on by itself.' : form.note + '.';
      return el('div', { class: 'fq-form' }, el('p', { class: 'fw-say', text }), said, el('div', { class: 'fq-foot' }, live, role, where));
    }
    const asks = form.asks.map((ask) => ({ ...ask, id: form.id + ':' + ask.key, roles: [] })), save = el('button', { type: 'submit', class: 'button primary compact', text: 'Save and go on' });
    const paint = () => { save.disabled = asks.some(({ id }) => !drafts.get(id)?.answer); };
    const node = el('form', { class: 'fq-form', novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true; said.hidden = true;
      try {
        await api(BASE + '/forms/' + form.id + '/answers', { method: 'POST', data: { answers: asks.map(({ id, key }) => ({ key, answer: drafts.get(id).answer, keep: Boolean(drafts.get(id).keep) })) } });
        for (const { id } of asks) drafts.delete(id);
        drawn = '';
        await box.read();
      } catch (error) { said.textContent = error.message; said.hidden = false; paint(); }
    } }, asks.map((ask) => questionBox(ask, false, paint)), said, el('div', { class: 'fq-foot' }, save, live, where));
    paint();
    return node;
  }
  function cardOf(form, open) {
    const card = el('details', { class: 'fq-card', 'data-form': form.id, open }, el('summary', {}, el('strong', { text: form.company }), el('span', { class: 'cd-ws-sub', text: form.person + ' · ' + form.role }),
      form.practice ? chip('Practice', 'muted') : null, chip(...(form.answered ? ['Answered', 'info'] : FORM_STATE[form.state]))), body(form));
    card.addEventListener('toggle', () => opened.set(form.id, card.open));
    return card;
  }
  function draw() {
    const now = JSON.stringify(known);
    box.hidden = !known.length;
    if (now === drawn) return;
    if (cards.contains(document.activeElement) && document.activeElement.matches('textarea, input:not([type=radio], [type=checkbox])')) { later = true; return; } // somebody is typing
    [drawn, later] = [now, false];
    const waits = known.filter(({ state }) => WAITS.includes(state)), others = known.filter(({ state }) => !WAITS.includes(state));
    title.textContent = 'On the computers';
    print.textContent = [waits.length ? plural(waits.length, 'form') + (waits.length === 1 ? ' waits' : ' wait') + ' for a person' : 'No form waits for a person', others.length ? others.length + ' more' : ''].filter(Boolean).join(', ') + '.';
    const at = document.activeElement?.closest?.('.fq-card')?.getAttribute('data-form'), name = at && (document.activeElement.name ? [document.activeElement.name, document.activeElement.value] : null);
    cards.replaceChildren(...waits.map((form, index) => cardOf(form, opened.get(form.id) ?? !index)));
    if (at) { // the keyboard stays where it was
      const card = [...cards.children].find((one) => one.getAttribute('data-form') === at);
      (name && [...(card?.querySelectorAll('input, button') || [])].find((one) => one.name === name[0] && one.value === name[1]) || card?.querySelector('summary'))?.focus({ preventScroll: true });
    }
    const wasOpen = rest.querySelector('details')?.open;
    rest.replaceChildren(...(others.length ? [fold('At work, stopped and sent', String(others.length), el('ul', { class: 'ck-list' }, others.map((form) => checkLine(TONE[form.state], form.company + ': ' + FORM_STATE[form.state][0].toLowerCase(),
      { small: [form.person, form.role, form.practice ? 'practice' : '', form.on ? '' : 'the window is closed'].filter(Boolean).join(' · '), side: form.on && ['work', 'paused'].includes(form.state) ? act('See it live', async () => { (await import('/staff-live-look.js')).liveLook(form, () => box.read()); }) : null }))), { open: wasOpen ?? !waits.length })] : []));
  }
  function plan() {
    clearTimeout(timer);
    if (known.some(({ on, state }) => on && state !== 'sent')) timer = setTimeout(() => { if (document.hidden || !box.checkVisibility()) plan(); else box.read().catch(plan); }, EVERY);
  }
  box.addEventListener('focusout', () => setTimeout(() => { if (later) draw(); }));
  box.read = async () => { ({ forms: known } = await api(BASE)); draw(); plan(); return known; };
  // From an alert: this form, open and in sight. live: its page as well, for the hand of the person who came (a question is answered here). What is said when it is over.
  box.show = (id, live = false) => {
    const form = known.find((one) => one.id === id);
    if (!form || form.state === 'sent') return form ? form.company + ': the form was sent already.' : 'This form does not wait any more. It was sent or closed.';
    if (live && form.on && form.state !== 'ask') import('/staff-live-look.js').then(({ liveLook }) => liveLook(form, () => box.read()));
    const shut = live && !form.on ? 'The ApplyJet window is closed on ' + form.computer + ', so the form of ' + form.company + ' cannot be seen live. Open the window there, then press See it live.' : '';
    const card = [...cards.children].find((one) => one.getAttribute('data-form') === id);
    if (!card) return shut;
    for (const other of cards.children) other.open = other === card;
    whenShown(() => card.scrollIntoView({ block: 'start' }));
    card.querySelector('summary').focus({ preventScroll: true });
    return shut;
  };
  return box;
}
