// "Your turn" in the ApplyJet app: everything that waits for a person, of every customer, one at a time. What was done goes away at once and the next one is there.
import { ago, button, el, empty, face, field, firstName, icon, note, place, round, sheet, toast } from '/staff-app-kit.js';
import { cvFormats } from '/staff-cv-formats.js';

// kind: [sign, what it is, in the list]
const KIND = { person: ['hand', 'A form needs you'], ask: ['hand', 'A form asks something'], submit: ['check', 'Read it and press Submit'], facts: ['cv', 'Facts to confirm'], answer: ['hr', 'An answer from HR'], decide: ['cv', 'A CV to approve'], linkedin: ['linkedin', 'LinkedIn profile'], people: ['people', 'LinkedIn outreach'] };
const ORDER = Object.keys(KIND), GROUP = { person: 'Forms', ask: 'Forms', submit: 'Forms', facts: 'Facts', answer: 'Answers', decide: 'CVs', linkedin: 'LinkedIn', people: 'Outreach' };
const PROFILE = { 'Paste the profile': 'Open it, copy the whole page and paste it here.', 'Order the texts': 'Press what you see on the profile. The computer writes the new texts.', 'Put the texts in': 'Copy each text into the profile and tick it.' };
const WHY = { captcha: 'The page asks whether you are human.', 'sign-in': 'The page asks you to sign in.', account: 'This employer wants an account.', code: 'The page asks for a code from an email.', unreadable: 'No program can read the page.', 'by-hand': 'This page is filled in by hand.', look: 'Look at the form.' };
export const REASONS = { level: 'Wrong level', field: 'Wrong kind of role', location: 'Wrong place', employer: 'Not this employer', pay: 'Pay too low', permission: 'Right-to-work wording', language: 'Needs another language', other: 'Other' };
// floor: the lowest score of the customer whose CV it is (85, or the lower one that an owner gave them).
export const score = (value, look = '', floor = 85) => el('span', { class: 'score ' + look + (value < floor ? ' low' : ''), vars: { part: value }, 'aria-label': 'Score ' + value + ' of 100', text: String(value) });
const keyOf = (one) => one.kind + ':' + one.id;
// What somebody skips stands behind for today, in this browser. Nothing is decided, and a new CV for the role is a new thing to read.
const SKIPPED = 'app-skipped', today = () => new Date().toDateString(), nameOfSkip = (one) => keyOf(one) + ':' + (one.cv || '');
const skippedToday = () => { try { const kept = JSON.parse(localStorage.getItem(SKIPPED)); return new Set(kept?.day === today() ? kept.list : []); } catch { return new Set(); } };
const AGAIN = 8000; // milliseconds until a PDF that found no printer is tried again

export function turn(app) {
  const box = el('section', { class: 'card', 'aria-label': 'Your turn' }), node = el('div', { class: 'part', 'data-part': 'turn' }, box), done = new Map(); // done: what was pressed here, until the server has it too
  let at = 0, only = '', shows = '', whose = ''; // shows: the one that stands there, by its name. whose: the customer whose page was open then
  let reading = null, line = Promise.resolve(), waiting = 0; // reading: the CV in the reader, and its formats
  const nameOf = (one) => app.customer(one.customer)?.name || '';
  // The customer whose page is open comes first.
  const list = () => (app.data?.turn || []).filter((one) => !done.has(keyOf(one))).sort((a, b) => (b.customer === app.shown) - (a.customer === app.shown) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.own ?? Infinity) - (b.own ?? Infinity) || (b.score || 0) - (a.score || 0));
  let skipped = skippedToday(), day = today();
  const behind = (one) => skipped.has(nameOfSkip(one)), front = () => list().filter((one) => !behind(one)), count = () => front().length;
  function keep(all) { skipped = all; try { localStorage.setItem(SKIPPED, JSON.stringify({ day, list: [...all] })); } catch { /* it holds until the page is left */ } draw(); app.badge(); }
  const skipRole = (one) => { keep(new Set([...skipped, nameOfSkip(one)])); toast('Skipped for today. ' + one.company + ' stays in the jobs of ' + firstName(nameOf(one)) + '.'); };

  // One thing is done: it goes at once. If that did not work it is back, and the message says why.
  async function finish(one, work, said) {
    done.set(keyOf(one), Infinity); draw(); app.badge();
    try { const answer = await work(); done.set(keyOf(one), Date.now()); toast(typeof said === 'function' ? said(answer) : said); } catch (error) { done.delete(keyOf(one)); draw(); app.badge(); throw error; }
    app.changed();
  }
  // The files of a CV in another of its formats are made first, and that takes a moment: one after the other, and again when no printer was free. Closing the page meanwhile asks first.
  function inLine(work) {
    const mine = line.then(async () => { for (let left = 2; ; left -= 1) { try { return await work(); } catch (error) { if (error.code !== 'later' || !left) throw error; } await new Promise((go) => setTimeout(go, AGAIN)); } });
    waiting += 1;
    line = mine.catch(() => {}).then(() => { waiting -= 1; });
    return mine;
  }
  addEventListener('beforeunload', (event) => { if (waiting) event.preventDefault(); });
  // What is shown is what goes out: the version, and the format in which it is read just now (cvFormats). Without reading it the files go as they are.
  function approve(one) {
    const shown = reading?.id === one.id ? reading.formats?.chosen() : null;
    const work = () => app.api('POST', `apply-queue/${encodeURIComponent(one.id)}/decide`, { decision: 'approve', ...(one.cv ? { cv: one.cv } : {}), ...shown?.sends });
    if (shown?.makes) toast('The files are made in ' + shown.name + ' now. Then it is approved.');
    return finish(one, shown?.makes ? () => inLine(work) : work, () => 'Approved' + (shown?.makes ? ' in ' + shown.name : '') + '. ' + (app.data.real.includes(one.customer) ? 'The form opens by itself on the computer.' : 'Real forms are still switched off for ' + firstName(nameOf(one)) + ': Jobs, "Fill in real forms".'));
  }
  const decline = (one) => new Promise((resolve) => {
    let said = false;
    const window = sheet('Why not ' + one.company + '?', el('div', { class: 'acts' }, Object.entries(REASONS).map(([reason, text]) => button(text, 'soft', async () => {
      said = true; window.close();
      await finish(one, () => app.api('POST', `apply-queue/${encodeURIComponent(one.id)}/decide`, { decision: 'decline', reason }), 'Declined. Similar jobs come later.');
      resolve(true);
    }))));
    window.classList.add('small-sheet');
    window.addEventListener('close', () => { if (!said) resolve(false); });
  });

  // ---------- Read a CV and its advert, side by side ----------
  // Enter approves, the arrow goes on: one press is one CV, however long the key is held. On a phone one of the two at a time. A CV that waits stands there in each format of its customer: 1, 2 and 3 flip.
  function read(first) {
    const paper = el('div', { class: 'paper' }), pages = el('div', { class: 'pages here', 'data-show': 'cv' }, paper), words = el('div', { class: 'words', 'data-show': 'advert' }), foot = el('footer'), window = sheet('', []);
    const title = window.querySelector('h2'), body = window.querySelector('.body');
    let one = first;
    window.classList.add('wide'); body.replaceChildren(pages, words); window.append(foot);
    const looks = el('div', { class: 'tabs' }, ['cv', 'advert'].map((what) => el('button', { type: 'button', 'aria-selected': String(what === 'cv'), on: (event) => {
      for (const part of body.children) part.classList.toggle('here', part.dataset.show === what);
      for (const tab of looks.children) tab.setAttribute('aria-selected', String(tab === event.currentTarget));
    }, text: what === 'cv' ? 'CV' : 'Advert' })));
    const sent = () => one.room === 'sent', change = button('Change the CV', 'link', () => edit(one));
    window.querySelector('header').after(el('div', { class: 'read-tabs only-narrow' }, looks, change));
    // The letter that goes along where the form has a box for one. Before the job is applied for it can be ordered here.
    const letterOf = (mine, text, waits) => (text ? el('details', { class: 'letter', open: !waits }, el('summary', { text: 'Cover letter' }), el('div', { class: 'advert', text })) : sent() ? el('p', { class: 'small', text: 'No cover letter went with it.' })
      : el('div', { class: 'acts' }, el('span', { class: 'small grow', text: 'No cover letter yet.' }), button('Write the letter', 'soft', async () => {
        const { refused } = await app.api('POST', 'engine/orders', { kind: 'letter', customers: [mine.customer], matchId: mine.id });
        if (refused?.length) throw new Error(refused[0].why);
        app.wake?.(); toast('Ordered. The computer writes the letter next.');
      })));
    // Who skips a CV goes on through the list, and it comes again when somebody reads the next time.
    const passed = new Set(), all = () => front().filter((other) => other.kind === 'decide'), rest = () => all().filter((other) => !passed.has(other.id)), next = () => rest().find((other) => other.id !== one.id);
    const skip = () => { passed.add(one.id); go(next()); };
    const go = (other, quiet = false) => {
      if (other) { one = other; open(); return; }
      const left = all().length;
      window.close();
      if (!quiet) toast(left ? `No more CVs. ${left} that you skipped ${left === 1 ? 'is' : 'are'} still here.` : 'No more CVs to approve.');
    };
    async function open() {
      const mine = one, id = encodeURIComponent(one.id), file = app.file(`candidates/${encodeURIComponent(mine.customer)}/cv/${encodeURIComponent(mine.cv)}`);
      const real = (box) => import('/cv-pages.js').then(({ cvPages }) => { if (mine === one) return cvPages(file, box, 'The CV for ' + mine.company, { note: 'note' }); });
      const names = app.customer(one.customer)?.cv?.formats, files = one.look ?? app.data.turn.find((each) => each.kind === 'decide' && each.cv === one.cv)?.look;
      const formats = names && files !== undefined ? cvFormats({ names, files, place: paper, real, ask: () => app.api('GET', 'cvs/' + encodeURIComponent(mine.cv) + '/layout'), look: 'tabs', pressed: (byMouse) => { if (byMouse) window.focus({ preventScroll: true }); } }) : null;
      reading = { id: one.id, formats, window };
      title.replaceChildren(one.company + ', ' + one.role, ' ', el('span', { class: 'small', text: nameOf(one) }));
      const waits = list().some((other) => other.kind === 'decide' && other.id === one.id); // else it is only read: it is approved, in its form or sent
      change.hidden = sent();
      foot.replaceChildren(score(one.score, 'little', app.customer(one.customer)?.floor), el('span', { class: 'small grow', text: waits ? rest().length + ' left' : sent() ? 'This CV was sent' : 'This CV goes with the form' }), waits ? button('Skip', 'link', skip) : '', ...(waits ? [button('Not this one', 'soft', async () => { const other = next(); if (await decline(mine)) go(other); }),
        button('Approve', 'main large', async () => {
          const other = next(), makes = formats?.chosen().makes, going = approve(mine);
          if (makes) going.catch((error) => toast(error.message, 'stop')); else await going; // the next one is read while the files of this one are made
          go(other, makes);
        }, { sign: 'check', title: 'Enter' })] : []));
      window.focus({ preventScroll: true });
      words.replaceChildren(note('Loading the advert…')); paper.replaceChildren(); paper.scrollTop = words.scrollTop = 0;
      pages.replaceChildren(...(formats ? [formats.row] : []), paper);
      if (formats) formats.begin(); else real(paper);
      const [cv, advert] = await Promise.allSettled([app.api('GET', 'cvs/' + encodeURIComponent(mine.cv)), app.api('GET', `roles/${id}/advert`)]);
      if (mine !== one || !window.open) return;
      const url = cv.value?.role.jobUrl, missing = cv.value?.score.missing || [], found = cv.value?.score.matched || [];
      words.replaceChildren(el('div', { class: 'acts' }, url ? button('Open the job page', 'soft', () => app.open(url, mine.customer), { sign: 'open' }) : null, sent() ? null : button('Change the CV', 'link', () => edit(mine))),
        ...(cv.value ? [letterOf(mine, cv.value.cv.letter, waits)] : []),
        ...(found.length || missing.length ? [el('p', { class: 'small' }, el('b', { text: 'Words of the advert in the CV: ' }), found.length + ' of ' + (found.length + missing.length) + (missing.length ? '. Not in it: ' + missing.slice(0, 12).join(', ') : ''))] : []),
        advert.value?.body ? el('div', { class: 'advert', text: advert.value.body }) : note(advert.reason?.message || 'The text of this advert was not kept.'));
    }
    window.tabIndex = -1; // the keys stay with this window after a click on the paper
    window.addEventListener('keydown', (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input, textarea, select')) return;
      if (/^[1-4]$/.test(event.key)) { format(Number(event.key)); return; }
      if (event.target.matches('button, summary')) return;
      if (event.key === 'Enter') foot.querySelector('.main')?.click(); else if (event.key === 'ArrowRight') skip();
    });
    window.addEventListener('close', () => { if (reading?.window === window) reading = null; });
    open();
  }

  // "Format 2", by a key or by voice: true when the CV in the reader stands there in it.
  const format = (n) => reading?.formats?.number(n) ?? false;

  // ---------- What can be pressed, by kind ----------
  async function page(one) {
    const { item } = await app.api('GET', 'apply-queue/' + encodeURIComponent(one.id));
    if (!item.jobUrl) throw new Error('This role has no address of its page.');
    await app.open(item.jobUrl, one.customer);
  }
  function paste(one) {
    const text = el('textarea', { rows: 12, maxlength: 30000 }), window = sheet('Paste the advert of ' + one.company, el('p', { class: 'small', text: 'Open the job page, mark the whole advert, copy it and paste it here. The computer writes the CV from it.' }), field('The advert', text),
      el('div', { class: 'acts' }, button('Save', 'main', async () => {
        if (text.value.trim().split(/\s+/).length < 60) throw new Error('That is not the whole advert. Paste all of it.');
        await finish(one, () => app.api('PUT', `roles/${encodeURIComponent(one.id)}/advert`, { text: text.value }), 'Saved. The computer reads it and writes the CV.'); window.close();
      }), button('Open the job page', 'soft', () => page(one), { sign: 'open' })));
  }
  // The questions of a form, answered right here. When every one has its answer, it leaves the list.
  const answer = async (one) => (await import('/staff-app-ask.js')).askSheet(app, one, { done: () => { done.set(keyOf(one), Date.now()); draw(); app.badge(); }, look: one.form && (() => app.forms.show(one.form, one)) });
  const gone = (one) => finish(one, () => app.api('POST', `apply-queue/${encodeURIComponent(one.id)}/gone`, {}), 'Closed: this job is over.');
  const skips = (one) => button('Skip', 'soft', () => skipRole(one), { title: 'Not now: it comes again tomorrow' });
  const ACTS = {
    person: (one) => [one.form ? button(app.here === 'computer' ? 'Open the form' : 'See it live', 'main', () => app.forms.show(one.form, one), { sign: 'live' }) : one.reason === 'unreadable' ? button('Paste the advert', 'main', () => paste(one)) : button('Open the job page', 'main', () => page(one), { sign: 'open' }),
      one.reason === 'unreadable' ? button('Job page', 'soft', () => page(one), { sign: 'open' }) : null, skips(one), button('Job is closed', 'link', () => gone(one))],
    submit: (one) => [button(app.here === 'computer' ? 'Open the form' : 'See it live', 'main', () => app.forms.show(one.form, one), { sign: 'live' })],
    ask: (one) => [button('Answer', app.here === 'computer' ? 'soft' : 'main', () => answer(one)), button(app.here === 'computer' ? 'Open the form' : 'See it live', app.here === 'computer' ? 'main' : 'soft', () => app.forms.show(one.form, one), { sign: 'live' })],
    decide: (one) => [button('Approve', 'main', () => approve(one), { sign: 'check' }), button('Read it', 'soft', () => read(one)), skips(one), button('Not this one', 'link', () => decline(one))],
    facts: (one) => [button('Read the facts', 'main', () => app.go(one.customer, 'cv'))],
    answer: (one) => [button('Open', 'main', () => app.go(one.customer, 'hr'))],
    linkedin: (one) => [button('Open', 'main', () => app.go(one.customer, 'linkedin'))],
    people: (one) => [button('Open', 'main', () => app.go(one.customer, 'people'))],
  };
  const headOf = (one) => ({ facts: 'The facts of their CV', answer: one.company, linkedin: one.title, people: one.count + ' to send today' })[one.kind] ?? one.company;
  const lineOf = (one) => ({ facts: 'Read them once and confirm. Every CV is written from them.', answer: one.text ? '“' + one.text + '”' : 'Somebody answered.', linkedin: PROFILE[one.title], people: 'Copy the note, open the profile, send it.' })[one.kind] ?? one.role;
  const whyOf = (one) => (one.kind === 'person' || one.kind === 'ask' ? one.form?.note || one.note || WHY[one.reason] || '' : one.kind === 'submit' ? 'It is filled in to the end.' : '');

  function draw() {
    if (!app.data) return;
    for (const [key, since] of done) if (Date.now() - since > 60000) done.delete(key); // the server knows by now
    if (day !== today()) { day = today(); skipped = new Set(); }
    const all = front(), later = list().length - all.length, kinds = Map.groupBy(all, (one) => GROUP[one.kind]);
    if (only && !kinds.has(only)) only = '';
    // What somebody reads stays, whatever comes in front of it meanwhile. When it is done, the one that takes its place comes, and on the page of a customer it begins with theirs.
    if (whose !== app.shown) { whose = app.shown; at = 0; shows = ''; }
    const shown = only ? kinds.get(only) : all, still = shown.findIndex((each) => keyOf(each) === shows);
    at = still < 0 ? Math.min(at, Math.max(0, shown.length - 1)) : still;
    const one = shown[at], to = (index) => { at = index; shows = ''; draw(); }, step = (by) => to((at + by + shown.length) % shown.length);
    shows = one ? keyOf(one) : '';
    place(box, [only, at, app.shown, shown.slice(0, 40).map((each) => [keyOf(each), each.form?.state, each.note]), all.length, later], () => [
      el('div', { class: 'card-head' }, el('h2', { text: 'Your turn' }), all.length ? el('span', { class: 'count warn', text: String(all.length) }) : null, el('span', { class: 'grow' }),
        shown.length > 1 ? [round('back', 'The one before', () => step(-1)), el('span', { class: 'small num', text: at + 1 + ' of ' + shown.length }), round('next', 'The next one', () => step(1))] : null),
      kinds.size > 1 ? el('div', { class: 'filter acts', role: 'group', 'aria-label': 'Show' }, [['', 'All', all.length], ...[...new Set(Object.values(GROUP))].filter((group) => kinds.has(group)).map((group) => [group, group, kinds.get(group).length])]
        .map(([kind, text, count]) => el('button', { type: 'button', class: 'btn', 'aria-pressed': String(kind === only), on: () => { only = kind; to(0); } }, text + ' ', el('span', { class: 'num', text: String(count) })))) : null,
      one ? el('div', { class: 'turn', 'data-kind': one.kind }, el('div', { class: 'kind' }, icon(KIND[one.kind][0]), KIND[one.kind][1]),
        el('div', { class: 'what' }, one.kind === 'decide' ? score(one.score, '', app.customer(one.customer)?.floor) : null, el('div', { class: 'grow' }, el('b', { text: headOf(one) }), el('span', { class: 'small', text: lineOf(one) }))),
        el('button', { type: 'button', class: 'whose', on: () => app.go(one.customer) }, face(nameOf(one), 'little'), el('span', { text: nameOf(one) }), one.at ? el('span', { class: 'small', text: ago(one.at) }) : null),
        whyOf(one) ? note(whyOf(one)) : null, el('div', { class: 'acts' }, ACTS[one.kind](one)))
        : empty('Nothing waits for you', app.data.customers.some((each) => each.jobs.now) ? 'The computer is at work. What needs you appears here.' : 'What needs you appears here.'),
      shown.length > 1 ? el('ul', { class: 'queue' }, shown.map((each, index) => [each, index]).filter(([, index]) => index !== at).slice(0, 5).map(([each, index]) => el('li', {}, el('button', { type: 'button', on: () => to(index) }, each.kind === 'decide' ? score(each.score, 'little', app.customer(each.customer)?.floor) : el('span', { class: 'sign' }, icon(KIND[each.kind][0])),
        el('span', { class: 'grow' }, el('b', { text: headOf(each) + (['decide', 'person', 'ask', 'submit'].includes(each.kind) ? ', ' + each.role : '') }), el('span', { class: 'small', text: nameOf(each) })), icon('next'))))) : null,
      later ? el('div', { class: 'line skipped' }, el('span', { class: 'small grow', text: later + ' skipped for today' }), button('Show again', 'link', () => keep(new Set()))) : null]);
  }
  // The words of the CV, line by line, in this app. The version that is open to be read is the one that is changed.
  async function edit(one) {
    const { cvEditor } = await import('/staff-app-edit.js'), { id, approved = false } = await app.api('GET', 'apply-queue/' + encodeURIComponent(one.id)).then(({ item }) => ({ id: item.cvId, approved: item.state !== 'ready-to-decide' }), () => ({ id: one.cv }));
    return cvEditor(app, { ...one, cvId: id, approved });
  }
  return { node, draw, count, read, decline, approve, paste, gone, answer, edit, format };
}
