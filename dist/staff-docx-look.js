// The look of a CV out of a Word file (.docx), read in this browser: "Read a Word file" in a template (staff-cv-templates.js). The file is not sent
// anywhere and nothing of its words is kept. What comes out are values of the settings a template has, each one a choice of its list.
//   readLook(file, catalogue)   -> { values, found: [text], lost: [text] }. Throws an error with words for the page when it cannot be read.
// A .docx is a zip with XML in it. The page forbids scripts to turn text into a document (Trusted Types), so the XML is read by a few lines of our own.
export const MOST = 2 * 1024 * 1024; // of the file
const MOST_PART = 12 * 1024 * 1024; // of one part once it is unpacked, so a small file cannot fill the memory
const NOT_WORD = 'This is not a Word file (.docx). Open it in Word and save it as .docx first.';
const LOCKED = 'This file has a password or is an old Word file (.doc). Open it in Word, take the password away and save it as .docx.';
const DAMAGED = 'The file is damaged. Open it in Word, save it again and try once more.';
const problem = (text) => Object.assign(new Error(text), { told: true });

// ---------- The zip ----------
async function unzip(file) {
  if (file.size > MOST) throw problem('The file is larger than 2 MB. Take the pictures out of it and try again.');
  const bytes = new Uint8Array(await file.arrayBuffer()), data = new DataView(bytes.buffer), names = new TextDecoder();
  if (bytes.length > 8 && data.getUint32(0) === 0xd0cf11e0) throw problem(LOCKED); // Word puts a file with a password into this older kind of file
  let end = bytes.length - 22;
  while (end >= 0 && data.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw problem(NOT_WORD);
  const parts = new Map();
  try {
    for (let left = data.getUint16(end + 10, true), at = data.getUint32(end + 16, true); left > 0; left -= 1) {
      if (data.getUint32(at, true) !== 0x02014b50) break;
      const long = data.getUint16(at + 28, true), start = data.getUint32(at + 42, true);
      parts.set(names.decode(bytes.subarray(at + 46, at + 46 + long)), { how: data.getUint16(at + 10, true), size: data.getUint32(at + 20, true), start: start + 30 + data.getUint16(start + 26, true) + data.getUint16(start + 28, true) });
      at += 46 + long + data.getUint16(at + 30, true) + data.getUint16(at + 32, true);
    }
  } catch { throw problem(NOT_WORD); }
  if (!parts.has('word/document.xml')) throw problem(NOT_WORD);
  const read = async (name) => {
    const part = parts.get(name);
    if (!part) return '';
    const packed = bytes.subarray(part.start, part.start + part.size);
    if (part.how === 0) return new TextDecoder().decode(packed);
    const flow = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), text = new TextDecoder();
    let out = '', total = 0;
    try {
      for (;;) {
        const { done, value } = await flow.read();
        if (done) return out + text.decode();
        total += value.length;
        if (total > MOST_PART) break;
        out += text.decode(value, { stream: true });
      }
    } catch { throw problem(DAMAGED); }
    flow.cancel();
    throw problem('The file holds too much. A CV of a few pages is enough.');
  };
  return { names: [...parts.keys()], read };
}

// ---------- The XML: elements by their name without its prefix ----------
// A "<" never stands inside a tag, so each pattern stops at the next one. Without that a small broken file held the page for minutes.
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (text) => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, number, name) => { const code = hex ? parseInt(hex, 16) : Number(number); return name ? SIGNS[name] ?? all : code <= 0x10ffff ? String.fromCodePoint(code) : ''; });
function tree(xml) {
  const top = { name: '', at: {}, kids: [], text: '' }, open = [top];
  for (const [, close, name, inside, single, text] of xml.matchAll(/<!--[\s\S]*?(?:-->|$)|<(?:\?[^<>]*|![^<>]*|(\/?)([\w:.-]+)((?:\s(?:[^<>"']|"[^"<]*"|'[^'<]*')*?)?)(\/?))>|([^<]+)/g)) {
    const now = open.at(-1);
    if (text !== undefined) { now.text += plain(text); continue; }
    if (!name) continue;
    if (close) { if (open.length > 1) open.pop(); continue; }
    const made = { name: name.replace(/^.*:/, ''), at: Object.fromEntries(Array.from((inside || '').matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g), ([, key, one, two]) => [key.replace(/^.*:/, ''), plain(one ?? two)])), kids: [], text: '' };
    now.kids.push(made);
    if (!single) open.push(made);
  }
  return top;
}
const kid = (node, ...path) => path.reduce((now, name) => now?.kids.find((one) => one.name === name), node);
function* all(node, name, not = '') { for (const one of node?.kids || []) { if (one.name === not) continue; if (one.name === name) yield one; yield* all(one, name, not); } }
const on = (node) => Boolean(node) && !['0', 'false', 'off', 'none'].includes(node.at.val ?? '1');

// ---------- What a paragraph looks like ----------
function looks(styles, theme) {
  const byId = new Map([...all(styles, 'style')].map((style) => [style.at.styleId, style])), standard = [...byId.values()].find((style) => style.at.type === 'paragraph' && on({ at: { val: style.at.default ?? '0' } }));
  const themed = (word) => kid([...all(theme, /^major/.test(word) ? 'majorFont' : 'minorFont')][0], 'latin')?.at.typeface;
  const chain = (id) => { const out = []; for (let style = byId.get(id); style && !out.includes(style) && out.length < 12; style = byId.get(kid(style, 'basedOn')?.at.val)) out.unshift(style); return out; };
  const run = (into, pr) => {
    const fonts = kid(pr, 'rFonts')?.at, size = Number(kid(pr, 'sz')?.at.val), color = kid(pr, 'color')?.at.val;
    if (fonts?.asciiTheme || fonts?.ascii) into.font = (fonts.asciiTheme && themed(fonts.asciiTheme)) || fonts.ascii || into.font;
    if (size > 0) into.size = size / 2;
    if (color) into.color = /^[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : '000000';
    for (const [name, key] of [['b', 'bold'], ['caps', 'caps']]) if (kid(pr, name)) into[key] = on(kid(pr, name));
  };
  const block = (into, pr) => {
    const gap = kid(pr, 'spacing')?.at, border = kid(pr, 'pBdr', 'bottom');
    if (kid(pr, 'jc')) into.align = kid(pr, 'jc').at.val;
    if (gap?.line && (gap.lineRule ?? 'auto') === 'auto') into.line = Number(gap.line) / 240;
    if (border) into.rule = on(border) && border.at.val !== 'nil';
    if (kid(pr, 'numPr')) into.list = kid(pr, 'numPr', 'numId')?.at.val !== '0';
  };
  const base = {};
  const first = kid(styles, 'styles', 'docDefaults');
  run(base, kid(first, 'rPrDefault', 'rPr')); block(base, kid(first, 'pPrDefault', 'pPr'));
  return (paragraph) => {
    const pr = kid(paragraph, 'pPr'), out = { size: 10, font: 'Times New Roman', color: '000000', line: 1, ...base }, id = kid(pr, 'pStyle')?.at.val ?? standard?.at.styleId;
    for (const style of chain(id)) { run(out, kid(style, 'rPr')); block(out, kid(style, 'pPr')); }
    out.style = kid(byId.get(id), 'name')?.at.val || '';
    block(out, pr);
    const shares = [];
    for (const piece of all(paragraph, 'r', 'txbxContent')) {
      const text = piece.kids.map((one) => (one.name === 't' ? one.text : ['tab', 'br'].includes(one.name) ? ' ' : '')).join('');
      if (!text) continue;
      const mine = { ...out, text };
      for (const style of chain(kid(piece, 'rPr', 'rStyle')?.at.val)) run(mine, kid(style, 'rPr'));
      run(mine, kid(piece, 'rPr'));
      shares.push(mine);
    }
    // The look of most of its letters.
    const words = shares.map((one) => one.text).join(''), most = shares.sort((a, b) => b.text.trim().length - a.text.trim().length)[0];
    return { ...out, ...most, bold: shares.some((one) => one.bold), text: words.replace(/\s+/g, ' ').trim() };
  };
}

// ---------- From the look to our settings ----------
const SECTIONS = [['summary', /summary|profile|objective|about me/i], ['skills', /skill|competenc|expertise/i], ['experience', /experience|employment|(?:work|career) history/i], ['projects', /project/i],
  ['education', /educat|qualification|academic/i], ['certifications', /certif|licen[cs]e|training|course/i]];
const SAME_FONT = { carlito: 'Calibri', 'liberation sans': 'Arial', 'helvetica neue': 'Helvetica', 'liberation serif': 'Times New Roman', times: 'Times New Roman', 'eb garamond': 'Garamond', caladea: 'Cambria' };
const SERIF = /serif|roman|garamond|georgia|cambria|book|baskerville|palatino|century|didot|caslon|merriweather|playfair|lora/i;
const most = (list) => { const count = new Map(); for (const [value, weight] of list) count.set(value, (count.get(value) || 0) + weight); return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]; };
const round = (value) => Math.round(value * 10) / 10;
const rgb = (hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));

export async function readLook(file, catalogue) {
  try { return await lookOf(file, catalogue); } catch (error) { throw error.told ? error : problem(DAMAGED); }
}
async function lookOf(file, catalogue) {
  const zip = await unzip(file), page = tree(await zip.read('word/document.xml')), body = kid(page, 'document', 'body');
  if (!body) throw problem(NOT_WORD);
  const look = looks(tree(await zip.read('word/styles.xml')), tree(await zip.read('word/theme/theme1.xml')));
  const lines = [...all(body, 'p', 'txbxContent')].map(look), told = lines.filter((line) => line.text);
  if (!told.length) throw problem('There are no words in this file, so there is no look to read. A picture of a CV cannot be read.');
  const byKey = new Map(catalogue.map((entry) => [entry.key, entry])), values = {}, found = [], lost = [];
  // The closest choice of a setting, said with what stands in the file when the two are not the same.
  const near = (key, value, unit) => {
    const entry = byKey.get(key), choice = entry?.choices.reduce((best, one) => (Math.abs(one.value - value) < Math.abs(best.value - value) ? one : best));
    if (!choice || !Number.isFinite(value)) return;
    values[key] = choice.value;
    found.push(entry.label + ': ' + choice.label + (Math.abs(choice.value - value) > .05 ? ' (' + round(value) + ' ' + unit + ' in the file)' : ''));
  };
  const take = (key, value) => { const entry = byKey.get(key), choice = entry?.choices?.find((one) => one.value === value); if (!entry) return; values[key] = value; found.push(entry.label + ': ' + (choice?.label ?? (value ? 'On' : 'Off'))); };

  // The paper.
  const paper = [...all(body, 'sectPr')].at(-1), wide = Number(kid(paper, 'pgSz')?.at.w), margin = kid(paper, 'pgMar')?.at;
  if (wide) { const letter = Math.abs(wide - 12240) < 120; if (letter || Math.abs(wide - 11906) < 120) take('resume.page', letter ? 'Letter' : 'A4'); else lost.push('The size of the paper: it is neither A4 nor Letter.'); }
  if (margin) { near('resume.margin.top', Math.abs(Number(margin.top)) / 567, 'cm'); near('resume.margin.side', Number(margin.left ?? margin.start) / 567, 'cm'); }

  // The headings of the sections: a short line of its own that names one and stands out.
  const usual = most(told.map((line) => [line.size, line.text.length])), heads = [];
  for (const line of told) {
    const word = line.text.replace(/[:\s]+$/, ''), section = SECTIONS.find(([, pattern]) => pattern.test(word));
    if (section && word.length <= 40 && word.split(' ').length <= 5 && !line.list && (line.bold || line.caps || line.rule || line.size > usual || /heading/i.test(line.style) || word === word.toUpperCase()) && !heads.some((head) => head.id === section[0])) heads.push({ ...line, id: section[0], word });
  }
  const plainLines = told.filter((line) => !heads.some((head) => head.text === line.text)), firstHead = heads.length ? told.findIndex((line) => line.text === heads[0].text) : told.length;

  // The font, then the sizes.
  const font = String(most(told.map((line) => [line.font, line.text.length])) || ''), fonts = byKey.get('resume.font')?.choices.map((one) => one.value) || [], known = fonts.find((one) => one.toLowerCase() === font.toLowerCase()) || SAME_FONT[font.toLowerCase()];
  if (known) take('resume.font', known);
  else { values['resume.font'] = SERIF.test(font) ? 'Cambria' : 'Calibri'; lost.push('The font "' + font.slice(0, 40) + '": it is not on every computer, so an employer could see another one. ' + values['resume.font'] + ' is used.'); }
  const start = told.slice(0, Math.max(1, Math.min(5, firstHead))), name = start.reduce((best, line) => (line.size > best.size ? line : best)), contact = start.find((line) => line !== name && /@|linkedin|\+?\d[\d ()-]{6,}/i.test(line.text));
  const texts = plainLines.filter((line) => line !== name && line !== contact);
  if (texts.length) near('resume.size.body', most(texts.map((line) => [line.size, line.text.length])), 'pt');
  near('resume.size.name', name.size, 'pt');
  take('resume.name_align', name.align === 'center' ? 'center' : 'left');
  if (contact) {
    near('resume.size.contact', contact.size, 'pt');
    const sign = [['  |  ', /\s\|\s|\|/], ['  \u00b7  ', /[\u00b7\u2022]/], ['  -  ', /\s[-\u2013]\s/], [', ', /,\s/]].find(([, pattern]) => pattern.test(contact.text));
    if (sign) take('resume.contact_sep', sign[0]);
  }
  const work = heads.find((head) => head.id === 'experience');
  if (work) {
    const at = told.findIndex((line) => line.text === work.text), [title, company] = told.slice(at + 1, at + 3).filter((line) => !line.list && !heads.some((head) => head.text === line.text));
    if (title) near('resume.size.job', title.size, 'pt');
    if (title && company) near('resume.size.company', company.size, 'pt');
  }
  const gap = most(texts.map((line) => [line.line, line.text.length])) ?? 1;
  take('resume.space', gap < 1.08 ? 'tight' : gap <= 1.22 ? 'normal' : 'airy');

  if (heads.length) {
    near('resume.size.heading', most(heads.map((head) => [head.size, 1])), 'pt');
    take('resume.heading_caps', heads.filter((head) => head.caps || head.word === head.word.toUpperCase()).length * 2 > heads.length);
    take('resume.heading_line', heads.filter((head) => head.rule).length * 2 > heads.length);
    const color = most(heads.map((head) => [head.color, 1])), colours = byKey.get('resume.color')?.choices || [], far = (one) => rgb(one).reduce((sum, value, at) => sum + (value - rgb(color)[at]) ** 2, 0);
    const close = colours.reduce((best, one) => (far(one.value) < far(best.value) ? one : best), colours[0]);
    if (close) { values['resume.color'] = close.value; found.push('Colour of the headings: ' + close.label + (close.value === color ? '' : ' (the closest to the one in the file)')); }
    const order = byKey.get('gh.sections')?.choices.map((one) => one.value) || [], label = (id) => byKey.get('gh.sections').choices.find((one) => one.value === id).label;
    values['gh.sections'] = [...heads.map((head) => head.id), ...order.filter((id) => !heads.some((head) => head.id === id))];
    found.push('Order of the sections: ' + heads.map((head) => label(head.id)).join(', '));
    for (const head of heads) {
      const entry = byKey.get('resume.sections.' + head.id + '.l'), same = entry?.choices.find((one) => one.value.toLowerCase() === head.word.toLowerCase());
      if (same) take(entry.key, same.value);
      else if (entry) lost.push('The heading "' + head.word + '": it is not on the list. Choose the closest name under Sections.');
    }
    if (heads.length < SECTIONS.length) found.push('Not in the file and still on: ' + order.filter((id) => !heads.some((head) => head.id === id)).map(label).join(', '));
  } else lost.push('The sections: no heading such as "Experience" or "Education" was recognised, so their order and names stay as they are.');

  // What a CV of ours never has, because the systems of employers read it badly.
  const badly = 'employers\' systems read this badly, so the CV is made without it.', count = (name) => [...all(body, name)].length;
  if ([...all(body, 'cols')].some((one) => Number(one.at.num) > 1 || one.kids.filter((col) => col.name === 'col').length > 1)) lost.push('Two columns: ' + badly);
  if (count('tbl')) lost.push('Tables: ' + badly);
  if (count('txbxContent')) lost.push('Text boxes: ' + badly);
  if (count('pic') || count('imagedata') || zip.names.some((one) => /^word\/media\//.test(one))) lost.push('Pictures and icons: ' + badly);
  for (const one of zip.names.filter((name) => /^word\/(?:header|footer)\d*\.xml$/.test(name)).slice(0, 6)) if ([...all(tree(await zip.read(one)), 't')].some((text) => text.text.trim())) { lost.push('Words above or below the page: ' + badly); break; }
  return { values, found, lost };
}
