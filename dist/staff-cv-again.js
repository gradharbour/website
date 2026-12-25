// "Write all waiting CVs again" in the settings of a customer (engineRewrite, server/engine-staff.mjs): for after a change of their facts or
// settings. It says first how many wait and what is left out, and nothing is asked for before the second press. The server counts again then.
import { api } from '/portal-shared.js';
import { act, el, note, plural } from '/staff-customer-kit.js';

const LEFT = { taken: 'a person works on', asked: 'asked for already', hand: 'uploaded by a person' };

export function writeAgain(id) {
  const said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), box = el('div', { class: 'es-again-box', hidden: true });
  const ticks = { approved: false, fresh: false }, count = { approved: 0, fresh: 0 }; // count: how many there are, also while they are ticked
  let last = 0;
  const opener = act('Write all waiting CVs again', () => (box.hidden ? look() : close()), { 'data-id': 'again', 'aria-expanded': 'false' });
  const root = el('div', { class: 'es-again' }, opener, box, said);
  const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
  function close() { last += 1; box.hidden = true; opener.setAttribute('aria-expanded', 'false'); opener.focus(); }
  const ask = (more) => api('/api/staff/engine/rewrite', { method: 'POST', data: { customer: id, ...ticks, ...more } });

  async function look(from = null) {
    const mine = ++last;
    tell('');
    if (box.hidden) { box.replaceChildren(note('Counting…')); box.hidden = false; opener.setAttribute('aria-expanded', 'true'); }
    try {
      const answer = await ask({ preview: true });
      if (mine === last) paint(answer, from);
    } catch (error) { if (mine === last) { close(); tell(error.message, true); } }
  }
  function paint({ waiting, now, room, dailyCap, left }, from) {
    const later = waiting - now;
    const words = !waiting ? 'No CV waits that can be written again.'
      : !now ? plural(waiting, 'CV') + (waiting === 1 ? ' waits' : ' wait') + ', but the limit of ' + dailyCap + ' a day is used up. Try again tomorrow.'
        : (waiting === 1 ? '1 CV waits.' : waiting + ' CVs wait.') + (later ? ' The limit of ' + dailyCap + ' a day leaves room for ' + room + ' today, so the oldest ' + (now === 1 ? 'one is' : now + ' are') + ' written now. Press again tomorrow for the rest.' : '');
    const out = Object.entries(LEFT).filter(([key]) => left[key]).map(([key, text]) => left[key] + ' ' + text);
    for (const key of Object.keys(count)) count[key] = left[key] || (ticks[key] ? count[key] : 0);
    const tick = (key, text) => (count[key] ? el('label', { class: 'crm-check' }, el('input', { type: 'checkbox', checked: ticks[key], 'data-key': key, onchange: ({ target }) => { ticks[key] = target.checked; look(key); } }), el('span', { text })) : null);
    const go = el('button', { type: 'button', class: 'button primary compact', text: 'Write ' + plural(now, 'CV') + ' again', onclick: async () => {
      go.disabled = true;
      try {
        const done = await ask({});
        close();
        tell(done.asked ? plural(done.asked, 'CV') + (done.asked === 1 ? ' is asked for. It comes back to Ready to decide when it is written.' : ' are asked for. They come back to Ready to decide one after the other.') : 'Nothing was asked for. Look again how many wait.', !done.asked);
        ticks.approved = ticks.fresh = false;
      } catch (error) { tell(error.message, true); go.disabled = false; }
      said.focus();
    } });
    box.replaceChildren(...[el('p', { role: 'status', text: words }), out.length ? note('Left out: ' + out.join(', ') + '.') : null,
      tick('approved', 'Also the ' + (count.approved === 1 ? 'approved one' : count.approved + ' approved ones') + '. The approval is taken back, and the team decides again.'),
      tick('fresh', 'Also the ' + (count.fresh === 1 ? 'one' : count.fresh) + ' written after the last change of facts or settings.'),
      el('div', { class: 'cd-ws-actions' }, now ? go : null, act('Close', close))].filter(Boolean));
    if (from) box.querySelector('[data-key="' + from + '"]')?.focus();
  }
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } });
  return root;
}
