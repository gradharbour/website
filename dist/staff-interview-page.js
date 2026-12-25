// The page to prepare an interview, in the opened role of an application that is at the interview (staff-customer-jobs.js). Somebody asks for it or
// writes it, reads and corrects it, and shows it to the customer. Before that the customer sees nothing of it.
//   interviewPage(item)   the part of the role, which loads itself (GET /api/staff/roles/:id/interview-page)
import { api } from '/portal-shared.js';
import { act, chip, el, labelled, miniForm, note, when } from '/staff-customer-kit.js';

const PARTS = [['questions', 'Questions they may ask'], ['examples', 'Examples from their own experience'], ['ask', 'What to ask the employer'], ['know', 'Good to know']];

// The answer of the tool comes while the page is open (dist/live.js): a part that waits for one asks again.
const waits = new WeakMap();
window.addEventListener('gh:customer-changed', ({ detail }) => { if (detail.live) document.querySelectorAll('.ivp').forEach((root) => waits.get(root)?.()); });

export function interviewPage(item) {
  const root = el('section', { class: 'ivp', 'aria-label': 'The page to prepare the interview' });
  const address = '/api/staff/roles/' + encodeURIComponent(item.id) + '/interview-page';
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' });
  let waiting = false;
  const tell = (text, wrong = false) => { said.textContent = text; said.toggleAttribute('data-error', wrong); said.focus(); };

  async function load() {
    try { paint(await api(address)); }
    catch (error) { root.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The interview page did not load: ' + error.message }), act('Try again', load)); }
  }
  // A change from here: the part as the server has it now, with what happened below it. When it did not work the page stays as it is.
  async function save(change, text, button) {
    button.disabled = true;
    try { paint(await api(address, { method: 'PUT', data: change })); tell(text); }
    catch (error) { button.disabled = false; tell(error.message, true); }
  }
  async function order(button) {
    button.disabled = true;
    try {
      const { asked: [made], refused: [refused] } = await api(address, { method: 'POST' });
      if (!made && refused?.code !== 'open') throw new Error(refused?.why || 'Not asked.');
      paint(await api(address));
      root.querySelector('.ivp-wait')?.focus();
    } catch (error) { button.disabled = false; tell(error.message, true); }
  }

  function edit(view) {
    const page = view.page || {};
    const back = () => { paint(view); root.querySelector('[data-edit]')?.focus(); };
    const form = miniForm('The page to prepare the interview', [note('One point in a line. The customer reads it as it stands here.' + (view.shownAt ? ' It is shown already, so a change is there at once.' : '')),
      ...PARTS.map(([name, title]) => labelled(title, name, { kind: 'textarea', rows: '3', maxlength: String(view.most), value: page[name] || '' }))], 'Save', async () => {
      const text = Object.fromEntries(PARTS.map(([name]) => [name, form.elements[name].value]));
      paint(await api(address, { method: 'PUT', data: { version: view.version, page: text } }));
      tell(view.shownAt ? 'Saved. The customer sees it now.' : 'Saved. The customer does not see it yet.');
    }, { onCancel: back });
    // Escape closes the form alone. With changed words the first one only says so.
    let warned = false;
    form.addEventListener('input', () => { warned = false; });
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (warned || PARTS.every(([name]) => form.elements[name].value === (page[name] || ''))) { back(); return; }
      warned = true;
      const line = form.querySelector('.cd-said');
      line.removeAttribute('data-error');
      line.textContent = 'You changed words. Press Escape again to leave them.';
    });
    root.replaceChildren(head(view), form);
    form.elements.questions.focus();
  }

  const head = (view) => el('div', { class: 'ivp-head' }, el('h4', { text: 'Interview page' }), !view.page ? null : view.shownAt ? chip('The customer sees it', 'good') : chip('Not shown yet', 'warn'));
  function paint(view) {
    waiting = Boolean(view.order);
    said.textContent = '';
    const { page, version, order: open, failed, no, shownAt } = view;
    const lists = page && el('div', { class: 'ivp-page' }, PARTS.filter(([name]) => page[name]).map(([name, title]) => el('div', {}, el('h5', { text: title }), el('ul', {}, page[name].split('\n').map((line) => el('li', { text: line }))))));
    const write = (text) => act(text, (event) => order(event.currentTarget));
    const back = shownAt ? act('Take it back', (event) => save({ version, shown: false }, 'Taken back. The customer does not see it any more.', event.currentTarget)) : null;
    const buttons = no ? [back] : page
      ? [back || act('Show it to the customer', (event) => save({ version, page, shown: true }, 'The customer sees it now, in this application.', event.currentTarget), { class: 'button primary compact' }),
      act('Edit', () => edit(view), { 'data-edit': '', 'aria-label': 'Edit the interview page' }), !shownAt && !open ? write('Write it again') : null]
      : [open ? null : act('Prepare the interview', (event) => order(event.currentTarget), { class: 'button primary compact' }), act('Write it by hand', () => edit(view), { 'data-edit': '' })];
    root.replaceChildren(...[head(view), page ? null : note('Likely questions, true examples from the confirmed facts and what to ask back, on one page. The customer sees nothing before you show it.'), lists,
      page ? note([shownAt ? 'Shown by ' + view.shownBy + ', ' + when(shownAt) : '', view.updatedBy ? 'Last changed by ' + view.updatedBy + ', ' + when(view.updatedAt) : 'Written ' + when(view.writtenAt) + '. Read it before you show it'].filter(Boolean).join('. ') + '.') : null,
      open ? el('p', { class: 'cd-ws-sub ivp-wait', role: 'status', tabindex: '-1', text: 'Being written. It comes here by itself. ' + open.said + ' by ' + open.askedBy + '.' }) : null, failed ? el('p', { class: 'cd-said', 'data-error': true, text: 'Not written: ' + failed.message }) : null,
      no ? note(no) : null, buttons.some(Boolean) ? el('div', { class: 'cd-ws-actions' }, buttons) : null, said].filter(Boolean));
  }

  waits.set(root, () => { if (waiting && !root.querySelector('form')) load(); });
  root.append(note('Loading the interview page…'));
  load();
  return root;
}
