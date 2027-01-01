// The people one customer writes to on LinkedIn, in the ApplyJet app (docs/LINKEDIN.md). A person of the team finds them in the customer's own browser and pastes the page with the
// results here, a computer of the team writes a short note for each, and a person sends every request by hand: copy the note, open the profile, connect, press "Sent". Nothing here
// searches, reads, connects or writes on LinkedIn. How many go out on one day is held by the server (server/linkedin.mjs), because LinkedIn stops accounts that send many.
import { button, chip, copy, dayWords, el, face, field, firstName, fold, line, many, note, place, plainText, select, sheet, sure, toast, when } from '/staff-app-kit.js';
import { ask, holdUps, item, read, workOf } from '/staff-app-linkedin.js';

// ---------- People out of a page that was copied ----------
// A copied page brings its HTML with it, and in it the links to the profiles. It is read as plain words by the scanner below. Nothing of it becomes part of this page, so nothing in it can run.
const PROFILE = /(?:^|\/\/(?:[a-z]{2,3}\.)?linkedin\.com|\s(?:[a-z]{2,3}\.)?linkedin\.com)\/in\/([^\s/?#"'<>]{2,200})/i;
const BREAKS = /^(?:address|article|aside|blockquote|br|button|dd|div|dl|dt|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|th|tr|ul)$/, SKIPS = /^(?:head|noscript|script|style|svg|template|title)$/;
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '•', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘' };
const decoded = (text) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (whole, ten, hex, name) => {
  if (name) return SIGNS[name.toLowerCase()] ?? whole;
  const number = ten ? Number(ten) : parseInt(hex, 16);
  return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : '';
});
// The lines a reader sees, each with the profiles it leads to.
function linesOf(html) {
  const lines = [{ text: '', links: [] }], cut = () => { if (lines.at(-1).text.trim() || lines.at(-1).links.length) lines.push({ text: '', links: [] }); };
  for (let at = 0; at < html.length;) {
    const open = html.indexOf('<', at), words = html.slice(at, open < 0 ? undefined : open);
    if (words) lines.at(-1).text += decoded(words.replace(/\s+/g, ' '));
    if (open < 0) break;
    if (html.startsWith('<!--', open)) { const end = html.indexOf('-->', open + 4); at = end < 0 ? html.length : end + 3; continue; }
    const tag = /^<(\/?)([a-z][a-z0-9-]*)/i.exec(html.slice(open, open + 40));
    if (!tag) { at = open + 1; continue; }
    let end = open + tag[0].length; // of the tag: the first ">" that does not stand in quotes
    for (let quote = ''; end < html.length && (quote || html[end] !== '>'); end += 1) { if (quote) quote = html[end] === quote ? '' : quote; else if (html[end] === '"' || html[end] === "'") quote = html[end]; }
    const name = tag[2].toLowerCase(), more = html.slice(open + tag[0].length, end);
    at = end + 1;
    if (SKIPS.test(name)) { if (!tag[1] && !more.endsWith('/')) { const close = new RegExp('</' + name, 'gi'); close.lastIndex = at; at = close.exec(html)?.index ?? html.length; } continue; }
    // What is only for a screen reader ("View Ada's profile") stands beside what the eye sees.
    if (BREAKS.test(name) || (name === 'span' && /aria-hidden|visually-hidden|a11y-text|sr-only/.test(more))) cut();
    const link = name === 'a' && !tag[1] && PROFILE.exec(decoded(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(more)?.slice(1).find(Boolean) ?? ''));
    if (link) lines.at(-1).links.push(link[1]);
  }
  return lines;
}
// What stands around a person on LinkedIn and is no name and no title.
const NOISE = /^(?:view .*profile.*|status is .*|connect|message|follow|following|pending|withdraw|invite .*|.*\bdegree connection|[•·]? ?(?:1st|2nd|3rd\+?)|linkedin member|(?:verified|premium)(?: member| profile)?|(?:current|past|summary|skills): .*|provides services.*|[\d.,]+k? followers?.*|hiring|open to work|you|see all.*|try premium.*)$/i;
const clean = (text) => text.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const nameOf = (text) => clean(text.replace(/\s*[•|].*$/, '').replace(/\s*\((?:he|she|they|him|her)\b[^)]*\)/i, '').replace(/[\p{Extended_Pictographic}\u{fe0f}\u{200d}]/gu, ''));
export const handleOf = (link) => { let handle = PROFILE.exec(link)?.[1] ?? link; try { handle = decodeURIComponent(handle); } catch { /* it stays as it is */ } return handle.normalize('NFC').toLowerCase(); };
// aisling-marsh-1a2b3c -> Aisling Marsh. Only a guess, so a person looks at it.
const guessed = (handle) => handleOf(handle).split(/[-_.]+/).filter((part) => part && !/\d/.test(part)).map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');
// -> [{ name, title, url, guess }], 40 at most: out of a page with results, a profile, or lines with a link in them ("Ada Marsh, Recruiter, linkedin.com/in/…").
export function readPeople(text, html = '') {
  const found = new Map(), take = (link, words) => { const key = handleOf(link); if (!found.has(key)) found.set(key, { link, words: [] }); found.get(key).words.push(...words); return key; };
  let now = null;
  for (const { text: raw, links } of linesOf(html)) {
    const words = clean(raw);
    if (/\bmutual connection|\bother mutual\b/i.test(words)) { now = null; continue; } // people whom both know, not people who were found
    if (links.length) now = take(links[0], []);
    if (now && words && !NOISE.test(words)) take(now, [words]);
  }
  if (!found.size) {
    let before = [];
    for (const raw of text.split('\n')) {
      const link = PROFILE.exec(' ' + raw);
      if (!link) { if (clean(raw) && !NOISE.test(clean(raw))) before.push(clean(raw)); continue; }
      const beside = raw.replace(/(?:https?:\/\/)?(?:[\w-]+\.)*linkedin\.com\/in\/\S*/gi, '\t').split(/\t+|\s[|–—·-]\s|,\s/).map(clean).filter(Boolean);
      take(link[1], beside.length ? [beside[0], beside.slice(1).join(', ')].filter(Boolean) : before.slice(-2)); before = [];
    }
  }
  return [...found.values()].slice(0, 40).map(({ link, words }) => {
    const name = nameOf(words[0] || ''), named = name.length > 1 && name.length <= 80 && /\p{L}/u.test(name);
    return { name: named ? name : guessed(link), title: (words.slice(1).find((one) => nameOf(one) !== name) || '').slice(0, 200), url: 'https://www.linkedin.com/in/' + link, guess: !named };
  });
}
const RECRUITS = /recruit|talent|\bhr\b|human resources|people (?:partner|operations|ops|team|and culture|& culture)|hiring|resourcing/i, LEADS = /manager|head of|director|\blead\b|founder|chief|\bvp\b/i;
// Who of them fits best: somebody who hires, then somebody who leads. More when their company stands in the title.
export const fits = (title, company) => (RECRUITS.test(title) ? 4 : LEADS.test(title) ? 2 : 0) + (company && plainText(title).includes(plainText(plainCompany(company))) ? 1 : 0);
const plainCompany = (company) => company.replace(/["“”]/g, '').replace(/[\s,]+(?:ltd|limited|plc|inc|llc|dac|gmbh|b\.?v|s\.?a)\.?$/i, '').trim();
export const searchFor = (company, words) => 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent('"' + plainCompany(company) + '" ' + words);
const SEARCHES = [['Recruiters and HR', '(recruiter OR "talent acquisition" OR "human resources")'], ['Managers', '(manager OR head OR lead OR director)']];

const CONNECTIONS = 'https://www.linkedin.com/mynetwork/invite-connect/connections/', ROWS = 5;
const people = (count) => many(count, 'person', 'people'), whoIs = ({ title, company }) => [title, company].filter(Boolean).join(' · ');
const kept = (name, details) => { details.dataset.keep = name; return details; }; // it stays open when the number in its title changes

export async function draw(app, one, box) {
  const mine = workOf(one);
  if (!box.children.length) box.append(el('section', { class: 'card', id: 'pl-head' }, el('p', { class: 'small', text: 'Loading…' })), el('div', { class: 'stage', hidden: true },
    [['send', 'due'], ['find', 'sent', 'past']].map((names) => el('div', { class: 'tab' }, names.map((name) => el('section', { class: 'card', id: 'pl-' + name }))))));
  if (mine.view) paint(app, one, box, mine);
  await read(app, one, mine, box);
  if (box.isConnected) paint(app, one, box, mine);
}

function paint(app, one, box, mine) {
  const { view } = mine, { limits } = view, first = firstName(one.name), again = () => { if (box.isConnected) paint(app, one, box, mine); };
  const [headBox, sendBox, dueBox, sentBox, pastBox, findBox] = ['head', 'send', 'due', 'sent', 'past', 'find'].map((name) => box.querySelector('#pl-' + name));
  const of = (...states) => view.people.filter(({ state }) => states.includes(state)), ready = of('ready'), room = Math.max(0, Math.min(limits.day - limits.sentToday, limits.week - limits.sentWeek));
  const writing = of('new').filter(({ why }) => !why), without = of('new').filter(({ why }) => why), due = view.people.filter((person) => person.due), answered = of('answered'), closed = of('no', 'skip');
  const waiting = of('sent', 'accepted').filter((person) => !person.due).sort((a, b) => b.sentOn.localeCompare(a.sentOn)), sentOn = ({ sentOn: day }) => (day === limits.date ? 'today' : 'on ' + dayWords(day));

  // ---------- One press ----------
  // The answer stands here at once, and the rest of the app hears of it. A window it came from closes first: what is said would go with it.
  async function move(person, change, said, window) {
    const answer = await ask(app, mine, 'PATCH', 'people/' + encodeURIComponent(person.id), change);
    window?.close(); toast(typeof said === 'function' ? said(answer) : said); again(); app.changed();
  }
  // The words are copied first: once LinkedIn is in front, a page may not copy any more.
  const take = (person, words, what) => async () => { if (words) await copy(words, what + ' copied. ' + person.name + ' opens.'); mine.copied.add(person.id + what); again(); await app.open(person.url, one.id); };
  const about = (person, words) => ({ 'aria-label': words + ': ' + person.name });
  const act = (person, words, look, change, said, more = {}) => button(words, look, () => move(person, change, said), { ...about(person, words), ...more });
  const more = (person, words = 'Change', look = 'link') => button(words, look, () => everything(person), about(person, words));
  const skip = (person) => act(person, 'Not this one', 'link', { state: 'skip' }, person.name + ' is left out. Bring them back under "Closed".');
  const said = { answered: (person) => 'Good. ' + person.name + ' answered.', no: (person) => person.name + ' is closed.' };

  // Everything about one person: the three texts, as long as they are not sent, and what takes a wrong press back.
  function everything(person) {
    const texts = [['note', 'Note with the request', 200, 4, person.sentOn], ['message', 'Message when they accepted', 1000, 6, person.messageAt], ['follow', 'Second message, a week later', 1000, 4, person.followAt]].filter(([key, , , , gone]) => !gone || person[key]);
    const boxes = new Map(texts.filter(([, , , , gone]) => !gone).map(([key, , max, rows]) => [key, el('textarea', { rows, maxlength: max, value: person[key] || '', 'data-kind': 'note', 'data-match': person.matchId || null })]));
    const back = (words, change, told) => button(words, 'link', () => move(person, change, told, window), about(person, words));
    const window = sheet(person.name, el('p', { class: 'small', text: whoIs(person) + (person.role ? '. About the role ' + person.role : '') + '.' }),
      texts.map(([key, title, max, , gone]) => (gone ? el('div', { class: 'field' }, el('span', { text: title + ', sent ' + (key === 'note' ? sentOn(person) : when(gone)) }), el('div', { class: 'ln-words', text: person[key] })) : field(title + ', ' + max.toLocaleString('en-IE') + ' characters at most', boxes.get(key)))),
      boxes.size ? el('p', { class: 'small', text: 'Only what the facts of ' + first + ' say.' }) : null,
      el('div', { class: 'acts' }, boxes.size ? button('Save', 'main', () => move(person, Object.fromEntries([...boxes].map(([key, area]) => [key, area.value.trim()])), 'Saved.', window)) : null, button('Open the profile', 'soft', () => app.open(person.url, one.id), { sign: 'open', ...about(person, 'Open the profile') }),
        person.state === 'sent' && person.sentOn === limits.date ? back('Not sent', { state: 'ready' }, 'Taken back.') : person.state === 'accepted' ? [person.messageAt ? back('The message is not sent', { wrote: 'none' }, 'Taken back.') : back('Not accepted', { state: 'sent' }, 'Taken back.'), back('No answer', { state: 'no' }, said.no(person))] : null,
        button('Remove from the list', 'link', async () => {
          if (!await sure('Remove ' + person.name + '?', 'Everything about this person is deleted here' + (person.sentOn ? ', also that a request went out.' : '.'), 'Remove', 'bad')) return;
          await ask(app, mine, 'DELETE', 'people/' + encodeURIComponent(person.id)); mine.view = { ...mine.view, people: mine.view.people.filter(({ id }) => id !== person.id) };
          window.close(); toast(person.name + ' is removed.'); again(); app.changed();
        }, about(person, 'Remove from the list'))));
  }

  // ---------- Today ----------
  place(headBox, [limits, view.why, view.facts, view.stopped, Boolean(view.notes), view.people.length > 0], () => [el('div', { class: 'card-head ln-head' },
    el('span', { class: 'score', vars: { part: 100 * limits.sentToday / limits.day }, role: 'img', 'aria-label': limits.sentToday + ' of ' + limits.day + ' requests sent today', text: String(limits.sentToday) }),
    el('div', { class: 'grow' }, el('h2', { text: 'People on LinkedIn' }), el('span', { class: 'small', text: limits.sentToday + ' of ' + limits.day + ' requests sent today, ' + limits.sentWeek + ' of ' + limits.week + ' in 7 days' })),
    view.people.length ? button('See who accepted', 'soft', () => app.open(CONNECTIONS, one.id), { sign: 'open' }) : null), holdUps(app, one, view, { facts: true, writes: true })]);

  // ---------- To send ----------
  const row = (person, open, ends, ...inside) => item({ keep: person.id, 'data-person': person.id, open, lead: face(person.name), title: person.name, small: whoIs(person), ends }, person.role ? el('p', { class: 'small', text: 'About the role ' + person.role }) : null, inside);
  function toSend(person, open, now) {
    const copied = mine.copied.has(person.id + 'Note'), first = person.note ? 'Copy the note and open the profile' : 'Open the profile'; // a request may go out without a note, too
    return row(person, open, null, person.note ? el('div', { class: 'ln-words', text: person.note }) : el('p', { class: 'small', text: 'Without a note: press Connect, then Send.' }), el('div', { class: 'acts' }, now ? [button(first, copied ? 'soft' : 'main', take(person, person.note, 'Note'), { sign: person.note ? 'copy' : 'open', ...about(person, first) }),
      act(person, 'Sent', copied ? 'main' : 'soft', { state: 'sent' }, (answer) => 'Noted. ' + answer.limits.sentToday + ' of ' + answer.limits.day + ' today.', { sign: 'check' })] : null, more(person), skip(person)));
  }
  async function writeAgain(person) { await ask(app, mine, 'POST', mine.id + '/write', { what: 'notes', people: [person.id] }); toast('Ordered. A computer writes it.'); again(); app.changed(); app.wake(); }
  sendBox.hidden = view.stopped || !view.people.length;
  if (!sendBox.hidden) place(sendBox, [ready, without, writing.length, view.notes, room, [...mine.copied]], () => {
    const today = ready.slice(0, room), later = ready.slice(room);
    return [el('div', { class: 'card-head ln-head' }, el('h2', { text: 'To send today' }), today.length ? el('span', { class: 'small', text: people(today.length) }) : null, el('span', { class: 'grow' }), writing.length ? chip(many(writing.length, 'note') + (view.notes === 'works' ? ' being written' : ' to be written'), 'work') : null),
      room ? null : note(limits.sentToday >= limits.day ? limits.day + ' requests went out today. LinkedIn stops accounts that send many, so the next ones go out tomorrow.' : limits.week + ' requests went out in 7 days. LinkedIn stops accounts that send many, so wait a day or two.', 'warn'),
      ready.length || without.length ? null : el('p', { class: 'small', text: writing.length ? 'A computer writes the notes. They appear here.' : 'Nobody waits for a request. Find people at another company.' }), today.map((person, at) => toSend(person, at === 0, true)),
      without.map((person) => row(person, false, chip('No note', 'warn'), note(person.why, 'warn'), el('div', { class: 'acts' }, button('Try again', 'soft', () => writeAgain(person), about(person, 'Try again')), more(person, 'Write it yourself', 'soft'), skip(person)))),
      today.length ? el('p', { class: 'small ln-full', text: 'On the profile: Connect, Add a note, paste, Send. When LinkedIn allows no more notes this month, connect without one. The message goes out when they accept.' }) : null,
      later.length ? kept('later', fold('Later: ' + people(later.length), later.map((person) => toSend(person, false, false)))) : null];
  });

  // ---------- Accepted: the message, and a week later once more ----------
  dueBox.hidden = view.stopped || !due.length;
  if (!dueBox.hidden) place(dueBox, [due, [...mine.copied]], () => [el('div', { class: 'card-head ln-head' }, el('h2', { text: 'They accepted: write to them' }), el('span', { class: 'small', text: people(due.length) })), due.map((person, at) => {
    const what = person.due === 'message' ? 'Message' : 'Second message', copied = mine.copied.has(person.id + what);
    return row(person, at === 0, person.due === 'follow' ? chip('No answer since ' + when(person.messageAt), 'warn') : null, el('div', { class: 'ln-words', text: person[person.due] }), el('div', { class: 'acts' },
      button('Copy the message and open the profile', copied ? 'soft' : 'main', take(person, person[person.due], what), { sign: 'copy', ...about(person, 'Copy the message and open the profile') }),
      act(person, 'Sent', copied ? 'main' : 'soft', { wrote: person.due }, 'Noted: the message to ' + person.name + ' is sent.', { sign: 'check' }), act(person, 'They answered', 'link', { state: 'answered' }, said.answered(person)), more(person)));
  })]);

  // ---------- Sent, and waiting ----------
  const name = (person) => button(person.name, 'link pl-name', () => everything(person), about(person, 'Everything about'));
  const story = (person) => whoIs(person) + (person.state === 'accepted' ? person.messageAt ? '. Message sent ' + when(person.messageAt) : '. Accepted' : '. Sent ' + sentOn(person));
  sentBox.hidden = !waiting.length;
  if (!sentBox.hidden) place(sentBox, [waiting, mine.all, view.stopped, limits.date], () => [el('div', { class: 'card-head ln-head' }, el('h2', { text: 'Waiting for them' }), el('span', { class: 'small', text: people(waiting.length) })), waiting.slice(0, mine.all ? undefined : ROWS).map((person) => line(name(person), story(person),
    view.stopped ? null : [person.state === 'sent' ? act(person, 'Accepted', 'soft', { state: 'accepted' }, person.name + ' accepted. The message is ready.') : act(person, 'They answered', 'soft', { state: 'answered' }, said.answered(person)), act(person, 'No answer', 'link', { state: 'no' }, said.no(person))])),
  waiting.length > ROWS ? el('div', { class: 'pl-more' }, button(mine.all ? 'Show fewer' : 'Show ' + (waiting.length - ROWS) + ' more', 'link', () => { mine.all = !mine.all; again(); })) : null]);

  // ---------- Over ----------
  const over = (person) => (person.state === 'skip' ? '. Left out' : person.state === 'no' ? '. No answer, sent ' + sentOn(person) : '. Answered ' + when(person.answeredAt));
  pastBox.hidden = !answered.length && !closed.length;
  if (!pastBox.hidden) place(pastBox, [answered, closed, view.stopped], () => [[answered, 'Answered'], [closed, 'Closed']].filter(([list]) => list.length).map(([list, title]) => kept(title, fold(title + ': ' + people(list.length), list.map((person) => line(name(person), whoIs(person) + over(person),
    view.stopped ? null : act(person, 'Back', 'link', { state: person.state === 'skip' ? 'ready' : person.acceptedAt ? 'accepted' : 'sent' }, person.name + ' is back in the list.')))))));

  // ---------- Find people ----------
  // A company goes out of the choice with the first person of it. While a page is open here it stays, or its people would go to the next company.
  const there = new Set(view.people.map((person) => handleOf(person.url))), companies = mine.found && mine.role && !view.companies.some(({ matchId }) => matchId === mine.role.matchId) ? [mine.role, ...view.companies] : view.companies;
  if (mine.at === undefined || (mine.at !== 'other' && !companies.some(({ matchId }) => matchId === mine.at))) mine.at = companies[0]?.matchId ?? 'other';
  mine.role = companies.find(({ matchId }) => matchId === mine.at) ?? null;
  const company = () => mine.role?.company ?? (mine.other || '').trim();
  findBox.hidden = view.stopped;
  if (!findBox.hidden) place(findBox, [companies, mine.at, mine.found?.map(({ url, name: who, title, guess }) => [url, who, title, guess]), [...there]], () => {
    const searches = SEARCHES.map(([text, words]) => button(text, 'soft', () => app.open(searchFor(company(), words), one.id), { sign: 'search', 'aria-label': 'Search on LinkedIn: ' + text })), add = mine.found ? button('Add', 'main', send, { sign: 'plus' }) : null;
    // What needs a company, and somebody who is ticked.
    const count = () => { const some = mine.found?.filter((person) => person.on).length; for (const search of searches) search.disabled = !company(); if (add) { add.disabled = !some || !company(); add.lastElementChild.textContent = some ? 'Add ' + people(some) : 'Add'; } };
    count();
    return [el('h2', { text: 'Find people' }), el('p', { class: 'small', text: 'Open a search in the browser of ' + first + ', copy the whole page with the results' + (matchMedia('(pointer: fine)').matches ? ' (Ctrl and A, then Ctrl and C)' : '') + ' and paste it here. The link of one profile works, too.' }),
      el('div', { class: 'pl-find' }, companies.length ? field('Where ' + first + ' applied', select({ ...Object.fromEntries(companies.map(({ matchId, company: at, role }) => [matchId, at + ', ' + role])), other: 'Another company' }, mine.at, (value) => { mine.at = value; document.activeElement?.blur(); again(); })) : null,
        mine.role ? null : field('Company', el('input', { maxlength: 160, value: mine.other || '', autocomplete: 'off', oninput: (event) => { mine.other = event.target.value; count(); } })), el('div', { class: 'acts' }, searches)),
      mine.found ? foundList(add, count) : field('Page or link', el('textarea', { rows: 3, onpaste: (event) => { event.preventDefault(); got(event.target, event.clipboardData?.getData('text/plain') || '', event.clipboardData?.getData('text/html') || ''); }, onchange: (event) => { if (event.target.value.trim()) got(event.target, event.target.value, ''); } }))];
  });
  function got(area, text, html) {
    const found = readPeople(text, html).filter((person) => handleOf(person.url) !== handleOf(view.url || '')); // the customer's own picture stands on every page
    if (!found.length) return void toast('No profile is in it. Copy the whole page with the results, or the link of one profile (linkedin.com/in/…).', 'stop');
    const free = found.filter((person) => !there.has(handleOf(person.url))), best = free.length === 1 ? free : free.map((person) => [fits(person.title, company()), person]).filter(([points]) => points > 1).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, person]) => person);
    mine.found = found.map((person) => ({ ...person, on: best.includes(person) }));
    area.blur(); again();
  }
  function foundList(add, count) { return [el('div', { class: 'card-head ln-head' }, el('b', { class: 'grow', text: people(mine.found.length) + ' on the page' }), button('Paste another', 'link', () => { mine.found = null; again(); })),
    el('ul', { class: 'pl-found', 'data-rolls': 'found' }, mine.found.map((person) => { const old = there.has(handleOf(person.url)); return el('li', {}, el('label', {}, el('input', { type: 'checkbox', checked: person.on && !old, disabled: old, 'aria-label': person.name, onchange: (event) => { person.on = event.target.checked; count(); } }),
      el('span', { class: 'grow' }, el('b', { text: person.name }), el('span', { class: 'small', text: old ? 'In the list already' : person.title || 'No title on the page' }))), old || !person.guess ? null : button('Put right', 'link', () => rename(person), about(person, 'Put the name right'))); })), el('div', { class: 'acts' }, add)]; }
  function rename(person) {
    const who = el('input', { maxlength: 120, value: person.name, autocomplete: 'off' }), title = el('input', { maxlength: 200, value: person.title, autocomplete: 'off' });
    const window = sheet('Who is it?', el('form', { class: 'tab', on: () => { Object.assign(person, { name: who.value.trim() || person.name, title: title.value.trim(), guess: false, on: true }); window.close(); again(); } }, field('Name', who), field('Title', title), el('div', { class: 'acts' }, el('button', { type: 'submit', class: 'btn main', text: 'Done' }))));
    window.classList.add('small-sheet'); who.focus();
  }
  async function send() {
    const list = mine.found.filter((person) => person.on && !there.has(handleOf(person.url))), at = company(), matchId = mine.role?.matchId, refused = [];
    let added = 0;
    for (let n = 0; n < list.length; n += 20) {
      const answer = await ask(app, mine, 'POST', mine.id + '/people', { people: list.slice(n, n + 20).map(({ name: who, title, url }) => ({ name: who, title, url, company: at, matchId })) });
      added += answer.added; refused.push(...answer.refused);
    }
    Object.assign(mine, { found: null, role: null, other: '' });
    if (refused.length) sheet('Not added', refused.map((person) => line(person.name, person.why)));
    toast(added ? people(added) + ' added. A computer writes the notes.' : 'Nobody was added.', added ? '' : 'stop');
    again(); app.changed(); if (added) app.wake();
  }

  const stage = box.querySelector('.stage');
  const left = !sendBox.hidden || !dueBox.hidden;
  stage.hidden = false; stage.classList.toggle('two', left); stage.firstElementChild.hidden = !left;
}
