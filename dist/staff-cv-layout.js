// "Layout" of a CV (staff-cv-panel.js): the space around the page, the font, sizes, colours and gaps, on its real pages. Loaded when somebody opens it.
//   layoutWindow(id, { saved })     the window for the CV with this id. saved(id, takenBack): a new version was made, and the approval was taken back
//   pageStarts(lines, heights, spaces, room)   where each page begins. Tested against the printed PDF in server/check-cv-layout.mjs
// The pages here and the files (server/cv-files.mjs) come from the same lines and measures: staff-cv-draw.js. The words never change in this window.
import { api, own } from '/portal-shared.js';
import { CV_FIELDS, CV_FONTS, CV_LAYOUT, cvBefore, cvCss, cvDraw, cvHeight, cvPaper, cvStyles, cvTree, layoutClean } from '/staff-cv-draw.js';
import { sampleDialog } from '/staff-cv-sample.js';
import { download } from '/staff-export.js';
import { act, el, fold, note, plural } from '/staff-customer-kit.js';

const PX = 96 / 72; // a point on the screen
// The PDF is printed three times as large (CV_PRINT_ZOOM, server/cv-files.mjs), and there a browser counts the paper in whole pixels and what stands on it in
// 64ths of one, always the smaller one. Counted the same here, a page that is full to a hair ends where it ends in the PDF.
const PRINTED = 3, HAIR = .03; // HAIR: what the roundings of a full page can come to, in pixels (measured in all fonts)
const onPaper = (points) => Math.floor(Math.round(points * 1000) / 1000 * PX * PRINTED * 64 + 1e-6) / 64 / PRINTED;
const WAIT = 90000; // a browser is started to print the PDF
const TURN = 5000; // longer than this only when another PDF was first (cvPrint, cv-files.mjs)
const same = (one, two) => CV_FIELDS.every(({ key }) => one[key] === two[key]);

// ---------- The pages ----------
// A line is never cut in two, a line marked "keep" stays with the next one, between two lines stands the larger of their two spaces, and none at the top of a page.
export function pageStarts(lines, heights, spaces, room) {
  const starts = [0];
  let first = 0, used = 0;
  for (let at = 0; at < lines.length; at += 1) {
    const gap = at === first ? 0 : Math.max(spaces[at - 1].after, spaces[at].before);
    if (at > first && used + gap + heights[at] > room - HAIR) {
      let cut = at;
      while (cut > first && lines[cut - 1].keep) cut -= 1;
      if (cut === first) cut = at; // longer than a page: it is cut here all the same
      starts.push(cut);
      [first, used, at] = [cut, 0, cut - 1];
    } else used += gap + heights[at];
  }
  return { starts, full: Math.min(1, used / room) };
}

// The letters that this computer may not have come with the site, the same that the PDF carries (scripts/cv-fonts.py).
const letters = new Map();
function lettersOf(layout) {
  const { file, called } = CV_FONTS[layout.font];
  if (!file) return null;
  if (!letters.has(file)) {
    letters.set(file, (async () => {
      const answer = await fetch('/staff-cv-font-' + file + '.txt', { credentials: 'same-origin' });
      if (!answer.ok) throw new Error('The font did not load.');
      const [, ...both] = (await answer.text()).split('\n').map((line) => line.trim());
      await Promise.all([[both[0], '400'], [both[1], '700']].map(async ([text, weight]) => { document.fonts.add(await new FontFace(called, Uint8Array.from(atob(text), (sign) => sign.charCodeAt(0)), { weight }).load()); }));
      return true;
    })().catch((error) => { letters.delete(file); throw error; }));
  }
  return letters.get(file);
}

const SHEETS = `:host { display: grid; justify-items: center; gap: 16px; position: relative; }
.measure { position: absolute; top: 0; left: 0; height: 0; overflow: hidden; visibility: hidden; }
.sheet { position: relative; width: 100%; overflow: hidden; border-radius: 3px; background: #fff; box-shadow: 0 1px 5px rgb(0 0 0 / 24%); }
.sheet > .cv { position: absolute; top: 0; left: 0; box-sizing: border-box; transform-origin: 0 0; }`;
// The links of a page do nothing here: a press on one would leave the dashboard.
const drawn = (part) => {
  if (typeof part === 'string') return document.createTextNode(part);
  const made = document.createElement(part.tag);
  if (part.cls) made.className = part.cls;
  made.append(...part.kids.map(drawn));
  return made;
};

function pagesView(page) {
  const host = el('div', { class: 'cvl-sheets' }), root = host.attachShadow({ mode: 'open' }), [fixed, look] = [new CSSStyleSheet(), new CSSStyleSheet()], measure = el('div', { class: 'measure cv', 'aria-hidden': 'true' }), sheets = [];
  fixed.replaceSync(SHEETS);
  root.adoptedStyleSheets = [look, fixed];
  root.append(measure);
  const scale = () => { for (const sheet of sheets) { const [cv, { width, height }] = [sheet.firstChild, sheet.paper], by = sheet.clientWidth / (width * PX); sheet.style.height = height * PX * by + 'px'; cv.style.transform = 'scale(' + by + ')'; } };
  new ResizeObserver(scale).observe(host);
  // How many pages a layout gives, and how full the last one is.
  function count(layout) {
    const lines = cvDraw(page, layout), styles = cvStyles(layout), paper = cvPaper(layout), nodes = cvTree(lines, layout, false).map(drawn);
    look.replaceSync(cvCss(layout));
    measure.style.width = (paper.width - paper.left - paper.right) * PX + 'px';
    measure.replaceChildren(...nodes);
    // The page says how many rows the words of a line take, and the measures say how high that is. A screen rounds heights and thin rules, each in its own way.
    const heights = lines.map((line, at) => {
      const words = nodes[at].matches('.l') ? nodes[at] : nodes[at].querySelector('.l'), rules = cvHeight(line, styles[line.t], layout, 0), one = cvHeight(line, styles[line.t], layout) - rules;
      return Math.max(1, Math.round((words.getBoundingClientRect().height - rules * PX) / (one * PX))) * onPaper(one) + onPaper(rules);
    });
    const spaces = lines.map((line) => ({ before: onPaper(cvBefore(line, styles[line.t], layout)), after: onPaper(styles[line.t].after) })), room = Math.round(paper.height * PX * PRINTED) / PRINTED - onPaper(paper.top) - onPaper(paper.bottom);
    return { ...pageStarts(lines, heights, spaces, room), nodes, paper };
  }
  function show(layout) {
    const { starts, full, nodes, paper } = count(layout);
    sheets.splice(0).forEach((sheet) => sheet.remove());
    for (const [at, start] of starts.entries()) {
      const words = nodes.slice(start, starts[at + 1]), cv = el('div', { class: 'cv' }, words), sheet = el('div', { class: 'sheet', role: 'group', 'aria-label': 'Page ' + (at + 1) }, cv), top = words[0]?.matches('.l') ? words[0] : words[0]?.querySelector('.l');
      if (at && top) top.style.marginTop = '0';
      Object.assign(cv.style, { width: paper.width * PX + 'px', height: paper.height * PX + 'px', padding: [paper.top, paper.right, paper.bottom, paper.left].map((side) => side * PX + 'px').join(' ') });
      sheet.paper = paper;
      sheets.push(sheet);
    }
    root.append(...sheets);
    scale();
    return { pages: starts.length, full };
  }
  return { host, show, count: (layout) => count(layout).starts.length };
}

// ---------- Fewer pages ----------
// What goes first is what nobody misses: the spaces, then the line spacing, then the margins, and the letters last. Never under what a person reads with ease.
const LEAST = { line: 1, top: 1, bottom: 1, left: 1.3, right: 1.3, text: 9.5, contact: 8.5, company: 9, job: 10, heading: 10.5, name: 16 };
const STEPS = [['less space between the lines', ['gapText', 'gapHeading', 'gapUnder', 'gapJob', 'gapBullet'], 7, (value) => value * .9], ['closer lines', ['line'], 8, (value) => value - .03], ['smaller margins', ['top', 'bottom', 'left', 'right'], 8, (value) => value - .1],
  ['smaller letters', ['text', 'contact', 'company', 'job', 'heading', 'name'], 6, (value) => value - .5]];
function* tighter(layout) {
  let now = layout;
  const done = [];
  for (const [words, keys, times, less] of STEPS) for (let step = 0; step < times; step += 1) {
    const next = { ...now };
    for (const key of keys) if (LEAST[key] === undefined || now[key] > LEAST[key]) next[key] = Math.max(LEAST[key] ?? 0, less(now[key]));
    const { layout: clean } = layoutClean(next);
    if (!clean || same(clean, now)) break;
    now = clean;
    if (!done.includes(words)) done.push(words);
    yield { layout: now, done };
  }
}

// ---------- The settings ----------
// A setting without an effect at this moment is not shown.
const NEEDS = { ruleWidth: (now) => now.rule !== 'none', ruleColour: (now) => now.rule !== 'none', colour2: (now) => now.first === 'company', bulletGap: (now) => now.bullet !== '' };
// As in Word, in centimetres: top, bottom, left, right.
const MARGINS = [['Narrow', [1.27, 1.27, 1.27, 1.27]], ['Moderate', [2.54, 2.54, 1.91, 1.91]], ['Normal', [2.54, 2.54, 2.54, 2.54]]], EDGES = ['top', 'bottom', 'left', 'right'];
const shown = (value) => String(Math.round(value * 100) / 100);

// One setting: { box, sync }. set(change) is called with what a person chose, sync(layout) shows a layout.
function control(field, set) {
  const { key, label, kind } = field, hint = field.hint ? el('small', { text: field.hint }) : null, put = (value) => set({ [key]: value });
  let input, box;
  if (kind === 'number') {
    const say = label + (field.unit ? ' in ' + { cm: 'centimetres', pt: 'points' }[field.unit] : ''), within = (value) => Math.min(field.max, Math.max(field.min, value));
    let now = 0;
    input = el('input', { type: 'number', min: field.min, max: field.max, step: 'any', inputmode: 'decimal', autocomplete: 'off', 'aria-label': say, 'data-key': key, onchange: () => { const value = input.valueAsNumber; if (Number.isFinite(value)) put(within(value)); else input.value = shown(now); } });
    // A press goes to the next round value: from 1.27 up to 1.3 and not to 1.37.
    const press = (by) => () => { const at = now / field.step, to = by > 0 ? Math.floor(at + 1.001) : Math.ceil(at - 1.001); put(within(Math.round(to * field.step * 1000) / 1000)); };
    const step = (sign, words, by) => el('button', { type: 'button', text: sign, 'aria-label': say + ': ' + words, 'data-step': key + sign, onclick: press(by) }), [less, more] = [step('−', 'less', -1), step('+', 'more', 1)];
    input.addEventListener('keydown', (event) => { const by = { ArrowUp: 1, ArrowDown: -1 }[event.key]; if (by) { event.preventDefault(); press(by)(); } });
    box = el('div', { class: 'cvl-field' }, el('span', { class: 'cvl-label', 'aria-hidden': 'true', text: label }), hint, el('div', { class: 'cvl-number' }, less, input, el('span', { 'aria-hidden': 'true', text: field.unit }), more));
    return { box, sync: (layout) => { now = layout[key]; input.value = shown(now); less.disabled = now <= field.min; more.disabled = now >= field.max; } };
  }
  if (kind === 'switch') {
    input = el('input', { type: 'checkbox', 'data-key': key, onchange: () => put(input.checked) });
    return { box: el('label', { class: 'crm-check cvl-switch' }, input, el('span', { text: label })), sync: (layout) => { input.checked = layout[key]; } };
  }
  if (kind === 'colour') {
    const code = el('span', { class: 'cvl-code' });
    input = el('input', { type: 'color', 'data-key': key, oninput: () => put(input.value.slice(1).toUpperCase()) });
    return { box: el('label', { class: 'cvl-field' }, el('span', { class: 'cvl-label', text: label }), hint, el('span', { class: 'cvl-colour' }, input, code)), sync: (layout) => { input.value = '#' + layout[key].toLowerCase(); code.textContent = '#' + layout[key]; } };
  }
  input = el('select', { 'data-key': key, onchange: () => put(input.value) }, field.choices.map((item) => el('option', { value: item.value, text: item.label })));
  return { box: el('label', { class: 'cvl-field' }, el('span', { class: 'cvl-label', text: label }), hint, input), sync: (layout) => { input.value = layout[key]; } };
}
function marginsControl(set) {
  const input = el('select', { 'data-key': 'margins', onchange: () => { const found = MARGINS.find(([name]) => name === input.value); if (found) set(Object.fromEntries(EDGES.map((edge, at) => [edge, found[1][at]]))); } }, el('option', { value: '', text: 'Own' }), MARGINS.map(([name]) => el('option', { value: name, text: name })));
  return { box: el('label', { class: 'cvl-field' }, el('span', { class: 'cvl-label', text: 'Margins' }), input), sync: (layout) => { input.value = MARGINS.find(([, sides]) => EDGES.every((edge, at) => sides[at] === layout[edge]))?.[0] || ''; } };
}

// ---------- The window ----------
const FILES = [['word', 'Word', '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ['pdf', 'PDF', '.pdf', 'application/pdf'], ['html', 'HTML', '.html', 'text/html'], ['tex', 'LaTeX', '.tex', 'application/x-tex']];

export function layoutWindow(id, { saved = () => {} } = {}) {
  const body = el('div', { class: 'cvl' }, note('Loading the pages…')), address = '/api/staff/cvs/' + encodeURIComponent(id);
  let leave = () => true;
  const dialog = sampleDialog('Layout', body, { leave: () => leave() });
  dialog.classList.add('cvl-dialog');
  const load = async () => {
    try { const model = await api(address + '/layout'); if (dialog.isConnected) leave = draw(model); }
    catch (error) { body.replaceChildren(el('p', { class: 'cd-said', role: 'alert', 'data-error': true, text: 'The layout did not load: ' + error.message }), act('Try again', () => { body.replaceChildren(note('Loading the pages…')); load(); })); }
  };

  function draw(model) {
    let layout = model.layout, kept = model.layout, past = [], busy = false, turn = 0;
    const view = pagesView(model.page), status = el('p', { class: 'cvl-pages-said', role: 'status' }), said = el('p', { class: 'cd-said', role: 'status', tabindex: '-1' }), fits = el('div', { class: 'cvl-fit' });
    const tell = (text, error = false) => { said.textContent = text; said.toggleAttribute('data-error', error); };
    const set = (change, words = '') => {
      const { layout: next } = layoutClean({ ...layout, ...change });
      if (!next || same(next, layout)) { sync(); return; }
      past = [...past, layout].slice(-50);
      layout = next;
      tell(words);
      sync();
      show();
    };
    const controls = new Map(), groups = CV_LAYOUT.map((group, at) => {
      const list = group.fields.map((field) => { const made = control(field, set); controls.set(field.key, made); return made.box; });
      if (group.id === 'page') { const made = marginsControl(set); controls.set('margins', made); list.unshift(made.box); }
      return fold(group.name, '', el('div', { class: 'cvl-fields' }, list), { open: at < (innerWidth > 760 ? 2 : 1) });
    });
    const begin = el('select', { 'data-key': 'begin', onchange: () => { const found = model.looks.find((look) => look.id === begin.value); if (found) set(found.layout); } }, el('option', { value: '', text: 'Own' }), model.looks.map((look) => el('option', { value: look.id, text: look.name })));
    const undo = act('Undo', () => { layout = past.pop(); tell(''); sync(); show(); }, { 'data-key': 'undo' });
    function sync() {
      for (const [key, made] of controls) { made.sync(layout); made.box.hidden = NEEDS[key] ? !NEEDS[key](layout) : false; }
      begin.value = model.looks.find((look) => same(look.layout, layout))?.id || '';
      undo.disabled = !past.length;
      if (save) save.disabled = busy || !model.print || same(layout, model.layout);
    }

    // The pages follow each change. A font comes a moment later the first time: until then the pages before it stay.
    async function show() {
      const mine = ++turn;
      try { await lettersOf(layout); } catch { tell('The font did not load, so the lines can break at other places here than in the files.', true); }
      if (mine !== turn || !dialog.isConnected) return;
      const { pages, full } = view.show(layout);
      status.textContent = (pages === 1 ? '1 page, ' : plural(pages, 'page') + ', the last one ') + Math.max(1, Math.round(full * 100)) + '% full';
      fits.replaceChildren(...[1, 2].filter((goal) => goal < pages).map((goal) => act('Fit on ' + plural(goal, 'page'), () => fit(goal))));
    }
    function fit(goal) {
      let found = null;
      for (const step of tighter(layout)) if (view.count(step.layout) <= goal) { found = step; break; }
      if (found) set(found.layout, 'On ' + plural(goal, 'page') + ' now: ' + found.done.join(', ') + '.');
      else { view.show(layout); tell('It does not fit on ' + plural(goal, 'page') + ' with letters that are easy to read. Take words out with "Edit".', true); }
      said.focus({ preventScroll: true });
    }

    // ---------- The files, and the new version ----------
    async function work(button, words, job) {
      if (busy) return;
      busy = true;
      ends.forEach((one) => { one.disabled = true; });
      tell(words);
      const waits = ['pdf', 'save'].includes(button.dataset.file) ? setTimeout(() => tell('The site makes one PDF every 20 seconds, so this one waits its turn. Up to half a minute.'), TURN) : null;
      try { await job(); } catch (error) { tell(error.message, true); }
      clearTimeout(waits);
      busy = false;
      ends.forEach((one) => { one.disabled = one.dataset.file === 'pdf' && !model.print; });
      sync();
      if (dialog.open && !dialog.contains(document.activeElement)) button.focus({ preventScroll: true });
    }
    const files = FILES.map(([kind, name, end, type]) => act(name, (event) => work(event.currentTarget, kind === 'pdf' ? 'The PDF is being printed…' : 'The file is being made…', async () => {
      const now = layout, answer = await fetch(own(address + '/files/' + kind), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ layout: now }), signal: AbortSignal.timeout(WAIT) }).catch(() => null);
      if (!answer?.ok) throw new Error((await answer?.json().catch(() => null))?.error || 'The file could not be made. Check your connection and try again.');
      download(await answer.arrayBuffer(), model.cv.filename.replace(/\.pdf$/i, '') + end, type);
      kept = now;
      tell(name + ' downloaded.');
    }), { 'data-file': kind, 'aria-label': 'Download as ' + name }));
    const save = model.no ? null : el('button', { type: 'button', class: 'button primary compact', text: model.takeBack ? 'Take the approval back and use it' : 'Use for this CV', 'data-file': 'save', onclick: (event) => work(event.currentTarget, 'The new version is being made…', async () => {
      const { cv } = await api(address + '/layout', { method: 'POST', data: { layout, ...(model.takeBack ? { takeBack: true } : {}) }, timeout: WAIT });
      kept = layout;
      dialog.close();
      await saved(cv.id, model.takeBack);
    }) });
    const ends = [...files, save].filter(Boolean);
    if (!model.print) files.find((one) => one.dataset.file === 'pdf').disabled = true;

    body.replaceChildren(
      el('div', { class: 'cvl-form', role: 'group', 'aria-label': 'Settings of the layout' }, el('div', { class: 'cvl-set' }, el('div', { class: 'cvl-top' }, el('label', { class: 'cvl-field' }, el('span', { class: 'cvl-label', text: 'Begin with' }), begin), undo), groups),
        el('div', { class: 'cvl-end' }, model.no ? note(model.no) : model.takeBack ? note('This role is approved. A new layout takes the approval back, and the team decides again.') : null, model.print ? null : note('No PDF can be made at this moment. The other files can.'),
          el('div', { class: 'cvl-files' }, el('span', { class: 'cvl-label', text: 'Download' }), files), save, said)),
      el('div', { class: 'cvl-view', tabindex: '0', role: 'group', 'aria-label': 'Pages of ' + model.cv.filename }, el('div', { class: 'cvl-bar' }, status, fits), view.host));
    sync();
    show();
    begin.focus({ preventScroll: true });
    return () => same(layout, kept) || window.confirm('The layout you chose is not used yet. Close anyway?');
  }
  load();
  return dialog;
}
