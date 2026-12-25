// What happened with a customer, with one of their roles, or on some days with everybody, for the team. The drawing is timeline.js, the same as on
// the customer's page; what stands in it comes from server/role-timeline.mjs.
//   storyList(ask, options)   the list, which goes on asking for older entries. ask({ before }) answers { entries, before }.
//   timelineTab(pane)         the Timeline tab of a customer's window: a topic, what comes next, and everything that happened.
//   roleStory(roleId, …)      one role: why it was chosen, its notes and everything that happened, and the text of its advert.
// The notes, the reasons and the advert are for the team only.
import { api, dateLabel } from '/portal-shared.js';
import { act, el, facts, fold, labelled, later, miniForm, note, person } from '/staff-customer-kit.js';
import { listState, timeline } from '/timeline.js';

const roleAt = (id, part = '') => '/api/staff/roles/' + encodeURIComponent(id) + (part && '/' + part);

// first: the first answer when the page has it already. shown: how many entries at first, where there is room for more than usual. days: with the name of every day. gone(entry): what happens after a note was taken away.
export function storyList(ask, { label = 'Timeline', empty = 'Nothing yet.', first = null, shown = 0, days = false, gone = () => {} } = {}) {
  const box = el('div', { class: 'st' }), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), list = el('div', {});
  const state = listState();
  if (shown) state.shown = shown;
  let entries = [], before = null, turn = 0;
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };

  const draw = () => list.replaceChildren(timeline(entries.map((entry) => (entry.note ? { ...entry, action: { text: 'Take away', label: 'Take away the note ' + entry.text.slice(0, 60), run: () => take(entry) } } : entry)), { label, empty, state, days, older: before ? older : null }));

  async function older() {
    const mine = turn;
    tell('');
    try {
      const page = await ask({ before });
      if (mine !== turn) return;
      entries = [...page.entries, ...entries];
      before = page.before;
      draw();
    } catch (error) {
      if (mine === turn) tell('Older entries did not load: ' + error.message, true);
      throw error;
    }
  }
  async function take(entry) {
    if (!window.confirm('Take this note away? It is gone for everybody of the team.')) return;
    try {
      await api(roleAt(entry.note.role, 'notes/' + encodeURIComponent(entry.note.id)), { method: 'DELETE' });
      entries = entries.filter((item) => item !== entry);
      draw();
      tell('Note taken away.');
      gone(entry);
    } catch (error) { tell('Not taken away: ' + error.message, true); }
    said.focus({ preventScroll: true });
  }
  // From the beginning again, after a save or for another topic. What the reader had opened stays open.
  async function again(page = null) {
    const mine = ++turn;
    list.setAttribute('aria-busy', 'true');
    if (!entries.length && !page && !list.childElementCount) list.replaceChildren(note('Loading what happened…'));
    try {
      const answer = page || await ask({ before: null });
      if (mine !== turn) return;
      ({ entries, before } = answer);
      tell('');
      draw();
    } catch (error) {
      if (mine === turn) list.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The timeline did not load: ' + error.message }), act('Try again', () => { list.replaceChildren(); again(); }));
    }
    if (mine === turn) list.removeAttribute('aria-busy');
  }
  box.append(list, said);
  again(first);
  return { box, again, tell };
}

// ---------- One customer ----------
// The topic stands in the address of the window, so a way back leads to the same list.
export function timelineTab(pane) {
  return [later(() => pane.ask('timeline'), (first) => {
    const topics = [['', 'Everything'], ...first.topics];
    const select = el('select', { 'aria-label': 'Topic', onchange: () => { pane.keep({ topic: select.value }); story.again(); } }, topics.map(([value, text]) => el('option', { value, text })));
    if (topics.some(([value]) => value === pane.options.topic)) select.value = pane.options.topic;
    const ask = ({ before }) => api(person(pane.id, 'timeline') + '?' + new URLSearchParams({ ...(select.value && { topic: select.value }), ...(before && { before }) }));
    const story = storyList(ask, { label: 'Timeline of the customer', empty: 'Nothing here yet.', first: select.value ? null : first, shown: 15, gone: () => pane.changed() });
    return el('div', { class: 'cd-ws-card' }, el('div', { class: 'cd-ws-tools' }, el('label', { class: 'st-topic' }, 'Show', select)), story.box);
  }, 'the timeline')].flat();
}

// ---------- Why a role was chosen ----------
const FIT = { strong: 'yes', partial: 'partly', weak: 'weak', none: 'no', missing: 'no' };
const sentence = (list) => list.filter(Boolean).join(', ');
function whyRows(why) {
  const reason = ({ need, fit, proof }) => need + (fit ? ' (' + (FIT[fit.toLowerCase()] || fit.toLowerCase()) + ')' : '') + (proof ? ': ' + proof : '');
  const [now, more] = [why.reasons.slice(0, 2), why.reasons.slice(2)];
  const sure = [why.verdict, why.sure && 'Sure: ' + why.sure.toLowerCase(), why.real && 'The advert: ' + why.real].filter(Boolean).join('. ');
  return [facts([
    ['Reasons', now.length ? el('ul', { class: 'st-why' }, now.map((row) => el('li', { text: reason(row) }))) : ''],
    ['Missing', sentence(why.missing)],
    ['Put first', sentence(why.first)],
    ['How sure', sure],
  ]), more.length ? el('details', { class: 'st-more' }, el('summary', { text: 'Show all ' + why.reasons.length + ' reasons' }), el('ul', { class: 'st-why' }, more.map((row) => el('li', { text: reason(row) })))) : null].filter(Boolean);
}

// ---------- One role ----------
// saved: a note was added or taken away, so the page that shows the newest one reads it again.
export function roleStory(id, { saved = () => {} } = {}) {
  const root = el('section', { class: 'st-role', 'aria-label': 'What happened with this role' });
  async function load() {
    root.replaceChildren(note('Loading what happened…'));
    let role;
    try { role = await api(roleAt(id)); }
    catch (error) {
      root.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: error.message }), error.status === 404 ? '' : act('Try again', load));
      return;
    }
    const story = storyList(({ before }) => api(roleAt(id, 'timeline') + (before ? '?before=' + encodeURIComponent(before) : '')), { first: role, empty: 'Nothing happened yet.', gone: saved });
    const place = el('div', {});
    const add = act('Add a note', () => {
      const close = () => { place.replaceChildren(); add.hidden = false; add.focus(); };
      add.hidden = true;
      place.replaceChildren(miniForm('A note on this role', labelled('Note for the team', 'note', { kind: 'textarea', rows: '2', maxlength: '1000', required: true, hint: 'The customer never sees it on their pages.' }), 'Save the note', async (form) => {
        await api(roleAt(id, 'notes'), { method: 'POST', data: { note: form.elements.note.value.trim() } });
        close();
        await story.again();
        story.tell('Note saved.');
        saved();
      }, { onCancel: close }));
      place.querySelector('textarea').focus();
    });
    const advert = role.advert && fold('Text of the advert', 'Kept on ' + dateLabel(role.advert.readAt.slice(0, 10)), () => {
      const text = el('div', { class: 'st-advert' }, note('Loading the text…'));
      api(roleAt(id, 'advert')).then(({ body }) => text.replaceChildren(el('p', { text: body, tabindex: '0', role: 'region', 'aria-label': 'Text of the advert' })),
        (error) => text.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The text did not load: ' + error.message })));
      return text;
    });
    const links = role.links.filter(({ ref }) => !location.hash.startsWith(ref.split('?')[0] + '?'));
    root.replaceChildren(...[links.length ? el('nav', { class: 'cd-ws-inline', 'aria-label': 'Where else this role stands' }, links.map(({ text, ref }) => el('a', { class: 'd-link', href: ref, text }))) : null, role.why && el('div', { class: 'st-part' }, el('h4', { text: 'Why this role' }), whyRows(role.why)),
      el('div', { class: 'st-part' }, el('div', { class: 'st-head' }, el('h4', { text: 'Timeline' }), add), place, story.box), advert].filter(Boolean));
  }
  load();
  return root;
}
