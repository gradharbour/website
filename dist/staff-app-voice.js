// Voice control of the ApplyJet app (docs/VOICE.md): somebody speaks, and the app does what a press or a hand on the keys would do. What was meant is found by staff-app-words.js and, for
// texts, by staff-app-text.js, without AI and at once. Only a wish in free words ("make it shorter") goes to an AI on a computer of the team, and its answer is shown before it is kept.
// Here stand the microphone, the line at the bottom that shows what was heard and what was done, the numbers on the buttons, the changes of texts, and the window that explains it.
// It does nothing that a person could not press. Submit, human checks, passwords and log-ins are pressed by hand. What goes out and what is gone for good wants its own full yes.
import { button, el, field, firstName, icon, many, note, round, select, sheet, toast, toggle, top } from '/staff-app-kit.js';
import { canWork, doing } from '/staff-app-board.js';
import { REASONS } from '/staff-app-turn.js';
import { bigger, changesOf, dayOf, dictated, fieldOf, listOf, meant as meaning, optionOf, phoneOf, plan, wishAt } from '/staff-app-text.js';
import { among, fold, numberOf, understand } from '/staff-app-words.js';

const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
const KEEP = 'gh-voice', LANGS = { 'en-IE': 'Ireland', 'en-GB': 'United Kingdom', 'en-US': 'United States', 'en-IN': 'India', 'en-AU': 'Australia' };
// STEADY: a sentence that did not change for so long may act before it is over, when it only looks or goes somewhere. HOLD: the key was held, not tapped. WISH: so long a question waits for its answer.
// SILENT: then the microphone goes off by itself. It hears a room, so it does not stay on when nobody speaks to it: sooner where the sound leaves this device.
// LONG: so long a text of the AI waits for its yes.
const STEADY = 200, HOLD = 350, WISH = 20000, LONG = 900000, SILENT = { here: 600000, service: 60000 }, QUIET = 6000;
const SAY = [['Look around', ['Rooms', 'Customers', 'Your turn', 'Live', 'Back', 'Close', 'Scroll down']], ['A customer', ['Open Maria', 'Maria’s passwords', 'LinkedIn of Maria', 'Only Maria', 'How is Maria doing?']], ['Your turn', ['Read it', 'Approve', 'Skip', 'Not this one, wrong level', 'Format two', 'Next', 'Open the form']],
  ['The work', ['Run now', 'Run Maria', 'Pause', 'Start', 'Goal 8 for Maria', 'Switch Maria off', 'Undo']], ['Any text', ['Replace cold calls with outbound calls', 'Delete the last sentence', 'Add SQL to the skills', 'The subject is …', 'Dictate', 'Save', 'Undo', 'Redo']], ['In your own words', ['Make it shorter', 'Make the ending warmer', 'Mention my driving licence', 'Translate it into German']],
  ['Everything else', ['Numbers', 'Press goals and rules', 'Set the pay to 45,000', 'How many sent today?', 'Answer aloud', 'Stop listening']]];

// ---------- What can be pressed ----------
const PRESS = 'button, a[href], summary, select, input:not([type=hidden]), textarea';
// Pressed by hand and never by voice: Submit, human checks, accounts and passwords.
const HAND = /\b(?:submit|signed in|sign in|sign out|passwords? (?:for|of)|password$|reveal|log in|human check|terms)\b/;
// Pressed by voice only after a yes of its own. FULL: what goes out and what is gone for good wants more than "yes", for a room says "yes" often: "yes, send it", "yes, delete it".
const ASK = /\b(?:send|i sent it|it is sent|delete|remove|erase|forget|confirm|allow|accept|real forms|goes to the form|get a cv|switch (?:on|off)|fill it in|chatgpt|give it|start the round)\b/, FULL = [[/\b(?:delete|remove|erase|forget)\b/, 'delete', /delete|remove|erase|forget/], [/\b(?:send|start the round)\b/, 'send', /send|start/]];
// Pressed at once: it only shows something or leads somewhere. Everything that is neither here nor above is asked for first.
const FREE = /^(?:open|read|show|see|back|close|next|the next|skip|more|add a (?:country|line|row)|rooms|customers|all\b|cvs?\b|advert|your turn|live|goals and rules|the one before|on your phone|browser|the browser|the page of|the numbers|job page|answer|answers|paste the advert|add facts|add them|facts|forms|linkedin|outreach|jobs|e ?mails|hr emails|settings|passwords$|copy|give the app|install|this computer|voice|write an answer)/;
const PLACES = '[role=tab], summary, select, .flow button, .goal .open, .views button, .dock button, .filter button, .queue button, .whose, .job-name';
// The words of a label without those of the choices that stand in it.
const wordsBeside = (label) => [...(label?.childNodes || [])].filter((one) => one.nodeType === 3 || !(one.matches(PRESS) || one.querySelector(PRESS))).map((one) => one.textContent).join(' ');
const namesOf = (node) => [...new Set([node.getAttribute('aria-label'), wordsBeside(node.labels?.[0]), node.matches('select, input, textarea') ? '' : node.textContent, node.title, titled(node)].map(fold).filter(Boolean))];
// "Change" alone does not say what: that stands in the title of its card.
const titled = (node) => (node.matches('button:not([aria-label])') && /^(?:change|edit|add|open|write|see all|show all)$/i.test(node.textContent.trim()) ? [node.textContent, (node.closest('.card, dialog')?.querySelector('h2, h3') || { textContent: '' }).textContent].join(' ') : '');
const mayBePressed = (node) => !node.matches('[type=password], [data-hand]') && !node.closest('[role=tabpanel][aria-label=Passwords], .keys-form') && !namesOf(node).some((name) => HAND.test(name));
const wantsYes = (node) => node.matches('.bad') || (node.matches('[role=switch]') && !/^(?:apply for jobs|work) for /.test(namesOf(node)[0] || '')) || namesOf(node).some((name) => ASK.test(name));
const fullOf = (names) => FULL.find(([words]) => names.some((name) => words.test(name)));
const isSeen = (node) => node.isConnected && !node.matches(':disabled') && !node.closest('.voice, .voice-tags, [inert]') && node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.getClientRects().length > 0;
const spots = (root = top()) => [...root.querySelectorAll(PRESS)].filter(isSeen);
// Buttons that stand in a part which is folded away. They can be named too: their part is opened first.
const folded = (root = top()) => [...root.querySelectorAll('details:not([open]) :is(button, a[href], textarea, select, input)')].filter((node) => { const box = [...ancestors(node, 'details:not([open])')].at(-1); return !node.closest('.voice, summary') && !node.matches(':disabled') && box.checkVisibility(); });
function* ancestors(node, css) { for (let at = node.parentElement?.closest(css); at; at = at.parentElement?.closest(css)) yield at; }
const unfold = (node) => { for (const box of ancestors(node, 'details:not([open])')) box.open = true; return node; };
const called = (names, root) => { const list = spots(root); for (const name of names) { const one = list.find((node) => namesOf(node).includes(fold(name))); if (one) return one; } return null; };
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
// The fields that can be seen, as staff-app-text.js wants them. A search is none of them, and a password never.
const FIELD = 'textarea, select, input:not([type=checkbox], [type=radio], [type=password], [type=search], [type=file], [type=submit], [type=button]), input[type=checkbox], [role=switch]';
const labelOf = (node) => (node.getAttribute('aria-label') || node.closest('label')?.querySelector('span')?.textContent || wordsBeside(node.labels?.[0])).replace(/\s+/g, ' ').trim();
const kindOf = (node) => (node.matches('[role=switch], [type=checkbox]') ? 'tick' : node.matches('select') ? 'choice' : node.matches('[type=date]') ? 'date' : node.matches('[type=number]') || /^(?:numeric|decimal)$/.test(node.inputMode) ? 'number' : 'text');
const fieldsOf = (nodes) => nodes.filter((node) => node.matches(FIELD) && node.id !== 'find' && !node.closest('[role=tabpanel][aria-label=Passwords], .keys-form')).map((node) => ({ node, name: node.dataset.line ? '' : labelOf(node), part: node.dataset.part || top().getAttribute('aria-label') || '', also: node.dataset.also?.split('|'), text: String(node.value ?? ''), kind: kindOf(node), most: node.maxLength > 0 ? node.maxLength : 0, list: node.dataset.list || '', line: node.dataset.line || '' }));
const fields = () => fieldsOf(spots());
const texts = () => fields().filter(({ kind }) => kind === 'text');
const calm = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
const less = (text, most = 60) => { const one = String(text).replace(/\s+/g, ' ').trim(); return one.length > most ? one.slice(0, most - 1) + '…' : one; };
async function until(find, ms = 2500) { for (const end = performance.now() + ms; ;) { const one = find(); if (one || performance.now() > end) return one; await wait(40); } }

// ear: the round button in the bar.
export function voice(app, ear) {
  const kept = { lang: LANGS[navigator.language] ? navigator.language : 'en-GB', aloud: false, service: false, known: false };
  try { Object.assign(kept, JSON.parse(localStorage.getItem(KEEP))); } catch { /* nothing was kept, or this browser keeps nothing */ }
  const keep = (change) => { Object.assign(kept, change); try { localStorage.setItem(KEEP, JSON.stringify(kept)); } catch { /* it holds until the page is left */ } };

  let it = null, on = false, here = false, ending = false, deaf = false, last = 0, fast = 0, session = 0, steady = 0, fade = 0, watch = 0;
  let wish = null; // a question of ours: { yes } or { list: [{ name, id?, work }] } or { then }, and until when
  let acted = ['', '']; // the sentence that was acted on before it was over, and what was done
  let tags = null, aside = false; // aside: something waits for a press, so what was done says nothing over it
  // What can be taken back, the newest last, and what was taken back. A change of a text goes with its window.
  const past = [], future = [], did = (back, again = null, node = null) => { past.push({ back, again, node }); if (past.length > 100) past.shift(); future.length = 0; };
  let spot = null, writes = null, sentence_ = ''; // where the last change stands { node, from, to, text }, the field of a dictation, and what was said

  // ---------- The line at the bottom ----------
  const said = el('b', { class: 'voice-said' }), done = el('span', { class: 'voice-done' }), choices = el('div', { class: 'acts voice-choices' });
  const pill = el('section', { class: 'voice', 'aria-label': 'Voice control', hidden: true }, el('i', { class: 'voice-wave', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('div', { class: 'grow', role: 'status' }, said, done), choices, round('close', 'Stop listening', () => off()));
  const HINT = 'Say “help” to see what can be said.';
  function show(state) { // hears, talks, works, asks
    if (pill.parentNode !== top()) top().append(pill); // a window that is open stands over everything, and what is outside of it can not be pressed
    pill.hidden = false; pill.dataset.state = state; ear.dataset.state = on ? state : ''; ear.setAttribute('aria-pressed', String(on));
  }
  function tell(text, tone = '') {
    clearTimeout(fade); done.textContent = text || HINT; done.className = 'voice-done ' + tone; show(wish ? 'asks' : 'hears');
    if (text) { aloud(text); if (!wish) fade = setTimeout(() => { said.textContent = ''; done.textContent = HINT; done.className = 'voice-done'; }, QUIET); }
  }
  // Something is asked: yes or no, or which one. It is answered by voice or by a press.
  function asks(text, more) {
    wish = { ...more, until: Date.now() + (more.long ? LONG : WISH) };
    const answer = (work) => () => { wish = null; choices.replaceChildren(); return perform(work); };
    choices.replaceChildren(...more.yes ? [button(more.word || 'Yes', more.look || 'main', answer(more.yes)), button('No', 'soft', answer(more.no || (() => 'Left as it is.')))] : (more.list || []).slice(0, 6).map(({ name, work }, n) => button(n + 1 + ' ' + name, 'soft', answer(work))));
    tell(text);
    return undefined;
  }
  const answered = () => { wish = null; choices.replaceChildren(); };
  // Aloud only with a voice of this device: names of customers are not sent away to be spoken.
  function aloud(text) {
    const speech = globalThis.speechSynthesis;
    if (!kept.aloud || !speech || !on) return;
    const own = speech.getVoices().filter((one) => one.localService), one = own.find(({ lang }) => lang === kept.lang) || own.find(({ lang }) => lang.startsWith('en'));
    if (!one) return;
    const words = new SpeechSynthesisUtterance(text); words.voice = one; words.lang = one.lang; words.rate = 1.12;
    words.onend = words.onerror = () => setTimeout(() => { deaf = false; }, 250);
    deaf = true; speech.cancel(); speech.speak(words);
  }

  // ---------- The microphone ----------
  // Where speech becomes words: here (nothing leaves this device), load (it could, once the language is loaded), or at the maker of the browser.
  async function whereHeard() {
    if (!Recognition.available) return 'service';
    const state = await Recognition.available({ langs: [kept.lang], processLocally: true }).catch(() => 'unavailable');
    return state === 'available' ? 'here' : state === 'unavailable' ? 'service' : 'load';
  }
  // Names and the words of the app are heard better when the browser knows them beforehand.
  function hints() {
    const Phrase = globalThis.SpeechRecognitionPhrase, names = (app.data?.customers || []).flatMap(({ name }) => [name, firstName(name)]), firms = (app.data?.turn || []).map((one) => one.company).filter(Boolean);
    return Phrase ? [...new Set([...names, ...firms.slice(0, 40)])].map((text) => new Phrase(text, 4)).concat(['your turn', 'rooms', 'approve', 'not this one', 'open the form', 'run now', 'goal', 'passwords', 'outreach', 'undo', 'numbers', 'stop listening'].map((text) => new Phrase(text, 2.5))) : [];
  }
  async function start() {
    if (on) return;
    const how = await whereHeard();
    if (!kept.known || (how !== 'here' && !kept.service)) { explain(how); return; } // nothing that is said leaves this device before somebody said yes to that
    on = true; here = how === 'here'; ending = false; last = Date.now(); fast = 0; acted = ['', ''];
    said.textContent = ''; tell(''); listen();
    clearInterval(watch); watch = setInterval(() => { if (wish && Date.now() > wish.until) { answered(); tell(''); } if (on && Date.now() - last > SILENT[here ? 'here' : 'service']) { off(); toast('The microphone is off: nothing was said for a while.'); } }, 1000);
  }
  function listen() {
    const mine = new Recognition(), began = performance.now();
    it = mine; session += 1;
    // On Android one sentence after the other: there the words of a long session come back twice.
    Object.assign(mine, { lang: kept.lang, continuous: !/Android/.test(navigator.userAgent), interimResults: true, maxAlternatives: 5 });
    if (here) { mine.processLocally = true; if (hinted) try { mine.phrases = hints(); } catch { /* this version does not take them */ } }
    mine.onresult = (event) => { if (mine === it) heard(event); };
    mine.onspeechstart = () => { if (mine === it && on && !wish) show('talks'); };
    mine.onerror = ({ error }) => { if (mine === it) wrong(error); };
    mine.onend = () => {
      if (mine !== it) return;
      it = null;
      if (!on || ending) return off();
      // Browsers end by themselves every minute or so: it goes on at once. One that ends again and again has a reason.
      fast = performance.now() - began < 400 ? fast + 1 : 0;
      if (fast > 4) { off(); toast('This browser does not hear just now. Try again in a moment.', 'stop'); } else setTimeout(() => { if (on && !it) listen(); }, fast ? 300 : 0);
    };
    try { mine.start(); } catch { it = null; off(); toast('The microphone could not be opened. Try again.', 'stop'); }
  }
  function off() {
    const mine = it;
    on = false;  it = null; ending = false; clearInterval(watch); clearTimeout(steady); clearTimeout(fade); answered(); number(null); globalThis.speechSynthesis?.cancel(); deaf = false;
    writes = null; mine?.abort(); pill.hidden = true; ear.dataset.state = ''; ear.setAttribute('aria-pressed', 'false');
  }
  const WRONG = { 'not-allowed': 'The microphone is not allowed for this page. Press the sign at the left of the address and allow it, then try again.', 'service-not-allowed': 'This browser does not let the page listen.', 'audio-capture': 'No microphone was found on this device.',
    network: 'The speech service of this browser can not be reached. Is this device online?', 'language-not-supported': 'This browser does not know that accent. Choose another one.' };
  function wrong(error) {
    if (['no-speech', 'aborted'].includes(error)) return;
    if (error === 'phrases-not-supported') { hinted = false; return; } // it ends now, and begins again without them
    off(); toast(WRONG[error] || 'The microphone stopped: ' + error + '.', 'stop');
    if (error === 'language-not-supported') explain();
  }
  let hinted = true;

  // ---------- What was heard ----------
  const shown = () => app.shown || document.querySelector('.rooms.here .goal.here')?.dataset.customer || '';
  // A field by its name: first in the part that somebody works in, then in all that can be seen, then in what is folded away.
  function fieldAt(name) {
    const part = [document.activeElement, spot?.node].map((node) => node?.isConnected && node.closest('details')).find(Boolean), all = fields();
    if (part) all.sort((a, b) => part.contains(b.node) - part.contains(a.node));
    const one = all[fieldOf(name, all)];
    if (one) return one;
    const hidden = fieldsOf(folded()), found = hidden[fieldOf(name, hidden)];
    if (found) unfold(found.node);
    return found;
  }
  const world = () => { const all = fields(); return { customers: app.data?.customers || [], turn: app.data?.turn || [], shown: shown(), labels: spots().flatMap(namesOf), numbers: Boolean(tags || wish?.list), fields: [...all, ...fieldsOf(folded())], texts: all.filter(({ kind }) => kind === 'text').map(({ text }) => text) }; };
  function heard(event) {
    last = Date.now();
    if (deaf) return; // that was the app itself
    for (let n = event.resultIndex; n < event.results.length; n += 1) {
      const result = event.results[n], ways = [...result].map((one) => one.transcript.trim()).filter(Boolean), sentence = session + ':' + n;
      if (!ways.length) continue;
      clearTimeout(steady); said.textContent = ways[0]; if (!wish) show('talks');
      if (result.isFinal) { finish(sentence, ways); continue; }
      if (writes) continue; // while somebody dictates, no word is an order before its sentence is over
      const meant = understand(ways[0], world());
      if (meant?.quick && !(acted[0] === sentence && acted[1] === JSON.stringify(meant))) steady = setTimeout(() => { acted = [sentence, JSON.stringify(meant)]; act(meant); }, STEADY);
    }
  }
  // The end of a sentence. The browser names several ways in which it may have been meant: the first one that makes sense counts.
  function finish(sentence, ways) {
    if (writes && !writes.isConnected) writes = null;
    if (writes && !/^(?:(?:stop|end|finish|quit)(?: dictating| dictation| writing| listening)?|undo(?: it| that)?|scratch that|take (?:it|that) back|save(?: it)?)$/.test(fold(ways[0]))) { said.textContent = ways[0]; perform(() => write(writes, dictated(writes.value, ways[0]), 'Written.')); if (ending) off(); return; }
    const all = world(), box = all.fields.filter(({ kind }) => kind === 'text');
    let meant = null, at = 0;
    // The first way that fits the page: a change of words that stand there counts more than one of words that do not.
    for (const [n, text] of ways.entries()) {
      const one = meaning(text, all);
      if (!one) continue;
      const poor = one.unsure || (one.act === 'edit' && plan(one, box, placeIn(box), spotIn(box)).missing);
      if (!meant || !poor) { meant = one; at = n; }
      if (!poor) break;
    }
    if (acted[0] === sentence && acted[1] === JSON.stringify(meant)) return; // done already, while it was still being said
    said.textContent = sentence_ = ways[at];
    if (meant) act(meant); else notUnderstood(ways[0]);
    if (ending) off();
  }
  function notUnderstood(text) {
    const HOW = 'Not understood. Say “help”, or “numbers” to press anything.';
    if (!app.wish || text.split(/\s+/).length < 3) return tell(HOW, 'warn');
    return asks('Not understood. Shall the AI work it out?', { yes: () => work(text) });
  }
  function act(meant) {
    // An answer to our own question comes first.
    if (wish && Date.now() < wish.until) {
      if (wish.then && meant.act === 'customer' && Array.isArray(meant.ids)) { const { then } = wish; answered(); return act({ ...then, ids: meant.ids }); }
      const one = wish.list && (meant.act === 'tag' ? wish.list[meant.n - 1] : Array.isArray(meant.ids) && meant.ids.length === 1 && wish.list.find(({ id }) => id === meant.ids[0]));
      if (one) { answered(); return perform(one.work); }
      if (wish.yes && !wish.full && meant.act === 'approve') { const { yes } = wish; answered(); return perform(yes); }
    }
    if (!['yes', 'no', 'tag'].includes(meant.act) && wish) answered();
    return perform(() => DO[meant.act](meant));
  }
  async function perform(work) {
    aside = false; if (!wish) choices.replaceChildren();
    show('works');
    try { const text = await work(); if (text !== undefined && on && !aside) tell(text); warm(); } catch (error) { if (on) tell(error.message || 'That did not work. Try again.', 'stop'); else toast(error.message, 'stop'); }
  }

  // A text stands open: on a computer the AI begins to read while somebody still speaks, so a wish for it is answered sooner. Once in four minutes is enough.
  let warmed = 0;
  function warm() {
    const node = on && app.wish && Date.now() - warmed > 240000 && texts().find((one) => one.node.matches('textarea'))?.node, customer = node && (shown() || node.closest('[data-customer]')?.dataset.customer);
    if (!customer) return;
    warmed = Date.now(); app.wish({ what: 'ready', customer, ...(node.dataset.match ? { matchId: node.dataset.match } : {}) }).catch(() => {});
  }

  // ---------- The numbers on the buttons ----------
  // some: true for all that can be pressed by voice, a list for only these, null to take them away.
  function number(some) {
    if (tags) { clearInterval(tags.timer); tags.layer.remove(); tags = null; }
    if (!some) return 0;
    const inSight = (node) => { const { left, top: high, width, height } = node.getBoundingClientRect(), x = left + width / 2, y = high + Math.min(height / 2, 20); return x > 0 && y > 0 && x < innerWidth && y < innerHeight && node.contains(document.elementFromPoint(x, y)); };
    const list = some === true ? spots().filter((node) => mayBePressed(node) && !wantsYes(node) && inSight(node)) : some, layer = el('div', { class: 'voice-tags', 'aria-hidden': 'true' }), marks = list.map((node, n) => el('i', { text: String(n + 1) }));
    const draw = () => { for (const [n, node] of list.entries()) { const { left, top: high } = node.getBoundingClientRect(); marks[n].hidden = !isSeen(node); marks[n].style.setProperty('--x', Math.max(0, left - 6) + 'px'); marks[n].style.setProperty('--y', Math.max(0, high - 7) + 'px'); } };
    layer.append(...marks); top().append(layer); draw(); tags = { list, layer, timer: setInterval(draw, 120) };
    return list.length;
  }
  function press(node) {
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' }); node.classList.add('voice-hit'); setTimeout(() => node.classList.remove('voice-hit'), 600);
    if (node.matches('input:not([type=checkbox], [type=radio]), textarea, select')) node.focus(); else node.click();
  }
  const wordsOf = (node) => { const text = (node.getAttribute('aria-label') || node.textContent || labelOf(node)).replace(/\s+/g, ' ').trim(); return text.length > 60 ? text.slice(0, 57) + '…' : text; };
  function pressed(node) {
    if (!isSeen(node)) return 'That button is gone.';
    if (!mayBePressed(node)) return DO.hand({ what: 'press' });
    // A tick in a window is a field of it: nothing is saved by it. Only one that agrees to something is asked for.
    const tick = node.matches('[type=checkbox]') && !namesOf(node).some((name) => /\b(?:agree|consent)\b/.test(name));
    const ask = wantsYes(node), free = !ask && (tick || node.matches(PLACES) || node.matches('input:not([type=checkbox], [type=radio]), textarea') || namesOf(node).some((name) => FREE.test(name))), words = wordsOf(node), full = ask && fullOf(namesOf(node));
    if (!free) return asks('Press “' + words + '”? Say “yes' + (full ? ', ' + full[1] + ' it' : '') + '”.', { ...(full ? { full } : {}), yes: async () => { press(node); await wait(80); return onward() ? undefined : 'Pressed: ' + words; } });
    press(node);
    if (tick) { did(() => { node.click(); return 'Taken back.'; }, () => { node.click(); return 'Done again.'; }, node); return words + ': ' + (node.checked ? 'yes' : 'no') + '.'; }
    return words;
  }

  // ---------- Texts and fields ----------
  const placeIn = (all) => { const own = all.findIndex(({ node }) => node === document.activeElement); return own >= 0 ? own : all.findIndex(({ node }) => node === spot?.node); };
  const spotIn = (all) => { const n = all.findIndex(({ node, text }) => node === spot?.node && text === spot.text); return n < 0 ? null : { n, from: spot.from, to: spot.to }; };
  // What stood in a field before somebody wrote in it, by hand or by voice. Only by that it shows whether a window holds something that would be lost.
  const stood = new WeakMap(), keeps = (node) => { if (node.matches?.('textarea, input:not([type=checkbox], [type=radio], [type=search])') && !stood.has(node)) stood.set(node, node.value); };
  document.addEventListener('focusin', ({ target }) => keeps(target));
  // Written as if by hand: the page hears of it, and keeps it as it keeps what is typed.
  function fill(node, value) { keeps(node); node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); if (node.matches('select, input')) node.dispatchEvent(new Event('change', { bubbles: true })); }
  // What was changed is marked and stands in sight. On a phone the keyboard stays away.
  function mark(node, from = 0, to = 0) {
    spot = { node, from, to, text: node.value };
    node.scrollIntoView({ block: 'nearest', behavior: calm() }); node.classList.add('voice-hit'); setTimeout(() => node.classList.remove('voice-hit'), 1200);
    if (!node.matches('textarea, input') || node.selectionStart === null) return;
    if (!matchMedia('(pointer: coarse)').matches) node.focus({ preventScroll: true });
    node.setSelectionRange(from, to);
    if (node.matches('textarea')) node.scrollTop = Math.max(0, (node.scrollHeight * from) / Math.max(1, node.value.length) - node.clientHeight / 2);
  }
  function write(node, { text, from = 0, to = text.length }, answer) {
    const before = { text: node.value, from: spot?.node === node ? spot.from : 0, to: spot?.node === node ? spot.to : 0 }, put = (one) => { fill(node, one.text); mark(node, one.from, one.to); };
    put({ text, from, to }); did(() => { put(before); return 'Taken back.'; }, () => { put({ text, from, to }); return 'Done again.'; }, node);
    return answer;
  }
  // A change as plan() worked it out: written, or asked about when it could be more than one place.
  function carry(now, all) {
    if (now.no) { if (!now.missing || !app.wish) throw new Error(now.no); const text = sentence_; return asks(now.no + ' Shall the AI do it?', { yes: () => rewrite(all[placeIn(all)] || longest(all), text) }); }
    if (now.which) {
      const then = (one) => () => { const again = texts(); if (again[one.n]?.text !== all[one.n].text) throw new Error('The text has changed. Say it again.'); return carry(plan(one.then, again, placeIn(again), spotIn(again)), again); };
      return now.which.length === 1 ? asks('Do you mean “' + now.which[0].words + '”?', { yes: then(now.which[0]) }) : asks('Which one?', { list: now.which.map((one) => ({ name: one.words, work: then(one) })) });
    }
    const { node } = all[now.n];
    if (now.text !== undefined) return write(node, now, now.said);
    // A line of its own, or one that moves: its page does that (staff-app-edit.js).
    const detail = { line: now.line, start: now.start, move: now.move }; node.dispatchEvent(new CustomEvent('gh:line', { bubbles: true, detail }));
    if (detail.back) did(detail.back, detail.again, node.closest('dialog') || node);
    // "Move it up" after "add a line": it is the new line.
    if (detail.back) mark(detail.node || node, 0, (detail.node || node).value.length);
    return detail.no || now.said;
  }
  async function wholeSaid(answer) {
    for (const end = Date.now() + 120000; answer.doing && Date.now() < end;) { tell(answer.doing); await wait(300); if (!on) return undefined; answer = await app.whole({ what: 'answer', id: answer.id }); }
    if (answer.ask) { const go = (what) => async () => wholeSaid(await app.whole({ what, id: answer.id })); return asks(answer.ask.replace(/[.?!]*$/, '?') + ' Say yes or no.', { yes: go('yes'), no: go('no') }); }
    if (!answer.did) throw new Error(answer.no || 'It takes too long. Look at the computer.');
    return answer.did;
  }
  const longest = (all) => all.toSorted((a, b) => b.text.length - a.text.length)[0];
  const needsAi = () => { if (!app.wish) throw new Error('The AI works on a computer of the team. None is here.'); };
  // A wish for a text: an AI on a computer of the team writes it, the page shows what changed, and only a yes keeps it. Nothing is saved by that.
  async function rewrite({ node, name, part, most }, text) {
    needsAi(); done.textContent = 'The AI writes …';
    const before = node.value, { kind = 'email', match } = node.dataset, answer = await app.wish({ what: 'text', customer: shown() || node.closest('[data-customer]')?.dataset.customer || '', kind, name: name || part || 'Text', text: before, wish: text.slice(0, 500), most: most || 8000, ...(match ? { matchId: match } : {}) });
    if (answer.state !== 'done') throw new Error(answer.why);
    if (!node.isConnected || node.value !== before) throw new Error('The text has changed meanwhile. Say it again.');
    const all = changesOf(before, answer.text), first = all.findIndex(({ how }) => how === 'new'), from = first < 0 ? 0 : all.slice(0, first).filter(({ how }) => how !== 'gone').reduce((sum, one) => sum + one.text.length, 0);
    write(node, { text: answer.text, from, to: from + (first < 0 ? 0 : all[first].text.trimEnd().length) }, '');
    const own = past.at(-1), keep_ = () => { box.remove(); return 'Kept. Say “save” when it is ready.'; }, leave_ = () => { box.remove(); if (past.at(-1) === own) past.pop(); return own.back(), 'Left as it was.'; };
    const press_ = (go) => () => { answered(); return perform(go); }, box = el('div', { class: 'voice-diff', role: 'group', 'aria-label': 'What changed' }, el('b', { text: 'What ' + (answer.by || 'the AI') + ' changed' }), el('p', {}, all.map(({ how, text: words }) => (how === 'same' ? words : el(how === 'gone' ? 'del' : 'ins', { text: words })))),
      answer.doubts?.length ? note('Not in the facts: ' + answer.doubts.join(', ') + '. Is it true?', 'warn') : null, el('div', { class: 'acts' }, button('Keep it', 'main', press_(keep_)), button('As it was', 'soft', press_(leave_))));
    node.closest('.body, form, main')?.querySelectorAll('.voice-diff').forEach((old) => old.remove()); (node.closest('.field') || node).after(box); box.scrollIntoView({ block: 'nearest', behavior: calm() });
    return asks((answer.doubts?.length ? 'Not in the facts: ' + less(answer.doubts.join(', ')) + '. ' : '') + 'Keep it? Say yes or no.', { yes: keep_, no: leave_, long: true });
  }
  // A sentence that nothing here understands: the AI names which of these it means. What changes something waits for a yes.
  const ACTS = {
    page: ['open a page: rooms, customers, turn (what waits for a person) or live (open forms)', ['page'], ({ page }) => PAGES[page] && DO.page({ page }), true], open: ['open one customer, with a part: jobs, cv, linkedin, hr, people (LinkedIn outreach) or keys', ['customer', 'part'], ({ customer, part }) => DO.customer({ ids: [customer], tab: /^(?:jobs|cv|linkedin|hr|people|keys)$/.test(part) ? part : 'jobs' }), true],
    goal: ['set how many applications a day go out for one customer, 1 to 20', ['customer', 'number'], ({ customer, number: goal }) => DO.goal({ ids: [customer], goal })], on: ['switch job applications on for one customer', ['customer'], ({ customer }) => DO.switch({ ids: [customer], on: true })], off: ['switch job applications off for one customer', ['customer'], ({ customer }) => DO.switch({ ids: [customer], on: false })],
    run: ['look for jobs and write CVs now for one customer', ['customer'], ({ customer }) => DO.run({ ids: [customer] })], pause: ['pause all work', [], () => DO.pause()], start: ['go on with all work', [], () => DO.start()], field: ['write a value into one field of this page', ['field', 'text'], ({ field: name, text: value }) => DO.field({ name, value })], press: ['press a button of this page by its name', ['button'], ({ button: label }) => DO.press({ label: fold(label) })],
  };
  async function work(text) {
    needsAi(); done.textContent = 'The AI reads it …';
    const names = [...new Set(spots().filter((node) => mayBePressed(node) && !wantsYes(node) && node.matches('button, summary, a')).map((node) => less(wordsOf(node), 40)))].slice(0, 60), page = { page: less(top().getAttribute('aria-label') || location.hash.slice(1) || 'rooms', 80), shown: shown(), buttons: names, customers: (app.data?.customers || []).map(({ id, name, jobs }) => ({ id, name, on: Boolean(jobs?.on), goal: jobs?.goal ?? null, sent: jobs?.sent ?? 0 })), fields: fields().map(({ name }) => name).filter(Boolean) };
    const answer = await app.wish({ what: 'do', wish: text.slice(0, 500), world: { ...page, acts: Object.entries(ACTS).map(([name, [what, needs]]) => ({ act: name, what, needs })) } });
    if (answer.state !== 'done') throw new Error(answer.why);
    const list = answer.acts.filter(({ act: name }) => ACTS[name]);
    if (!list.length || list.length !== answer.acts.length) throw new Error('That is not possible here.');
    const go = async () => { let last_; for (const one of list) { last_ = await ACTS[one.act][2](one); if (wish) return undefined; await wait(150); } return list.length === 1 ? last_ : 'Done: ' + less(answer.say, 120); };
    return list.every(({ act: name }) => ACTS[name][3]) ? go() : asks(answer.say.replace(/[.!?]*$/, '') + '? Say yes.', { yes: go });
  }
  // A question window of the page itself is open: yes presses its button. What is gone for good, and what goes out, wants the full yes.
  function onward() { const box = top(), node = box.matches('dialog[data-sure]') && box.querySelector('.acts .btn'); if (!node) return false; const full = fullOf([fold(node.textContent), fold(box.textContent)].slice(0, 1)); asks(less(box.querySelector('p')?.textContent || box.getAttribute('aria-label'), 160) + ' Say “yes' + (full ? ', ' + full[1] + ' it' : '') + '”.', { ...(full ? { full } : {}), word: node.textContent, look: node.matches('.bad') ? 'bad' : 'main', yes: async () => { press(node); await wait(80); return onward() ? undefined : 'Done.'; }, no: () => { box.close(); return 'Left as it is.'; } }); return true; }

  // ---------- What each word does ----------
  const reader = () => { const box = top(); return box.matches('dialog.wide') && box.querySelector('.paper') ? box : null; }; // a CV and its advert, side by side
  const formOpen = () => document.querySelector('.form-view:not([hidden])'), cardOf = () => { const card = document.querySelector('[data-part=turn] .turn'); return card && isSeen(card.querySelector('button')) && top() === document.body ? card : null; };
  // Every window is closed, and a form that is open. What somebody has typed is not lost without a question.
  function leave() {
    const open = [...document.querySelectorAll('dialog[open]')];
    if (open.some((box) => [...box.querySelectorAll('textarea, input')].some((one) => stood.has(one) && one.value !== stood.get(one)))) throw new Error('Something is typed in this window. Close it by hand.');
    for (const box of open) box.close();
    called(['Back to all customers'], formOpen() || document.createElement('i'))?.click();
  }
  const whom = (ids, work, all = 'Which one?') => { const some = ids.map((id) => app.customer(id)).filter(Boolean); if (!some.length) throw new Error('This customer is not here any more.'); return some.length === 1 ? work(some[0]) : asks(all, { list: some.map((one) => ({ id: one.id, name: one.name, work: () => work(one) })) }); };
  // What waits for a decision, as "Your turn" orders it: best CV first.
  const waiting = (kinds, { ids, company }) => (app.data?.turn || []).filter((one) => kinds.includes(one.kind) && (!ids || ids.includes(one.customer)) && (!company || one.company === company)).sort((a, b) => (b.customer === app.shown) - (a.customer === app.shown) || (b.score || 0) - (a.score || 0));
  const jobOf = (one) => one.company + ' for ' + firstName(app.customer(one.customer)?.name || '');
  const whichJob = (list, work, none) => { if (!list.length) throw new Error(none); return list.length === 1 ? work(list[0]) : asks('Which one?', { list: list.slice(0, 6).map((one) => ({ name: jobOf(one), work: () => work(one) })) }); };
  // The card of "Your turn" that is on the screen, as the numbers of the app know it.
  const onCard = (kinds) => { const card = cardOf(), text = card && kinds.includes(card.dataset.kind) && card.querySelector('.what b')?.textContent, whose = card?.querySelector('.whose span:not(.face)')?.textContent; return text ? waiting(kinds, {}).find((one) => one.company === text && app.customer(one.customer)?.name === whose) : null; };
  const titleOf = () => { const box = reader(); return box ? box.querySelector('h2').textContent.replace(/\s+/g, ' ').trim() : (cardOf()?.querySelector('.what b')?.textContent || ''); };
  async function step(names, none) {
    const one = called(names, reader() || formOpen() || top());
    if (!one) throw new Error(none);
    press(one); await wait(60);
    return titleOf();
  }
  const PAGES = { rooms: 'Rooms', customers: 'Customers', turn: 'Your turn', live: 'Live' };
  const DO = {
    quiet() { off(); },
    'which-stop': () => 'Say “pause” for the computer, or “stop listening” for the microphone.',
    aloud({ on: loud }) { keep({ aloud: loud }); if (!loud) { globalThis.speechSynthesis?.cancel(); deaf = false; } return loud ? 'I answer aloud now.' : 'Quiet now.'; },
    help() { explain(); return 'What can be said.'; },
    yes({ what = '' }) {
      if (!wish?.yes) { return onward() ? undefined : 'Nothing waits for a yes.'; }
      if (wish.full && !wish.full[2].test(what)) { wish.until = Date.now() + WISH; tell('Say “yes, ' + wish.full[1] + ' it”, or “no”.', 'warn'); return undefined; }
      const { yes } = wish; answered(); return yes();
    },
    no({ cancel } = {}) { if (wish) { const go = wish.no; answered(); return go ? go() : 'Left as it is.'; } if (tags) { number(null); return 'Left as it is.'; } return cancel ? DO.close() : 'Nothing waits for an answer.'; },
    hand: ({ what }) => (what === 'submit' ? 'Submit is your own press, on the page of the employer.' : 'That is pressed by hand.'),
    // Something that wants a yes of its own: the button for it, when it stands here.
    ask({ label }) {
      const all = spots().filter((node) => node.matches('button') && mayBePressed(node)), short = label.replace(/^(?:the|it|this|that)$/, ''), { best } = among(short, all.flatMap((node) => namesOf(node).map((name) => ({ node, name }))), ({ name }) => name, 0.74), some = [...new Set(best.map(({ node }) => node))], verb = fullOf([label]), own = some.length ? some : verb ? all.filter((node) => namesOf(node).some((name) => verb[0].test(name))) : [];
      if (!own.length) return 'Open the page with that button first.';
      if (own.length === 1) return pressed(own[0]);
      number(own.slice(0, 40)); return 'Which one? Say the number.';
    },
    numbers({ on: wanted }) { if (!wanted) { number(null); return 'The numbers are gone.'; } return number(true) ? 'Say the number.' : 'Nothing can be pressed here.'; },
    tag({ n }) { const node = tags?.list[n - 1]; if (!node) return 'There is no number ' + n + '.'; number(null); return pressed(node); },
    press({ label, known }) {
      if (/^\d+$/.test(label)) return DO.numbers({ on: true });
      const all = spots(), same = all.filter((node) => namesOf(node).includes(label)), near = known || same.length ? same : [...new Set(among(label, all.flatMap((node) => namesOf(node).map((name) => ({ node, name }))), ({ name }) => name, 0.8).best.map(({ node }) => node))];
      if (!near.length) {
        const hidden = folded().flatMap((node) => namesOf(node).map((name) => ({ node, name }))), own = [...new Set(among(label, hidden, ({ name }) => name, 0.8).best.map(({ node }) => node))];
        if (own.length === 1) return pressed(unfold(own[0]));
        return 'No button is called “' + label + '”. Say “numbers”.';
      }
      if (near.length === 1) return near[0].matches('[type=checkbox]:checked') ? 'It is so already.' : pressed(near[0]); // its name alone ticks it, and never takes the tick away
      number(near); return 'Which one? Say the number.';
    },
    async undo() { while (past.at(-1)?.node?.isConnected === false) past.pop(); const one = past.pop(); if (!one) return 'There is nothing to undo.'; const text = await one.back(); if (one.again) future.push(one); return text; },
    async redo() { while (future.at(-1)?.node?.isConnected === false) future.pop(); const one = future.pop(); if (!one) return 'There is nothing to do again.'; const text = await one.again(); past.push(one); return text; },
    // ---------- Texts: words in them, a field by its name, a wish for the AI ----------
    edit(order) { const all = texts(); return carry(plan(order, all, placeIn(all), spotIn(all)), all); },
    field({ name, value }) {
      const one = fieldAt(name);
      if (!one) return DO.change({ about: name });
      const { node, kind, most } = one, own = one.name || one.part, put = (id, words) => { const before = node.value; fill(node, id); mark(node); did(() => { fill(node, before); mark(node); return 'Taken back.'; }, () => { fill(node, id); mark(node); return 'Done again.'; }, node); return own + ': ' + words + '.'; };
      if (kind === 'tick') { const wanted = !/^(?:off|no|false|not ticked|empty)$/i.test(value), now = node.matches('input') ? node.checked : node.getAttribute('aria-checked') === 'true'; return wanted === now ? 'It is so already.' : pressed(node); }
      if (kind === 'choice') { const list = [...node.options].filter((option) => !option.disabled).map((option) => [option.value, option.textContent.trim()]), id = optionOf(value, list); if (id === null) throw new Error('The choices are: ' + less(list.map(([, words]) => words).join(', '), 140) + '.'); return put(id, list.find(([key]) => key === id)[1]); }
      if (kind === 'date') { const today = new Date().toLocaleDateString('en-CA'), day = value ? dayOf(value, today) : ''; if (day === null) throw new Error('Say a day, for example “12 January”.'); return put(day, value ? new Date(day + 'T12:00:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' }) : 'empty'); }
      if (kind === 'number') { const plain = value.replace(/[,\s€$£](?=\d{3}\b)|[€$£]/g, '').replace(/^(\d+(?:\.\d+)?) ?(?:k|thousand)\b/i, (all_, n) => String(Number(n) * 1000)), said_ = /^\d+(?:\.\d+)?/.exec(plain.trim())?.[0] ?? numberOf(value); if (value && said_ === null) throw new Error('Say a number for “' + own + '”.'); return put(value ? String(said_) : '', value ? String(said_) : 'empty'); }
      if (node.type === 'tel') value = phoneOf(value); else if (one.list === 'commas') value = listOf(value);
      if (most && value.length > most) throw new Error('That is too long: at most ' + most + ' characters.');
      // Where a sentence stood, or nothing yet, a sentence stands then. A list with one on each line gets its lines.
      const lines = /\bone (?:on|in) each line\b/i.test(one.name), sentence = !lines && node.matches('textarea') && value.split(' ').length > 2 && (!one.text.trim() || /[.!?]\s*$/.test(one.text));
      const whole = lines ? listOf(value).replaceAll(', ', '\n') : sentence ? bigger(value) + (/[.!?…]$/.test(value) ? '' : '.') : value;
      return write(node, { text: whole }, own + ': ' + (whole ? less(whole).replace(/\.$/, '') : 'empty') + '.');
    },
    // "Change the subject": the field, or the button that opens what is to be changed.
    change({ about }) {
      const one = fieldAt(about), start = /^(?:change|edit|correct|write)\b(?: the| an?)?\s*/;
      if (one) { mark(one.node, 0, one.text.length); return 'Say what it should be: “' + less(one.name || one.part, 30) + ' is …”.'; }
      const can = (list) => list.filter((node) => node.matches('button') && mayBePressed(node) && namesOf(node).some((name) => start.test(name))), fit = (list) => [...new Set(among(about, list.flatMap((node) => namesOf(node).map((name) => ({ node, name: name.replace(start, '') }))).filter(({ name }) => name), ({ name }) => name, 0.74).best.map(({ node }) => node))];
      const able = can(spots()), seen_ = fit(able), some = seen_.length ? seen_ : fit(can(folded())).map(unfold), own = some.length ? some : /^(?:it|this|that|the (?:text|email|note|message|cv|resume|words))$/i.test(about) ? able : [];
      if (own.length === 1) { press(own[0]); return 'Open. Say what to change.'; }
      if (own.length) { number(own); return 'Which one? Say the number.'; }
      throw new Error('Nothing here is called “' + less(about, 40) + '”.');
    },
    save() {
      const node = spots().find((one) => one.matches('button') && /^(?:save|keep)\b/.test(namesOf(one)[0] || '') && mayBePressed(one));
      if (!node) return 'There is nothing to save here.';
      writes = null;
      return wantsYes(node) ? pressed(node) : (press(node), wordsOf(node) + ' …');
    },
    recite() { const all = texts(), one = all[placeIn(all)] || longest(all); if (!one?.text) return 'There is no text here.'; const loud = kept.aloud; kept.aloud = true; aloud(one.text); kept.aloud = loud; aside = true; done.textContent = deaf ? 'Reads it to you.' : 'This device has no voice for that.'; return undefined; },
    dictate({ on: wanted }) {
      if (!wanted) { writes = null; return 'I listen for orders again.'; }
      const all = texts(), one = all[placeIn(all)] || (all.length === 1 ? all[0] : all.length ? longest(all) : null);
      if (!one) return 'There is no field to write in.';
      writes = one.node; mark(one.node, one.text.length, one.text.length); return 'I write down what you say. “Stop dictating” ends it.';
    },
    async wish({ wish: text, unsure }) {
      if (unsure) return asks('Shall the AI do this: “' + less(text) + '”?', { yes: () => DO.wish({ wish: text }) });
      const all = texts(), named = wishAt(text, all, placeIn(all), spotIn(all)), one = all[named] || all[placeIn(all)], again = top().querySelector('[data-wish]');
      // A CV as a whole is written again by the AI that writes the CVs. That is an order for a computer, so it wants a yes.
      if (!one && again) return asks('Shall the AI write this CV again: “' + less(text) + '”?', { yes: () => { again.closest('details').open = true; fill(again, text); press(again.closest('details').querySelector('.btn')); return 'Asked. The new CV comes in a few minutes.'; } });
      return all.length ? rewrite(one || longest(all), text) : work(text);
    },
    window({ window: name }) { leave(); if (name === 'gmail') app.gmail(); else app.auto(); return name === 'gmail' ? 'Gmail accounts' : 'What runs by itself'; },
    // Their own browser with the Gmail in it is on a computer. On a phone the window says how it stands.
    gmail({ ids }) {
      if (ids === 'all') return DO.window({ window: 'gmail' });
      return whom(ids, async ({ id, name }) => {
        const one = app.mail ? (await app.api('GET', 'app/gmail')).customers.find((each) => each.id === id) : null;
        if (!one) { DO.window({ window: 'gmail' }); return app.mail ? firstName(name) + ' has no Gmail for jobs yet.' : 'That Gmail opens on the computer. Here is how it stands.'; }
        leave(); await app.mail.open(id, one.address); return 'The Gmail of ' + firstName(name) + ' opens beside the app.';
      });
    },
    // "Computer, open Word": another program of this computer does it in any window, and says here what came of it.
    whole: async ({ text }) => { if (!app.whole) return 'That works in the app on the computer, not from here.'; return wholeSaid(await app.whole({ what: 'say', text })); },
    page({ page }) { leave(); location.hash = '#' + page; return PAGES[page]; },
    next: () => step(['The next form', 'The next one', ...(reader() ? ['Skip'] : [])], 'There is no next one here. Say “your turn”.'),
    // A card of the rooms, to another place in its own room: the same as the arrow keys on its handle.
    arrange({ job, way }) {
      const grips = [...document.querySelectorAll('.rooms.here .slot .grip')].filter((node) => node.checkVisibility()), { best } = among(job, grips, (node) => node.getAttribute('aria-label').slice(5).split(', ')[0]);
      if (!best.length) throw new Error(document.querySelector('.rooms.here') ? 'No such job stands in the rooms now.' : 'Say “rooms” first.');
      const key = { up: 'ArrowUp', down: 'ArrowDown', first: 'Home', last: 'End' }[way], [one] = best, name = one.getAttribute('aria-label').slice(5);
      if (best.length > 1) throw new Error('There are ' + best.length + ' jobs like that. Move it with its handle.');
      one.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      return name + ': ' + { up: 'one up', down: 'one down', first: 'first', last: 'last' }[way] + '.';
    },
    skip: () => step(['Skip'], 'There is nothing to skip here. Say “your turn”.'),
    before: () => step(['The one before'], 'There is none before this one.'),
    back() { const box = document.querySelector('dialog[open]') || formOpen(); if (box) { leave(); return 'Back.'; } const one = called(['Back']); if (one) press(one); else app.back(); return 'Back.'; },
    close() { if (!document.querySelector('dialog[open]') && !formOpen()) return 'Nothing is open.'; leave(); return 'Closed.'; },
    scroll({ way }) {
      const far = (node) => node.clientHeight * node.clientWidth, list = [...top().querySelectorAll('*')].filter((node) => node.scrollHeight > node.clientHeight + 4 && node.clientHeight > 80 && /auto|scroll/.test(getComputedStyle(node).overflowY) && node.checkVisibility()).sort((a, b) => far(b) - far(a)), [box] = list;
      if (!box) return 'There is nothing more here.';
      if (way === 'top' || way === 'bottom') box.scrollTo({ top: way === 'top' ? 0 : box.scrollHeight, behavior: calm() }); else box.scrollBy({ top: (way === 'down' ? 0.8 : -0.8) * box.clientHeight, behavior: calm() });
      return '';
    },
    customer({ ids, tab, bare }) {
      if (bare && document.querySelector('.rooms.here') && !document.querySelector('dialog[open]') && !formOpen()) return DO.only({ ids });
      return whom(ids, (one) => { leave(); app.go(one.id, tab || 'jobs'); return one.name + (tab ? ', ' + ({ jobs: 'jobs', cv: 'CVs and facts', linkedin: 'LinkedIn', hr: 'emails to HR', people: 'outreach', keys: 'passwords' }[tab]) : ''); });
    },
    // The rooms with one customer alone, or with all of them.
    async only({ ids }) {
      const show_ = async (one) => {
        leave(); if (!document.querySelector('.rooms.here')) location.hash = '#rooms';
        const tile = await until(() => document.querySelector(one ? `.strip [data-customer="${CSS.escape(one.id)}"] .open` : '.strip .goal.all .open'));
        if (!tile) throw new Error((one ? one.name : 'This') + ' is not in the rooms: no job applications.');
        if (tile.getAttribute('aria-pressed') !== 'true') tile.click();
        return one ? 'Only ' + one.name + '.' : 'All customers.';
      };
      return ids === 'all' ? show_(null) : whom(ids, show_);
    },
    who({ then }) { return asks('For whom?', { then }); },
    read(about) {
      if (!about.ids && !about.company) { const one = reader() ? null : cardOf(), node = one && called(['Read it', 'Read the facts'], one); if (reader()) return 'It is open.'; if (node) { press(node); return titleOf(); } }
      const list = waiting(['decide'], about), [first] = list;
      if (!first) throw new Error('No CV waits for you' + (about.company ? ' there.' : '.'));
      leave(); app.turn.read(first);
      return jobOf(first);
    },
    // The CV that is open, in another format of its customer (staff-cv-formats.js). What is shown is what Approve takes.
    format({ n, step: by }) {
      const row = [...(reader()?.querySelectorAll('.cvf-row button') || [])], at = row.findIndex((one) => one.getAttribute('aria-pressed') === 'true'), to = by ? (at + by + row.length) % row.length : n - 1;
      if (!reader()) throw new Error('Open a CV first: say “read it”.');
      if (!row.length) throw new Error('This customer has one format.');
      if (!row[to]) throw new Error('There are ' + row.length + ' formats.');
      app.turn.format(to + 1);
      return 'Format ' + (to + 1) + ', ' + row[to].title + '.';
    },
    async approve(about) {
      const open = reader(), named = about.ids || about.company;
      if (about.format) DO.format({ n: about.format });
      if (open && !named) { const node = called(['Approve'], open), title = titleOf(); if (!node) throw new Error('This CV was decided already.'); press(node); return 'Approved: ' + title; } // it was open to be read
      const card = named ? null : onCard(['decide']), list = card ? [card] : waiting(['decide'], about);
      if (!named && !card && list.length > 1) { leave(); app.turn.read(list[0]); return 'Read it first: ' + jobOf(list[0]) + '.'; }
      return whichJob(list, (one) => asks('Approve ' + jobOf(one) + ', score ' + one.score + '? Say yes.', { yes: async () => { await app.turn.approve(one); return 'Approved: ' + jobOf(one); } }), 'No CV waits for approval' + (named ? ' there.' : '.'));
    },
    async decline({ why }) {
      const open = reader(), one = open ? null : onCard(['decide']), node = open && called(['Not this one'], open);
      if (!node && !one) throw new Error('Open the CV first: say “read it”.');
      const go = async () => {
        if (node) press(node); else app.turn.decline(one).catch((error) => tell(error.message, 'stop'));
        if (!why) return 'Why? Say the level, the place, the pay …';
        const reason = await until(() => called([REASONS[why]]), 800);
        if (!reason) throw new Error('That did not work. Press the reason yourself.');
        reason.click(); return 'Declined: ' + REASONS[why].toLowerCase() + '.';
      };
      return !why || open ? go() : asks('Not ' + jobOf(one) + ': ' + REASONS[why].toLowerCase() + '? Say yes.', { yes: go });
    },
    form({ ids, company }) {
      const order = ['you', 'ask', 'ready', 'stop', 'work', 'paused', 'queue'], list = app.forms.list().filter((one) => one.state !== 'sent' && (!ids || ids.includes(one.customer)) && (!company || one.company === company)).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
      if (!ids && !company) { const node = called(['Open the form', 'See it live', 'Show the page'], formOpen() || cardOf() || top()); if (node && !(top() === document.body && !cardOf() && !formOpen() && list.length > 1)) { press(node); return 'The form.'; } }
      return whichJob(list, async (one) => { leave(); await app.forms.show(one); return 'The form of ' + jobOf(one); }, 'No form is open' + (ids || company ? ' there.' : '.'));
    },
    goal({ ids, goal }) {
      const set = async (list, numbers, text) => { for (const [value, some] of Map.groupBy(list, (one, n) => numbers[n])) { const { refused } = await app.api('PUT', 'app/rooms', { customers: some.map((one) => one.id), goal: value }); if (refused.length) throw new Error(refused[0].why); } app.changed(); return text; };
      const change = (list) => { const before = list.map((one) => one.jobs.goal), whose = list.length === 1 ? list[0].name : 'all ' + list.length + ' customers'; return set(list, list.map(() => goal), 'Goal for ' + whose + ': ' + many(goal, 'application') + ' a day.').then((text) => { did(() => set(list, before, 'Taken back: the goal of ' + whose + '.')); return text; }); };
      if (ids === 'all') { const list = app.data.customers.filter((one) => one.jobs.has); return asks('Goal ' + goal + ' a day for all ' + list.length + ' customers? Say yes.', { yes: () => change(list) }); }
      return whom(ids, (one) => { if (!one.jobs.has) throw new Error('No job applications are booked for ' + one.name + '.'); return change([one]); });
    },
    pause() { const node = called(['Pause'], document.querySelector('.top')); if (!node) return 'Nothing runs just now.'; node.click(); did(() => DO.start()); return 'Paused. Say “start” to go on.'; },
    start() {
      const own = formOpen() && called(['Go on', 'Start'], formOpen()), bar = document.querySelector('.top'), still = called(['Start'], bar);
      if (own && !still) { press(own); return 'It goes on.'; }
      if (!still) return DO.run({});
      still.click(); return 'It works again.';
    },
    async run({ ids }) {
      if (!ids || ids === 'all') { const node = called(['Run now', 'Start'], document.querySelector('.top')); if (!node) return 'It runs already.'; node.click(); return 'It runs.'; }
      return whom(ids, async (one) => { if (one.jobs.now) return 'It works for ' + firstName(one.name) + ' already.'; if (!canWork(one)) throw new Error(one.jobs.has && !one.jobs.on ? firstName(one.name) + ' is switched off. Say “switch ' + firstName(one.name) + ' on”.' : 'Nothing can run for ' + firstName(one.name) + ' yet: look at the facts.'); await app.run([one]); return 'It runs for ' + firstName(one.name) + '.'; });
    },
    switch: ({ ids, on: wanted }) => whom(ids, async (one) => {
      if (!one.jobs.has) throw new Error('No job applications are booked for ' + one.name + '.');
      if (Boolean(one.jobs.on) === wanted) return one.name + (wanted ? ' is on already.' : ' is off already.');
      await app.turnOn(one, wanted); did(async () => { await app.turnOn(one, !wanted); return 'Taken back.'; });
      return one.name + (wanted ? ' is on.' : ' is off.');
    }),
    status({ ids }) {
      const { customers, turn } = app.data, some = Array.isArray(ids) ? customers.filter((one) => ids.includes(one.id)) : customers.filter((one) => one.jobs.has), sum = (read) => some.reduce((all, one) => all + read(one), 0), mine = turn.filter((one) => some.some(({ id }) => id === one.customer)).length, busy = some.filter((one) => one.jobs.now);
      if (Array.isArray(ids) && some.length > 1) return whom(ids, (one) => DO.status({ ids: [one.id] }));
      return (Array.isArray(ids) ? some[0].name + ': ' : '') + sum((one) => one.jobs.sent) + ' of ' + sum((one) => (one.jobs.on && !one.jobs.paused ? one.jobs.goal : 0)) + ' sent today. ' + (mine ? many(mine, 'thing waits', 'things wait') + ' for you. ' : 'Nothing waits for you. ') + (busy.length ? firstName(busy[0].name) + ': ' + doing(busy[0].jobs.now).toLowerCase() + (busy.length > 1 ? ', and ' + (busy.length - 1) + ' more.' : '.') : '');
    },
    type({ text }) {
      const own = document.activeElement?.matches('input:not([type=checkbox], [type=radio]), textarea') && top().contains(document.activeElement) ? document.activeElement : null, all = spots().filter((node) => node.matches('textarea, input:not([type=checkbox], [type=radio], [type=password])')), box = own || (all.length === 1 ? all[0] : null);
      if (!box) return all.length ? 'Press the field first, or say “numbers”.' : 'There is no field to write in.';
      if (!mayBePressed(box)) return DO.hand({ what: 'press' });
      box.focus(); box.value = (box.value && !/\s$/.test(box.value) ? box.value + ' ' : box.value) + text; box.dispatchEvent(new Event('input', { bubbles: true })); return 'Written.';
    },
    async many({ list }) { let text; for (const one of list) { text = await DO[one.act](one); if (wish) return undefined; await wait(120); } return text; },
  };

  // ---------- The window that explains it ----------
  async function explain(how) {
    const state = how || await whereHeard(), box = el('div', { class: 'voice-help' }), window = sheet('Voice control', box);
    window.classList.add('tall-sheet');
    const go = async (change) => { keep({ known: true, ...change }); window.close(); if (!on) await start(); };
    const paint = (now) => {
      const PRIVATE = 'What you say stays on this device: the words are found here.';
      const start_ = now === 'here' ? [note(PRIVATE, 'good'), on ? null : el('div', { class: 'acts' }, button('Start listening', 'main large', () => go({}), { sign: 'mic' }))]
        : [note((now === 'load' ? 'Load the language once. Then everything you say stays on this device. ' : '') + (now === 'load' ? 'Without it, the' : 'The') + ' maker of this browser (Google, Apple or Microsoft) hears what you say and sends the words back. Names of customers are part of that.'),
          el('div', { class: 'acts' }, now === 'load' ? button('Load the language', 'main large', async () => { if (!await Recognition.install({ langs: [kept.lang], processLocally: true })) throw new Error('The language could not be loaded. Is this device online?'); if (on) off(); await go({}); }, { sign: 'mic' }) : null,
            on ? null : button(now === 'load' ? 'Go on without it' : 'Start listening', now === 'load' ? 'link' : 'main large', () => go({ service: true }), now === 'load' ? {} : { sign: 'mic' }))];
      box.replaceChildren(...[...start_, el('p', { class: 'small', text: 'Press the microphone or the key V to switch it on and off, or hold V while you speak. Sending and deleting ask for a full “yes, send it” or “yes, delete it”. Submit, human checks and passwords are always your own press.' }),
        el('div', { class: 'voice-says' }, SAY.map(([title, list]) => el('section', {}, el('h3', { text: title }), el('ul', {}, list.map((text) => el('li', { text: '“' + text + '”' })))))),
        el('div', { class: 'voice-set' }, field('Your English', select(LANGS, kept.lang, async (lang) => { keep({ lang }); if (on) { off(); toast('Saved. Switch the microphone on again.'); } paint(await whereHeard()); }, { class: 'pick' })),
          el('div', { class: 'say' }, el('span', { text: 'Answers aloud' }), toggle('Answers aloud', kept.aloud, (loud) => { keep({ aloud: loud }); paint(now); })))].filter(Boolean));
    };
    paint(state);
  }

  // ---------- The button, the key, and when it goes off by itself ----------
  let down = 0, held = false;
  const typed = (node) => node?.matches?.('input:not([type=checkbox], [type=radio]), textarea, select, [contenteditable]');
  addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'v' || event.ctrlKey || event.metaKey || event.altKey || typed(event.target)) return;
    event.preventDefault();
    if (event.repeat || down) return;
    down = performance.now(); held = !on; if (held) start();
  });
  const letGo = () => { if (!down) return; const long = performance.now() - down > HOLD; down = 0; if (!held) off(); else if (long && on) { ending = true; it?.stop(); setTimeout(() => { if (ending) off(); }, 2500); } held = false; };
  addEventListener('keyup', (event) => { if (event.key.toLowerCase() === 'v') letGo(); });
  addEventListener('blur', (event) => { if (event.target === globalThis) letGo(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && on) off(); }); // nobody sees any more that it listens
  // A new window came, or one went: the line at the bottom belongs into the one that is open.
  new MutationObserver(() => { if (on && !pill.hidden && pill.parentNode !== top()) top().append(pill); if (tags && tags.layer.parentNode !== top()) number(null); }).observe(document.body, { childList: true });
  // A browser opens a new tab only after a press. What the app wanted to open stands here to be pressed.
  addEventListener('gh:outside', ({ detail }) => { choices.replaceChildren(el('a', { class: 'btn main', href: detail, target: '_blank', rel: 'noopener' }, icon('open'), 'Open it')); tell('A new tab wants your own press.'); aside = true; });
  return { press: () => (on ? off() : start()), explain, state: () => ({ on, here, wish: Boolean(wish) }) };
}
