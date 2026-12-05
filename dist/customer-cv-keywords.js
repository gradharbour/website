import { byId, node, run, tell } from './portal-shared.js';

function normalize(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function compareCvKeywords(text, input) {
  const clean = normalize(text);
  const seen = new Set();
  const terms = [];
  for (const part of input.split(/[\n,]+/)) {
    const term = part.trim().replace(/^[-•]\s+/, '');
    if (!term) continue;
    const search = normalize(term);
    if (seen.has(search)) continue;
    seen.add(search);
    terms.push({ term, search });
  }
  if (!terms.length || terms.length > 20 || terms.some(({ term }) => term.length > 80)) {
    throw new Error('Enter between 1 and 20 skills or phrases, up to 80 characters each.');
  }
  return terms.map(({ term, search }) => {
    const escaped = search.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('(^|[^\\p{L}\\p{N}_])' + escaped + '(?=$|[^\\p{L}\\p{N}_+#])', 'u');
    return { term, found: pattern.test(clean) };
  });
}

const form = byId('keyword-cv-form');
const feedback = byId('keyword-cv-feedback');
const results = byId('keyword-cv-results');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  run(form, feedback, async () => {
    const file = form.elements.cvFile.files[0];
    results.replaceChildren();
    if (!file || file.size > 5 * 1024 * 1024) throw new Error('Choose a CV file up to 5 MB.');
    let parsed;
    if (!globalThis.HBScore) throw new Error('The CV checker is unavailable. Reload the page and try again.');
    try { parsed = await globalThis.HBScore.readFile(file); }
    catch (error) {
      if (error.message === 'password') throw new Error('Choose a PDF without password protection.');
      throw new Error('We could not read this file. Choose a PDF, DOCX or UTF-8 text file.');
    }
    if (!parsed.text.trim()) throw new Error('This file has no readable text. Choose a selectable-text CV.');
    const checks = compareCvKeywords(parsed.text, form.elements.terms.value);
    const found = checks.filter((entry) => entry.found).length;
    for (const entry of checks) {
      const row = node('li', null, 'c-kw');
      row.dataset.found = String(entry.found);
      row.append(node('strong', entry.term), node('p', entry.found ? 'Found in CV text' : 'Missing from CV text'));
      results.append(row);
    }
    const summary = found + ' of ' + checks.length + ' terms found.';
    tell(feedback, parsed.pages > 8 ? summary + ' Checked the first 8 pages.' : summary);
  });
});
