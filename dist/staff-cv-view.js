// A CV in the customer file: see it on the page, open it large, or download it.
// The PDF is drawn on the page with the site's own PDF reader, so the security rules that forbid frames and plugins
// stay as they are. Every view and download goes through the staff CV address, which logs it.
import { el } from '/staff-crm-kit.js';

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
export { drawPages as cvPages };
async function drawPages(href, box, label) {
  box.replaceChildren(el('p', { class: 'cd-ws-sub', role: 'status', text: 'Loading the CV…' }));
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
      const canvas = el('canvas', { class: 'cv-view-page', role: 'img', 'aria-label': label + ', page ' + n + ' of ' + doc.numPages });
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: view }).promise;
      pages.push(canvas);
    }
    box.replaceChildren(...pages, doc.numPages > MAX_PAGES
      ? el('p', { class: 'cd-ws-sub', text: 'Showing the first ' + MAX_PAGES + ' of ' + doc.numPages + ' pages. Download it to see the rest.' }) : '');
    const count = doc.numPages;
    task.destroy?.();
    return count;
  } catch (error) {
    box.replaceChildren(el('p', { class: 'cd-ws-sub', role: 'alert', text: error?.shown ? error.message : 'The CV could not be shown here. Use Download instead.' }));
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

let dialog = null;
export function openLarge(href, filename) {
  if (!dialog) {
    dialog = el('dialog', { class: 'cv-view-dialog', 'aria-label': 'CV' });
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => dialog.replaceChildren());
    document.body.append(dialog);
  }
  const pages = el('div', { class: 'cv-view-pages is-large' });
  const close = el('button', { type: 'button', class: 'button secondary compact', text: 'Close', onclick: () => dialog.close() });
  dialog.setAttribute('aria-label', filename);
  dialog.replaceChildren(el('div', { class: 'cv-view-bar' },
    el('strong', { class: 'cv-view-name', text: filename }),
    el('a', { class: 'button secondary compact', href, download: filename, text: 'Download' }), close), pages);
  dialog.showModal();
  close.focus();
  drawPages(href, pages, filename);
}

// Name, View / Open / Download, and the preview that View shows under the row.
export function cvView(href, filename, title = 'Opening the CV is logged') {
  const preview = el('div', { class: 'cv-view-pages', hidden: true });
  const view = el('button', { type: 'button', class: 'cv-view-btn', 'aria-expanded': 'false', text: 'View' });
  let drawn = false; // a CV that could not be shown is tried again at the next View (QA 23 Dec 2026)
  view.addEventListener('click', async () => {
    const show = preview.hidden;
    preview.hidden = !show;
    view.setAttribute('aria-expanded', String(show));
    view.textContent = show ? 'Hide' : 'View';
    if (!show || drawn) return;
    drawn = true;
    drawn = await drawPages(href, preview, filename) > 0;
  });
  return el('div', { class: 'cv-view' },
    el('div', { class: 'cv-view-row' },
      el('span', { class: 'cv-view-name', text: filename, title }),
      el('span', { class: 'cv-view-actions' }, view,
        el('button', { type: 'button', class: 'cv-view-btn', text: 'Open', 'aria-label': 'Open ' + filename + ' large', onclick: () => openLarge(href, filename) }),
        el('a', { class: 'cv-view-btn', href, download: filename, text: 'Download', 'aria-label': 'Download ' + filename }))),
    preview);
}
