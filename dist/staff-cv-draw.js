// How a CV is drawn: from its words and a layout to its pages. One place for the page that the window "Layout" shows (staff-cv-layout.js) and for the
// files made from it: Word, PDF, HTML and LaTeX (server/cv-files.mjs), so that they all look alike. No page, no server and no import here: only text and numbers.
//   CV_LAYOUT                       every setting of a layout, in groups, with its bounds. The window draws its controls from it, the server checks with it
//   layoutOf(values, paper)         the layout that the values of a template mean (server/cv-templates.mjs)
//   layoutClean(raw)                { layout } with every setting inside its bounds, or { wrong: the name of the first one that is not }
//   cvDraw(page, layout)            the lines of the CV: page = { name, contact, source, sections }. source: the words as the tool sent them (cv_papers)
//   cvStyles(layout), cvBorder(layout), cvPaper(layout)   the measures of each kind of line, of the border and of the paper, in points
//   cvCss(layout), cvTree(lines, layout), cvMarkup(tree)  the same as a style sheet and as elements
// The words, the order and the measures are those of the tool (applyjet/tools/docstyle.py and md2docx_v7.py): keep them in step. What a layout adds (four
// margins, a border, the space between bullets and so on) starts at what the tool does.

export const CV_PAPERS = { A4: [595.28, 841.89], Letter: [612, 792] };
export const CM = 72 / 2.54; // points in a centimetre
// up, down: how far the letters of a font reach above and below the line in Word, as parts of the size. file: the font the page and the PDF carry with them,
// because the browser that prints does not have it (scripts/cv-fonts.py). The names behind it are fonts with letters as wide.
export const CV_FONTS = {
  Calibri: { up: .952, down: .269, file: 'sans', called: 'CV Sans', also: ['Carlito'], kind: 'sans-serif' },
  Arial: { up: .937, down: .212, file: 'plain', called: 'CV Plain', also: ['Liberation Sans', 'Arimo'], kind: 'sans-serif' },
  Georgia: { up: .917, down: .219, file: 'text', called: 'CV Text', also: ['Gelasio'], kind: 'serif' },
  Cambria: { up: .95, down: .222, file: 'serif', called: 'CV Serif', also: ['Caladea'], kind: 'serif' },
  Garamond: { up: .862, down: .263, file: 'garamond', called: 'CV Old Style', also: ['EB Garamond'], kind: 'serif' },
  Helvetica: { up: .937, down: .212, file: 'plain', called: 'CV Plain', also: ['Arial', 'Liberation Sans', 'Arimo'], kind: 'sans-serif' },
  'Times New Roman': { up: .933, down: .216, file: 'roman', called: 'CV Roman', also: ['Liberation Serif', 'Tinos'], kind: 'serif' },
  Verdana: { up: 1.005, down: .21, file: 'wide', called: 'CV Wide', also: ['DejaVu Sans'], kind: 'sans-serif' },
  'Trebuchet MS': { up: .939, down: .222, file: 'human', called: 'CV Human', also: ['Fira Sans'], kind: 'sans-serif' },
  'Palatino Linotype': { up: 1.05, down: .299, file: 'classic', called: 'CV Book', also: ['Palatino', 'TeX Gyre Pagella'], kind: 'serif' },
};

// ---------- The settings of a layout ----------
// round: a number is kept as a multiple of it (Word has half points for letters). step: how far one press of + or - goes.
const number = (key, label, min, max, step, unit, round = .01, hint) => ({ key, label, kind: 'number', min, max, step, unit, round, ...(hint ? { hint } : {}) });
const letters = (key, label, min, max) => number(key, label, min, max, .5, 'pt', .5);
const choice = (key, label, choices, hint) => ({ key, label, kind: 'choice', choices: choices.map(([value, words]) => ({ value, label: words })), ...(hint ? { hint } : {}) });
const onOff = (key, label) => ({ key, label, kind: 'switch' });
const colour = (key, label, hint) => ({ key, label, kind: 'colour', ...(hint ? { hint } : {}) });
export const CV_LAYOUT = [
  { id: 'page', name: 'Margins and paper', fields: [number('top', 'Top', .5, 5, .1, 'cm'), number('bottom', 'Bottom', .5, 5, .1, 'cm'), number('left', 'Left', .5, 5, .1, 'cm'), number('right', 'Right', .5, 5, .1, 'cm'),
    choice('paper', 'Paper', [['A4', 'A4'], ['Letter', 'Letter']])] },
  { id: 'border', name: 'Page border', fields: [choice('border', 'Line', [['none', 'None'], ['single', 'Single'], ['double', 'Double'], ['dashed', 'Dashed'], ['dotted', 'Dotted']]),
    choice('sides', 'Sides', [['all', 'All four'], ['ends', 'Top and bottom'], ['left', 'Left']]), number('borderWidth', 'Thickness', .5, 6, .5, 'pt', .25), colour('borderColour', 'Colour'),
    choice('borderFrom', 'Measured from', [['page', 'Paper edge'], ['text', 'Text']]), number('borderGap', 'Distance', 1, 31, 1, 'pt', 1)] },
  { id: 'text', name: 'Font and text', fields: [choice('font', 'Font', Object.keys(CV_FONTS).map((name) => [name, name])), letters('text', 'Text size', 8, 14), number('line', 'Line spacing', .9, 2, .05, ''),
    number('gapText', 'Space after a line', 0, 12, .5, 'pt', .1), choice('align', 'Alignment', [['left', 'Left'], ['justify', 'Justified']]), colour('ink', 'Colour of the text')] },
  { id: 'top', name: 'Name and contact', fields: [letters('name', 'Name size', 12, 36), choice('nameAlign', 'Position', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]), onOff('nameCaps', 'Name in capitals'),
    letters('contact', 'Contact size', 7, 14), onOff('links', 'Links can be clicked'), colour('strong', 'Colour of the name and the job titles'), colour('quiet', 'Colour of places and dates')] },
  { id: 'headings', name: 'Headings', fields: [letters('heading', 'Heading size', 8, 20), colour('colour', 'Colour of the headings'), onOff('caps', 'Headings in capitals'), number('track', 'Space between letters', 0, 3, .1, 'pt', .05),
    choice('rule', 'Line', [['none', 'None'], ['under', 'Under'], ['over', 'Above'], ['both', 'Both']]), number('ruleWidth', 'Thickness of the line', .25, 3, .25, 'pt', .25), choice('ruleColour', 'Colour of the line', [['heading', 'As the heading'], ['grey', 'Light grey']]),
    number('gapHeading', 'Space above', 0, 30, 1, 'pt', .1), number('gapUnder', 'Space below', 0, 15, .5, 'pt', .1)] },
  { id: 'jobs', name: 'Jobs', fields: [choice('first', 'First line of a job', [['title', 'Job title'], ['company', 'Company']]), letters('job', 'Job title size', 8, 16), letters('company', 'Company size', 8, 16), colour('colour2', 'Colour of the companies', 'Only where the company stands first'),
    choice('dates', 'Dates', [['right', 'On the right'], ['inline', 'In the line']]), number('gapJob', 'Space above a job', 0, 20, .5, 'pt', .1), onOff('keep', 'Keep the bullets of a job on one page')] },
  { id: 'bullets', name: 'Bullets', fields: [choice('bullet', 'Sign', [['•', '•'], ['–', '–'], ['·', '·'], ['›', '›'], ['»', '»'], ['', 'None']]), number('bulletAt', 'Indent', 0, 2, .05, 'cm'), number('bulletGap', 'From sign to text', .2, 1.5, .05, 'cm', .005),
    number('gapBullet', 'Space between bullets', 0, 10, .5, 'pt', .1)] },
];
export const CV_FIELDS = CV_LAYOUT.flatMap((group) => group.fields);
const rounded = (value, to) => Math.round(Math.round(value / to) * to * 1000) / 1000;

export function layoutClean(raw) {
  const layout = {};
  for (const field of CV_FIELDS) {
    const value = raw?.[field.key];
    const good = field.kind === 'number' ? typeof value === 'number' && value >= field.min && value <= field.max : field.kind === 'switch' ? typeof value === 'boolean'
      : field.kind === 'colour' ? typeof value === 'string' && /^[0-9a-f]{6}$/i.test(value) : field.choices.some((item) => item.value === value);
    if (!good) return { wrong: field.label };
    layout[field.key] = field.kind === 'number' ? rounded(value, field.round) : field.kind === 'colour' ? value.toUpperCase() : value;
  }
  return { layout };
}

const SPACE = { tight: [1, .75], normal: [1.15, 1], airy: [1.3, 1.4] };
// paper: for the value "auto", which follows the country of the job.
export function layoutOf(values, paper = 'A4') {
  const said = (key, other) => values?.['resume.' + key] ?? other, company = said('layout') === 'company', [line, gap] = SPACE[said('space')] || SPACE.normal;
  const top = said('margin.top', 1.5), side = said('margin.side', 1.7), ink = said('color', '000000'), text = said('size.body', 10.5);
  const raw = {
    top, bottom: top, left: side, right: side, paper: ['A4', 'Letter'].includes(said('page')) ? said('page') : paper === 'Letter' ? 'Letter' : 'A4',
    border: 'none', sides: 'all', borderWidth: 1, borderColour: '000000', borderFrom: 'page', borderGap: 20,
    font: CV_FONTS[said('font')] ? said('font') : 'Calibri', text, line: company ? line * .94 : line, gapText: 2 * gap, align: 'left', ink: company ? '2B2B2B' : '000000',
    name: said('size.name', 20), nameAlign: said('name_align') === 'left' ? 'left' : 'center', nameCaps: !company, contact: said('size.contact', 9.5), links: true, strong: company ? '1A1A2E' : '000000', quiet: company ? '666666' : '333333',
    heading: said('size.heading', 12), colour: ink, caps: said('heading_caps', true), track: company ? .8 : 0, rule: said('heading_line', true) ? 'under' : 'none', ruleWidth: .75, ruleColour: company ? 'grey' : 'heading', gapHeading: (company ? 9 : 8) * gap, gapUnder: (company ? 4 : 3) * gap,
    first: company ? 'company' : 'title', job: said('size.job', 11), company: said('size.company', 10), colour2: said('color2', '000000'), dates: 'right', gapJob: (company ? 7 : 5) * gap, keep: true,
    bullet: '•', bulletAt: company ? .15 : 0, bulletGap: company ? .4 : .635, gapBullet: 0,
  };
  for (const field of CV_FIELDS) if (field.kind === 'number') raw[field.key] = Math.min(field.max, Math.max(field.min, raw[field.key]));
  return layoutClean(raw).layout;
}

// ---------- The words ----------
// Which section a heading belongs to, by its words. "Education & Certifications" belongs to two.
const WORDS = { summary: /summary|profile|objective|about me/i, skills: /skill|competenc|expertise/i, experience: /experience|employment|(?:work|career) history/i, projects: /project/i, education: /educat|qualification|academic/i, certifications: /certif|licen[cs]e|training|course/i };
export const cvSectionKeys = (title) => Object.keys(WORDS).map((key) => [key, title.search(WORDS[key])]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]).map(([key]) => key);
const STOP = /^key optimi[sz]ations?\b/i;
// A CV never names a visa or a work permit: a sentence that does is left out, as the tool leaves it out.
const PERMIT = /\b(?:stamp\s?(?:1\s?g?|2|3|4)|h-?1b|(?:hold|have)\s+an?\s+(?:[\w-]+\s+){0,2}(?:visa|permit)|work(?:ing)?\s+(?:permit|visa|rights)|(?:student|graduate|work|valid|critical skills)\s+(?:visa|permit)|visa\s+(?:status|sponsorship|required|holder|support)|right\s+to\s+work|(?:work|employment)\s+authori[sz]ation|(?:eligible|authori[sz]ed|permission)\s+to\s+work)\b/i;
const cleaned = (text) => (PERMIT.test(text) ? (text.match(/.+?(?:[.!?](?=\s|$)\s*|$)/g) || []).filter((part) => !PERMIT.test(part)).join('').trim() : text);
const BAR = '  |  ', cells = (text) => text.split('|').map((part) => part.trim());

function headlineOf(lines) {
  for (const line of lines) {
    if (line.startsWith('## ')) break;
    const found = /^\s*\**headline\s*:\**\s*(.+?)\**\s*$/i.exec(line);
    if (found) return cleaned(found[1]);
  }
  return '';
}

// Where the company stands first: co (company, dates) and then job (title, place), proj (project, what it was), row (degree, school, dates), comp (the strongest skills).
function dressed(items, key) {
  const out = [];
  for (let at = 0; at < items.length; at += 1) {
    const item = items[at], next = items[at + 1], parts = cells(item.x);
    if (item.t === 'job' && next?.t === 'co') {
      const [company, ...place] = next.x.split(BAR);
      out.push({ t: 'co', x: company, right: next.right }, { t: 'job', x: item.x, more: place.join(BAR) });
      at += 1;
      continue;
    }
    const project = item.t === 'li' && key === 'projects' ? /^\*\*(.+?)(?:\s*\(([^()]+)\))?\s*:?\s*\*\*\s*:?\s*(.*)$/.exec(item.x) : null;
    if (project?.[3]) out.push({ t: 'proj', x: project[1], more: project[2] || '' }, { t: 'p', x: project[3] });
    else if (item.t === 'li' && ['education', 'certifications'].includes(key) && parts.length > 1) {
      const right = parts.length > 2 || /\d{4}/.test(parts.at(-1)) ? parts.pop() : '';
      out.push({ t: 'row', x: parts[0], more: parts.slice(1).join(BAR), right });
    } else if (item.t === 'li' && key === 'skills') out.push({ ...item, t: 'p' });
    else if (item.t === 'p' && key === 'skills' && parts.length > 2) out.push({ t: 'comp', x: parts.join(BAR) });
    else out.push(item);
  }
  return out.map((item, at) => (at === 0 && ['co', 'proj'].includes(item.t) ? { ...item, first: true } : item.t === 'job' && out[at - 1]?.t !== 'co' ? { ...item, alone: true } : item));
}

// Characters that nobody sees, such as a soft hyphen out of a pasted text, never go into a file: a reader of traces (server/file-traces.mjs) stops it for them.
const HIDDEN = /[\u00ad\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]|\udb40[\udc00-\udc7f]|(?<=[\u0000-\u024f])[\u200c\u200d]|[\u200c\u200d](?=[\u0000-\u024f])/g;
export const cvSeen = (text) => String(text || '').normalize('NFC').replace(HIDDEN, '');
const plainRun = (text, more = {}) => ({ x: text.replaceAll('**', ''), ...more });
const boldRuns = (text) => text.split(/\*\*(.+?)\*\*/).map((part, at) => ({ x: part, ...(at % 2 ? { bold: true } : {}) })).filter((run) => run.x);
// The address behind a contact detail, or null. The phone number has none: it would be a guess how to dial it.
function addressOf(text) {
  if (/^[^\s@/]+@[^\s@/]+\.[a-z]{2,}$/i.test(text)) return 'mailto:' + text;
  return /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?$/i.test(text) ? (/^https?:/i.test(text) ? text : 'https://' + text) : null;
}
const contactRuns = (text, links) => text.split(/(\s*[|·,]\s+|\s+-\s+)/).filter(Boolean).map((part) => { const address = links ? addressOf(part.trim()) : null; return { x: part, ...(address ? { href: address } : {}) }; });

// sections: { off: [keys that are switched off], names: { key: another heading }, order: [keys] or null }
export function cvDraw({ name, contact, source, sections = {} }, layout) {
  const lines = cvSeen(source).replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd()).filter((line) => line.trim()), company = layout.first === 'company';
  const { off = [], names = {}, order = null } = sections, found = [];
  let part = null, last = '';
  for (const line of lines) {
    if (line.startsWith('## ')) {
      const title = line.slice(3).trim();
      if (STOP.test(title)) break;
      found.push(part = { title, keys: cvSectionKeys(title), items: [] });
      last = '';
      continue;
    }
    if (!part) continue;
    const bullet = /^\s{0,3}[-*•]\s+(.*)$/.exec(line), head = /^#{3,}\s+(.*)$/.exec(line);
    let item = { t: 'p', x: line };
    if (bullet) item = { t: 'li', x: bullet[1] };
    else if (head || /^\*\*.+\*\*$/.test(line)) item = { t: 'job', x: (head ? head[1] : line).replace(/^\*+|\*+$/g, '') };
    else if (last === 'job' && line.split('|').length > 2) { const parts = cells(line), right = parts.pop(); item = { t: 'co', x: parts.join(BAR), right }; }
    last = item.t;
    const text = cleaned(item.x);
    if (text) part.items.push({ ...item, x: text });
  }
  let shown = found.filter((section) => !section.keys.length || section.keys.some((key) => !off.includes(key)));
  if (order) {
    const place = (section) => { const at = section.keys.length ? order.indexOf(section.keys[0]) : -1; return at < 0 ? 99 : at; };
    shown = shown.map((section, at) => ({ section, at, place: place(section) })).sort((a, b) => a.place - b.place || a.at - b.at).map((item) => item.section);
  }
  const headline = company ? headlineOf(lines) : '', person = cvSeen(name).trim();
  const out = [{ t: 'name', runs: [plainRun(layout.nameCaps ? person.toUpperCase() : person)] }];
  if (headline) out.push({ t: 'head', runs: [plainRun(headline.toUpperCase())] });
  if (contact) out.push({ t: 'contact', runs: contactRuns(cvSeen(contact), layout.links) });
  for (const section of shown) {
    const title = section.keys.length === 1 && names[section.keys[0]] || section.title;
    out.push({ t: 'h', runs: [plainRun(layout.caps ? title.toUpperCase() : title)] });
    for (const item of company ? dressed(section.items, section.keys[0] || '') : section.items) {
      const strong = ['job', 'proj', 'co'].includes(item.t) && !(item.t === 'co' && !company) || (item.t === 'row' && section.keys.includes('education'));
      const runs = ['li', 'p', 'comp'].includes(item.t) ? boldRuns(item.x) : [plainRun(item.x, strong ? { bold: true } : {})];
      if (item.more) runs.push({ x: BAR + item.more, quiet: true });
      if (item.right && layout.dates === 'inline') runs.push({ x: BAR + item.right, quiet: true });
      out.push({ t: item.t, runs, ...(item.right && layout.dates === 'right' ? { right: item.right } : {}), ...(item.first ? { first: true } : {}), ...(item.alone ? { alone: true } : {}) });
    }
  }
  // keep: stays on the page of the next line.
  return out.map((line, at) => { const next = out[at + 1]; return next && (['h', 'job', 'co', 'proj'].includes(line.t) || (layout.keep && line.t === 'li' && next.t === 'li')) ? { ...line, keep: true } : line; });
}

// ---------- The measures ----------
const GREY = 'D9D9D9';
export const cvPaper = (layout) => { const [width, height] = CV_PAPERS[layout.paper]; return { width, height, top: layout.top * CM, bottom: layout.bottom * CM, left: layout.left * CM, right: layout.right * CM }; };
// Each kind of line: its size, and the space before and after it in points. Between two lines Word leaves the larger of the two spaces, never both: so do the
// page (margins that meet become one) and LaTeX (\addvspace). over, under: the rules of a heading.
export function cvStyles(layout) {
  const company = layout.first === 'company', small = layout.gapText / 2, { quiet } = layout;
  const rule = { width: layout.ruleWidth, gap: company ? 3 : 1, colour: layout.ruleColour === 'grey' ? GREY : layout.colour };
  const text = { size: layout.text, colour: layout.ink, before: 0, after: layout.gapText, align: layout.align };
  const styles = {
    name: { size: layout.name, bold: true, colour: layout.strong, before: 0, after: small, align: layout.nameAlign },
    head: { size: layout.heading + .5, bold: true, colour: layout.colour, before: small, after: 5 * small, align: layout.nameAlign, track: layout.track, under: { width: 1.5, gap: 3, colour: layout.colour } },
    contact: { size: layout.contact, colour: company ? quiet : layout.ink, before: 0, after: company ? 0 : 1.5 * layout.gapText, align: layout.nameAlign },
    h: { size: layout.heading, bold: true, colour: layout.colour, before: layout.gapHeading, after: layout.gapUnder, align: 'left', track: layout.track, over: ['over', 'both'].includes(layout.rule) ? rule : null, under: ['under', 'both'].includes(layout.rule) ? rule : null },
    job: company ? { size: layout.job, colour: layout.strong, before: small, after: layout.gapText, align: 'left' } : { size: layout.job, colour: layout.strong, before: layout.gapJob, after: 0, align: 'left' },
    co: company ? { size: layout.company, colour: layout.colour2, before: layout.gapJob, after: 0, align: 'left' } : { size: layout.company, colour: quiet, before: 0, after: layout.gapText, align: 'left' },
    proj: { size: layout.job, colour: layout.colour2, before: layout.gapJob * 5 / 7, after: small, align: 'left' },
    row: { size: layout.text, colour: layout.ink, before: 0, after: layout.gapText, align: 'left' },
    li: { ...text, after: layout.gapBullet },
    p: text,
    comp: { ...text, colour: layout.colour, align: 'left' },
  };
  // The quiet words in a line (a place, dates) have the size of the text where the company stands first, else that of their line.
  for (const style of Object.values(styles)) style.quiet = { size: company ? layout.text : style.size, colour: quiet };
  return styles;
}
// The space above one line: a first company stands right under its heading, a job title without a company has the space of a company.
export const cvBefore = (line, style, layout) => (line.first ? 0 : line.alone && layout.first === 'company' ? layout.gapJob : style.before);
export const cvLineHeight = (layout) => { const { up, down } = CV_FONTS[layout.font]; return Math.round(layout.line * (up + down) * 10000) / 10000; };
// The size that a line has its height from: as in Word the largest of its letters, also when those are the quiet ones.
const cvTall = (line, style) => (line.right || line.runs.some((run) => run.quiet) ? Math.max(style.size, style.quiet.size) : style.size);
// How high a line stands in points when its words take so many rows: with the rules of a heading, without the space around it.
export function cvHeight(line, style, layout, rows = 1) {
  const rules = [style.over, style.under].reduce((sum, rule) => sum + (rule ? rule.gap + rule.width : 0), 0);
  return rows * cvLineHeight(layout) * cvTall(line, style) + rules;
}

// The border: where it stands from each edge of the paper, never over the text and never outside the paper. space: whole points, as Word has them.
const SIDES = { all: ['top', 'right', 'bottom', 'left'], ends: ['top', 'bottom'], left: ['left'] };
export function cvBorder(layout) {
  if (layout.border === 'none') return null;
  const paper = cvPaper(layout), wide = layout.border === 'double' ? 3 * layout.borderWidth : layout.borderWidth, sides = {};
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const space = Math.max(0, Math.min(layout.borderGap, Math.floor(paper[side] - wide)));
    sides[side] = { space, inset: layout.borderFrom === 'text' ? paper[side] - space - wide : space, on: SIDES[layout.sides].includes(side) };
  }
  return { style: layout.border, width: layout.borderWidth, wide, colour: layout.borderColour, from: layout.borderFrom, sides };
}

// ---------- As a style sheet and elements ----------
const pt = (value) => Math.round(value * 1000) / 1000 + 'pt';
export const cvFamily = (layout) => { const font = CV_FONTS[layout.font]; return [...(font.called ? [font.called] : []), layout.font, ...font.also].map((name) => '"' + name + '"').join(', ') + ', ' + font.kind; };
export function cvCss(layout) {
  const styles = cvStyles(layout), border = cvBorder(layout), rules = [];
  const height = cvLineHeight(layout), { up, down } = CV_FONTS[layout.font], at = layout.bulletAt * CM, gap = layout.bulletGap * CM;
  rules.push(`.cv { color: #${layout.ink}; font: 400 ${pt(layout.text)}/${height} ${cvFamily(layout)}; font-kerning: normal; font-variant-ligatures: none; letter-spacing: 0; text-rendering: geometricPrecision; hyphens: manual; overflow-wrap: break-word; -webkit-text-size-adjust: 100%; -webkit-print-color-adjust: exact; print-color-adjust: exact; }`,
    '.cv :is(h1, h2, h3, p, ul, li) { max-width: none; margin: 0; padding: 0; color: inherit; font: inherit; list-style: none; }', '.cv a { color: inherit; text-decoration: none; }', '.cv b { font-weight: 700; }',
    '.cv .l { white-space: pre-wrap; break-inside: avoid; }', '.cv .keep { break-after: avoid; }', '.cv .two { display: flex; align-items: flex-start; justify-content: space-between; gap: 1em; }', '.cv .two .r { flex: none; max-width: 60%; text-align: right; }',
    // Bold and quiet words stand in a line and never make it higher. Without this a browser rounds the letters of each font for itself, and the same line is
    // a pixel higher on one computer than on another: the pages would not break where the window shows it.
    '.cv .l :is(a, b, i, .q:not(.r)) { line-height: 0; }');
  for (const [name, style] of Object.entries(styles)) {
    rules.push(`.cv .${name} { margin: ${pt(style.before)} 0 ${pt(style.after)}; color: #${style.colour}; font-size: ${pt(style.size)}; line-height: ${pt(height * style.size)}; text-align: ${style.align};${style.bold ? ' font-weight: 700;' : ''}${style.track ? ` letter-spacing: ${pt(style.track)};` : ''} }`);
    if (style.over || style.under) rules.push(`.cv .${name} span { display: block;${style.over ? ` padding-top: ${pt(style.over.gap)}; border-top: ${pt(style.over.width)} solid #${style.over.colour};` : ''}${style.under ? ` padding-bottom: ${pt(style.under.gap)}; border-bottom: ${pt(style.under.width)} solid #${style.under.colour};` : ''} }`);
    if (style.quiet.size !== style.size || style.quiet.colour !== style.colour) rules.push(`.cv .${name} .q { color: #${style.quiet.colour}; font-size: ${pt(style.quiet.size)}; }`);
    if (style.quiet.size > style.size) rules.push(`.cv .${name}.tall { line-height: ${pt(height * style.quiet.size)}; }`);
    // What stands on the right is as high as the line, so letters of another size come up or down to stand on it. With margins: a place of its own (position)
    // would put the dates behind all other words of the page in the PDF, where a program that reads CVs loses them.
    const lower = (up - down) / 2 * (style.size - style.quiet.size);
    if (lower) rules.push(`.cv .${name} .r { margin: ${pt(lower)} 0 ${pt(-lower)}; }`);
  }
  rules.push(layout.bullet ? `.cv .li { padding-left: ${pt(at + gap)}; text-indent: ${pt(-gap)}; }` : `.cv .li { padding-left: ${pt(at)}; }`, `.cv .li i { display: inline-block; width: ${pt(gap)}; font-style: normal; text-align: left; text-indent: 0; white-space: pre; }`,
    '.cv .first { margin-top: 0; }', `.cv .alone { margin-top: ${pt(layout.gapJob)}; }`);
  if (border) {
    const line = { single: 'solid', double: 'double', dashed: 'dashed', dotted: 'dotted' }[border.style];
    rules.push(`.cv .frame { box-sizing: border-box; ${Object.entries(border.sides).map(([side, { inset, on }]) => `${side}: ${pt(inset)}; border-${side}: ${on ? `${pt(border.wide)} ${line} #${border.colour}` : '0'};`).join(' ')} pointer-events: none; }`);
  }
  return rules.join('\n');
}

// A line as { tag, cls, kids }, kids: texts and more of them. grouped: the bullets of a job in one list, as a reader wants them; the window takes each line alone.
export function cvTree(lines, layout, grouped = true) {
  const tag = { name: 'h1', h: 'h2', job: layout.first === 'title' ? 'h3' : 'p', co: layout.first === 'company' ? 'h3' : 'p', proj: 'h3' }, styles = cvStyles(layout), out = [];
  for (const line of lines) {
    const style = styles[line.t];
    const kids = line.runs.map((run) => {
      const text = run.href ? { tag: 'a', href: run.href, kids: [run.x] } : run.x, heavy = run.bold && !style.bold;
      return heavy ? { tag: 'b', kids: [text] } : run.quiet ? { tag: 'span', cls: 'q', kids: [text] } : text;
    });
    const cls = ['l', line.t, ...(line.keep ? ['keep'] : []), ...(line.first ? ['first'] : []), ...(line.alone && layout.first === 'company' ? ['alone'] : []), ...(line.right ? ['two'] : []), ...(cvTall(line, style) > style.size ? ['tall'] : [])].join(' ');
    if (line.t === 'li') {
      const item = { tag: 'li', cls, kids: [...(layout.bullet ? [{ tag: 'i', kids: [layout.bullet + ' '] }] : []), ...kids] };
      if (grouped && out.at(-1)?.tag === 'ul') out.at(-1).kids.push(item); else out.push({ tag: 'ul', kids: [item] });
    } else if (line.right) out.push({ tag: tag[line.t] || 'p', cls, kids: [{ tag: 'span', kids }, { tag: 'span', cls: 'q r', kids: [line.right] }] });
    else out.push({ tag: tag[line.t] || 'p', cls, kids: style.over || style.under ? [{ tag: 'span', kids }] : kids });
  }
  return out;
}
const safe = (text) => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const cvMarkup = (tree) => tree.map((node) => (typeof node === 'string' ? safe(node) : `<${node.tag}${node.cls ? ` class="${node.cls}"` : ''}${node.href ? ` href="${safe(node.href)}"` : ''}>${cvMarkup(node.kids)}</${node.tag}>`)).join('');
