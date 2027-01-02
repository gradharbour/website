// The CVs of one customer in the ApplyJet app: the facts they are written from, which a person confirms once, and every CV with its score.
import { ago, button, chip, el, empty, field, firstName, fold, line, many, note, place, round, select, sheet, toast, toggle, when } from '/staff-app-kit.js';
import { score } from '/staff-app-turn.js';
import { formatChoice } from '/staff-cv-formats.js';

const known = new Map(); // customer -> { key, facts, cvs, chosen }
// The words go on a line of their own under the skills, where the CV may use them. A text without that part gets one.
export function withWords(text, words) {
  const lines = text.trimEnd().split('\n'), line = '- ' + words.join(', '), start = lines.findIndex((one) => /^##\s.*\bskills?\b/i.test(one));
  if (start < 0) return [...lines, '', '## Skills', line].join('\n');
  let end = lines.findIndex((one, index) => index > start && /^##?\s/.test(one));
  if (end < 0) end = lines.length;
  while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
  return [...lines.slice(0, end), line, ...lines.slice(end)].join('\n');
}
// The facts as a person reads them: headings, jobs, points. A job stands there as the program reads it, title, employer and dates, so that somebody sees when a word is in the wrong place.
const paper = (text, jobs = []) => text.split('\n').filter((one) => one.trim()).map((one) => ({ one, job: jobs.find(({ line }) => line === one) })).map(({ one, job }) => (job ? el('p', { class: 'job' }, el('b', { text: job.title }), el('span', { class: 'small', text: job.company + ', ' + job.dates }))
  : /^##\s/.test(one) ? el('h3', { text: one.replace(/^#+\s*/, '') }) : /^#/.test(one) ? el('b', { text: one.replace(/^#+\s*/, '') }) : el('p', { class: /^\s*[-*]/.test(one) ? 'point' : null, text: one.replace(/^\s*[-*]\s*/, '') })));

// "CV formats": the switch, and under it up to three looks in their order (server/cv-formats.mjs), each with a picture of the first page of this customer's newest CV.
const PLACE = ['1. Goes out by itself', '2. Second choice', '3. Third choice'];
function formatsCard(choice, { firstPage }) {
  const { page } = choice.model, last = choice.places.length - 1;
  const large = (look) => sheet(look.name, el('div', { class: 'look-large' }, firstPage(page, look.layout)), page ? null : note('The words on this page are made up.')).classList.add('tall-sheet');
  const row = (at) => {
    const look = choice.look(choice.places[at]), offers = choice.offers(at), number = at + 1;
    const pick = select({ ...(at ? { '': 'None' } : {}), ...Object.fromEntries(offers.map((one) => [one.id, one.name + (one.taken ? ' (number ' + one.taken + ')' : '')])) }, look?.id ?? '', (id) => choice.pick(at, id), { class: 'pick', disabled: at > last + 1, 'aria-label': 'Format ' + number });
    for (const option of pick.options) option.disabled = offers.some((one) => one.id === option.value && one.taken);
    return el('div', { class: 'line format', 'data-place': number }, look ? el('button', { type: 'button', class: 'look', 'aria-label': 'See format ' + number + ' large', title: 'See it large', on: () => large(look) }, firstPage(page, look.layout)) : el('span', { class: 'look' }),
      el('label', { class: 'grow' }, el('span', { class: 'small', text: PLACE[at] }), pick), el('div', { class: 'moves' }, round('down', 'Move format ' + number + ' up', () => choice.move(at, -1), { class: 'btn round soft up', disabled: !at || !look }), round('down', 'Move format ' + number + ' down', () => choice.move(at, 1), { disabled: !look || at === last })));
  };
  return [el('div', { class: 'card-head' }, el('h2', { text: 'CV formats' }), el('span', { class: 'small grow', text: choice.on ? '' : choice.look(choice.places[0]).name }), el('span', { class: 'small', text: 'More than one CV format' }), toggle('More than one CV format', choice.on, (on) => choice.turn(on))), choice.on ? PLACE.map((_, at) => row(at)) : null];
}

export async function draw(app, one, box) {
  const id = encodeURIComponent(one.id), first = firstName(one.name), mine = known.get(one.id) || { chosen: new Set() };
  known.set(one.id, mine);
  if (!box.children.length) box.append(el('div', { class: 'stage two' }, el('section', { class: 'card', id: 'facts' }), el('div', { class: 'tab' }, el('section', { class: 'card', id: 'asked', hidden: true }), el('section', { class: 'card', id: 'formats', hidden: true }), el('section', { class: 'card', id: 'cvs' }))));
  const [factsBox, askedBox, formatsBox, cvsBox] = ['facts', 'asked', 'formats', 'cvs'].map((name) => box.querySelector('#' + name)), key = JSON.stringify([one.cv, one.jobs.last, app.presses]);
  mine.again = () => draw(app, one, box);
  if (key !== mine.key) {
    const readFormats = () => app.api('GET', `candidates/${id}/formats`);
    // Without the formats the rest of the page is there all the same: practice has none.
    const [facts, cvs, formats] = await Promise.all([app.api('GET', `candidates/${id}/facts`), app.api('GET', 'app/list?what=cvs&customer=' + id), Promise.all([readFormats(), import('/staff-cv-pages.js')]).catch(() => null)]);
    Object.assign(mine, { key, facts, cvs: cvs.roles, pages: formats?.[1] ?? mine.pages });
    if (formats && mine.choice) mine.choice.fresh(formats[0]);
    else if (formats) mine.choice = formatChoice(formats[0], { read: readFormats, save: async (data) => { const model = await app.api('PUT', `candidates/${id}/formats`, data); app.changed(); return model; }, changed: (error) => { if (error) toast(error.message, 'stop'); mine.again(); } });
  }
  if (!box.isConnected) return;
  formatsBox.hidden = !mine.choice;
  if (mine.choice) place(formatsBox, [mine.choice.on, mine.choice.places, mine.choice.model.looks, mine.choice.model.cv], () => formatsCard(mine.choice, mine.pages));
  const { facts } = mine, { state, version, open = [], asked = [], jobs, ask = '', draft, confirmed } = facts, check = state === 'check', text = (check ? draft : confirmed)?.text || '';
  const save = async (words, confirm, said) => {
    const { goesOn, cvsWrong: n } = await app.api('PUT', `candidates/${id}/facts`, { version, text: words, ...(confirm ? { confirm: true } : {}) });
    app.wake(); mine.key = ''; toast(said + (n ? ' ' + (n === 1 ? '1 waiting CV says' : n + ' waiting CVs say') + ' something else about the jobs now. Nobody gets ' + (n === 1 ? 'it' : 'them') + ': ask for a new one.' : goesOn ? ' The computer goes on with ' + first + ' now.' : '')); await app.changed();
  };
  const change = () => {
    const area = el('textarea', { rows: 20, maxlength: 60000, value: text, 'data-kind': 'facts', 'data-list': 'lines' }), window = sheet('The facts of ' + one.name, el('p', { class: 'small', text: 'One fact on each line. Only what is true: every CV is written from this text and from nothing else.' }), field('Facts', area),
      el('div', { class: 'acts' }, button('Save and confirm', 'main', async () => { await save(area.value, true, 'Confirmed.'); window.close(); }), button('Save as a draft', 'soft', async () => { await save(area.value, false, 'Saved as the draft.'); window.close(); })));
    window.classList.add('tall-sheet');
  };
  place(factsBox, [facts], () => [
    el('div', { class: 'card-head' }, el('h2', { text: 'Facts' }), chip(check ? 'To confirm' : state === 'confirmed' ? 'Confirmed ' + when(confirmed.at) : 'None yet', check ? 'warn' : state === 'confirmed' ? 'good' : ''), el('span', { class: 'grow' }), text ? button('Change', 'soft', change) : null,
      check ? button('Confirm', 'main', () => save(draft.text, true, 'Confirmed.'), { sign: 'check', disabled: open.length > 0 || Boolean(ask) }) : null),
    open.length && check || ask ? note(open.length && check ? 'Settle these lines first, under "Change": ' + open.join(' · ') : ask, 'warn') : check ? note('Read this once. Every CV is written from it, and from nothing else.') : null,
    text ? el('div', { class: 'facts', 'data-rolls': 'facts' }, paper(text, jobs)) : empty('No facts yet', 'The computer makes them from the CV of ' + first + ' with the first run. Or write them yourself.', button('Write them', 'soft', change))]);
  // Skills that adverts ask for and no fact proves. A person presses the ones that are true; nothing else goes in.
  askedBox.hidden = !asked.length || !text;
  if (!askedBox.hidden) place(askedBox, [asked, [...mine.chosen]], () => [el('h3', { text: 'Adverts ask for this. Is it true of ' + first + '?' }), el('div', { class: 'acts words' }, asked.map(({ word, roles }) => el('button', { type: 'button', class: 'btn soft', 'aria-pressed': String(mine.chosen.has(word)), 'aria-label': word + ', asked for by ' + many(roles, 'job'),
    on: () => { if (!mine.chosen.delete(word)) mine.chosen.add(word); draw(app, one, box); } }, word, roles > 1 ? el('small', { class: 'num', text: String(roles) }) : null))),
  el('div', { class: 'acts' }, button(mine.chosen.size ? 'Add ' + many(mine.chosen.size, 'true skill') : 'Press what is true', 'main', async () => { await save(withWords(text, [...mine.chosen]), !check, 'Added. The jobs that waited for it are tried again.'); mine.chosen.clear(); }, { disabled: !mine.chosen.size }))]);
  place(cvsBox, [mine.cvs, one.floor], () => [el('div', { class: 'card-head' }, el('h2', { text: 'CVs' }), el('span', { class: 'small grow', text: mine.cvs.length ? many(mine.cvs.length, 'version') + ' in 30 days' : '' }), button('Template', 'link', () => app.operations('template', one.id), { 'aria-label': 'Change the CV template' })),
    mine.cvs.length ? [...mine.cvs.slice(0, 8), null, ...mine.cvs.slice(8)].reduce((out, cv) => { if (cv === null) out.push([]); else if (Array.isArray(out.at(-1))) out.at(-1).push(cvLine(cv)); else out.push(cvLine(cv)); return out; }, []).map((each) => (Array.isArray(each) ? (each.length ? fold('Show ' + many(each.length, 'more', 'more'), each) : null) : each))
      : empty('No CV yet', state === 'confirmed' ? 'The computer writes one for every advert that fits.' : 'CVs are written as soon as the facts are confirmed.')]);
  function cvLine(cv) {
    const turn = { kind: 'decide', id: cv.id, customer: one.id, company: cv.company, role: cv.role, cv: cv.cv, score: cv.score };
    return line(el('b', { text: cv.company + ', ' + cv.role }), [cv.at ? ago(cv.at) : '', cv.score >= one.floor ? '' : 'under ' + one.floor + ': it is not sent'].filter(Boolean).join(' · '), cv.score ? score(cv.score, 'little', one.floor) : null, button('Read it', 'soft', () => app.turn.read(turn), { 'aria-label': 'Read the CV for ' + cv.company }));
  }
}
