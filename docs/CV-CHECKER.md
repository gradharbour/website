# GradHarbour CV checker

The CV checker runs in the browser. It accepts a text-based PDF, a Word .docx file, UTF-8 text, or pasted text. It reads up to eight PDF pages and reports that limit for longer documents. The result is a structure and content check.

The file readers are served from the site and load only when needed. PDF.js 6.5.438 and its matching worker are the unmodified legacy browser distributions from the pdfjs-dist package. JSZip 3.10.1 is the unmodified browser distribution from the jszip package. The licences are published next to their assets. When updating PDF.js, update both its reader and worker together.
