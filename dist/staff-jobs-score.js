// Operations > Jobs found > Score a link: how well the own CV of a customer fits an advert somebody pasted (server/engine-papers.mjs). Nothing
// goes on a list by that. The tool reads the page and answers when it next looks for orders, and the row changes by itself (onNews). With
// "Put it on the list" the job becomes a role like any other and waits in the Apply queue for the decision of the team.
import { api } from '/portal-shared.js';
import { PLACES } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { onNews } from '/staff-desk.js';
import { addedText } from '/staff-apply-queue-rules.js';
import { chip, customerChanged, el, say, when } from '/staff-crm-kit.js';

const STATE = { waiting: ['Waiting', 'info'], taken: ['Being read', 'info'], failed: ['Not possible', 'bad'], cancelled: ['Taken back', 'muted'], expired: ['Nobody answered', 'warn'] };
const WORDS = [['fits', 'Fits'], ['facts', 'In their facts, not in their CV'], ['missing', 'Missing']];
const runs = (one) => one.state === 'waiting' || one.state === 'taken';
const action = (text, onclick, primary = false) => el('button', { type: 'button', class: 'button ' + (primary ? 'primary' : 'secondary'), text, onclick });

// customers(): the choices of the list "Customer".
export function linkScores({ customers }) {
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-score-feedback', role: 'status', tabindex: '-1', hidden: true });
  const list = el('ul', { class: 'portal-list jf-list', id: 'jf-scores' });
  const link = el('input', { name: 'link', type: 'url', maxlength: '2048', autocomplete: 'off', required: true });
  const who = pick('Customer', 'customer', { choices: customers, empty: 'Choose' });
  const form = el('form', { class: 'jf-ask', id: 'jf-score' }, el('div', { class: 'jf-grid' }, el('label', { class: 'jf-wide' }, 'Link to the advert', link), who),
    el('div', { class: 'portal-actions' }, el('button', { type: 'submit', class: 'button primary', text: 'Score it' })));
  let scores = [], typing = null; // typing: the row whose form is open

  function row(one) {
    const { answer } = one, name = (answer?.title || new URL(one.link).hostname.replace(/^www\./, '')) + (answer?.company ? ', ' + answer.company : '');
    const line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
    const box = el('div', { class: 'jf-put', hidden: true });
    const said = answer && one.state === 'done' ? WORDS.filter(([key]) => answer[key].length) : [];
    const put = one.state === 'done' && !one.matchId ? action('Put it on the list', () => openForm(one, box, put)) : null;
    put?.setAttribute('aria-expanded', 'false');
    const back = runs(one) ? action('Take back', async () => {
      back.disabled = true;
      try { await api('/api/staff/engine/orders/' + one.id, { method: 'DELETE' }); await read(); say(feedback, 'Taken back.'); feedback.focus(); } catch (error) { say(line, error.message, true); back.disabled = false; line.focus(); }
    }) : null;
    const again = ['failed', 'expired'].includes(one.state) ? action('Try again', () => ask({ customer: one.customer, link: one.link }, again, line)) : null;
    for (const button of [put, back, again]) button?.setAttribute('aria-label', button.textContent + ': ' + name + ', for ' + one.name);
    return el('li', { class: 'jf-scored', 'data-id': String(one.id) }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: name }),
      el('span', { class: 'crm-chips' }, one.state === 'done' ? chip(String(answer.score) + ' of 100', answer.score >= 85 ? 'good' : answer.score >= 60 ? 'info' : 'warn', 'The own CV of the customer against this advert. Only the team sees this') : chip(...STATE[one.state]),
        one.matchId ? chip('On the list', 'good') : null, one.state === 'done' && !answer.titleFits ? chip('Another job title', 'muted', 'The title of this job is not in their CV') : null)),
    el('p', { class: 'crm-meta', text: ['For ' + one.name, answer?.location, when(one.askedAt), 'by ' + one.askedBy].filter(Boolean).join(' · ') }),
    one.message && one.state !== 'done' ? el('p', { class: 'jf-why', text: one.message }) : null,
    said.length ? el('dl', { class: 'jf-facts jf-words' }, said.flatMap(([key, label]) => [el('dt', { text: label }), el('dd', { text: answer[key].join(', ') })])) : null, line),
    el('div', { class: 'jf-aside' }, el('a', { class: 'button secondary', href: one.link, target: '_blank', rel: 'noopener noreferrer', text: 'Open advert' }), put, back, again,
      one.matchId ? action('Open role', () => { location.hash = '#apply-queue'; dispatchEvent(new CustomEvent('gh:apply-queue', { detail: { match: one.matchId } })); }) : null), box);
  }

  // The names are what the page said of itself. They can be wrong or missing, so a person looks at them first.
  function openForm(one, box, opener) {
    const close = () => { typing = null; box.hidden = true; box.replaceChildren(); opener.setAttribute('aria-expanded', 'false'); };
    if (!box.hidden) { close(); return; }
    typing = one.id;
    opener.setAttribute('aria-expanded', 'true');
    const answer = one.answer || {}, line = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
    const field = (label, name, value) => el('label', {}, label, el('input', { name, value: value || '', maxlength: '160', required: true, autocomplete: 'off' }));
    const add = el('button', { type: 'submit', class: 'button primary', text: 'Add the job' });
    const put = el('form', { class: 'jf-ask' }, el('div', { class: 'jf-grid' }, field('Employer', 'company', answer.company), field('Role', 'role', answer.title),
      pick('Location', 'location', { choices: PLACES, own: true, maxlength: '160', required: true, value: answer.location || '' })),
    el('div', { class: 'portal-actions' }, add, action('Close', () => { close(); opener.focus(); })), line);
    put.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); opener.focus(); } });
    put.addEventListener('submit', async (event) => {
      event.preventDefault();
      add.disabled = true;
      try {
        const { queue } = await api('/api/staff/matches', { method: 'POST', data: { ...Object.fromEntries(new FormData(put)), candidateId: one.customer, url: one.link } });
        close();
        customerChanged(one.customer);
        await read();
        say(feedback, addedText(queue));
        feedback.focus();
      } catch (error) { say(line, error.message, true); add.disabled = false; line.focus(); }
    });
    box.replaceChildren(put);
    box.hidden = false;
    put.querySelector('input').focus();
  }

  function paint(next) {
    // The answer is here, so what was said about asking is over.
    if (scores.some((one) => runs(one) && next.some((now) => now.id === one.id && !runs(now)))) say(feedback, '');
    scores = next;
    list.replaceChildren(...(scores.length ? scores.map(row) : [el('li', { class: 'empty', text: 'No link was scored yet.' })]));
  }
  async function read(free = () => true) {
    try {
      const answer = await api('/api/staff/engine/scores');
      if (typing === null && free()) paint(answer.scores);
    } catch (error) { if (!scores.length) say(feedback, error.message, true); }
  }
  async function ask({ customer, link: url }, button, line) {
    button.disabled = true;
    try {
      const { asked, refused } = await api('/api/staff/engine/orders', { method: 'POST', data: { kind: 'score', customers: [customer], link: url } });
      if (!asked.length) throw new Error(refused[0]?.why || 'It was not asked for.');
      typing = null;
      await read();
      say(feedback, 'Asked. The score comes here by itself, most of the time within a few minutes.');
      feedback.focus();
      return true;
    } catch (error) {
      say(line, error.message, true);
      line.focus();
      return false;
    } finally { button.disabled = false; }
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!who.field.value) { say(feedback, 'Choose the customer first.', true); who.opener.focus(); return; }
    if (await ask({ customer: who.field.value, link: link.value.trim() }, form.querySelector('[type="submit"]'), feedback)) link.value = '';
  });
  const box = el('div', { id: 'jf-links', hidden: true }, form, feedback, list);
  onNews(box, { key: 'jobs-scores', drawn: list, read, about: ({ area, subject }) => area === 'engine' || area === 'jobs' || (area === 'queue' && scores.some((one) => one.matchId === subject)) });
  return { box, read, choose: (id) => who.fill(id) };
}
