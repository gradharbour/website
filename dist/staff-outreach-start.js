// Operations > Start outreach: one sheet with four short steps, opened at the top of Hiring contacts, from the card "HR emails" of a customer and from ticked rows on Customers and in Control. Team only.
// 1 For whom, 2 People, 3 Emails, 4 Start. It uses what is there: the upload (staff-outreach-upload.js), the wishes to Scrape Studio (server/scrape-studio.mjs) and the rounds (server/outreach.mjs).
// What was chosen stays in this browser tab when the sheet is closed, and the emails are a draft on the server. Nothing leaves before somebody presses Start, and then only inside the rules of the server.
import { api } from '/portal-shared.js';
import { chip, dayLabel, el, openCustomer, say, when, whenStaffReady } from '/staff-crm-kit.js';
import { closeSheet, openSheet } from '/dash-detail.js';
import { customerButtons, keepFocus, shortList } from '/staff-desk.js';
import { askName, factList, STATE } from '/staff-jobs-ask.js';
import { PLACES } from '/staff-lists.js';
import { pick, splitList } from '/staff-pick.js';
import { uploadBox } from '/staff-outreach-upload.js';
import { BASE, blockLines, choice, KINDS, labelled, line, mailCard, many, once, PART, press, put_, tick } from '/staff-outreach-kit.js';

let owner = false;
whenStaffReady((session) => { owner = session.can.has('settings'); });
const FRESH = { customers: null, from: 'have', which: 'all', saved: null, search: '', kind: 'best', per: 5, cv: 'asked', wish: {} };
let kept = { ...FRESH }; // what somebody chose, until the round starts
const step = (number, title) => { const box = el('div', { class: 'os-box' }); return { box, root: el('section', { class: 'os-step', 'data-step': number }, el('h3', {}, el('span', { class: 'os-number', text: String(number) }), title), box) }; };
const MOST = 700; // as many as a round takes by their numbers (OUTREACH_LIST in server/outreach.mjs)
const HIRERS = ['HR Manager', 'HR Business Partner', 'Talent Acquisition', 'Recruiter', 'People Operations', 'Head of People', 'Hiring Manager'];

// customers: chosen on another page. old: a round whose choices are taken again. draft: a round that is not started yet.
// load and started belong to the page Rounds, which opens this sheet.
export async function startSheet({ opener, load, started, customers = [], old = null, draft = '' }) {
  if (customers.length) kept = { ...kept, customers: new Set(customers) };
  if (old) kept = { ...FRESH, customers: old.asked ? new Set(old.asked) : null, all: !old.asked, which: old.upload ? 'upload:' + old.upload : old.tag ? 'tag:' + old.tag : 'all', ...(old.list ? { from: 'list' } : {}), kind: old.kind, per: old.per, cv: old.cv };
  const said = line(), blocks = el('ul', { class: 'os-blocks', 'aria-label': 'What still blocks sending', hidden: true }), body = el('div', { class: 'os-steps' }), content = openSheet({ title: 'Start outreach', opener, body: [blocks, said, body] });
  const live = () => { if (!content.isConnected || !content.checkVisibility()) return window.removeEventListener('gh:live', live); follow?.(); };
  let home, people, wishes, follow = null;
  const read = async () => {
    [home, people, wishes] = await Promise.all([api(BASE + (kept.customers?.size ? '?' + new URLSearchParams({ customers: [...kept.customers].slice(0, 100).join(',') }) : '')), api(BASE + '/people?show=ready'), api('/api/staff/scrapes?people=1')]);
    const lines = blockLines(home, owner);
    blocks.replaceChildren(...lines);
    blocks.hidden = !lines.length;
  };
  say(said, 'Loading…');
  try { await read(); say(said, old?.list ? 'That round was for a list of ' + many(old.list, 'person', 'people') + '. Paste or upload it again in step 2.' : ''); } catch (error) { say(said, error.message, true); body.append(press('Try again', () => startSheet({ opener, load, started, draft }))); return; }
  window.addEventListener('gh:live', live);
  if (draft) await emails(draft); else choices();

  // ---------- 1, 2 and the choices of 3 ----------
  function choices() {
    const waiting = home.rounds.find((round) => round.state === 'draft'), [who, whom, mails] = [step(1, 'For whom'), step(2, 'People'), step(3, 'Emails')];
    forWhom(who.box);
    people_(whom.box);
    const kind = choice('kind', [['best', 'The best for each'], ['applied', KINDS.applied], ['role', KINDS.role], ['open', KINDS.open]], kept.kind), per = choice('per', [1, 3, 5, 10].map((n) => [String(n), String(n)]), kept.per), cv = choice('cv', [['asked', 'Only where they ask for it'], ['never', 'Never']], kept.cv);
    const make = el('button', { type: 'button', class: 'button primary', text: 'Write the emails', onclick: async () => {
      const chosen = [...(kept.customers || [])].filter((id) => home.customers.some((one) => one.id === id && !one.cannot)), from = source();
      if (!chosen.length) { say(said_, 'Choose at least one customer in step 1.', true); return; }
      if (!from) { say(said_, kept.from === 'list' ? (kept.saved ? 'Nobody in this list can be written to. The reasons stand in step 2.' : 'Save the list in step 2 first, or choose the people we have.') : 'No people were found by a search yet. Choose the people we have, or a list.', true); return; }
      const made = await once(make, said_, () => api(BASE + '/rounds', { method: 'POST', data: { kind: kept.kind, per: Number(kept.per), cv: kept.cv, customers: chosen, ...from } }));
      if (made) await emails(made.id);
    } }), said_ = line();
    for (const control of [kind, per, cv]) control.addEventListener('change', () => { kept[control.name] = control.value; });
    put_(mails.box, el('div', { class: 'portal-form or-grid' }, labelled('Message', kind), labelled('Emails for each customer', per), labelled('CV', cv)), said_, el('div', { class: 'portal-actions' }, make), el('p', { class: 'crm-meta', text: 'You look at every email first. Nothing leaves before you press Start in step 4.' }));
    put_(body, waiting ? el('p', { class: 'os-draft' }, el('span', { text: waiting.name + ' by ' + waiting.madeBy + ' is a draft with ' + many(waiting.counts.planned + waiting.counts.held, 'email') + '.' }), press('Open the draft', () => emails(waiting.id))) : null, who.root, whom.root, mails.root);
  }
  // Which people the round takes, or null when that choice holds nobody yet.
  function source() {
    if (kept.from === 'list') return kept.saved?.ids.length ? (kept.saved.ids.length <= MOST ? { people: kept.saved.ids } : { upload: kept.saved.name }) : null;
    if (kept.from === 'studio') return kept.search ? { tag: kept.search } : null;
    const [what, ...id] = kept.which.split(':');
    return what === 'all' ? {} : { [what]: id.join(':') };
  }
  function forWhom(box) {
    const may = home.customers.filter((one) => !one.cannot), not = home.customers.filter((one) => one.cannot), leads = [...new Set(may.map((one) => one.lead).filter(Boolean))].sort();
    if (kept.all) { kept.customers = new Set(may.map((one) => one.id)); kept.all = false; }
    const picked = kept.customers ||= new Set(), count = el('p', { class: 'crm-counts', role: 'status' }), told = () => { count.textContent = may.filter((one) => picked.has(one.id)).length + ' of ' + many(may.length, 'customer') + ' chosen'; };
    const repair = (one) => press(one.repair.text, () => { closeSheet(); openCustomer({ id: one.id, tab: one.repair.tab }); }, { 'aria-label': one.repair.text + ': ' + one.name });
    const row = (one) => {
      const mark = tick('customer:' + one.id, one.name, picked.has(one.id) && !one.cannot), input = mark.querySelector('input');
      input.disabled = Boolean(one.cannot);
      input.addEventListener('change', () => { if (input.checked) picked.add(one.id); else picked.delete(one.id); told(); });
      return el('li', { 'data-id': one.id }, mark, one.cannot || one.waits ? el('span', { class: 'os-why', text: one.cannot || 'Emails wait: ' + one.waits }) : null, one.repair ? repair(one) : null);
    };
    const rows = may.map(row), set = (wanted) => { for (const line_ of rows) { const input = line_.querySelector('input'), one = may.find(({ id }) => id === line_.dataset.id); input.checked = wanted(one); if (input.checked) picked.add(one.id); else picked.delete(one.id); } told(); };
    const lead = leads.length > 1 ? choice('lead', [['', 'Nobody'], ...leads.map((one) => [one, one])], '') : null;
    lead?.addEventListener('change', () => set((one) => one.lead === lead.value));
    told();
    put_(box, el('div', { class: 'portal-actions os-all' }, count, may.length ? press('Choose all', () => set(() => true)) : null, may.length ? press('Choose nobody', () => set(() => false)) : null, lead ? labelled('Everybody of', lead) : null),
      may.length ? el('ul', { class: 'os-who' }, rows) : el('p', { class: 'empty', text: 'Nobody can start yet.' }),
      not.length ? el('details', { class: 's-fold', open: not.some((one) => picked.has(one.id)) || !may.length || null }, el('summary', { text: many(not.length, 'customer') + ' cannot start yet' }), el('ul', { class: 'os-who' }, not.map(row))) : null);
  }

  // ---------- 2 People ----------
  function people_(box) {
    const have = el('div', { class: 'os-part' }), list = el('div', { class: 'os-part' }), studio = el('div', { class: 'os-part' }), parts = { have, list, studio }, words = {};
    const radios = [['have', 'People we have'], ['list', 'Paste or upload a list'], ['studio', 'Find with Scrape Studio']].map(([id, text]) => {
      const input = el('input', { type: 'radio', name: 'os-from', value: id, checked: kept.from === id, onchange: () => { kept.from = id; fit(); } });
      words[id] = el('span', { class: 'os-count' });
      return el('div', { class: 'os-way' }, el('label', { class: 'crm-check' }, input, el('span', {}, text + ' ', words[id])), parts[id]);
    });
    const fit = () => { for (const [id, part] of Object.entries(parts)) part.hidden = kept.from !== id; };
    const numbers_ = () => {
      words.have.textContent = people.count.toLocaleString('en-IE') + ' may be written to now';
      words.list.textContent = kept.saved ? many(kept.saved.ids.length, 'person', 'people') + ' in your list' + (kept.saved.ids.length > MOST ? ', and of so many only those who are new here' : '') : '';
      const found = wishes.asks.filter((ask) => ask.kind === 'people').reduce((sum, ask) => sum + (tagOf(ask)?.ready || 0), 0);
      words.studio.textContent = found ? found.toLocaleString('en-IE') + ' found' : '';
    };
    const drawHave = () => {
      const which = choice('which', [['all', 'Everybody'], ...people.uploads.map((one) => ['upload:' + one.id, 'List: ' + one.id + ' (' + one.n + ')']), ...people.tags.filter((one) => one.ready).map((one) => ['tag:' + one.id, 'Tag: ' + one.id + ' (' + one.ready + ')'])], kept.which);
      if (!which.value) { which.value = 'all'; kept.which = 'all'; }
      which.addEventListener('change', () => { kept.which = which.value; });
      put_(have, labelled('Which of them', which), people.count ? null : el('p', { class: 'crm-meta', text: 'Nobody yet: paste a list, or search.' }));
    };
    drawHave();
    list.append(uploadBox({ only: true, done: async (name, ids) => { kept.saved = { name, ids }; try { people = await api(BASE + '/people?show=ready'); drawHave(); } catch { /* the numbers stay as they are */ } numbers_(); } }));
    if (kept.saved) list.prepend(el('p', { class: 'crm-meta', text: 'Saved: ' + kept.saved.name + '. Paste again for another list.' }));
    studioPart(studio, () => { fit(); numbers_(); });
    put_(box, ...radios);
    fit();
    numbers_();
  }
  function tagOf(ask) { return people.tags.find((one) => one.id === 'Search ' + ask.id); }
  // Asking for people on employers' own pages. As for jobs, what leaves is shown word for word before it goes.
  function studioPart(box, changed) {
    const told = line(), list = el('ul', { class: 'portal-list os-wishes' }), leaves = el('div', { class: 'jf-leaves', tabindex: '-1', 'aria-label': 'What is sent', hidden: true }), often = { many: true, own: true };
    const boxes = { companies: pick('Websites of employers', 'companies', { ...often, maxlength: '3000', wide: true, value: kept.wish.companies || '' }), roles: pick('Their job titles', 'roles', { ...often, choices: HIRERS, maxlength: '1500', wide: true, value: kept.wish.roles || '' }), places: pick('Places', 'places', { ...often, choices: PLACES, maxlength: '2000', value: kept.wish.places ?? 'Ireland' }) };
    const most = choice('most', [50, 100, 200, 500].map((n) => [String(n), n + ' people']), 100), check = press('Check what is sent', async () => {
      const ask = { most: Number(most.value) };
      for (const [key, one] of Object.entries(boxes)) { const all = splitList(one.field.value); if (all.length) ask[key] = all; }
      const answer = await once(check, told, () => api('/api/staff/scrapes', { method: 'POST', data: { kind: 'people', ask, preview: true } }));
      if (answer) show(ask, answer.leaves);
    });
    const form = el('div', { class: 'jf-grid' }, boxes.companies, boxes.roles, boxes.places, labelled('At most', most)), hide = () => { leaves.hidden = true; check.hidden = false; };
    for (const [key, one] of Object.entries(boxes)) one.field.addEventListener('change', () => { kept.wish[key] = one.field.value; hide(); });
    most.addEventListener('change', hide);
    function show(ask, sent) {
      const send = async (button, wants, words) => {
        if (!await once(button, told, async () => { for (const data of wants) await api('/api/staff/scrapes', { method: 'POST', data }); })) return;
        hide(); await again(); say(told, words); told.focus();
      };
      const go = el('button', { type: 'button', class: 'button secondary', text: 'Ask Scrape Studio', onclick: () => send(go, [{ kind: 'people', ask }], 'Asked. You can close this: the wish goes on.') });
      // The Scrape Studio of today reads one website for each wish, and takes everybody who hires there.
      const sites = sent.ask.companies || [], now = !wishes.studio.people && sites.length && sites.length <= 10 ? el('button', { type: 'button', class: 'button secondary', text: 'Ask now for ' + many(sites.length, 'website'), onclick: () => send(now, sites.map((value) => ({ kind: 'contacts', value })), 'Asked, one wish for each website. The people come to "People we have".') }) : null;
      put_(leaves, el('h4', { text: 'This is sent to Scrape Studio' }), factList(sent.ask), el('p', { class: 'crm-meta', text: 'Nothing about a customer, and nothing about who asked.' }),
        now ? el('p', { class: 'crm-meta', text: 'The Scrape Studio of today can read these websites one by one, without the job titles.' }) : null, el('div', { class: 'portal-actions' }, now, go, press('Change', () => { hide(); check.focus(); })));
      leaves.hidden = false; check.hidden = true; leaves.focus();
    }
    function draw() {
      keepFocus(list, () => list.replaceChildren(...wishes.asks.map((ask) => {
        const [word, tone] = STATE[ask.state], here = ask.kind === 'people' ? tagOf(ask) : null, unknown = ask.state === 'failed' && /not known/i.test(ask.message || ''), ready = here?.ready || 0;
        const use = ready ? press(kept.search === here.id ? 'These are taken' : 'Take these ' + ready, () => { kept.search = here.id; draw(); changed(); }, { 'data-id': 'use:' + ask.id, 'aria-pressed': String(kept.search === here.id) }) : null;
        return el('li', { 'data-id': ask.id }, el('div', { class: 'crm-msg-head' }, el('strong', { text: askName(ask) }), chip(unknown ? 'Needs the next Scrape Studio' : word, unknown ? 'warn' : tone)),
          el('p', { class: 'crm-meta', text: [when(ask.askedAt), ask.state === 'taken' && ask.total ? ask.done + ' of ' + ask.total : '', ask.found != null ? ask.found + ' found' : '', here && here.n > ready ? (here.n - ready) + ' of them may not be written to yet' : '', unknown ? '' : ask.message || ''].filter(Boolean).join(' · ') }), use);
      })));
    }
    const again = async () => { [wishes, people] = await Promise.all([api('/api/staff/scrapes?people=1'), api(BASE + '/people?show=ready')]); draw(); changed(); };
    // While a wish runs, its state comes with every sign of life of the page.
    follow = () => { if (!box.hidden && box.isConnected && wishes.asks.some((ask) => ['waiting', 'taken'].includes(ask.state))) again().catch(() => {}); };
    draw();
    put_(box, !wishes.studio.key ? el('p', { class: 'crm-why', text: 'Scrape Studio is not connected. An owner connects it under Team, Keys.' }) : !wishes.studio.people ? el('p', { class: 'crm-why', text: 'This search needs the next Scrape Studio. You can ask already: the wish waits, or comes back as not known.' }) : null,
      el('p', { class: 'crm-meta', text: 'Work addresses that stand on an employer’s own page, with the page and the day. Fill in websites, a place, or both.' }), form, el('div', { class: 'portal-actions' }, check), leaves, told, list);
  }

  // ---------- 3 The emails, and 4 Start ----------
  // Closing the sheet keeps the draft. words: why Start did not work, shown above the list that was read again.
  async function emails(id, words = '') {
    follow = null;
    const said_ = line(), progress = el('p', { class: 'crm-meta', role: 'status', text: 'Loading…' }), address = BASE + '/rounds/' + encodeURIComponent(id), [mails, go] = [step(3, 'Emails'), step(4, 'Start')];
    body.replaceChildren(progress, said_);
    let round;
    try {
      round = await api(address);
      // Written before the firm's name was there: it comes in now, and the texts stay as they are.
      while (round.done < round.of || (round.bare && round.firm)) {
        progress.textContent = 'Writing the emails: ' + round.done + ' of ' + round.of + ' customers.';
        if (!content.isConnected) return load(); // the sheet was closed: the rest is written when the draft is opened again
        round = await api(address + '/plan', { method: 'POST', data: {}, timeout: 60000 });
      }
    } catch (error) { progress.textContent = ''; say(said_, error.message, true); body.append(el('div', { class: 'portal-actions' }, press('Try again', () => emails(id)), press('Back to the choices', async (event) => { if (await once(event.currentTarget, said_, read)) choices(); }))); return; }
    load();
    // Somebody else started it, or it started and only the answer was lost: there is nothing to start twice.
    if (round.state !== 'draft') {
      kept = { ...FRESH };
      const over = el('p', { class: 'os-draft', tabindex: '-1' }, el('span', { text: round.name + ' was started by ' + round.startedBy + '. It is no draft any more.' }), press('See the round', started));
      put_(body, over);
      over.focus();
      return;
    }
    const summary = el('div', { class: 'os-sum' }), list = el('ul', { class: 'portal-list' }), first = new Set(), startSaid = line();
    const more = press('Show more', async () => { const answer = await once(more, said_, () => api(address + '?page=' + (round.page + 1))); if (answer) { round = { ...round, ...answer }; add(answer.mails); } });
    const again = async () => { try { const { mails: _, page, ...rest } = await api(address); round = { ...round, ...rest }; sum(); } catch (error) { say(said_, error.message, true); } };
    const add = (all) => {
      const cards = all.map((mail) => { const isFirst = mail.state !== 'held' && !first.has(mail.kind); if (isFirst) first.add(mail.kind); return mailCard(mail, { open: isFirst, changed: again }); });
      list.append(...shortList(cards, 'outreach-start:' + id + ':' + round.page, 8));
      more.hidden = all.length < PART;
    };
    function sum() {
      const { counts } = round, all = counts.planned + counts.held, waits = round.people.filter((one) => one.waits), bare = round.people.filter((one) => !one.result);
      const names = (title, rows) => (rows.length ? el('details', { class: 's-fold' }, el('summary', { text: title }), el('ul', { class: 'or-names' }, rows.map((one) => el('li', {}, one.name || 'Customer', one.why || one.waits ? ': ' + (one.why || one.waits) : '', ' ', customerButtons({ id: one.id }))))) : null);
      put_(summary, el('p', {}, el('strong', { text: many(all, 'email') + ' for ' + many(round.people.length, 'customer') + '.' }), counts.held ? ' ' + many(counts.held, 'email is', 'emails are') + ' not ticked and will not go.' : ''),
        names(many(round.left.length, 'customer') + ' left out', round.left), names(many(waits.length, 'customer') + ' whose mailbox cannot send yet: their emails wait, or you send them by hand', waits), names(many(bare.length, 'customer') + ' without the sentence about their best result', bare),
        names('Where they work now: nobody there gets an email', round.people.map((one) => ({ id: one.id, name: one.name, why: one.employer === 'none' ? 'no job now' : one.employer }))));
      const begin = el('button', { type: 'button', class: 'button primary', text: 'Start', disabled: !counts.planned || round.bare, onclick: async () => {
        const done = await once(begin, startSaid, () => api(address + '/start', { method: 'POST', data: { plan: round.plan } }));
        if (!done) return emails(id, startSaid.textContent);
        kept = { ...FRESH };
        await started();
      } });
      put_(go.box, el('p', {}, el('strong', { text: many(counts.planned, 'email') + ', at most ' + round.limits.perMailbox + ' a day from each mailbox, ' + round.limits.perDay + ' a day in all.' }), counts.planned ? ' The last one on about ' + dayLabel(round.lastDay) + '.' : ''),
        round.bare ? el('p', { class: 'crm-why', text: 'First the name and address of the firm: they come under these emails by themselves.' }) : home.state.on ? null : el('p', { class: 'crm-why', text: 'Sending is off. You can start the round, and nothing goes out until an owner allows it in Control.' }), startSaid, el('div', { class: 'portal-actions' }, begin));
    }
    const other = press('Other choices', async () => {
      if (!window.confirm('Go back to the choices? This draft and what you changed in its emails are deleted.')) return;
      if (!await once(other, said_, async () => { await api(address, { method: 'DELETE' }); await read(); })) return;
      load();
      choices();
      body.querySelector('input:not([disabled])')?.focus();
    });
    sum();
    add(round.mails);
    if (!list.children.length) list.append(el('li', { class: 'empty', text: 'Nobody in the list fits. The reasons stand above.' }));
    put_(mails.box, summary, said_, list, more);
    put_(body, el('p', { class: 'os-draft' }, el('span', { text: 'This is a draft. You can close it and go on later.' }), other), mails.root, go.root);
    summary.tabIndex = -1; summary.focus({ preventScroll: true });
    if (words) { say(said_, words, true); said_.focus(); }
  }
}
