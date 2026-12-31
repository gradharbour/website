// The way into a form that stands behind a log-in, a new account, or a code or a link from an email (../docs/APPLYJET-WINDOW.md of the website, "Log-ins and new accounts"). It reads
// the page (server/applydesk-gate.mjs), does one thing and reads it again, until the form is there or a person has to do something.
//
// The password comes from GradHarbour for the one page that asks for it, is typed into that page and forgotten: it is in fillIn() and nowhere else, never in the
// job, a step, a note or an error. The code and the link of an email are in fromMail() and nowhere else. What is a person's stays a person's: a human check, a code
// that goes to a phone, "Sign in with Google" as the only way, terms that no owner allowed. The box for news and job alerts is never ticked.
import { applydeskIsBoard, browserCode, browserEval, browserPage, gateLink, gateLook, gateNever, gatePress, gatePut, gateTick } from '/engine.js';

// How long it waits, in milliseconds: between two looks, for the answer to a button, for the next page, between two questions for an email and for the email in all,
// between two questions whether somebody has put a password right (after ten minutes less often), and until GradHarbour has heard that a form goes on. A check makes them shorter.
export const PACE = { look: 500, answer: 20000, arrive: 8000, code: 4000, codeMost: 90000, vault: 20000, vaultLate: 120000, late: 600000, heard: 8000 };
const TRIES = 2, TURNS = 30; // the same thing at the same site at most twice, and so many steps for one form. Then a person looks
const AGAIN = 'The page asks the same thing again and again. Do this step on the page yourself.';
const SAYS = { // what a site can say of a try, in words for the person who has to go on
  locked: (host) => `${host} has locked this account for a while. Sign in yourself when it is open again.`,
  exists: (host) => `${host} says that there is an account with this email address already. Put its password into Passwords, or sign in yourself. The form goes on by itself.`,
  weak: (host) => `${host} does not take the password that was decided for new accounts. Make the account yourself with another one and save that in Passwords.`,
  refused: (host) => `${host} does not accept what was typed. Look at the page and do this step yourself.`,
  back: (host) => `${host} shows the same page again and does not say why. Look at it and do this step yourself.`,
  still: () => 'The page did not react to its button. Look at it and press it yourself.',
  yours: (host) => `Sign in at ${host} yourself. The form goes on by itself. Save the password in Passwords, and the next form signs in alone.`,
};
const SELF = { // GradHarbour says why the window cannot do a step, and this says what a person does instead
  'sign-in': 'Sign in on the page yourself. The form goes on by itself.', account: 'Make the account on the page yourself, or sign in. The form goes on by itself.',
  code: 'Look into the mailbox of the customer and do this step yourself. The form goes on by itself.',
};
// GradHarbour gives nothing for a form that it does not know as open (server/window-login.mjs). Of one that has just begun, or goes on after Pause, it hears a second later (link.js).
const UNHEARD = /not open on this computer/;
const because = (words, reason) => words.replace(/[^.!?]$/, '$&.') + ' ' + SELF[reason];
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const used = new WeakMap(); // job.entered -> the codes and links it has had, until its page is opened anew. Beside the job, not in it: nothing that shows a job can show them

// job.entered keeps what was tried. tools: what the window lends (work.js, form()). true: it went on, look again. false: a person has to, and job.why says what.
export async function enter(job, reason, tools) {
  const all = job.entered?.hosts ? job.entered : job.entered = { hosts: {}, known: {}, turns: 0, at: null, making: null, made: null, again: false };
  job.why = '';
  const afresh = () => Object.assign(all, { hosts: {}, turns: 0, again: false }); // a person has done something: everything may be tried again
  const site = (host) => all.hosts[host] ??= { in: 0, new: 0, mail: 0, code: 0, ways: {}, none: false, makes: false };
  // After Pause or Stop nothing is read, typed or pressed any more, also when the answer of GradHarbour arrives only then.
  const page = async (work) => { tools.stop(); return tools.page(async (cdp, tab) => work(cdp, (await browserPage(cdp, tab)).sessionId)); };
  const look = () => page(gateLook);
  const value = (key) => tools.fields.find((one) => one.key === key)?.value || '';
  async function asks(what, data) {
    for (const end = Date.now() + PACE.heard; ; await wait(PACE.heard / 8)) {
      tools.stop();
      try { return await tools.send(what, data); } catch (error) { if (!UNHEARD.test(error.message) || Date.now() > end) throw error; }
    }
  }
  const tell = (gate, how) => tools.send('said', { url: gate.url, how }).catch(() => ({ again: false }));
  const over = (why) => { job.why = why; afresh(); return false; };
  const elsewhere = (now, gate) => now.host !== gate.host || now.kind !== gate.kind || (now.kind === 'choose' && Object.keys(now.ways).join() !== Object.keys(gate.ways).join());

  // Does GradHarbour give an account for this page now? saved: one that is there already, not a new one.
  const given = (gate, want, saved) => tools.send('login', { url: gate.url, want }).then((got) => !(saved && got.none), () => false);
  // A step that is a person's. It ends by itself once the page has moved on, once done(page) says so, or, with want, once GradHarbour gives a password again because
  // somebody has put it right there. That answer is thrown away: the page asks for it once more. saved: only when an account is saved now.
  async function hold(gate, why, words, { done = null, want = null, saved = false } = {}) {
    const start = Date.now();
    let next = start + PACE.vault, open = false;
    await tools.person(why, async () => {
      const now = await look();
      if (open || elsewhere(now, gate) || done?.(now)) return true;
      if (want && Date.now() >= next) {
        open = await given(gate, want, saved);
        next = Date.now() + (Date.now() - start > PACE.late ? PACE.vaultLate : PACE.vault);
      }
      return open;
    }, words);
  }
  const give = async (...words) => { await hold(...words); afresh(); return true; };

  // ---------- A button and what comes of it ----------
  // said: what the site says ('refused', 'exists', 'weak', 'locked', 'code'), 'back': the same page once more without a word, 'still': nothing happened, null: it went on.
  async function hear(gate) {
    let start = Date.now(), anew = false, hushed = !gate.words, quiet = 0, checked = gate.human;
    for (;;) {
      await wait(PACE.look);
      const now = await look(), took = Date.now() - start;
      anew ||= !now.same;
      hushed ||= !now.words;
      if (elsewhere(now, gate)) {
        if (['code', 'confirm', 'choose', 'person'].includes(now.kind) || (!now.kind && now.boxes)) return { now, said: null };
        if (now.kind || now.words) return { now, said: now.words };
        if (took > (now.busy ? PACE.answer : PACE.arrive)) return { now, said: null };
        continue;
      }
      // The words of the last try can still stand there. They count again once they were gone, on a page that was loaded anew, or after a while.
      if (now.words && (hushed || anew || now.words !== gate.words || took > PACE.answer / 2)) return { now, said: now.words };
      if (now.plain && now.plain !== gate.plain) return { now, said: now.plain };
      if (now.human && !checked) { checked = true; await hold(now, 'captcha', '', { done: (one) => !one.human }); start = Date.now(); continue; }
      if (anew && !now.busy && ++quiet > 1) return { now, said: 'back' };
      if (took > PACE.answer * (now.busy || now[{ 'in-email': 'mail' }[now.kind] || now.kind]?.off ? 1.5 : 1)) return { now, said: 'still' };
    }
  }
  // Presses the button of a form. A human check that stands there comes first: all the rest is filled in, a person does the check, and it goes on at once.
  async function send(gate, name) {
    if (gate.human) {
      await hold(gate, 'captcha', '', { done: (now) => !now.human });
      const now = await look();
      if (elsewhere(now, gate)) return { now, said: null }; // whoever did the check has pressed the button, too
      gate = now;
    }
    all.at = new Date().toISOString();
    return await page((cdp, tab) => gatePress(cdp, tab, name + '-send')) ? hear(gate) : { now: await look(), said: 'still' };
  }
  // One of the ways that the page offers.
  async function take(gate, way) {
    const { ways } = site(gate.host);
    ways[way] = (ways[way] || 0) + 1;
    if (ways[way] > TRIES) return over(AGAIN);
    all.at = new Date().toISOString();
    await page((cdp, tab) => gatePress(cdp, tab, 'way-' + way));
    await hear(gate);
    return true;
  }
  // The page of the job once more, in the same tab: some sites forget after a log-in which job it was.
  async function back() {
    if (all.again || !tools.again) return over(AGAIN);
    all.again = true;
    tools.say('Goes back to the job');
    tools.stop();
    await tools.again();
    return true;
  }

  // ---------- Accounts ----------
  // Asks GradHarbour for the account of this page and types it in. words: why it gives none. none: nothing is saved. saved: there is one already, no new one is needed.
  // other: the page wants the password of another address. missed: a box did not take what was typed. agreed: the terms are accepted, as an owner allowed.
  async function fillIn(gate, want) {
    if (!gate.safe) return { words: `The connection to ${gate.host} is not secure (https). Nothing was typed.` };
    const form = gate[want];
    let got;
    try { got = await asks('login', { url: gate.url, want }); } catch (error) { tools.stop(); return { words: because(error.message, want === 'new' ? 'account' : 'sign-in') }; }
    if (got.none) return { none: true };
    if (want === 'new' && !got.isNew) return { saved: true };
    const mail = got.email, says = { email: mail, again: mail, user: mail, first: value('first-name'), last: value('last-name'), name: value('full-name'), phone: value('phone') };
    if (form.shows.length && !site(gate.host).mail && !form.shows.includes(mail.toLowerCase())) return { other: true };
    const missed = await page(async (cdp, tab) => {
      for (const box of form.boxes) {
        tools.stop();
        const secret = box === 'password' || box === 'repeat', words = secret ? got.password : says[box];
        // The page is asked again right before each box: the same host, or nothing is typed. A phone number may be written another way by the page itself.
        if (words && !await gatePut(cdp, tab, want + '-' + box, words, { host: gate.host, secret }) && (secret || words === mail)) return true;
      }
      return false;
    });
    return { missed, agreed: !missed && await ticks(gate, want, got.terms) };
  }
  // The small boxes: news and job alerts that the page had ticked itself are taken away, and the terms are ticked where an owner allowed it. true: the terms are accepted.
  const ticks = (gate, name, allowed) => page(async (cdp, tab) => {
    const { market, terms, by } = gate[name];
    let done = allowed === true;
    for (let i = 0; i < market; i++) await gateTick(cdp, tab, name + '-market-' + i, false);
    for (let i = 0; i < terms && allowed === true; i++) done = await gateTick(cdp, tab, name + '-terms-' + i) && done;
    return done || (!terms && !by);
  });
  // Terms that no owner allowed. A person reads them and ticks them, and presses the button, too, where it is the button that accepts them. false: the page went on meanwhile.
  async function agree(gate, name) {
    const { by } = gate[name];
    await hold(gate, 'account', by ? `Whoever presses the button accepts the terms of ${gate.host}. Read them and press it yourself. An owner can allow it for this customer in Passwords.`
      : `${gate.host} wants its terms accepted. Read them and tick the box yourself, the form goes on by itself. An owner can allow it for this customer in Passwords.`, { done: by ? null : (now) => now[name]?.terms === 0 });
    return !by && !elsewhere(await look(), gate);
  }
  // A box did not take what was typed: mostly the page has gone on by itself meanwhile.
  const missed = async (gate, why) => { const now = await look(); return elsewhere(now, gate) || !now.same || give(now, why, 'The page did not take what was typed. Do this step on the page yourself. The form goes on by itself.'); };
  const rest = (gate, form, why) => give(gate, why, `Only you can fill this in: ${form.left.join('; ')}. Then press the button of the page. The form goes on by itself.`);

  async function signIn(gate) {
    const here = site(gate.host), host = gate.host;
    if (here.in >= TRIES) return over(AGAIN);
    // An account that was made a moment ago opens only with the link of an email that is on its way.
    if (all.made === host && gate.letter) { all.made = null; if (await fromMail(gate, false) === 'link' && elsewhere(await look(), gate)) return true; }
    tools.say('Signs in at ' + host);
    const got = await fillIn(gate, 'in');
    if (got.words) return give(gate, 'sign-in', got.words, { want: 'in' });
    if (got.none) return nothingSaved(gate, here);
    if (got.other) return give(gate, 'sign-in', 'The page wants the password of another email address. ' + SELF['sign-in']);
    if (got.missed) return missed(gate, 'sign-in');
    if (gate.in.left.length) return rest(gate, gate.in, 'sign-in');
    if (!got.agreed && !await agree(gate, 'in')) return true;
    here.in += 1;
    const { now, said } = await send(gate, 'in');
    if (said === 'refused' || said === 'back') {
      const { again } = await tell(gate, 'refused');
      tools.did(host + ' refused the password');
      return again === true && here.in < TRIES ? true : give(now, 'sign-in', `${host} refused the password. Put the right one into Passwords, or sign in yourself. The form goes on by itself.`, { want: 'in' });
    }
    if (said) { if (said === 'locked') await tell(gate, 'refused'); return give(now, 'sign-in', SAYS[said](host)); }
    if (['in', 'in-email', 'new'].includes(now.kind)) return true; // neither in nor refused: the next look says what this page is
    await tell(gate, 'in');
    all.making = null;
    tools.did('Signed in at ' + host);
    return true;
  }
  // Nothing is saved for this site: a new account, if there is a way to one.
  async function nothingSaved(gate, here) {
    here.none = true;
    if (all.known[gate.host]) return knows(gate, all.known[gate.host]);
    if (gate.new) return makeAccount(gate);
    if (gate.ways.make) return take(gate, 'make');
    if (here.makes) { here.makes = false; await page((cdp, tab) => browserEval(cdp, tab, 'history.back()')); await hear(gate); return true; }
    // The site has asked for the password of the address that was just typed: it knows it.
    if (here.mail) { await tell(gate, 'exists'); return knows(gate); }
    return give(gate, 'sign-in', `No account is saved for ${gate.host}, and the page shows no way to a new one. Sign in yourself, or save the account in Passwords.`, { want: 'in', saved: true });
  }
  // There is an account, and nobody has saved its password: no second one is made, a person signs in or saves it.
  const knows = (gate, words = SAYS.exists(gate.host)) => { all.known[gate.host] = words; return give(gate, 'sign-in', words, { want: 'in', saved: true }); };
  async function makeAccount(gate) {
    const here = site(gate.host), host = gate.host;
    if (here.new >= TRIES) return over(AGAIN);
    if (all.known[host] && !await given(gate, 'in', true)) return knows(gate, all.known[host]);
    tools.say('Makes an account at ' + host);
    const got = await fillIn(gate, 'new');
    if (got.words) return give(gate, 'account', got.words, { want: 'new' });
    if (got.saved && gate.in) return signIn(gate);
    if (got.saved && gate.ways.in) return take(gate, 'in');
    if (got.saved || got.none) return give(gate, 'sign-in', `An account for ${host} is saved already, and the page shows no way to sign in. ${SELF['sign-in']}`);
    all.making = { host, url: gate.url, sent: false }; // until the site says yes. Whoever closes the page now leaves GradHarbour with a password that may open nothing
    if (got.missed) return missed(gate, 'account');
    if (gate.new.left.length) return rest(gate, gate.new, 'account');
    if (!got.agreed && !await agree(gate, 'new')) return true;
    here.new += 1;
    all.making.sent = true;
    const { now, said } = await send(gate, 'new');
    if (!said) return true; // the next look tells GradHarbour that the account is made
    if (said === 'still') return give(now, 'account', SAYS.still());
    const { again } = await tell(all.making, said === 'exists' ? 'exists' : 'closed');
    all.making = null;
    if (said !== 'exists') return give(now, 'account', SAYS[said](host));
    tools.did(host + ' says that there is an account already');
    return again === true || knows(now); // again: it is one of ours. It was made the last time, and nobody heard the answer
  }
  // The email address first. Without a reason (nothing on the page says that it is a log-in) a page that GradHarbour gives nothing for is left to the form filler.
  async function mailFirst(gate) {
    const here = site(gate.host), form = gate.mail;
    if (!gate.safe) return false;
    let known, terms;
    // Only the address is taken: the password beside it is for the next page, which asks for it itself.
    try { ({ email: known, terms } = await asks('login', { url: gate.url, want: 'in' })); } catch (error) { tools.stop(); return reason ? give(gate, 'sign-in', because(error.message, 'sign-in'), { want: 'in' }) : false; }
    const mail = known || value('email');
    if (here.none && gate.ways.make) return take(gate, 'make');
    if (!mail || here.mail >= TRIES) return over(AGAIN);
    if (!reason && (form.left.length || ((form.terms || form.by) && terms !== true))) return false;
    here.makes = Boolean(gate.ways.make);
    tools.say('Types the email address at ' + gate.host);
    const put = await page(async (cdp, tab) => {
      for (const box of form.boxes) { tools.stop(); if (!await gatePut(cdp, tab, 'mail-' + box, mail, { host: gate.host })) return false; }
      return true;
    });
    if (!put) return missed(gate, 'sign-in');
    const agreed = await ticks(gate, 'mail', terms);
    if (form.left.length) return rest(gate, form, 'sign-in');
    if (!agreed && !await agree(gate, 'mail')) return true;
    here.mail += 1;
    const { now, said } = await send(gate, 'mail');
    if (!said || said === 'exists') return true;
    if (said === 'refused' && now.ways.make) { here.none = true; return take(now, 'make'); }
    return give(now, 'sign-in', SAYS[said](gate.host));
  }

  // ---------- Codes and links from an email ----------
  // Waits for the email: 'code' was typed, 'link' was opened, 'moved': the page went on without it, 'none' came, or { words }: why GradHarbour cannot look.
  async function fromMail(gate, code = true) {
    const old = used.get(all) || new Set(), since = all.at || tools.began, end = Date.now() + PACE.codeMost;
    used.set(all, old);
    tools.say('Waits for the email from ' + gate.host);
    for (;;) {
      let got;
      try { got = await asks('code', { url: gate.url, since }); } catch (error) { tools.stop(); return { words: because(error.message, 'code') }; }
      if (code && got.code && !old.has(got.code)) {
        old.add(got.code);
        tools.say('Types the code from the email');
        // The code is for the page that asked. Another one can have taken its place meanwhile.
        if (!await page(async (cdp, tab) => await browserEval(cdp, tab, 'location.hostname.toLowerCase()') === gate.host && browserCode(cdp, tab, got.code))) return elsewhere(await look(), gate) ? 'moved' : { words: 'The page does not take the code from the email. Type it into the page yourself. The form goes on by itself.' };
        const { said } = await hear(gate);
        tools.did(said ? gate.host + ' did not take the code from the email' : 'Typed the code from the email');
        return said ? 'bad' : 'code';
      }
      if (got.link && !old.has(got.link)) {
        old.add(got.link);
        tools.say('Opens the link from the email');
        tools.stop();
        if (!await tools.page((cdp) => gateLink(cdp, got.link))) return { words: 'The link in the email could not be opened. Open it yourself, in a new tab beside this page.' };
        tools.did('Opened the link from the email');
        return 'link';
      }
      if (elsewhere(await look(), gate)) return 'moved'; // somebody typed it
      if (Date.now() > end) return got.why ? { words: because(got.why, 'code') } : 'none';
      await wait(PACE.code);
    }
  }
  async function mailed(gate) {
    const here = site(gate.host);
    if (gate.human) { await hold(gate, 'captcha', '', { done: (now) => !now.human }); return true; }
    if (here.code >= TRIES) return give(gate, 'code', `${gate.host} did not take the code from the email. Type a new one into the page yourself. The form goes on by itself.`);
    here.code += 1;
    const came = await fromMail(gate, gate.kind === 'code');
    if (came === 'code' || came === 'moved') { here.code = 0; return true; }
    if (came === 'bad') return true; // once more, with a newer one
    if (came !== 'link') return give(gate, 'code', came.words || because(`No email from ${gate.host} has come.`, 'code'));
    // The page that waits for the link goes on by itself, has a button for it, or is opened again.
    let now = gate;
    for (const end = Date.now() + PACE.arrive / 2; Date.now() < end;) { await wait(PACE.look); now = await look(); if (elsewhere(now, gate)) return true; }
    const way = ['next', 'in'].find((one) => now.ways[one]);
    return way ? take(now, way) : back();
  }

  // A choice of ways. "Apply manually" first, then the log-in. Without a saved account the way to a new one comes before it.
  function choose(gate) {
    const here = site(gate.host), order = here.none ? ['manual', 'make', 'mail', 'in', 'on'] : ['manual', 'mail', 'in', 'make', 'on'];
    here.makes = Boolean(gate.ways.make);
    const way = order.find((one) => gate.ways[one] && (here.ways[one] || 0) < TRIES);
    return way ? take(gate, way) : over(AGAIN);
  }
  const byHand = (gate) => give(gate, gate.what === 'phone' ? 'code' : 'sign-in', { phone: 'The code goes to a phone or an app. Type it into the page yourself. The form goes on by itself.',
    others: `${gate.host} lets people in only with an account of Google, LinkedIn or another service. ${SELF['sign-in']}`,
    change: 'The page asks for passwords in a way that only a person can answer. Do it on the page yourself. The form goes on by itself.' }[gate.what]);

  const steps = { in: signIn, 'in-email': mailFirst, new: makeAccount, code: mailed, confirm: mailed, choose, person: byHand };
  let went = false;
  try {
    for (let turn = 0; turn < 8; turn++) {
      const gate = await look();
      if (applydeskIsBoard(null, gate.url)) return true; // work.js says what happens there
      if (gateNever(gate.host)) {
        await tools.person('sign-in', async () => !gateNever((await look()).host), `Sign in at ${gate.host} yourself. The form goes on by itself.`);
        went = true;
        continue;
      }
      // The site has let the new account in, or asks for the code or, after its button was pressed, for the log-in that follow it.
      if (all.making && (gate.kind ? gate.kind === 'code' || gate.kind === 'confirm' || (gate.kind === 'in' && (all.making.sent || gate.made)) : gate.boxes)) {
        const { host } = all.making;
        await tell(all.making, 'made');
        all.making = null; all.made = host;
        tools.did('Made an account at ' + host);
        went = true;
      } else if (all.making && gate.kind === 'in') { // a person has gone to the log-in instead: there is an account that only they know, and they sign in now
        await tell(all.making, 'closed');
        all.making = null; all.known[gate.host] = SAYS.yours(gate.host);
        went = await give(gate, 'sign-in', all.known[gate.host]);
        continue;
      }
      if (!gate.kind) {
        if (!went) return false;
        if (gate.boxes || gate.human || all.again) return true;
        if (!await back()) return false;
        continue;
      }
      if (++all.turns > TURNS) return over(AGAIN);
      if (!await steps[gate.kind](gate)) return false;
      went = true;
    }
    return true;
  } catch (error) {
    if (job.stopped) afresh();
    // The page went away before the site said yes: nobody knows whether the account was made.
    else if (all.making) { tell(all.making, 'closed'); all.making = null; }
    throw error;
  }
}
