// A CV as a file in the layout a person chose (window "Layout" of a CV, cv-layout.mjs): Word, PDF, a page (HTML) and LaTeX. All four are written from the
// same lines and the same measures (dist/staff-cv-draw.js, which build.mjs puts in front of this file), so they look alike.
//   cvWordFile(about, lines, layout)     the .docx. The look stands in its styles, so somebody can still change it in Word
//   cvPageFile(about, lines, layout, fonts)   one page with everything in it. Printed by a browser it is the PDF
//   cvTexFile(about, lines, layout)      for pdfLaTeX, XeLaTeX and LuaLaTeX
//   cvPrint(env, html, name)             the PDF, printed by the browser of the site (BROWSER) and without the details a browser writes into it
// about: { name, title }. No file says what it was made with (file-traces.mjs).
const cvRound = (value, to = 100) => Math.round(value * to) / to;

// ---------- Word ----------
const CV_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const CV_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const CV_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const cvTwips = (points) => Math.round(points * 20);
// The style of each kind of line in Word: its id, its name and its place in the outline. Headings are real headings: Word's list of contents and the
// programs that read CVs find them.
const cvWordStyles = (layout) => {
  const first = ['Heading2', 'heading 2', 1], under = ['JobDetails', 'Job Details'], company = layout.first === 'company';
  return { name: ['Title', 'Title'], head: ['Subtitle', 'Subtitle'], contact: ['ContactDetails', 'Contact Details'], h: ['Heading1', 'heading 1', 0], job: company ? under : first, co: company ? first : under,
    proj: ['ProjectName', 'Project Name'], row: ['Entry', 'Entry'], li: ['ListBullet', 'List Bullet'], comp: ['KeySkills', 'Key Skills'], p: ['Normal', 'Normal'] };
};

function cvWordFile({ name, title }, lines, layout) {
  const styles = cvStyles(layout), called = cvWordStyles(layout), paper = cvPaper(layout), border = cvBorder(layout), links = [];
  const width = cvTwips(paper.width) - cvTwips(paper.left) - cvTwips(paper.right), at = cvTwips(layout.bulletAt * CM), gap = cvTwips(layout.bulletGap * CM);
  const look = ({ bold, colour, track, size }) => (bold ? '<w:b/><w:bCs/>' : '') + (colour ? `<w:color w:val="${colour}"/>` : '') + (track ? `<w:spacing w:val="${cvTwips(track)}"/>` : '') + (size ? `<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>` : '');
  const run = (inner, more) => `<w:r>${more ? `<w:rPr>${more}</w:rPr>` : ''}${inner}</w:r>`, text = (words) => `<w:t xml:space="preserve">${serviceXml(words)}</w:t>`;
  const place = (align) => (align === 'left' ? '' : `<w:jc w:val="${align === 'justify' ? 'both' : align}"/>`);
  const edge = (side, rule) => (rule ? `<w:${side} w:val="single" w:sz="${Math.round(rule.width * 8)}" w:space="${rule.gap}" w:color="${rule.colour}"/>` : '');

  const body = lines.map((line) => {
    const style = styles[line.t], quiet = look({ colour: style.quiet.colour === style.colour ? '' : style.quiet.colour, size: style.quiet.size === style.size ? 0 : style.quiet.size });
    const runs = line.runs.map((part) => {
      const words = run(text(part.x), part.quiet ? quiet : part.bold && !style.bold ? look({ bold: true }) : '');
      if (!part.href) return words;
      links.push(part.href);
      return `<w:hyperlink r:id="rId${links.length + 3}" w:history="1">${words}</w:hyperlink>`;
    });
    const before = cvBefore(line, style, layout);
    return '<w:p><w:pPr>' + (line.t === 'p' ? '' : `<w:pStyle w:val="${called[line.t][0]}"/>`) + (line.keep && line.t !== 'h' ? '<w:keepNext/>' : '') + (before === style.before ? '' : `<w:spacing w:before="${cvTwips(before)}"/>`) + '</w:pPr>'
      + runs.join('') + (line.right ? run('<w:tab/>', quiet) + run(text(line.right), quiet) : '') + '</w:p>';
  }).join('').replaceAll('<w:pPr></w:pPr>', '');
  const frame = border && `<w:pgBorders w:offsetFrom="${border.from}">` + ['top', 'left', 'bottom', 'right'].filter((side) => border.sides[side].on)
    .map((side) => `<w:${side} w:val="${border.style}" w:sz="${Math.round(border.width * 8)}" w:space="${border.sides[side].space}" w:color="${border.colour}"/>`).join('') + '</w:pgBorders>';
  const document = `${CV_XML}<w:document ${CV_W}><w:body>${body}<w:sectPr><w:pgSz w:w="${cvTwips(paper.width)}" w:h="${cvTwips(paper.height)}"/>`
    + `<w:pgMar w:top="${cvTwips(paper.top)}" w:right="${cvTwips(paper.right)}" w:bottom="${cvTwips(paper.bottom)}" w:left="${cvTwips(paper.left)}" w:header="0" w:footer="0" w:gutter="0"/>${frame || ''}</w:sectPr></w:body></w:document>`;

  const used = new Set(['p', ...lines.map((line) => line.t)]);
  const styleOf = ([kind, style]) => {
    const [id, label, level] = called[kind], normal = kind === 'p';
    const list = kind !== 'li' ? '' : layout.bullet ? '<w:numPr><w:numId w:val="1"/></w:numPr>' : '', indent = kind !== 'li' ? '' : layout.bullet ? `<w:ind w:left="${at + gap}" w:hanging="${gap}"/>` : `<w:ind w:left="${at}"/>`;
    const rules = style.over || style.under ? `<w:pBdr>${edge('top', style.over)}${edge('bottom', style.under)}</w:pBdr>` : '';
    const tabs = ['co', 'row'].includes(kind) ? `<w:tabs><w:tab w:val="right" w:pos="${width}"/></w:tabs>` : '';
    return `<w:style w:type="paragraph"${normal ? ' w:default="1"' : ''}${/^(?:Normal|Title|Subtitle|Heading\d|ListBullet)$/.test(id) ? '' : ' w:customStyle="1"'} w:styleId="${id}"><w:name w:val="${label}"/>${normal ? '' : '<w:basedOn w:val="Normal"/>'}<w:qFormat/>`
      + `<w:pPr>${kind === 'h' ? '<w:keepNext/>' : ''}<w:keepLines/>${list}${rules}${tabs}<w:spacing w:before="${cvTwips(style.before)}" w:after="${cvTwips(style.after)}"/>${indent}${normal ? place(style.align) : `<w:jc w:val="${style.align === 'justify' ? 'both' : style.align}"/>`}`
      + `${level === undefined ? '' : `<w:outlineLvl w:val="${level}"/>`}</w:pPr><w:rPr>${look(style)}</w:rPr></w:style>`;
  };
  const font = `<w:rFonts w:ascii="${layout.font}" w:hAnsi="${layout.font}" w:eastAsia="${layout.font}" w:cs="${layout.font}"/>`;
  // w:kern: Word pairs the letters as a browser and LaTeX do. Without it some lines are longer in Word than in the PDF.
  const sheet = `${CV_XML}<w:styles ${CV_W}><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:kern w:val="2"/><w:sz w:val="${layout.text * 2}"/><w:szCs w:val="${layout.text * 2}"/><w:lang w:val="en-IE"/></w:rPr></w:rPrDefault>`
    + `<w:pPrDefault><w:pPr><w:spacing w:line="${Math.round(240 * layout.line)}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${Object.entries(styles).filter(([kind]) => used.has(kind)).sort(([a], [b]) => (b === 'p') - (a === 'p')).map(styleOf).join('')}</w:styles>`;
  const numbering = `${CV_XML}<w:numbering ${CV_W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${layout.bullet || '•'}"/><w:lvlJc w:val="left"/>`
    + `<w:pPr><w:ind w:left="${at + gap}" w:hanging="${gap}"/></w:pPr><w:rPr>${font}</w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  const settings = `${CV_XML}<w:settings ${CV_W}><w:view w:val="print"/><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>`
    + '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat><w:themeFontLang w:val="en-IE"/></w:settings>';
  const core = `${CV_XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${serviceXml(title)}</dc:title><dc:creator>${serviceXml(name)}</dc:creator></cp:coreProperties>`;
  const part = (path, type) => `<Override PartName="${path}" ContentType="application/vnd.openxmlformats-${type}+xml"/>`, link = (id, type, target, more = '') => `<Relationship Id="rId${id}" Type="${type}" Target="${serviceXml(target)}"${more}/>`;
  const relations = (list) => `${CV_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`;
  return serviceZip([
    ['[Content_Types].xml', `${CV_XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + part('/word/document.xml', 'officedocument.wordprocessingml.document.main') + part('/word/styles.xml', 'officedocument.wordprocessingml.styles') + part('/word/numbering.xml', 'officedocument.wordprocessingml.numbering')
      + part('/word/settings.xml', 'officedocument.wordprocessingml.settings') + part('/docProps/core.xml', 'package.core-properties') + '</Types>'],
    ['_rels/.rels', relations([link(1, CV_REL + 'officeDocument', 'word/document.xml'), link(2, 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')])],
    ['word/_rels/document.xml.rels', relations([link(1, CV_REL + 'styles', 'styles.xml'), link(2, CV_REL + 'numbering', 'numbering.xml'), link(3, CV_REL + 'settings', 'settings.xml'),
      ...links.map((address, index) => link(index + 4, CV_REL + 'hyperlink', address, ' TargetMode="External"'))])],
    ['word/document.xml', document], ['word/styles.xml', sheet], ['word/numbering.xml', numbering], ['word/settings.xml', settings], ['docProps/core.xml', core],
  ]);
}

// ---------- A page, and the page that is printed ----------
// fonts: { called, regular, bold } with the letters in base64, or null where the browser has the font. Each printed page repeats the margins of the body
// (box-decoration-break) and the frame (position: fixed), and the lines keep together as in Word.
function cvPageFile({ name, title }, lines, layout, fonts) {
  const paper = cvPaper(layout), side = (points) => cvRound(points, 1000) + 'pt', box = [paper.top, paper.right, paper.bottom, paper.left].map(side).join(' ');
  const faces = fonts ? [['regular', 400], ['bold', 700]].map(([part, weight]) => `@font-face { font-family: "${fonts.called}"; font-weight: ${weight}; src: url(data:font/woff2;base64,${fonts[part]}) format("woff2"); }`).join('\n') + '\n' : '';
  const css = `${faces}@page { size: ${side(paper.width)} ${side(paper.height)}; margin: 0; }\nhtml, body { margin: 0; background: #fff; }\n${cvCss(layout)}
body.cv { box-sizing: border-box; padding: ${box}; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.cv .frame { position: fixed; }
@media screen { html { background: #e9e9ee; } body.cv { position: relative; width: ${side(paper.width)}; max-width: 100%; min-height: ${side(paper.height)}; margin: 24px auto; background: #fff; } .cv .frame { position: absolute; } }`;
  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${serviceXml(title)}</title>\n<meta name="author" content="${serviceXml(name)}">\n<style>\n${css}\n</style>\n</head>\n`
    + `<body class="cv">\n${cvBorder(layout) ? '<div class="frame"></div>\n' : ''}${cvTree(lines, layout).map((node) => cvMarkup([node])).join('\n')}\n</body>\n</html>\n`;
}

// ---------- LaTeX ----------
const CV_TEX_SIGNS = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', '%': '\\%', _: '\\_', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', '"': '\\textquotedbl{}', "'": '\\textquotesingle{}', '`': '\\textasciigrave{}',
  '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}', '•': '\\textbullet{}', '→': '\\ensuremath{\\rightarrow}', '≥': '\\ensuremath{\\geq}', '≤': '\\ensuremath{\\leq}', '≈': '\\ensuremath{\\approx}', '−': '\\ensuremath{-}', '\u00a0': '~', '\u202f': '\\,', '\u2009': '\\,', '\u2011': '-' };
const cvTexText = (text) => String(text).replace(/[\u0000-\u001f]/g, ' ').replace(/[\\{}$&#%_~^"'`<>|•→≥≤≈−\u00a0\u202f\u2009\u2011]/g, (sign) => CV_TEX_SIGNS[sign]).replace(/-(?=-)/g, '-{}').replaceAll('  \\textbar{}  ', '\\cvbar{}').replace(/ {2}/g, '\\ \\ ');
// The packages of pdfLaTeX for each font. XeLaTeX and LuaLaTeX take the font itself where the computer has it.
const CV_TEX_FONTS = { Calibri: '\\usepackage[sfdefault,lf]{carlito}', Arial: '\\usepackage{helvet}\\renewcommand{\\familydefault}{\\sfdefault}', Georgia: '\\usepackage{gelasio}', Cambria: '\\usepackage{caladea}', Garamond: '\\usepackage[lining]{ebgaramond}',
  Helvetica: '\\usepackage{helvet}\\renewcommand{\\familydefault}{\\sfdefault}', 'Times New Roman': '\\usepackage{tgtermes}', Verdana: '\\usepackage{DejaVuSans}\\renewcommand{\\familydefault}{\\sfdefault}', 'Trebuchet MS': '\\usepackage[sfdefault,lf]{FiraSans}', 'Palatino Linotype': '\\usepackage{tgpagella}' };
const CV_TEX_FREE = { Calibri: ['Carlito'], Arial: ['Liberation Sans', 'TeX Gyre Heros'], Georgia: ['Gelasio'], Cambria: ['Caladea'], Garamond: ['EB Garamond', 'EBGaramond'], Helvetica: ['Arial', 'TeX Gyre Heros'], 'Times New Roman': ['Liberation Serif', 'TeX Gyre Termes'], Verdana: ['DejaVu Sans'], 'Trebuchet MS': ['Fira Sans'], 'Palatino Linotype': ['TeX Gyre Pagella'] };
const CV_TEX_NAMES = { name: 'cvname', head: 'cvheadline', contact: 'cvcontact', h: 'cvheading', job: 'cvjob', co: 'cvcompany', proj: 'cvproject', row: 'cventry', li: 'cvitem', p: 'cvtext', comp: 'cvkeyskills' };

function cvTexFile({ name, title }, lines, layout) {
  const styles = cvStyles(layout), paper = cvPaper(layout), border = cvBorder(layout), height = cvLineHeight(layout), used = new Set(lines.map((line) => line.t)), pt = (value) => cvRound(value) + 'pt';
  const size = (points) => `\\fontsize{${points}}{${cvRound(points * height)}}\\selectfont`, ink = (colour) => `\\color[HTML]{${colour}}`, cm = (value) => cvRound(value, 1000) + 'cm';
  const places = { left: '\\rightskip=0pt plus 1fil ', center: '\\centering ', right: '\\raggedleft ', justify: '' };
  const rule = ({ width, colour }) => `{${ink(colour)}\\hrule height ${pt(width)}}`;
  const signs = { '•': '\\textbullet', '–': '\\textendash', '·': '\\textperiodcentered', '›': '\\guilsinglright', '»': '\\guillemotright' };
  // Each kind of line is a command, so the look can be changed at the top of the file. [space above], the words and, for a company or a school, the right side.
  const command = ([kind, style]) => {
    const two = ['co', 'row'].includes(kind), bullet = kind === 'li';
    const indent = bullet ? `\\leftskip=${cm(layout.bulletAt + (layout.bullet ? layout.bulletGap : 0))} ` : '', sign = bullet && layout.bullet ? `\\llap{\\makebox[${cm(layout.bulletGap)}][l]{${signs[layout.bullet]}}}` : '';
    const words = `${size(style.size)}${style.bold ? '\\bfseries' : ''}${ink(style.colour)}${places[style.align]}${indent}\\noindent\\strut ${sign}${style.track ? '\\cvspaced{#2}' : '#2'}`;
    return `\\newcommand{\\${CV_TEX_NAMES[kind]}}[${two ? 3 : 2}][${cvRound(style.before)}]{\\par\\addvspace{#1pt}${style.over ? `${rule(style.over)}\\nobreak\\vskip ${pt(style.over.gap)}` : ''}%\n  {${words}${two ? `\\ifx&#3&\\else\\rightskip=0pt\\parfillskip=0pt\\hfill\\mbox{\\cvquiet{#3}}\\fi` : ''}\\strut\\par}%\n`
      + `  ${style.under ? `\\nobreak\\vskip ${pt(style.under.gap)}${rule(style.under)}` : ''}\\cvend{${cvRound(style.after)}}}`;
  };
  const tracked = Object.values(styles).find((style) => style.track), thousandths = tracked ? Math.round(tracked.track / tracked.size * 1000) : 0;
  const frame = border && (() => {
    const { top, right, bottom, left } = Object.fromEntries(Object.entries(border.sides).map(([key, { inset }]) => [key, inset + border.wide / 2])), [x, y] = [paper.width - right, paper.height - bottom].map((value) => cvRound(value));
    const drawn = { top: `(${cvRound(left)}bp,-${cvRound(top)}bp) -- (${x}bp,-${cvRound(top)}bp)`, bottom: `(${cvRound(left)}bp,-${y}bp) -- (${x}bp,-${y}bp)`, left: `(${cvRound(left)}bp,-${cvRound(top)}bp) -- (${cvRound(left)}bp,-${y}bp)`, right: `(${x}bp,-${cvRound(top)}bp) -- (${x}bp,-${y}bp)` };
    const path = Object.values(border.sides).every((item) => item.on) ? `(${cvRound(left)}bp,-${cvRound(top)}bp) rectangle (${x}bp,-${y}bp)` : Object.keys(drawn).filter((key) => border.sides[key].on).map((key) => drawn[key]).join(' ');
    const line = { single: '', double: `,double,double distance=${border.width}bp`, dashed: `,dash pattern=on ${3 * border.width}bp off ${2 * border.width}bp`, dotted: `,line cap=round,dash pattern=on 0bp off ${2 * border.width}bp` }[border.style];
    return `\\usepackage{tikz}\n\\definecolor{cvborder}{HTML}{${border.colour}}\n% The border of each page.\n\\AddToHook{shipout/background}{\\put(0,0){\\tikz[overlay]\\draw[cvborder,line width=${border.width}bp${line}] ${path};}}\n`;
  })();
  const fonts = [layout.font, ...CV_TEX_FREE[layout.font]].reduceRight((other, font) => `\\IfFontExistsTF{${font}}{\\setmainfont{${font}}[Ligatures=NoCommon]}{${other}}`, '');
  const head = `% Works with LuaLaTeX, XeLaTeX and pdfLaTeX. The first two take the font of your computer, also for Greek, Cyrillic and Vietnamese letters.
\\documentclass{article}
\\usepackage{iftex}
\\usepackage[paperwidth=${cvRound(paper.width)}bp,paperheight=${cvRound(paper.height)}bp,top=${cm(layout.top)},bottom=${cm(layout.bottom)},left=${cm(layout.left)},right=${cm(layout.right)},headheight=0pt,headsep=0pt,footskip=0pt]{geometry}
\\ifPDFTeX
  \\usepackage[utf8]{inputenc}
  \\usepackage[T1]{fontenc}
  \\usepackage{textcomp}
  \\input{glyphtounicode}\\pdfgentounicode=1 % the text of the PDF can be read and copied
  ${CV_TEX_FONTS[layout.font]}
  \\usepackage[letterspace=${thousandths}]{microtype}
  \\DisableLigatures[f]{encoding = *, family = *}
  \\newcommand{\\cvspaced}[1]{${thousandths ? '\\textls{#1}' : '#1'}}
  \\pdfinfoomitdate=1 \\pdfsuppressptexinfo=-1 \\pdftrailerid{}
\\else
  \\usepackage{fontspec}
  ${fonts}
  \\newcommand{\\cvspaced}[1]{${thousandths ? `{\\addfontfeatures{LetterSpace=${cvRound(thousandths / 10)}}#1}` : '#1'}}
\\fi
\\usepackage{xcolor}
\\usepackage[hidelinks]{hyperref}
\\hypersetup{pdftitle={${cvTexText(title)}},pdfauthor={${cvTexText(name)}},pdfcreator={},pdfproducer={}}
${frame || ''}\\pagestyle{empty}
\\setlength{\\parindent}{0pt}\\setlength{\\parskip}{0pt}\\setlength{\\topskip}{0pt}\\lineskip=0pt\\lineskiplimit=0pt
\\hyphenpenalty=10000\\exhyphenpenalty=50\\tolerance=9999\\emergencystretch=3em
\\interlinepenalty=10000 % a paragraph is never cut in two
\\raggedbottom\\frenchspacing

% ---------- The look ----------
\\newif\\ifcvkept
\\newcommand{\\cvkeep}{\\global\\cvkepttrue} % the next line stays on the page of the one after it
\\newcommand{\\cvend}[1]{\\ifcvkept\\nobreak\\fi\\global\\cvkeptfalse\\addvspace{#1pt}}
\\newcommand{\\cvbar}{\\hspace{.5em}\\textbar\\hspace{.5em}}
\\newcommand{\\cvquiet}[1]{{${layout.first === 'company' ? size(layout.text) : ''}${ink(layout.quiet)}#1}}
${Object.entries(styles).filter(([kind]) => used.has(kind)).map(command).join('\n')}

\\begin{document}
`;
  const body = lines.map((line) => {
    const style = styles[line.t], before = cvBefore(line, style, layout);
    const words = line.runs.map((run) => { const text = cvTexText(run.x), linked = run.href ? `\\href{${run.href.replace(/[\\{}%#]/g, (sign) => '\\' + sign)}}{${text}}` : text; return run.bold && !style.bold ? `\\textbf{${linked}}` : run.quiet ? `\\cvquiet{${linked}}` : linked; }).join('');
    return (line.t === 'h' ? '\n' : '') + (line.keep ? '\\cvkeep' : '') + '\\' + CV_TEX_NAMES[line.t] + (before === style.before ? '' : `[${cvRound(before)}]`) + `{${words}}` + (['co', 'row'].includes(line.t) ? `{${line.right ? cvTexText(line.right) : ''}}` : '');
  }).join('\n');
  return head + body + '\n\n\\end{document}\n';
}

// ---------- The PDF ----------
const CV_NO_PRINT = 'The PDF can not be made at this moment. Take the Word file, or save the page (HTML), open it and print it as a PDF.';
const CV_PRINT_MS = 60000; // a browser that nobody closes ends after this time
// The plan starts one browser in 20 seconds, however short the one before was in use, and has 10 minutes of them a day. So a PDF waits its turn.
const CV_PRINT_TRIES = 12, CV_PRINT_PAUSE = 2500;
// The page is printed three times as large and comes back to its size on the paper: a browser draws in whole pixels, and so each thickness of a line is exact
// (a quarter of a point is one pixel) and the letters stand where they should.
const CV_PRINT_ZOOM = 3;
const CV_PRINT_FULL = 'Other PDFs were first: one can be made every 20 seconds. Press again in half a minute.';
const CV_PRINT_DAY = 'The time for PDFs is used up for today. The Word file, the page (HTML) and LaTeX still work: open the page and print it as a PDF.';

// Takes the browser's own details out of a PDF: what made it and when. Every byte keeps its place, because the end of the file says where each part begins.
// The room that is won takes the name of the person, the author of a CV.
function cvPdfPlain(data, name) {
  const bytes = new Uint8Array(data), text = new TextDecoder('latin1').decode(bytes), write = (at, words) => { for (let index = 0; index < words.length; index += 1) bytes[at + index] = words.charCodeAt(index); };
  const found = [...text.matchAll(/\/(?:Creator|Producer|CreationDate|ModDate) ?(?:\((?:\\[\s\S]|[^\\)])*\)|<[0-9A-Fa-f]*>)/g)].filter((match) => match.index > 0);
  for (const { index, 0: words } of found) write(index, ' '.repeat(words.length));
  const author = '/Author <FEFF' + [...Array(name.length).keys()].map((index) => name.charCodeAt(index).toString(16).padStart(4, '0').toUpperCase()).join('') + '>', room = found.find((match) => match[0].length >= author.length);
  if (room && !/\/Author\b/.test(text)) write(room.index, author);
  return bytes;
}

async function cvPrint(env, html, name) {
  const browser = env.BROWSER;
  if (typeof browser?.fetch !== 'function') fail(503, CV_NO_PRINT);
  let id = null, no = CV_NO_PRINT;
  for (let tries = 1; !id && tries <= CV_PRINT_TRIES; tries += 1) {
    if (tries > 1) await browserWait(CV_PRINT_PAUSE);
    const response = await browser.fetch(BROWSER_HOST + '/v1/devtools/browser?keep_alive=' + CV_PRINT_MS, { method: 'POST' });
    if (response.ok) { id = (await response.json()).sessionId; continue; }
    const why = await response.text();
    if (response.status !== 429) { console.error('CV print: no browser, ' + response.status + ' ' + why.slice(0, 200)); no = CV_NO_PRINT; break; }
    if (/today|daily|time limit/i.test(why)) { no = CV_PRINT_DAY; break; }
    no = CV_PRINT_FULL;
  }
  if (!id) fail(503, no);
  let cdp = null;
  try {
    const { webSocket } = await browser.fetch(BROWSER_HOST + '/v1/devtools/browser/' + encodeURIComponent(id), { headers: { Upgrade: 'websocket' } });
    webSocket.accept();
    cdp = cdpClient(webSocket);
    const { sessionId } = await browserPage(cdp), ask = (method, params) => cdp.send(method, params, sessionId);
    const { frameTree } = await ask('Page.getFrameTree');
    await ask('Page.setDocumentContent', { frameId: frameTree.frame.id, html: html.replace('</head>', `<style>html { zoom: ${CV_PRINT_ZOOM}; }</style></head>`) });
    await browserEval(cdp, sessionId, 'Promise.all([...document.fonts].map((font) => font.load())).then(() => document.fonts.ready).then(() => document.fonts.size)');
    const { data } = await ask('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, generateTaggedPDF: true, scale: 1 / CV_PRINT_ZOOM });
    return cvPdfPlain(Uint8Array.from(atob(data), (sign) => sign.charCodeAt(0)), name);
  } catch (error) {
    console.error('CV print: ' + error.message);
    fail(503, CV_NO_PRINT);
  } finally {
    if (cdp) { await cdp.send('Browser.close', {}, undefined, 5000).catch(() => {}); await cdp.close(); }
  }
}
