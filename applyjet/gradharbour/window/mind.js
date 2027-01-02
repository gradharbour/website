// Which AI answers the questions of the forms: Claude, GPT, Grok, Gemini, or a model on this computer. Each one is examined before it is used (minds.py).
import { button, card, el, field, note, sheet } from '/staff-app-kit.js';
import { ask } from '/work.js';

const WORDS = {
  claude: 'Uses the Claude log-in of this computer. Nothing to set up.',
  chatgpt: 'Uses the ChatGPT log-in of this computer. Nothing to set up.',
  local: 'Nothing leaves this computer. Start Ollama, LM Studio or llama.cpp with a model that is good at reading. A small one often fails the test.',
};
const OWN = ['claude', 'chatgpt']; // these are logged in on this computer: no key, no model to choose
export function mindSheet(mind, practice, changed) {
  let kind = mind.kind, models = [], model = mind.model || '', port = mind.port ?? null, known = false, busy = '', result = null;
  const body = el('div', { class: 'minds' }), box = sheet('Which AI answers the forms?', body), about = () => mind.kinds.find((one) => one.kind === kind);
  // One thing at a time. An answer for an AI that is not chosen any more changes nothing.
  async function work(words, what) {
    const at = kind;
    busy = words; result = null; draw();
    try { await what(() => at === kind); } catch (error) { if (at === kind) result = { good: false, title: 'That did not work', text: error.message }; }
    if (at === kind) busy = '';
    draw();
  }
  const look = (key) => work(key ? 'Checks the key' : 'Looks what it offers', async (still) => {
    const said = await ask('minds', { what: 'look', kind, ...(key ? { key } : {}) });
    if (!still()) return;
    known = said.known; models = said.models; port = said.port ?? null;
    if (!models.includes(model)) model = models[0] || '';
  });
  const test = () => work('Answers 8 questions about a made-up person. This takes a minute', async (still) => {
    const said = await ask('minds', { what: 'try', kind, model, ...(port ? { port } : {}) });
    if (said.passed) { mind = { ...mind, kind, model, port, right: said.right, of: said.of }; changed(); }
    if (!still()) return;
    result = said.passed ? { good: true, title: 'Passed: ' + said.right + ' of ' + said.of + ' right', text: 'It answers the forms from now on. Each answer is still held against the facts.' }
      : { good: false, title: 'Not used: ' + said.right + ' of ' + said.of + ' right', text: said.wrong.length ? 'It said something that the facts do not say: ' + said.wrong.join(' ') : 'It left too much open: ' + said.open.join(' ') };
  });
  function choose(next) {
    kind = next; models = []; known = false; result = null; busy = ''; model = mind.kind === next ? mind.model || '' : ''; port = null;
    if (OWN.includes(next)) draw(); else look();
  }
  function setUp() {
    const one = about(), own = OWN.includes(kind), parts = [el('h3', { text: one.label }), note(WORDS[kind] || 'Uses a key of your ' + one.maker + ' account, which pays for it. The key stays on this computer and is sealed.')];
    if (one.customers !== true) parts.push(note('For made-up customers' + (kind === 'chatgpt' ? ' and those an owner allowed it for.' : ' and those an owner allowed every linked AI for. ' + one.maker + ' is not on our privacy notice yet.'), 'warn'));
    if (one.needs && !known) {
      const key = el('input', { type: 'password', autocomplete: 'off', maxlength: 400, spellcheck: 'false' });
      return [...parts, el('form', { class: 'form-asks', on: () => (key.value.trim() ? look(key.value.trim()) : null) }, field('Key', key), el('p', { class: 'small', text: 'You make one at ' + one.keys + '.' }), el('div', { class: 'acts' }, el('button', { type: 'submit', class: 'btn main', text: 'Connect', disabled: Boolean(busy) })))];
    }
    if (!own && models.length) parts.push(field('Model', el('select', { onchange: (event) => { model = event.currentTarget.value; result = null; draw(); } }, models.map((name) => el('option', { value: name, text: name.replace(/^models\//, ''), selected: name === model })))));
    return [...parts, el('div', { class: 'acts' }, own || models.length ? button(mind.kind === kind && (mind.model || '') === model ? 'Test again' : 'Test and use', 'main', test, { disabled: Boolean(busy) || (!own && !model) }) : null, kind === 'local' ? button('Look again', 'soft', () => look(), { disabled: Boolean(busy) }) : null,
      one.needs ? button('Forget the key', 'bad', () => work('Forgets it', async () => { await ask('minds', { what: 'forget', kind }); if (mind.kind === kind) mind = { ...mind, kind: 'claude', model: '' }; known = false; models = []; }), { disabled: Boolean(busy) }) : null)];
  }
  function draw() {
    if (!box.open) return;
    const at = document.activeElement?.name === 'mind' ? document.activeElement.value : '';
    body.replaceChildren(el('div', { class: 'picks', role: 'radiogroup', 'aria-label': 'Which AI' }, mind.kinds.map((one) => el('label', { class: 'pick' }, el('input', { type: 'radio', name: 'mind', value: one.kind, checked: one.kind === kind, onchange: () => choose(one.kind) }), el('span', {}, el('b', { text: one.label + (one.kind === mind.kind ? ', in use' : '') }), el('span', { class: 'small', text: one.maker }))))),
      card('', setUp(), busy ? el('p', { class: 'small', role: 'status', text: busy + '…' }) : null, result ? el('div', { class: 'result ' + (result.good ? 'good' : 'stop'), role: 'status' }, el('b', { text: result.title }), el('span', { text: result.text })) : null));
    if (at) body.querySelector('input[value="' + at + '"]')?.focus();
  }
  draw();
  if (!OWN.includes(kind)) look();
}
