// The LinkedIn profile of one customer in the ApplyJet app (docs/LINKEDIN.md), in four steps: a person pastes the page and presses what is seen on it, a computer of the team writes the
// new texts, a person puts each of them into LinkedIn, and with 80 points it is delivered. Nothing here signs in to LinkedIn, reads it or writes on it: a button opens a page in the
// customer's own browser, or copies words. What counts and what is refused is decided by the server (server/linkedin.mjs), and its reasons stand here in its own words.
import { button, chip, copy, el, field, firstName, icon, line, many, note, place, plainText, round, sheet, steps, sure, toast, when } from '/staff-app-kit.js';

// ---------- What the server said last ----------
// One answer for this tab and for the one with the people (staff-app-people.js), so going from one to the other shows it at once.
const known = new Map();
export function workOf(one) {
  if (!known.has(one.id)) known.set(one.id, { id: encodeURIComponent(one.id), key: '', view: null, last: Promise.resolve(), wants: {}, copied: new Set() });
  return known.get(one.id);
}
// One question after the other: so the last answer is the newest, and a look at the server never brings back what a press has changed since.
export function ask(app, mine, method, path, body) {
  const work = async () => {
    let answer;
    try { answer = await app.api(method, 'linkedin/' + path, body); } catch (error) {
      if (method !== 'GET' && [404, 409].includes(error.status)) app.changed(); // somebody else was faster, so what stands here is old
      throw error;
    }
    if (answer.people) mine.view = answer;
    else if (answer.person) mine.view = { ...mine.view, limits: answer.limits, people: mine.view.people.map((person) => (person.id === answer.person.id ? { ...person, ...answer.person } : person)) };
    return answer;
  };
  return (mine.last = mine.last.then(work, work));
}
// Asked again when the app has news of this customer or somebody pressed something, and with all news while a computer writes.
// When the very first look fails, the box is empty again: then the page of the customer says why, with "Try again".
export async function read(app, one, mine, box) {
  const key = JSON.stringify([one.linkedin, one.people, one.cv?.facts, app.presses]);
  if (key === mine.key && !mine.view.writing && !mine.view.notes) return;
  try { await ask(app, mine, 'GET', mine.id); } catch (error) { if (!mine.view) box.replaceChildren(); throw error; }
  mine.key = key;
}

// ---------- Pieces of both tabs ----------
// What holds the work up, under the title: the facts, the server's reason (a hint while something waits, else a fault), and a device that has no browser of the customer.
export function holdUps(app, one, view, { facts, writes }) {
  const first = firstName(one.name);
  return [facts && !view.facts && !view.stopped ? [note('The facts of ' + first + ' are not confirmed yet. Every word is written from them, and from nothing else.', 'warn'),
    el('div', { class: 'acts' }, one.jobs.has ? button('Read the facts', 'main', () => app.go(one.id, 'cv')) : button('Confirm them in Operations', 'main', () => app.operations('details', one.id)))] : view.why ? note(view.why, view.writing || view.notes ? 'warn' : 'stop') : null,
  writes && !view.stopped && app.here !== 'computer' ? el('p', { class: 'small', text: 'On this device LinkedIn opens with the account you use here. The browser of ' + first + ' opens in the app on the computer.' }) : null];
}
// One thing in a list that opens.
export const item = ({ keep, open, lead, title, small, ends, ...more }, ...inside) => el('details', { class: 'ln-item', 'data-keep': keep, open, ...more }, el('summary', {}, lead, el('span', { class: 'grow' }, el('b', { text: title }), el('span', { class: 'small', text: small })), ends, icon('down')), el('div', {}, inside));

// ---------- The page that was pasted ----------
// Is it the page of this customer? The name stands at the top of a profile. When no part of it is there, somebody else was open. A name on LinkedIn may be a shorter one, so one part is enough.
export function onPage(name, text) {
  const top = new Set(plainText(text.split('\n').slice(0, 60).join('\n')).split(/[^\p{L}]+/u)), parts = plainText(name).split(/[^\p{L}]+/u).filter((part) => part.length > 2);
  return !parts.length || parts.some((part) => top.has(part));
}

// ---------- What a person sees on it ----------
// [part of the points, its name, more about it, what is asked]: buttons that are true or not ([key, words, what it needs first]), or one choice out of a few (key, { value: words }).
const LOOK = [
  ['banner', 'Banner', '', [['banner_custom', 'Their own'], ['banner_positioning', 'Says what they do', 'banner_custom'], ['banner_contact', 'How to reach them', 'banner_custom']]],
  ['photo', 'Photo', '', [['photo', 'There is one'], ['photo_recent', 'Under 2 years old', 'photo'], ['photo_face', 'The face fills it', 'photo']]],
  ['contact', 'Contact', '', [['custom_url', 'Address with their name'], ['contact_link', 'Email or link'], ['same_handle', 'Same name everywhere']]],
  ['featured', 'Featured', 'things in it', 'featured', { 0: 'None', 1: '1', 2: '2', 3: '3 or more' }],
  ['recommendations', 'Recommendations', 'of the last 2 years', 'recommendations', { 0: 'None', 1: '1', 2: '2', 3: '3 or more' }],
  ['', 'Top 3 skills', 'with an endorsement', 'top_skills_endorsed', { 0: 'None', 1: '1', 2: '2', 3: 'All 3' }],
  ['activity', 'Activity', 'last post or comment', 'last_activity', { week: 'In 7 days', month: 'In 30 days', none: 'Older, or none' }],
];
// What a press on a true-or-not button changes: "Says what they do" is only true of a banner of their own, and without a photo nothing about it is.
export function pressed(seen, group, key) {
  const needs = group.find(([each]) => each === key)[2], on = !seen[key];
  return { [key]: on, ...(on && needs ? { [needs]: true } : {}), ...(on ? {} : Object.fromEntries(group.filter(([, , its]) => its === key).map(([other]) => [other, false]))) };
}

const STEPS = ['Paste the profile', 'New texts', 'Put into LinkedIn', 'Delivered'], AT = { none: 0, paste: 0, write: 1, 'put-in': 2, done: 3 };
// What still stands between the texts and "Delivered". The server holds it against the same (liDeliver).
export function missing({ texts, problems, writing, after, before, pass }) {
  const left = texts.filter((text) => !text.done).length;
  return [writing && 'wait for the computer', left && many(left, 'text') + ' to put in', problems.length && many(problems.length, 'thing') + ' to put right',
    after === null ? 'press what you see on the profile' : after < pass ? many(pass - after, 'more point') : before !== null && after <= before && 'more points than the ' + before + ' of before'].filter(Boolean);
}
function summary({ before, after, pass }, delivered) {
  const now = after ?? before;
  if (now === null) return 'The points come with the new texts. ' + pass + ' of 100 is the least.';
  if (delivered) return before === null ? now + ' of 100 points' : before + ' points before, ' + now + ' now';
  return after === null ? now + ' of 100 points now. ' + pass + ' is the least.' : (before === null ? '' : before + ' points before, ') + after + ' with the new texts. ' + pass + ' is the least.';
}

export async function draw(app, one, box) {
  const mine = workOf(one);
  if (!box.children.length) box.append(el('section', { class: 'card', id: 'ln-head' }, el('p', { class: 'small', text: 'Loading…' })), el('div', { class: 'stage', hidden: true },
    el('div', { class: 'tab' }, el('section', { class: 'card', id: 'ln-texts' }), el('section', { class: 'card', id: 'ln-page' })), el('div', { class: 'tab' }, el('section', { class: 'card', id: 'ln-seen' }), el('section', { class: 'card', id: 'ln-points' }))));
  if (mine.view) paint(app, one, box, mine);
  await read(app, one, mine, box);
  if (box.isConnected) paint(app, one, box, mine);
}

function paint(app, one, box, mine) {
  const { view } = mine, at = AT[view.step], ended = at === 3, anew = Boolean(mine.anew) && !view.stopped, again = () => { if (box.isConnected) paint(app, one, box, mine); };
  const [headBox, textsBox, pageBox, seenBox, pointsBox] = ['head', 'texts', 'page', 'seen', 'points'].map((name) => box.querySelector('#ln-' + name));
  // A press: the answer stands here at once, and the rest of the app hears of it. A window it came from closes first: what is said would go with it.
  async function send(method, path, body, said, window) {
    const answer = await ask(app, mine, method, mine.id + path, body);
    window?.close(); toast(said ?? summary(answer, true)); again(); app.changed();
  }

  // ---------- Where it stands ----------
  place(headBox, [view.url, view.before, view.after, view.step, view.facts, view.why, Boolean(view.writing), Boolean(view.pasted)], () => {
    const value = view.after ?? view.before;
    return [el('div', { class: 'card-head ln-head' }, el('span', { class: 'score' + (value !== null && value < view.pass ? ' low' : ''), vars: { part: value ?? 0 }, role: 'img', 'aria-label': value === null ? 'No points yet' : value + ' of 100 points', text: value === null ? '–' : String(value) }),
      el('div', { class: 'grow' }, el('h2', { text: 'LinkedIn profile' }), el('span', { class: 'small', text: summary(view, ended) })),
      view.url ? el('div', { class: 'acts' }, button('Open the profile', at || view.pasted ? 'soft' : 'main', () => app.open(view.url, one.id), { sign: 'open' }), round('gear', 'Change the link', link)) : button('Add the link', 'main', link, { sign: 'plus', 'aria-label': 'Add the link of the profile' })),
    steps(STEPS.map((title, index) => ({ title, state: index < at || ended ? 'done' : index === at ? 'now' : 'later' }))), holdUps(app, one, view, { facts: at < 2, writes: at === 2 })];
  });
  function link() {
    const input = el('input', { inputmode: 'url', maxlength: 300, value: view.url || '', autocomplete: 'off' }), window = sheet('The LinkedIn profile of ' + one.name, el('form', { class: 'tab', on: () => send('PUT', '', { url: input.value.trim() }, 'Saved.', window) },
      field('Link to the profile', input), el('div', { class: 'acts' }, el('button', { type: 'submit', class: 'btn main', text: 'Save' }))));
    window.classList.add('small-sheet'); input.focus();
  }

  // ---------- 1 The page of the profile ----------
  const pasting = anew || (!view.pasted && at < 2);
  pageBox.hidden = view.stopped || (ended && !anew);
  if (!pageBox.hidden) place(pageBox, [pasting, view.pasted?.at, anew], () => {
    if (pasting) return pasteBox();
    return [line('The page of the profile', view.pasted ? 'Pasted ' + when(view.pasted.at) + ', ' + view.pasted.text.length.toLocaleString('en-IE') + ' characters' : 'It is not kept any more', view.pasted ? button('Read it', 'link', readPage) : null, button('Paste it again', 'soft', () => { mine.anew = true; again(); })),
      !view.pasted || onPage(one.name, view.pasted.text) ? null : note('The name ' + one.name + ' does not stand at the top of this page. Is it the right profile?', 'warn')];
  });
  function pasteBox() {
    const said = el('p', { class: 'note stop', role: 'alert', hidden: true }), keep = button('Save the page', 'main', () => save(area.value), { hidden: true });
    const area = el('textarea', { rows: 5, 'aria-label': 'The page of the profile', oninput: () => { keep.hidden = !area.value.trim(); }, onpaste: (event) => {
      const text = event.clipboardData?.getData('text/plain');
      if (!text?.trim() || area.value.trim()) return; // into words that stand there already: "Save the page" is there for that
      event.preventDefault(); save(text);
    } });
    async function save(text) {
      said.hidden = true; area.disabled = true;
      try {
        await ask(app, mine, 'PUT', mine.id, { pasted: text });
        mine.anew = false; mine.copied.clear(); area.blur(); toast('Saved.'); again(); app.changed();
      } catch (error) { said.textContent = error.message; said.hidden = false; } finally { area.disabled = false; }
    }
    if (anew) setTimeout(() => area.focus());
    return [el('div', { class: 'card-head' }, el('h2', { class: 'grow', text: 'Paste the page here' }), anew ? button('Cancel', 'link', () => { mine.anew = false; area.blur(); again(); }) : null),
      el('p', { class: 'small', text: 'On a computer: open the profile, press Ctrl and A, then Ctrl and C, and paste it here. It is saved at once.' }), el('div', { class: 'field ln-paste' }, area), said, keep];
  }
  function readPage() {
    const window = sheet('The page as it was pasted', el('div', { class: 'advert', text: view.pasted.text }), el('div', { class: 'acts' }, button('Remove it', 'bad', () => send('PUT', '', { pasted: '' }, 'Removed.', window))));
    window.classList.add('tall-sheet');
  }

  // ---------- What the eye sees ----------
  const wants = Object.keys(mine.wants).length > 0, seen = view.seen || wants ? { ...view.seen, ...mine.wants } : null;
  seenBox.hidden = view.stopped || ended;
  if (!seenBox.hidden) place(seenBox, [seen, view.parts.map((part) => [part.after, part.before]), at > 1], () => [el('h2', { text: at > 1 ? 'What stands on the profile now?' : 'What do you see on the profile?' }), LOOK.map(([id, title, more, asks, choices]) => {
    const part = view.parts.find((each) => each.id === id), count = part?.after ?? part?.before ?? null;
    const act = (words, on, change) => el('button', { type: 'button', class: 'btn soft', 'aria-pressed': String(on), 'aria-label': title + ': ' + words, on: () => see(change()) }, words);
    const isIt = (value) => seen !== null && (asks === 'last_activity' ? seen[asks] === value : Math.min(3, seen[asks] ?? 0) === Number(value));
    return el('div', { class: 'ln-see', role: 'group', 'aria-label': title }, el('div', {}, el('b', { text: title }), more ? el('span', { class: 'small', text: more }) : null), el('div', { class: 'acts' }, choices ? Object.entries(choices).map(([value, words]) => act(words, isIt(value), () => ({ [asks]: asks === 'last_activity' ? value : Number(value) })))
      : asks.map(([key, words]) => act(words, Boolean(seen?.[key]), () => pressed(seen || {}, asks, key)))), count === null ? null : el('span', { class: 'small num', text: count + ' of ' + part.max }));
  })]);
  // The button is coloured at once. The points follow with the answer.
  async function see(change) {
    Object.assign(mine.wants, change); again();
    try { await ask(app, mine, 'PUT', mine.id, { seen: change }); } finally { for (const [key, value] of Object.entries(change)) if (mine.wants[key] === value) delete mine.wants[key]; again(); }
  }

  // ---------- 2 and 3 The new texts ----------
  const inside = view.texts.filter((text) => text.done).length, checks = view.texts.some((text) => text.changed), left = missing(view), next = view.texts.find((text) => !text.done)?.id, writes = Boolean(view.writing) && !checks;
  textsBox.hidden = (at === 0 && !view.texts.length && !view.pasted) || (ended && anew) || (view.stopped && !view.texts.length);
  if (!textsBox.hidden) place(textsBox, [view.texts, view.problems, view.writing, view.why, view.facts, seen !== null, Boolean(view.pasted), view.delivered, at, left, [...mine.copied]], () => [
    el('div', { class: 'card-head ln-head' }, el('h2', { text: 'New texts' }), ended ? chip('Delivered' + (view.delivered ? ' ' + when(view.delivered.at) : ''), 'good')
      : view.writing ? chip(checks ? (view.writing === 'works' ? 'Being checked' : 'Wait for a check') : view.writing === 'works' ? 'Being written' : 'Wait for a computer', 'work') : view.texts.length ? el('span', { class: 'small', text: inside + ' of ' + view.texts.length + ' in LinkedIn' }) : null, el('span', { class: 'grow' }),
    view.stopped ? null : ended ? button('Begin again', 'soft', () => { mine.anew = true; again(); }) : !view.texts.length ? button(view.why && !view.writing ? 'Try again' : 'Write the new texts', 'main', write, { disabled: !view.facts || seen === null || Boolean(view.writing), sign: 'cv' })
      : el('div', { class: 'acts' }, button('Write again', 'link', rewrite, { disabled: !view.facts || !view.pasted || Boolean(view.writing) }), button('Deliver', 'main', () => send('POST', '/deliver', {}), { disabled: left.length > 0, sign: 'check' }))),
    at < 2 ? el('p', { class: 'small', text: view.writing === 'works' ? 'A computer writes them now from the confirmed facts. That takes a minute or two.' : view.writing ? 'The next computer that is on writes them.'
      : seen === null ? 'First press what you see on the profile: it counts for the points.' : 'Headline, About, the roles, up to 15 skills and words for the banner, all from the confirmed facts.' })
      : ended && !view.texts.length ? el('p', { class: 'small', text: 'It was delivered without this page, so its texts are not here.' }) : at === 2 && left.length ? el('p', { class: 'small ln-left', text: 'Still to do: ' + left.join(', ') + '.' }) : null,
    view.problems.filter(({ id }) => !view.texts.some((text) => text.id === id)).map(({ text }) => note(text, 'warn')), view.texts.map(textRow)]);
  async function write() { await send('POST', '/write', { what: 'profile' }, 'Ordered. A computer writes them.'); app.wake(); }
  async function rewrite() { if (await sure('Write all the texts again?', 'The texts that stand here now are replaced, also what was changed by hand.', 'Write again')) await write(); }
  const tick = (text, done) => send('PUT', '/texts/' + encodeURIComponent(text.id), { done }, done ? 'Noted: ' + text.title + ' is in LinkedIn.' : 'Taken back.');
  function textRow(text) {
    const wrong = view.problems.filter(({ id }) => id === text.id), skills = text.id === 'skills' ? text.text.split('\n').filter(Boolean) : null, open = !ended && !view.stopped, about = (words) => ({ 'aria-label': words + ': ' + text.title });
    return item({ keep: (text.done ? 'done ' : '') + text.id, 'data-text': text.id, open: open && text.id === next, lead: el('span', { class: 'sign' + (text.done ? ' done' : '') }, icon(text.done ? 'check' : 'cv')), title: text.title,
      small: skills ? many(skills.length, 'skill') : text.text.length.toLocaleString('en-IE') + ' of ' + text.max.toLocaleString('en-IE') + ' characters', ends: wrong.length ? chip('Put right', 'warn') : text.changed ? chip('Is checked', 'work') : null },
    wrong.map((each) => note(each.text, 'warn')), skills ? el('div', { class: 'acts words ln-skills' }, skills.map((skill) => el('button', { type: 'button', class: 'btn soft', 'aria-pressed': String(mine.copied.has(skill)), 'aria-label': 'Copy ' + skill,
      on: async () => { await copy(skill, 'Copied: ' + skill); mine.copied.add(skill); again(); } }, skill))) : el('div', { class: 'ln-words', text: text.text }),
    skills || text.hint ? el('p', { class: 'small', text: (skills ? 'LinkedIn takes them one at a time. Press one to copy it. ' : '') + text.hint }) : null,
    el('div', { class: 'acts' }, skills ? null : button('Copy', text.done || !open ? 'soft' : 'main', () => copy(text.text, 'Copied: ' + text.title), { sign: 'copy', ...about('Copy') }),
      !open ? null : text.done ? button('Not in LinkedIn', 'link', () => tick(text, false), about('Not in LinkedIn')) : button('It is in LinkedIn', skills ? 'main' : 'soft', () => tick(text, true), { sign: 'check', disabled: writes || Boolean(text.changed) || wrong.length > 0, ...about('It is in LinkedIn') }),
      open ? button('Change', 'link', () => change(text), { disabled: writes, ...about('Change') }) : null, text.was ? button('As it was', 'link', () => sheet(text.title + ', as it was', el('div', { class: 'ln-words', text: text.was })), about('As it was')) : null));
  }
  function change(text) {
    const size = el('span', { class: 'small num' }), count = () => { size.textContent = area.value.length.toLocaleString('en-IE') + ' of ' + text.max.toLocaleString('en-IE') + ' characters'; }, area = el('textarea', { rows: text.max > 300 ? 14 : 4, maxlength: text.max, value: text.text, oninput: count, 'data-kind': 'linkedin', 'data-list': text.id === 'skills' ? 'lines' : null });
    const window = sheet(text.title, el('p', { class: 'small', text: 'Only what the facts say' + (text.id === 'skills' ? ', and one skill on each line' : '') + '. A computer checks it before it goes into LinkedIn.' }), field('Text', area), size,
      el('div', { class: 'acts' }, button('Save', 'main', async () => { await send('PUT', '/texts/' + encodeURIComponent(text.id), { text: area.value }, 'Saved. A computer checks it.', window); app.wake(); })));
    count();
  }

  // ---------- Where points are lost ----------
  // While the texts are put in, the parts that the eye sees have their points beside their buttons, so only the others stand here.
  const byEye = new Set(ended ? [] : LOOK.map(([id]) => id)), here = view.parts.filter((part) => !byEye.has(part.id)), lost = here.filter((part) => part.lost.length), full = here.filter((part) => part.after === part.max);
  pointsBox.hidden = at < 2 || anew || !here.some((part) => part.after !== null);
  if (!pointsBox.hidden) place(pointsBox, here, () => [el('h2', { text: lost.length ? 'Where points are lost' + (ended ? '' : ' in the texts') : ended ? 'Every part has all its points' : 'The texts have all their points' }), lost.map((part) => line(part.label, part.lost.join('; '), el('span', { class: 'small num', text: part.after + ' of ' + part.max }))),
    lost.length && full.length ? el('p', { class: 'small ln-full', text: 'All points: ' + full.map((part) => part.label.replace(': ', ', ')).join(' · ') }) : null]);

  const right = [seenBox, pointsBox].some((part) => !part.hidden), stage = box.querySelector('.stage');
  stage.hidden = false; stage.classList.toggle('two', right); stage.classList.toggle('even', right && pasting && at < 2); stage.lastElementChild.hidden = !right;
}
