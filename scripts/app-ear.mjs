// An ear for the checks of the voice control (docs/VOICE.md): the check speaks into it, and the app hears it as it hears Chrome.
// No sound is recorded or sent. The words come one after the other, then the end of the sentence with the ways in which it may have been meant.
import { SIZES } from './app-look.mjs';

export const EAR = `(() => {
  const ear = globalThis.ear = { it: null, starts: [], pack: 'downloadable', loads: 0, refuse: '' };
  class SpeechRecognition {
    start() { if (ear.refuse) { setTimeout(() => { this.onerror?.({ error: ear.refuse }); this.onend?.(); }, 5); return; } ear.it = this; this.list = []; ear.starts.push({ here: Boolean(this.processLocally), lang: this.lang, phrases: this.phrases?.length || 0 }); }
    stop() { setTimeout(() => { if (ear.it === this) ear.it = null; this.onend?.(); }, 5); }
    abort() { this.stop(); }
    static async available({ processLocally }) { return processLocally ? ear.pack : 'available'; }
    static async install() { ear.loads += 1; ear.pack = 'available'; return true; }
  }
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(globalThis, name, { value: SpeechRecognition, configurable: true, writable: true });
  globalThis.SpeechRecognitionPhrase = class { constructor(phrase, boost) { Object.assign(this, { phrase, boost }); } };
  globalThis.say = async (text, ways = [text], end = true) => {
    const { it } = ear, words = text.split(' '), n = it.list.length;
    const give = (list, isFinal) => { it.list[n] = Object.assign(list.map((transcript) => ({ transcript, confidence: 0.9 })), { isFinal }); it.onresult?.({ resultIndex: n, results: it.list }); };
    for (let k = 1; k <= words.length; k += 1) { give([words.slice(0, k).join(' ')], false); await new Promise((done) => setTimeout(done, 20)); }
    if (end) give(ways, true);
  };
  globalThis.window.open = (url) => { globalThis.opened = url; };
  // Every answer is kept: on a slow computer the line has gone on to its hint before the check looks.
  ear.answers = [];
  new MutationObserver(() => { const text = document.querySelector('.voice:not([hidden]) .voice-done')?.textContent; if (text && text !== ear.answers.at(-1)) ear.answers.push(text); }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
})();`;
// A page that has the ear: say(text, answer, ways) speaks and waits for what the line at the bottom answers, at(hash) for a place in the app, line() is what stands there now.
export const speaks = (page) => Object.assign(page, {
  line: () => page.run("document.querySelector('.voice')?.hidden === false ? document.querySelector('.voice-done').textContent : null"),
  say: async (text, answer, ways) => {
    const before = await page.run(`(() => { const many = ear.answers.length; say(${JSON.stringify(text)}${ways ? ', ' + JSON.stringify(ways) : ''}).then(() => { ear.over = ${JSON.stringify(text)}; }); ear.over = ''; return many; })()`);
    await page.until(`ear.over === ${JSON.stringify(text)}`, `the end of "${text}"`);
    if (answer) await page.until(`[...ear.answers.slice(${before}), document.querySelector('.voice:not([hidden]) .voice-done')?.textContent || ''].some((one) => one.includes(${JSON.stringify(answer)}))`, `"${answer}" after "${text}"`);
  },
  at: (hash) => page.until(`location.hash === ${JSON.stringify(hash)}`, hash),
});
// -> { open(size, place) -> a page of the app on the website that has the ear, seen: all of them }
export function listening(browser, who = 'owner') {
  const seen = [];
  async function open(size = 'computer', place = '#customers') {
    const [width, height, theme, phone] = SIZES[size], page = await browser.open(who, '/robots.txt', { width, height, theme, phone });
    await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: EAR });
    await page.goto('/staff/app' + place); await page.sees('.top .doing span'); await page.sees('.ear'); await page.quiet(); seen.push(page);
    return speaks(page);
  }
  return { open, seen };
}
