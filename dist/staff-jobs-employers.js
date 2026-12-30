// Operations > Jobs found > Employers: whose job lists Scrape Studio reads (srStaffSources in server/studio-run.mjs, docs/SCRAPE-STUDIO.md). One short
// row an employer: how many open jobs it has for us, when it was read, and what went wrong. The team stops one or has it read again; a new one comes
// in with the request "Read one employer". Nothing is asked for before this part is opened.
import { api } from '/portal-shared.js';
import { chip, el, say, when } from '/staff-crm-kit.js';
import { landName } from '/staff-jobs-search.js';
import { action, number, words } from '/staff-jobs-rows.js';

// store: { start, openAt }. onAdd: "Add an employer" was pressed. onJobs(names): the jobs of this employer are wanted. They stand under the names that its
// adverts give, and the number is what a press shows.
export function employerList({ store, onAdd, onJobs }) {
  const list = el('ul', { class: 'portal-list jf-list' });
  const found = el('p', { class: 'crm-counts', role: 'status' });
  const feedback = el('p', { class: 'portal-feedback', id: 'jf-employers-feedback', role: 'status', tabindex: '-1', hidden: true });
  const search = el('input', { type: 'search', name: 'q', maxlength: '100', autocomplete: 'off' });
  const names = { read: 'Read', trouble: 'With a problem', off: 'Not read' };
  const show = el('select', { name: 'show' }, Object.entries(names).map(([value, text]) => el('option', { value, text })));
  const form = el('form', { class: 'crm-toolbar', id: 'jf-employers-search', role: 'search', 'aria-label': 'Find an employer' }, el('label', { class: 'crm-grow' }, 'Search', search), el('label', {}, 'Show', show),
    el('button', { type: 'submit', class: 'button secondary', text: 'Search' }), action('Add an employer', onAdd));
  const more = action('Show more', () => read(true));
  more.hidden = true;
  let shown = 0, last = 0;

  function row(one) {
    const off = one.state === 'off';
    const turn = action(off ? 'Read again' : 'Stop', async () => {
      turn.disabled = true;
      try {
        await api('/api/staff/scrape-sources', { method: 'POST', data: { board: one.board, state: off ? 'on' : 'off' } });
        line.replaceWith(row({ ...one, state: off ? 'on' : 'off', problem: null, misses: 0 }));
        say(feedback, one.name + (off ? ' is read again, the next time every employer is read.' : ' is not read any more. Its jobs stay until they are closed or old.'));
      } catch (error) {
        say(feedback, error.message, true);
        turn.disabled = false;
      }
      feedback.focus();
    });
    turn.setAttribute('aria-label', turn.textContent + ': ' + one.name);
    const open = store.openAt(one.companies), jobs = open ? action(words(open, 'job', 'jobs'), () => onJobs(one.companies)) : null;
    jobs?.setAttribute('aria-label', jobs.textContent + ' of ' + one.name);
    const line = el('li', { class: 'jf-employer' }, el('div', { class: 'jf-main' }, el('p', { class: 'crm-msg-head' }, el('strong', { text: one.name }),
      el('span', { class: 'crm-chips' }, one.chosen ? chip('Picked', 'info', 'The team picked this employer') : null, one.agency ? chip('Agency') : null, off ? chip('Not read', 'muted') : null)),
    el('p', { class: 'crm-meta' }, el('a', { class: 'd-link', href: one.url, target: '_blank', rel: 'noopener noreferrer', text: one.system }), ...(one.site ? [' · ', el('a', { class: 'd-link', href: 'https://' + one.site, target: '_blank', rel: 'noopener noreferrer', text: one.site })] : []), ' · ' + (one.readAt ? 'read ' + when(one.readAt) : 'not read yet')), one.problem ? el('p', { class: 'jf-why', text: one.problem }) : null),
    el('div', { class: 'jf-aside' }, jobs, turn));
    return line;
  }
  async function read(next = false) {
    const mine = ++last, params = new URLSearchParams();
    if (search.value.trim()) params.set('q', search.value.trim());
    if (show.value !== 'read') params.set('show', show.value);
    if (next) params.set('offset', String(shown));
    list.setAttribute('aria-busy', 'true');
    try {
      const { sources, total, counts } = await api('/api/staff/scrape-sources' + (params.size ? '?' + params : ''));
      if (mine !== last) return;
      say(feedback, '');
      if (!next) { list.replaceChildren(); shown = 0; }
      list.append(...sources.map(row));
      shown += sources.length;
      if (!total) list.replaceChildren(el('li', { class: 'empty', text: search.value.trim() ? 'No employer matches this search.' : 'None.' }));
      for (const option of show.options) option.textContent = names[option.value] + ' (' + number(counts[option.value]) + ')';
      found.textContent = 'Scrape Studio reads ' + number(counts.read) + ' employers. Countries: ' + store.start.keep.countries.map(landName).join(', ') + ', and remote jobs open to all of Europe.' + (search.value.trim() && total ? ' ' + number(total) + ' match.' : '');
      more.hidden = total <= shown;
      more.textContent = 'Show ' + Math.min(25, Math.max(0, total - shown)) + ' more';
    } catch (error) {
      if (mine === last) say(feedback, error.message, true);
    } finally {
      if (mine === last) list.removeAttribute('aria-busy');
    }
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); read(); });
  show.addEventListener('change', () => read());
  return { box: el('div', { id: 'jf-employers', hidden: true }, form, found, feedback, list, more), read: () => read() };
}
