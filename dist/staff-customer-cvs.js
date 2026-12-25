// The CVs tab of a customer's window (staff-customer-window.js): the CV the customer gave us, each CV made for a role with its score and the
// keywords it lacks, the keywords that are missing again and again, and whether higher scores bring more replies.
import { cvPanel } from '/staff-cv-panel.js';
import { cvView } from '/staff-cv-view.js';
import { act, average, chip, cvChip, el, later, line, note, part, person, plural, reached, scoreChip, shortList, when } from '/staff-customer-kit.js';
import { scorer } from '/staff-scores.js';

export function cvsTab(pane) {
  return [later(() => Promise.all([pane.ask('file'), pane.ask('progress')]), ([file, detail]) => cvs(pane, file.resumes, detail), 'the CVs')];
}

function cvs(pane, { uploaded, tailored }, { applications: roles, cvLimits }) {
  const view = (cv) => cvView(person(pane.id, 'cv/' + encodeURIComponent(cv.id)), cv.filename);
  // The CV with its pages and its score opens under its line, one press to open and one to close.
  const opens = (cv, row) => { const button = act('See the CV', () => {
    const shown = row().querySelector('.cvp');
    if (shown) shown.remove(); else row().append(cvPanel(cv.id));
    button.textContent = shown ? 'See the CV' : 'Hide the CV';
    button.setAttribute('aria-expanded', String(!shown));
  }, { 'aria-expanded': 'false', 'aria-label': 'The CV ' + cv.filename + ' and its score' }); return button; };
  const roleOf = new Map(roles.filter((item) => item.cvVersionId).map((item) => [item.cvVersionId, item]));
  const hound = tailored.filter((cv) => cv.atsKind !== 'requirements' && Number.isFinite(cv.atsScore)).map((cv) => cv.atsScore);

  // The keywords the adverts asked for and the CVs did not have, most often first.
  const missing = new Map();
  for (const cv of tailored) for (const word of cv.atsMissing || []) { const key = String(word).trim(); if (key) missing.set(key, (missing.get(key) || 0) + 1); }
  const often = [...missing].filter(([, times]) => times > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);

  // Compared only when there is a scored CV with a reply and one without.
  const sent = roles.filter((item) => reached(item).submitted && item.atsKind !== 'requirements' && Number.isFinite(item.atsScore));
  const [answered, silent] = [sent.filter((item) => reached(item).reply), sent.filter((item) => !reached(item).reply)].map((list) => list.map((item) => item.atsScore));

  return [
    part('The CV they gave us', uploaded.length ? shortList(uploaded.map((cv, index) => line(view(cv), 'Uploaded ' + when(cv.createdAt), index ? null : chip('In use', 'info'))), '', 2) : note('No CV yet.'),
      el('div', { class: 'cd-ws-actions' }, act(uploaded.length ? 'Upload a newer one' : 'Upload their CV', () => pane.go('details', { part: 'CV' })))),
    part('', el('div', { class: 'cd-ws-row' }, el('h3', { text: 'CVs made for a role' }), tailored.length ? el('span', { class: 'cd-ws-inline' }, el('small', { text: plural(tailored.length, 'CV') }), hound.length ? scoreChip(average(hound), 'ats-hound', cvLimits) : null) : null),
      shortList(tailored.map((cv) => {
        const role = roleOf.get(cv.id);
        const row = line(cv.role ? cv.role + ' · ' + cv.company : cv.company || 'The role was removed', [cv.filename, when(cv.createdAt) + (cv.sent ? ' · sent' : cv.current ? ' · not sent yet' : ' · an older version'), cv.atsMissing?.length ? 'Lacks: ' + cv.atsMissing.slice(0, 8).join(', ') + (cv.atsMissing.length > 8 ? '…' : '') : ''],
          cvChip(cv, cvLimits), opens(cv, () => row), role ? act('Role', () => pane.go('jobs', { job: role.id }), { class: 'gh-link-button', 'aria-label': 'See the role ' + role.role }) : null);
        return row;
      }), 'None yet. They appear here as they are made.', 8)),
    often.length ? part('Keywords missing in more than one CV', el('ul', { class: 'cd-keywords' }, often.map(([word, times]) => el('li', {}, word, el('b', { text: '×' + times })))), note('Add the ones that are true to their own CV, and every next one starts stronger.')) : null,
    answered.length && silent.length ? part('Score and replies', el('div', { class: 'cd-compare' }, [[answered, 'with a reply'], [silent, 'without one yet']].map(([scores, text]) => el('div', {}, el('strong', { text: String(average(scores)) }), el('span', { text: 'average of ' + scorer('ats-hound') + ' for ' + plural(scores.length, 'application') + ' ' + text })))),
      note(average(answered) > average(silent) ? 'CVs with a higher score bring more replies here.' : 'The score is not what holds replies back here. Look at the roles and the timing.')) : null,
  ];
}
