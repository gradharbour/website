// Which AI answers the questions of the forms: Claude, GPT, Grok, Gemini, or a model on this computer. Each one is examined before it is used (minds.py).
import { ask } from '/work.js';
import { button, make } from '/window.js';

const WORDS = {
  claude: 'Uses the Claude log-in of this computer. Nothing to set up.',
  local: 'Nothing leaves this computer. Start Ollama, LM Studio or llama.cpp with a model that is good at reading. A small one often fails the test.',
};
export function mindDialog(dialog, mind, practice) {
  let kind = mind.kind, models = [], model = mind.model || '', port = mind.port ?? null, known = false, busy = '', note = null;
  const about = () => mind.kinds.find((one) => one.kind === kind);
  // One thing at a time. An answer for an AI that is not chosen any more changes nothing.
  async function work(words, what) {
    const at = kind;
    busy = words; note = null; draw();
    try { await what(() => at === kind); } catch (error) { if (at === kind) note = { good: false, title: 'That did not work', text: error.message }; }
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
    if (said.passed) mind = { ...mind, kind, model, port, right: said.right, of: said.of };
    if (!still()) return;
    note = said.passed ? { good: true, title: 'Passed: ' + said.right + ' of ' + said.of + ' right', text: 'It answers the forms from now on. Each answer is still held against the facts.' }
      : { good: false, title: 'Not used: ' + said.right + ' of ' + said.of + ' right', text: said.wrong.length ? 'It said something that the facts do not say: ' + said.wrong.join(' ') : 'It left too much open: ' + said.open.join(' ') };
  });
  function choose(next) {
    kind = next; models = []; known = false; note = null; busy = ''; model = mind.kind === next ? mind.model || '' : ''; port = null;
    if (next === 'claude') draw(); else look();
  }
  function setUp() {
    const one = about(), use = button(mind.kind === kind && mind.model === model ? 'Test again' : 'Test and use', 'main', test, { disabled: Boolean(busy) || kind !== 'claude' && !model });
    const parts = [make('h2', { text: one.label }), make('p', { class: 'small', text: WORDS[kind] || 'Uses a key of your ' + one.maker + ' account, which pays for it. The key stays on this computer and is sealed.' })];
    if (!one.customers) parts.push(make('p', { class: 'small', text: 'For made-up customers only, for now: ' + one.maker + ' is not on our privacy notice yet.' }));
    if (one.needs && !known) {
      const box = make('input', { type: 'password', autocomplete: 'off', maxlength: 400, spellcheck: 'false' });
      parts.push(make('form', { on: (event) => { event.preventDefault(); if (box.value.trim()) look(box.value.trim()); } }, make('label', { class: 'ask' }, make('span', { text: 'Key' }), box), make('p', { class: 'small', text: 'You make one at ' + one.keys + '.' }),
        make('div', { class: 'acts' }, make('button', { class: 'main', text: 'Connect', disabled: Boolean(busy) }))));
      return parts;
    }
    if (kind !== 'claude' && models.length) {
      const list = make('select', {}, models.map((name) => make('option', { value: name, text: name.replace(/^models\//, ''), selected: name === model })));
      list.addEventListener('change', () => { model = list.value; note = null; draw(); });
      parts.push(make('label', { class: 'ask' }, make('span', { text: 'Model' }), list));
    }
    parts.push(make('div', { class: 'acts' }, kind === 'claude' || models.length ? use : null, kind === 'local' ? button('Look again', 'soft', () => look(), { disabled: Boolean(busy) }) : null,
      one.needs ? button('Forget the key', 'link bad', () => work('Forgets it', async () => { await ask('minds', { what: 'forget', kind }); if (mind.kind === kind) mind = { ...mind, kind: 'claude', model: '' }; known = false; models = []; }), { disabled: Boolean(busy) }) : null));
    return parts;
  }
  function draw() {
    const at = document.activeElement?.value, picks = make('div', { class: 'picks', role: 'radiogroup', 'aria-labelledby': 'mind-title' }, mind.kinds.map((one) => {
      const tick = make('input', { type: 'radio', name: 'mind', value: one.kind, checked: one.kind === kind });
      tick.addEventListener('change', () => choose(one.kind));
      return make('label', { class: 'pick' }, tick, make('span', {}, make('span', { text: one.label + (one.kind === mind.kind ? ' · in use' : '') }), make('span', { class: 'small', text: one.maker })));
    }));
    dialog.replaceChildren(make('div', { class: 'top' }, make('h2', { id: 'mind-title', text: 'Which AI helps?' }), button('Done', 'soft', () => dialog.close())), picks, make('div', { class: 'card' }, setUp(),
      busy ? make('p', { class: 'result small', role: 'status', text: busy + '…' }) : null, note ? make('div', { class: 'result ' + (note.good ? 'good' : 'stop'), role: 'status' }, make('b', { text: note.title }), note.text) : null));
    if (at) [...dialog.querySelectorAll('input[type=radio]')].find((one) => one.value === at)?.focus();
  }
  draw();
  dialog.showModal();
  if (kind !== 'claude') look();
}
