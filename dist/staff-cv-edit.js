// "Edit" in the CV panel (staff-cv-panel.js): the words of the newest CV of a role as boxes, line by line. Saving asks for a new version with exactly these
// words, and every check runs on it again. Job titles, employers, dates and headings stand there as text, because they come from the customer's facts.
//   editForm(cv, { button, place, sent })   the form. cv: the answer of GET /api/staff/cvs/:id. sent(text): the new version was asked for.
//   notKept(failed, checkName)              what stopped the last try, null when there was none.
import { api, plainText } from '/portal-shared.js';
import { el, miniForm, note, plural } from '/staff-customer-kit.js';

const bare = (text) => plainText(text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim());
const same = (one, two) => bare(one) === bare(two);
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1).replace(/\.?$/, '.');

export function notKept(failed, checkName) {
  if (!failed) return null;
  const points = [...failed.lines.map((item) => [item.line, item.why]), ...failed.checks.map((check) => [checkName(check), check.note])];
  return el('div', { class: 'cvp-failed', role: 'group', 'aria-label': 'The changed CV was not kept' }, el('strong', { text: 'The changed CV was not kept' }),
    el('p', { text: failed.message }), points.length ? el('ul', { class: 'cvp-open' }, points.map(([what, why]) => el('li', {}, el('strong', { text: what }), why ? ': ' + why : ''))) : null,
    note((failed.askedBy ? 'Asked by ' + failed.askedBy + ' ' : 'Asked ') + failed.said + '. The CV before it still counts, and "Edit" has the typed words.'));
}

function boxes(cv, { lines, tried, most }) {
  const wrong = cv.edit.failed?.lines || [], typed = new Map(tried.map((line) => [line.n, line.text]));
  const out = [];
  let part = '', count = 0;
  for (const line of lines) {
    if (line.part !== part) { [part, count] = [line.part, 0]; out.push(el('h4', { text: part })); }
    if (line.kind !== 'words') { out.push(el('p', { class: 'cvp-fixed', 'data-kind': line.kind, text: line.text })); continue; }
    count++;
    const now = typed.get(line.n) ?? line.text;
    const why = wrong.find((item) => typed.has(line.n) && now && (same(item.line, now) || bare(item.line).includes(bare(now))))?.why;
    const tip = why || cv.score.weak?.find((item) => same(item.line, line.text))?.tip, id = tip ? 'cvp-tip-' + line.n : null;
    const box = el('textarea', { rows: String(Math.min(6, Math.ceil(Math.max(now.length, 1) / 90))), maxlength: String(most), autocomplete: 'off', 'data-n': String(line.n), 'data-was': line.text,
      'aria-label': line.group || 'Line ' + count + ' of ' + part, 'aria-describedby': id, 'aria-invalid': why ? 'true' : null });
    box.value = now;
    // A line of a CV has no line break, so Enter goes to the next box.
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      const all = [...box.form.querySelectorAll('textarea')];
      all[all.indexOf(box) + 1]?.focus();
    });
    out.push(el('div', { class: 'cvp-line' }, line.group ? el('span', { class: 'cvp-group', 'aria-hidden': 'true', text: line.group }) : null, box,
      tip ? el('small', { id, 'data-tone': why ? 'bad' : null, text: why ? 'Not in the facts: ' + why.replace(/\.?$/, '.') : sentence(tip) }) : null));
  }
  return out;
}

export function editForm(cv, { button, place, sent }) {
  const { takeBack } = cv.improve;
  const changed = () => [...form.querySelectorAll('textarea')].filter((box) => box.value.trim() !== box.dataset.was).map((box) => ({ n: Number(box.dataset.n), text: box.value.trim() }));
  const cancel = () => { place.replaceChildren(); button.setAttribute('aria-expanded', 'false'); button.focus(); };
  const count = el('p', { class: 'cd-ws-sub cvp-count', role: 'status' });
  const page = el('div', { class: 'cvp-words-edit' }, note('Loading the words…'));
  const form = miniForm('Edit the words of this CV', [note('Change the words and save. A new version is made with exactly these words, and all checks run again. It counts only when they pass. An empty box takes the line out. Job titles, employers and dates come from the facts and stay.'),
    cv.made?.layout ? note('This CV has its own layout. The new version comes in the look of the template: open "Layout" then and begin with "The last one used for this customer".') : null,
    takeBack ? note('This role is approved. A changed CV takes the approval back, and the team decides again.') : null, page, count].filter(Boolean), takeBack ? 'Take the approval back and check' : 'Check and save', async () => {
    const lines = changed();
    if (!lines.length) throw new Error('Nothing was changed.');
    const { asked: [made], refused: [refused] } = await api('/api/staff/cvs/' + encodeURIComponent(cv.cv.id) + '/edit', { method: 'POST', data: { lines, ...(takeBack ? { takeBack: true } : {}) } });
    if (!made) throw new Error(refused?.why || 'Not asked.');
    sent('The changed words are being checked. The new version comes here when all checks pass.');
  }, { onCancel: cancel });
  const save = form.querySelector('[type="submit"]');
  const say = () => { const now = changed().length; count.textContent = now ? plural(now, 'line') + ' changed.' : ''; save.disabled = !now; };
  save.disabled = true;
  form.addEventListener('input', say);
  // Escape closes the form alone. With changed words the first one only says so.
  let warned = false;
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (warned || !changed().length) { cancel(); return; }
    warned = true;
    count.textContent = 'You changed words. Press Escape again to leave them.';
  });
  form.addEventListener('input', () => { warned = false; });
  api('/api/staff/cvs/' + encodeURIComponent(cv.cv.id) + '/words').then((words) => {
    page.replaceChildren(...boxes(cv, words));
    say();
    if (form.contains(document.activeElement) || document.activeElement === button) (page.querySelector('[aria-invalid]') || page.querySelector('textarea'))?.focus();
  }, (error) => page.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The words did not load: ' + error.message })));
  return form;
}
