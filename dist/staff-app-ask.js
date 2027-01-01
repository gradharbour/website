// What an employer's form asks and no saved answer covers, answered in the ApplyJet app: on a phone, or at another computer than the one where the form stands. After Save the form goes on
// by itself (server/form-questions.mjs; a practice form: server/window-link.mjs). What was chosen and not saved is still there when the window is opened again.
import { button, el, field, note, select, sheet, toast, unlisted } from '/staff-app-kit.js';

const FEW = 8; // up to so many answers are buttons, a longer list is a list
const drafts = new Map(); // the question's id -> { answer, keep }

function box(ask, changed) {
  const name = 'q-' + ask.id, draft = drafts.get(ask.id) || { answer: '', keep: ask.keep }, say = (answer) => { draft.answer = answer; changed(); };
  drafts.set(ask.id, draft);
  const keep = ask.keep ? el('label', { class: 'q-keep' }, el('input', { type: 'checkbox', checked: draft.keep, onchange: ({ target }) => { draft.keep = target.checked; } }), 'Use it for later forms too') : null;
  const picks = (type, list, chosen, change) => el('fieldset', { class: 'q' }, el('legend', { text: (ask.kind === 'consent' ? 'The form asks for a yes: ' : '') + ask.question }),
    el('div', { class: 'q-picks' }, list.map(([value, text]) => el('label', {}, el('input', { type, name, value, checked: chosen.includes(value), onchange: change }), el('span', { text })))), unlisted(ask), keep);
  const words = ask.options.map((one) => [one, one]);
  if (ask.kind === 'tick') return picks('radio', [['Yes', 'Tick it'], ['No', 'Leave it empty']], [draft.answer], ({ target }) => say(target.value));
  if (ask.kind === 'consent') return picks('checkbox', [['Yes', 'Tick it for this form']], [draft.answer], ({ target }) => say(target.checked ? 'Yes' : ''));
  if (ask.kind === 'choice' && words.length <= FEW) return picks('radio', words, [draft.answer], ({ target }) => say(target.value));
  if (ask.kind === 'choices') {
    const chosen = new Set(draft.answer.split('\n').filter(Boolean));
    return picks('checkbox', words, [...chosen], ({ target }) => { if (target.checked) chosen.add(target.value); else chosen.delete(target.value); say(ask.options.filter((one) => chosen.has(one)).join('\n')); });
  }
  const own = { long: { rows: 3 }, date: { type: 'date', min: new Date().toISOString().slice(0, 10) }, number: { type: 'number', step: 'any', inputmode: 'decimal' } }[ask.kind] || { type: 'text' };
  return el('div', { class: 'q' }, field(ask.question, ask.kind === 'choice' ? select({ '': 'Choose', ...Object.fromEntries(words) }, draft.answer, say)
    : el(ask.kind === 'long' ? 'textarea' : 'input', { maxlength: 4000, autocomplete: 'off', value: draft.answer, oninput: ({ target }) => say(target.value.trim()), ...own })), unlisted(ask), keep);
}

// one: { id (the role), customer, company, role, form? }. done(): every question has its answer. look(): the form itself, live.
export async function askSheet(app, one, { done = () => {}, look = null } = {}) {
  const practice = one.form?.practice, asks = practice ? one.form.asks.map((ask) => ({ ...ask, id: one.form.id + ':' + ask.key }))
    : ((await app.api('GET', 'apply-queue/questions')).customers.find(({ id }) => id === one.customer)?.questions || []).filter(({ roles }) => roles.some(({ matchId }) => matchId === one.id));
  if (!asks.length) { app.changed(); throw new Error('These questions have their answers. The form goes on by itself.'); }
  const answered = () => asks.filter(({ id }) => drafts.get(id)?.answer);
  const save = button('Save and go on', 'main large', async () => {
    const sent = answered(), of = ({ id, keep }) => ({ answer: drafts.get(id).answer, ...(keep ? { keep: drafts.get(id).keep } : {}) });
    const { left = 0 } = practice ? await app.api('POST', `window/forms/${encodeURIComponent(one.form.id)}/answers`, { answers: sent.map((ask) => ({ key: ask.key, keep: false, ...of(ask) })) })
      : await app.api('POST', 'apply-queue/questions', { answers: sent.map((ask) => ({ id: ask.id, ...of(ask) })) });
    for (const { id } of sent) drafts.delete(id);
    if (!left) done();
    toast(left ? 'Saved. The form waits for the rest.' : 'Saved. The form goes on by itself.'); window.close(); app.changed();
  });
  const paint = () => { const count = answered().length; save.disabled = !count || (practice && count < asks.length); save.lastChild.textContent = count && count < asks.length ? 'Save ' + count + ' of ' + asks.length : 'Save and go on'; };
  const window = sheet(one.company + ' asks', note([one.role, app.customer(one.customer)?.name].filter(Boolean).join(' · ')), asks.map((ask) => box(ask, paint)), el('div', { class: 'acts' }, save, look ? button('See it live', 'soft', () => { window.close(); return look(); }, { sign: 'live' }) : null));
  paint();
  return window;
}
