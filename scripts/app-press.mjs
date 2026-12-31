// The ApplyJet app in a real Chrome, for a check of one of its tabs: it presses as a person does. How a page looks is measured by scripts/app-look.mjs.
//   const app = pressApp(browser);                              browser: from scripts/browser-probe.mjs
//   const page = await app.open('owner', 'c/conor/people', 'computer', '#pl-head h2');   who, place, size (SIZES of app-look.mjs), and what has to be there first
//   await app.press(page, '#pl-send button', 'Sent', 'Noted.')  the press, what it is pressed on, and what the page says about it. Once it says so, the database holds it
//   await app.paste(page, 'textarea', 'words', '<p>words</p>')  what somebody copied elsewhere, as plain words and as a page
//   app.copied(page), app.opened(page)                          the words that were copied last, and the page that this press opened. Nothing leaves this computer
//   app.faults()                                                what went wrong on any page without anybody seeing it
import { SIZES } from './app-look.mjs';

const STUBS = 'navigator.clipboard.writeText = async (text) => { window.copied = text; }; window.open = (url) => { window.opened = url; };';
const quoted = (value) => JSON.stringify(value), silent = (page) => page.run("document.getElementById('app-toast')?.remove(); window.opened = ''; 1");

export function pressApp(browser) {
  const seen = [];
  return {
    async open(who, place, size, first) {
      const [width, height, theme, phone] = SIZES[size], page = await browser.open(who, '/staff/app#' + place, { width, height, theme, phone });
      page.first = first; seen.push(page);
      await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: STUBS });
      await page.run(STUBS + '1');
      await page.sees(first);
      await page.quiet();
      return page;
    },
    async again(page) { await page.reload(); await page.sees(page.first); await page.quiet(); },
    async press(page, css, text, said) {
      await silent(page);
      await page.click(css, text);
      if (said) await page.sees('#app-toast', said);
      await page.quiet();
    },
    async paste(page, css, text, html = '') {
      await silent(page);
      await page.click(css);
      await page.run(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${quoted(text)}); ${html ? `data.setData('text/html', ${quoted(html)}); ` : ''}document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
      await page.quiet();
    },
    count: (page, css) => page.run(`document.querySelectorAll(${quoted(css)}).length`),
    copied: (page) => page.run('window.copied'), opened: (page) => page.run('window.opened'),
    // What was refused on purpose stands in the console too, with its number.
    faults: () => seen.flatMap((page) => [...page.problems.filter((problem) => !/status of (?:409|422|500)/.test(problem)), ...page.dialogs]),
  };
}
