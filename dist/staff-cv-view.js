// A CV in the customer file: see it on the page, open it large, or download it.
// The PDF is drawn on the page with the site's own PDF reader, so the security rules that forbid frames and plugins
// stay as they are. Every view and download goes through the staff CV address, which logs it.
import { el } from '/staff-crm-kit.js';
import { cvPages as drawPages, cvText } from '/cv-pages.js';

const LOOK = { note: 'cd-ws-sub' };
export const cvPages = (href, box, label) => drawPages(href, box, label, LOOK);
export { cvText };

// The cover letter of a tailored CV as files: a link for each one that is there. files: { word, pdf }, the names, or null.
export const letterLinks = (id, files) => [['pdf', 'letter.pdf', 'Letter as PDF'], ['word', 'letter.docx', 'Letter as Word']].filter(([kind]) => files?.[kind])
  .map(([kind, path, text]) => el('a', { class: 'button secondary compact', href: '/api/staff/cvs/' + encodeURIComponent(id) + '/' + path, download: files[kind], text }));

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
  cvPages(href, pages, filename);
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
    drawn = await cvPages(href, preview, filename) > 0;
  });
  return el('div', { class: 'cv-view' },
    el('div', { class: 'cv-view-row' },
      el('span', { class: 'cv-view-name', text: filename, title }),
      el('span', { class: 'cv-view-actions' }, view,
        el('button', { type: 'button', class: 'cv-view-btn', text: 'Open', 'aria-label': 'Open ' + filename + ' large', onclick: () => openLarge(href, filename) }),
        el('a', { class: 'cv-view-btn', href, download: filename, text: 'Download', 'aria-label': 'Download ' + filename }))),
    preview);
}
