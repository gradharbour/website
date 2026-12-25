// The pages of a CV, drawn on the page with the site's own PDF reader, for every page that shows one. The security rules that forbid frames and
// plugins stay as they are. Loaded only when somebody opens a CV.
const READER = '/pdf-reader-6.5.438.mjs';
const WORKER = '/pdf-worker-6.5.438.mjs';
const MAX_PAGES = 6;

// The page requires Trusted Types. This default policy lets exactly the PDF reader's worker load as a script.
if (window.trustedTypes && !window.trustedTypes.defaultPolicy) {
  window.trustedTypes.createPolicy('default', {
    createScriptURL(value) {
      const url = new URL(value, location.href);
      return url.origin === location.origin && !url.search && !url.hash && url.pathname === WORKER ? url.href : null;
    },
  });
}

let reader = null;
async function loadReader() {
  if (!reader) {
    reader = import(READER).then((pdf) => { pdf.GlobalWorkerOptions.workerSrc = WORKER; return pdf; });
    reader.catch(() => { reader = null; });
  }
  return reader;
}

const files = new Map(); // href -> Promise<Uint8Array>, so viewing then opening fetches the file once
function fetchFile(href) {
  if (!files.has(href)) {
    const job = fetch(href, { credentials: 'same-origin', cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw Object.assign(new Error(response.status === 404 ? 'This CV was not found.' : 'The CV could not be loaded.'), { shown: true });
      return new Uint8Array(await response.arrayBuffer());
    });
    job.catch(() => files.delete(href));
    files.set(href, job);
  }
  return files.get(href);
}

// Draws the pages into `box` at its width. Returns the number of pages.
// note: the class of the small lines, which each page has its own look for.
export async function cvPages(href, box, label, { note = 'cp-small' } = {}) {
  const line = (text, role) => { const words = document.createElement('p'); words.className = note; words.textContent = text; if (role) words.setAttribute('role', role); return words; };
  box.replaceChildren(line('Loading the CV…', 'status'));
  try {
    const [pdf, data] = await Promise.all([loadReader(), fetchFile(href)]);
    const task = pdf.getDocument({ data: data.slice(), isEvalSupported: false });
    const doc = await task.promise;
    const width = Math.max(240, box.clientWidth || 600);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: (width / base.width) * ratio });
      const canvas = document.createElement('canvas');
      canvas.className = 'cv-view-page';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label + ', page ' + n + ' of ' + doc.numPages);
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: view }).promise;
      pages.push(canvas);
    }
    box.replaceChildren(...pages, doc.numPages > MAX_PAGES
      ? line('Showing the first ' + MAX_PAGES + ' of ' + doc.numPages + ' pages. Download it to see the rest.') : '');
    const count = doc.numPages;
    task.destroy?.();
    return count;
  } catch (error) {
    box.replaceChildren(line(error?.shown ? error.message : 'The CV could not be shown here. Use Download instead.', 'alert'));
    return 0;
  }
}

// The words of a CV as one text.
export async function cvText(href) {
  const [pdf, data] = await Promise.all([loadReader(), fetchFile(href)]);
  const task = pdf.getDocument({ data: data.slice(), isEvalSupported: false });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages && n <= MAX_PAGES; n += 1) pages.push((await (await doc.getPage(n)).getTextContent()).items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join(''));
  task.destroy?.();
  return pages.join('\n');
}
