// The words of a CV, changed in the app (docs/APPLYJET-APP.md): line by line, by hand or by voice (docs/VOICE.md). Titles, employers and dates stay as the confirmed facts have them, so they
// stand here to be read. Nothing is changed in this window itself: Save asks a computer of the team for a new version with exactly these words, and it runs every check again. What the
// facts do not hold does not get through, and the CV says so. The server decides what may be changed (server/cv-papers.mjs).
import { button, el, firstName, note, round, sheet, toast } from '/staff-app-kit.js';

// one: { id: the role, cvId, customer, company, role, approved }
export async function cvEditor(app, one) {
  const path = 'cvs/' + encodeURIComponent(one.cvId), { lines, tried = [], triedNew = [], most } = await app.api('GET', path + '/words'), first = firstName(app.customer(one.customer)?.name || 'this customer');
  // Lines that stand together with nothing fixed between them: there a line may move, go and come. A line of skills with the name of its group stays where it is.
  const blocks = [], again = new Map(tried.map(({ n, text }) => [n, text]));
  // Said by voice, a part goes by its own name and by those of the job above it: "add a line … to Corner Books".
  let part = '', above = [];
  for (const line of lines) {
    if (line.part !== part) { part = line.part; above = []; blocks.push({ head: part }); }
    if (line.kind !== 'words') { if (line.kind === 'title') above = []; above.push(...line.text.split('|').slice(0, line.kind === 'title' ? 9 : 1).map((name) => name.trim())); blocks.push({ fixed: line }); continue; }
    if (line.group || !blocks.at(-1).rows || blocks.at(-1).group) blocks.push({ part: above.join(', ') || part, also: [...above, part], group: line.group || '', rows: [], numbers: [] });
    blocks.at(-1).numbers.push(line.n); blocks.at(-1).rows.push(line);
  }
  // here: the line somebody is in. The four round buttons in the foot work on it, so no line needs buttons of its own and nothing moves when another line is chosen.
  let here = null;
  const left = el('span', { class: 'small grow', role: 'status' }), saves = button('Save', 'main', () => save()), tool = (sign, label, work) => round(sign, label, () => { work(); count(); point(true); });
  const tools = { up: tool('up', 'Move this line up', () => move(here, 'up')), down: tool('down', 'Move this line down', () => move(here, 'down')), below: tool('plus', 'A line below this one', () => { here = add(blockOf(here), '', here); }), out: tool('close', 'Take this line out', () => takeOut(here)) };
  const wish = el('input', { maxlength: 400, autocomplete: 'off', 'data-wish': '' });
  const body = el('div', { class: 'ed' }), window = sheet('Change the CV for ' + one.company, note('Titles, employers and dates come from the facts. ' + (one.approved ? 'Saving takes the approval back until somebody has read the new version.' : 'A computer checks every line before it counts.'), one.approved ? 'warn' : ''),
    tried.length || triedNew.length ? note('The last change did not pass the checks. Its words stand here again.', 'stop') : null, body,
    el('details', { class: 'fold' }, el('summary', {}, 'Let the AI improve it'), el('label', { class: 'field' }, el('span', { text: 'What should be better?' }), wish), el('div', { class: 'acts' }, button('Write it again', 'soft', improve))));
  window.classList.add('tall-sheet'); window.append(el('footer', {}, el('div', { class: 'ed-tools', role: 'group', 'aria-label': 'This line' }, Object.values(tools)), left, saves));

  // ---------- The lines ----------
  const textsOf = (block) => block.box ? [...block.box.querySelectorAll('textarea')].map((area) => area.value.trim()) : [];
  // What is sent: the texts of a block fill its numbers from the top. What is over goes behind the last number, and a number without a text is left out of the CV.
  function changes() {
    const out = { lines: [], added: [] };
    for (const block of blocks) {
      if (!block.rows) continue;
      const texts = textsOf(block), full = block.group ? texts : texts.filter(Boolean);
      block.numbers.forEach((n, at) => { const text = full[at] ?? ''; if (text !== block.rows[at].text) out.lines.push({ n, text }); });
      for (const text of full.slice(block.numbers.length)) if (text) out.added.push({ after: block.numbers.at(-1), text });
    }
    return out;
  }
  function count() {
    const { lines: some, added } = changes(), all = some.length + added.length;
    left.textContent = all ? all + ' changed' : 'Nothing changed'; saves.disabled = !all;
  }
  const blockOf = (row) => blocks.find(({ box }) => box?.contains(row));
  function point(back = false) {
    const block = blockOf(here), able = Boolean(block && !block.group);
    if (!block) here = null;
    for (const row of body.querySelectorAll('.is-here')) if (row !== here) row.classList.remove('is-here');
    here?.classList.add('is-here');
    tools.up.disabled = !able || !here.previousElementSibling; tools.down.disabled = !able || !here.nextElementSibling; tools.below.disabled = !able; tools.out.disabled = !here;
    if (back && here) here.querySelector('textarea').focus();
  }
  // A group of skills keeps its place, and a block its last line: there only the words go.
  function takeOut(row) {
    const block = blockOf(row);
    if (block.group || block.box.childElementCount === 1) { row.querySelector('textarea').value = ''; return; }
    here = row.nextElementSibling || row.previousElementSibling; row.remove();
  }
  body.addEventListener('focusin', ({ target }) => { here = target.closest('.ed-row'); point(); });
  function rowOf(block, text) {
    const area = el('textarea', { rows: 1, maxlength: most, value: text, 'data-line': block.rows.some(({ bullet }) => bullet) ? 'bullet' : 'line', 'data-part': block.group || block.part, 'data-also': block.group ? null : block.also.join('|'), 'data-list': block.group ? 'commas' : null, 'data-kind': 'cv', 'data-match': one.id, oninput: count });
    area.setAttribute('aria-label', (block.group || block.part) + ', line');
    return el('div', { class: 'ed-row' }, area);
  }
  function add(block, text, beside = null, before = false) { const row = rowOf(block, text); if (!beside) block.box.append(row); else if (before) beside.before(row); else beside.after(row); return row; }
  // A line changes its place only among the lines of its block. -> false: it stands there already
  function move(row, to) {
    const all = [...row.parentElement.children], at = all.indexOf(row), goal = { up: at - 1, down: at + 1, top: 0, bottom: all.length - 1 }[to];
    if (goal < 0 || goal >= all.length || goal === at) return false;
    if (goal < at) all[goal].before(row); else all[goal].after(row);
    return true;
  }
  for (const block of blocks) {
    if (block.head) body.append(el('h3', { text: block.head }));
    else if (block.fixed) body.append(el('p', { class: 'ed-fixed ' + block.fixed.kind, text: block.fixed.text }));
    else {
      block.box = el('div', { class: 'ed-block' });
      body.append(block.group ? el('div', { class: 'ed-group' }, el('b', { text: block.group }), block.box) : block.box);
      for (const line of block.rows) { add(block, again.get(line.n) ?? line.text); for (const more of triedNew) if (more.after === line.n) add(block, more.text); }
    }
  }
  // By voice: a line of its own beside this one, or this line at another place. back and again: for "undo" and "redo".
  body.addEventListener('gh:line', ({ target, detail }) => {
    const row = target.closest('.ed-row'), block = blockOf(row);
    if (detail.line !== undefined) {
      const fresh = add(block, detail.line, row, detail.start); mark(fresh); detail.node = fresh.querySelector('textarea');
      detail.back = () => { fresh.remove(); count(); return 'Taken back.'; }; detail.again = () => { if (detail.start) row.before(fresh); else row.after(fresh); mark(fresh); count(); return 'Done again.'; };
    } else {
      const next = row.nextElementSibling, box = row.parentElement, put = () => { if (next?.parentElement === box) next.before(row); else box.append(row); };
      if (block.group || !move(row, detail.move)) { detail.no = 'It stands there already.'; return; }
      mark(row); detail.back = () => { put(); mark(row); count(); return 'Taken back.'; }; detail.again = () => { move(row, detail.move); mark(row); count(); return 'Done again.'; };
    }
    count();
  });
  const mark = (row) => { here = row; point(); row.scrollIntoView({ block: 'nearest' }); row.classList.add('voice-hit'); setTimeout(() => row.classList.remove('voice-hit'), 1200); };

  // ---------- What is asked for ----------
  const said = ({ refused = [] }) => { if (refused.length) throw new Error(refused[0].why || 'This CV can not be changed just now.'); };
  async function save() {
    const some = changes();
    if (!some.lines.length && !some.added.length) return;
    said(await app.api('POST', path + '/edit', { ...some, takeBack: Boolean(one.approved) }));
    window.close(); toast('Saved. A computer builds the new CV of ' + first + ' and checks it.'); app.wake(); app.changed();
  }
  async function improve() {
    said(await app.api('POST', 'engine/orders', { customers: [one.customer], kind: 'cv', matchId: one.id, ...(wish.value.trim() ? { note: wish.value.trim() } : {}), takeBack: Boolean(one.approved) }));
    window.close(); toast('Asked. The new CV of ' + first + ' comes in a few minutes.'); app.wake(); app.changed();
  }
  count(); point();
  return window;
}
