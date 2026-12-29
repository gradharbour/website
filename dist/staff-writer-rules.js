// Operations > Control > CV and prompts > Prompts: the texts that the AI writes by, one at a time. An admin writes a draft, an owner publishes it.
// Three rules stand above the box and nobody changes them. The checks and the versions are the server's (writer-rules.mjs).
import { api } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { keepFocus, shortWhen } from '/staff-desk.js';
import { act, chip, el, note } from '/staff-customer-kit.js';

const ADDRESS = '/api/staff/writer-rules';
const typed = new Map(); // what is typed and not saved, kept while somebody looks at another text
const ACTIONS = { publish: 'Published', again: 'Used again', standard: 'Standard' };
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const nameOf = (kind) => (kind.standard ? 'the standard text' : 'version ' + kind.number);

export async function rulesView(box, { owner }) {
  const content = el('div', { class: 'wr' }, note('Loading the prompts…')), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  let model = null, at = 'cv', busy = false;
  box.replaceChildren(content);
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); if (text) said.scrollIntoView({ block: 'nearest' }); };
  const now = () => model.kinds.find((kind) => kind.id === at);

  async function save(path, method, data, told, after = () => {}) {
    if (busy) return;
    busy = true;
    tell('Saving…');
    let answer;
    try { model = await api(ADDRESS + '/' + at + path, { method, data: { version: now().version, ...data } }); after(); answer = [told]; }
    catch (error) {
      const newer = error.answer?.current?.kinds;
      if (newer) model = error.answer.current;
      answer = [newer && typed.has(at) ? 'Somebody else changed this text meanwhile. What you typed is still in the box and is not saved. If you save it now, it takes the place of their draft.' : error.message, true];
    }
    busy = false;
    draw();
    tell(...answer);
  }

  async function read(number) {
    try {
      const { text } = await api(ADDRESS + '/' + at + '/' + number);
      openSheet({ kicker: now().label, title: number ? 'Version ' + number : 'The standard text', body: [el('ul', { class: 'wr-lines' }, lines(text).map((line) => el('li', { text: line.replace(/^- /, '') })))] });
    } catch (error) { tell(error.message, true); }
  }

  // What the draft takes away and what it brings, line by line.
  function changes(kind) {
    const before = lines(kind.text), after = lines(kind.draft), gone = before.filter((line) => !after.includes(line)), come = after.filter((line) => !before.includes(line));
    if (!gone.length && !come.length) return note('Only the order of the lines changes.');
    const list = (items, word) => items.map((line) => el('li', { 'data-kind': word }, el('strong', { text: word === 'out' ? 'Out: ' : 'In: ' }), line.replace(/^- /, '')));
    return el('ul', { class: 'wr-lines' }, list(gone, 'out'), list(come, 'in'));
  }

  function draw() {
    const kind = now(), start = kind.draft ?? kind.text;
    const text = el('textarea', { rows: '14', maxlength: model.most, 'data-id': 'rules:text', value: typed.get(at) ?? start });
    const count = el('small', { 'aria-hidden': 'true' });
    const keep = act('Save the draft', () => save('', 'PUT', { text: text.value }, 'The draft is saved. ' + (owner ? 'It counts when you publish it.' : 'It counts when an owner publishes it.'), () => typed.delete(at)), { 'data-id': 'rules:save' });
    const show = () => {
      if (text.value === start) typed.delete(at); else typed.set(at, text.value);
      keep.hidden = !typed.has(at);
      count.textContent = text.value.length + ' of ' + model.most;
    };
    text.addEventListener('input', show);
    show();
    const why = el('input', { type: 'text', maxlength: '200', 'data-id': 'rules:why' });
    const last = kind.versions[0];
    keepFocus(content, () => content.replaceChildren(...[
      el('label', { class: 'es-field wr-which' }, 'Prompt', el('select', { 'data-id': 'rules:which', onchange: ({ target }) => { at = target.value; tell(''); draw(); } },
        model.kinds.map((one) => el('option', { value: one.id, text: one.label + (one.draft ? ', draft' : ''), selected: one.id === at })))),
      el('p', { class: 'wr-now' }, chip(kind.standard ? 'Standard in use' : 'Version ' + kind.number + ' in use', 'good'), last ? el('span', { class: 'cd-ws-sub', text: 'Since ' + shortWhen(last.at) + ', by ' + last.actor }) : null),
      el('label', { class: 'es-field' }, kind.draft ? 'The draft' : 'The text', text),
      el('div', { class: 'es-under' }, keep, count), said,
      Object.keys(kind.words).length ? el('p', { class: 'cd-ws-sub wr-words' }, 'Filled in from the settings: ', Object.entries(kind.words).map(([word, label], index) => [index ? ', ' : '', el('code', { text: '{' + word + '}' }), ' ' + label]).flat()) : null,
      el('div', { class: 'wr-locked' }, el('h3', { text: 'Always added after the text, and stronger than it' }), el('ul', {}, kind.locked.map((line) => el('li', { text: line })))),
      kind.draft ? el('section', { class: 'wr-draft' }, el('h3', { text: 'What the draft changes' }), note('Saved ' + shortWhen(kind.draftAt) + ' by ' + kind.draftBy + '. Until it is published, ' + nameOf(kind) + ' counts.'), changes(kind),
        owner ? el('label', { class: 'es-field' }, 'What changed, in a few words', why) : note('An owner publishes it.'),
        el('div', { class: 'cd-ws-actions' }, owner ? el('button', { type: 'button', class: 'button primary compact', 'data-id': 'rules:publish', text: 'Publish', onclick: () => {
          if (typed.has(at)) return tell('Save the draft first. What you typed is not in it yet.', true);
          if (!why.value.trim()) { tell('Say in a few words what changed.', true); why.focus(); return undefined; }
          return save('/publish', 'POST', { note: why.value.trim() }, at === 'form' ? 'Published. It counts from the next form.' : 'Published. It counts from the next run, and each new CV keeps its number.');
        } }) : null, act('Throw the draft away', () => save('', 'PUT', { text: null }, 'The draft is gone.', () => typed.delete(at)), { 'data-id': 'rules:drop' }))) : null,
      el('section', { class: 'wr-versions' }, el('h3', { text: 'Versions' }), kind.versions.length ? el('ol', {}, kind.versions.map((one) => el('li', {},
        el('div', {}, el('strong', { text: 'Version ' + one.number }), chip(ACTIONS[one.action], 'muted'), one.number === kind.number ? chip('In use', 'good') : null, el('span', { text: one.note }), el('small', { text: shortWhen(one.at) + ', ' + one.actor })),
        el('div', { class: 'wr-do' }, act('Read', () => read(one.number), { 'data-id': 'rules:read:' + one.number, 'aria-label': 'Read version ' + one.number }),
          owner && one.number !== kind.number && one.action !== 'standard' ? act('Use this version again', () => save('/again', 'POST', { number: one.number }, 'Version ' + one.number + ' counts again.'), { 'data-id': 'rules:again:' + one.number, 'aria-label': 'Use version ' + one.number + ' again' }) : null))))
        : note('The standard text was never changed.'),
      kind.standard || !owner ? null : act('Back to the standard', () => save('/again', 'POST', { number: 0 }, 'The standard text counts again.'), { 'data-id': 'rules:standard' })),
    ].filter(Boolean)));
  }

  try { model = await api(ADDRESS); if (content.isConnected) draw(); }
  catch (error) { content.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The prompts did not load: ' + error.message }), act('Try again', () => rulesView(box, { owner }))); }
}
