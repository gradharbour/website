// Passwords of one customer in the ApplyJet app (docs/PASSWORDS.md). On top what is decided about new accounts on career pages: their password, whether the computer signs in and makes
// accounts by itself, and whether it accepts the terms. Under it the saved log-ins. Operations shows the same out of the same store (staff-customer-account.js), so a press here is seen there.
// A password is asked for when somebody presses Copy or Show, one at a time and on record, and it stands on this page for 15 seconds at most.
import { button, chip, copy, el, empty, field, firstName, icon, line, note, place, plainText, round, select, sheet, sure, toast, toggle, when } from '/staff-app-kit.js';
import { connectGmail } from '/staff-app-gmail.js';
import { ACCOUNT_TROUBLE, VAULT_LONG, VAULT_RULE, VAULT_WAYS, vaultWords } from '/staff-lists.js';

const SHOWN_MS = 15000, FRESH_MS = 15000, MOST = 8;
const SITES = { other: 'Career page', gmail: 'Gmail', linkedin: 'LinkedIn', indeed: 'Indeed', glassdoor: 'Glassdoor', irishjobs: 'IrishJobs', 'jobs-ie': 'Jobs.ie' };
const known = new Map(); // customer -> { key, asked, saves, vault, accounts, edit, begins, typed, bare, shown, open, find, whole }

// A box for a password: an ordinary one whose letters are hidden. A password box would make the browser offer to keep the passwords of customers for itself.
const secretBox = (more) => el('input', { type: 'text', class: 'veiled', required: true, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', ...more });
function bareButton(input, tell = () => {}) {
  const it = button(input.classList.contains('veiled') ? 'Show' : 'Hide', 'soft', () => { const veiled = input.classList.toggle('veiled'); it.textContent = veiled ? 'Show' : 'Hide'; tell(!veiled); }, { 'aria-label': 'Show or hide what is typed' });
  return it;
}
// "Copy email", and only "Email" where there is little room.
const copies = (what, of, on) => el('button', { type: 'button', class: 'btn soft', 'aria-label': `Copy the ${what} of ${of}`, on }, icon('copy'), el('span', { class: 'long', text: 'Copy ' + what }), el('span', { class: 'short', text: what[0].toUpperCase() + what.slice(1) }));
// Safari copies only what is promised at the press itself, and the password comes from the server first.
async function copySoon(word, said) {
  if (globalThis.ClipboardItem && navigator.clipboard?.write) {
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': word.then((text) => new Blob([text], { type: 'text/plain' })) })]); return toast(said); } catch { /* the plain way below, which also says what the server said */ }
  }
  return copy(await word, said);
}

export async function draw(app, one, box) {
  const mine = known.get(one.id) || { saves: 0 }, path = `candidates/${encodeURIComponent(one.id)}/`, first = firstName(one.name);
  known.set(one.id, mine);
  if (!box.children.length) {
    // Opened anew: nothing that was typed or shown before stands here again.
    hide(); Object.assign(mine, { asked: '', edit: false, typed: '', bare: false, open: '', find: '', whole: false });
    box.append(el('section', { class: 'card', id: 'keys-new' }, el('p', { class: 'small', text: 'Loading…' })), el('section', { class: 'card', id: 'keys-saved', hidden: true }, el('div', { class: 'card-head' }), el('ul'), el('div', { class: 'acts' })));
  }
  const [top, saved] = box.children, [head, list, more] = saved.children;
  mine.paint = () => { if (box.isConnected && mine.vault) { decided(); accountsOf(); } };
  mine.paint();
  // Asked anew when somebody pressed something here, and when something moved elsewhere: in Operations, or in the window on a computer.
  const key = JSON.stringify([app.presses, app.data.news ?? Math.floor(Date.now() / FRESH_MS)]);
  if (key === mine.key || key === mine.asked) return;
  const { saves } = mine;
  mine.asked = key;
  try {
    const [vault, accounts] = await Promise.all([app.api('GET', path + 'vault'), app.api('GET', path + 'portal-accounts').then((said) => said.accounts, (error) => error)]);
    if (vault.ready && accounts instanceof Error) throw accounts;
    if (saves === mine.saves) Object.assign(mine, { key, vault, accounts: vault.ready ? accounts : [] }); // else something was saved meanwhile, and this answer may be older than that
  } catch (error) { if (!mine.vault) box.replaceChildren(); throw error; } finally { if (mine.asked === key) mine.asked = ''; }
  mine.paint();

  // ---------- One password on the page, for 15 seconds ----------
  function hide() { clearTimeout(mine.timer); mine.shown = null; }
  async function reveal(rest) { return (await app.api('POST', path + rest + '/reveal', {})).password; }
  // id: that of the account, or "new" for the password of new accounts.
  function looks(id, rest, whose) {
    const open = mine.shown?.id === id;
    return [copies('password', whose, () => copySoon(reveal(rest), 'Password copied')), button(open ? 'Hide' : 'Show', 'soft', async () => {
      if (open) hide(); else { const text = await reveal(rest); hide(); mine.shown = { id, text }; mine.timer = setTimeout(() => { hide(); mine.paint(); }, SHOWN_MS); }
      mine.paint();
    }, { 'data-look': id, 'aria-label': (open ? 'Hide' : 'Show') + ' the password of ' + whose })];
  }
  function clear() { return el('code', { class: 'secret', text: mine.shown.text }); }

  // ---------- New accounts ----------
  async function save(data, said) {
    try { mine.vault = await app.api('PUT', path + 'vault', { version: mine.vault.version, ...data }); } catch (error) { if (error.status === 409) app.changed(); throw error; } // somebody else was faster: this page is old
    mine.saves += 1; leave(); toast(said); app.changed();
  }
  function write() { hide(); Object.assign(mine, { edit: true, begins: true }); mine.paint(); }
  function leave() {
    if (top.contains(document.activeElement) && document.activeElement.matches('input')) top.querySelector('[type=submit]').focus({ preventScroll: true }); // nobody writes any more, and the keyboard goes on to "Change"
    hide(); Object.assign(mine, { edit: false, typed: '', bare: false }); mine.paint();
  }
  function decided() {
    const { vault } = mine, words = vaultWords(vault, first), own = vault.way === 'own' && !mine.edit, writes = mine.edit || (!own && !vault.hasPassword), shown = mine.shown?.id === 'new';
    if (top.contains(document.activeElement) && document.activeElement.matches('input')) return; // somebody is writing
    place(top, [vault, mine.edit, shown], () => {
      if (!vault.ready) return [el('h2', { text: 'Passwords' }), note('The place for passwords is not set up yet. A founder puts the key GRADHARBOUR_PORTAL_VAULT_KEY into the secret settings of the site, once.', 'warn')];
      const hint = el('p', { class: 'small', id: 'keys-hint' }), tell = (text) => { hint.textContent = !writes ? words.way : text.length > 16 ? VAULT_LONG : VAULT_RULE; }, choice = (on, text, press) => el('button', { type: 'button', 'aria-pressed': String(on), on: press }, text);
      const owners = (key, name, off = false) => line(words[key].title, words[key].small, toggle(name + one.name, vault[key], (on) => turn(key, on), { disabled: !vault.mayChange || off }));
      tell(mine.typed);
      return [el('div', { class: 'card-head' }, el('h2', { text: 'New accounts on career pages' })),
        el('div', { class: 'keys-two' },
          el('div', {}, el('div', { class: 'tabs', role: 'group', 'aria-label': 'Password for new accounts' }, choice(!own, VAULT_WAYS.same, () => own && write()), choice(own, VAULT_WAYS.own, () => (vault.way === 'own' ? leave() : each()))),
            el('div', { class: 'keys-said' }, hint, mine.edit ? el('p', { class: 'small holds', 'aria-hidden': 'true', text: words.way }) : null), // the place of the longer words stays, so that nothing below moves
            writes ? passwordForm(tell) : el('div', { class: 'keys-row tall' }, el('b', { text: 'Password' }), el('div', { class: 'grow' }, own ? 'Another one for each site' : shown ? clear() : el('span', { class: 'secret', role: 'img', 'aria-label': 'Saved', text: '••••••••••' })),
              own ? null : el('div', { class: 'acts' }, looks('new', 'vault', 'new accounts'), button('Change', 'soft', write, { 'data-look': 'password', 'aria-label': 'Change the password for new accounts' }))),
            el('div', { class: 'keys-row' }, el('b', { text: 'Job email' }), el('div', { class: 'grow', text: vault.email || 'None yet' }), el('div', { class: 'acts' }, vault.email ? copies('email', 'new accounts', () => copy(vault.email, 'Email copied')) : button('Add it', 'soft', () => app.operations('details', one.id), { 'aria-label': 'Add a job email in Operations' })))),
          el('div', {}, owners('signsIn', 'Sign in and make accounts by itself for ', Boolean(words.lacks)), owners('acceptsTerms', 'Accept the terms of career pages for '),
            line('Codes sent by email', words.codes, vault.mailbox === 'connected' ? chip(vault.codes ? 'Connected' : 'Off', vault.codes ? 'good' : 'warn') : button('Connect it', 'soft', connect, { 'aria-label': 'Connect the Gmail of ' + one.name })))),
        el('p', { class: 'small', id: 'keys-person', text: words.person })];
    });
  }
  function passwordForm(tell) {
    const input = secretBox({ class: mine.bare ? null : 'veiled', 'aria-label': 'Password for new accounts', maxlength: 64, value: mine.typed, oninput: () => { mine.typed = input.value; tell(input.value); } });
    if (mine.begins) { mine.begins = false; queueMicrotask(() => input.focus({ preventScroll: true })); } // once it stands on the page
    return el('form', { class: 'keys-row tall', on: () => save({ password: input.value }, vaultWords(mine.vault, first).said.same) }, el('b', { text: 'Password' }), input,
      el('div', { class: 'acts' }, bareButton(input, (bare) => { mine.bare = bare; }), el('button', { type: 'submit', class: 'btn main', 'data-look': 'password' }, 'Save'), mine.edit ? round('close', 'Leave it as it was', leave, { 'data-look': 'password' }) : null));
  }
  async function each() {
    const { forget, said } = vaultWords(mine.vault, first);
    if (mine.vault.hasPassword && !await sure(...forget, 'Use strong ones')) return;
    await save({ way: 'own' }, said.own);
  }
  // The two switches of an owner: signsIn, acceptsTerms.
  async function turn(key, on) {
    const words = vaultWords(mine.vault, first)[key];
    if (on && !await sure(...words.ask, 'Switch it on')) return;
    await save({ [key]: on }, on ? words.on : words.off);
  }
  async function connect() {
    const said = await app.api('GET', path + 'connect-email'), can = said.ready && !said.left;
    const window = sheet('Connect the Gmail of ' + first, el('p', { text: `${first} gets an email with one button. It connects ${said.address || 'the job email'}, and from then on codes and answers of employers are read there.` }), said.connect ? el('p', { class: 'small', text: said.connect.word + ', ' + when(said.connect.at) + '.' }) : null,
      can ? null : note(said.ready ? said.left : 'The connection with Google is not set up yet. Emails can be forwarded instead, in Operations.', 'warn'),
      el('div', { class: 'acts' }, can ? button('Connect it here', 'main', () => { window.close(); return connectGmail(app, one.id); }) : null, can ? button(said.connect ? 'Send it again' : 'Send the email', 'soft', async () => { const { connect: now } = await app.api('POST', path + 'connect-email', {}); window.close(); toast(now?.state === 'sent' ? 'The email went to ' + first + '.' : 'The email goes out in a few minutes.'); app.changed(); })
        : button('Open Operations', 'main', () => { window.close(); app.operations('account', one.id); }), button('Cancel', 'soft', () => window.close())));
    window.classList.add('small-sheet');
  }

  // ---------- The saved accounts ----------
  function accountsOf() {
    const { vault, accounts } = mine, attention = (each) => each.state === 'attention', used = (each) => each.usedAt || (each.byHand && each.lastRevealedAt) || '';
    saved.hidden = !vault.ready;
    if (!vault.ready) return;
    const sorted = [...accounts].sort((a, b) => attention(b) - attention(a) || (used(b) || b.updatedAt).localeCompare(used(a) || a.updatedAt)), fits = sorted.filter((each) => plainText(each.label + ' ' + each.loginEmail).includes(plainText(mine.find))), shown = mine.whole ? fits : fits.slice(0, MOST);
    place(head, [accounts.length], () => [el('h2', { text: 'Saved accounts' }), accounts.length ? el('i', { class: 'count', text: String(accounts.length) }) : null, el('span', { class: 'grow' }), accounts.length > MOST ? el('label', { class: 'find' }, icon('search'), finder()) : null, button('Add account', 'soft', () => put(), { sign: 'plus', 'aria-label': 'Add account' })]);
    place(list, [shown, shown.map((each) => used(each) && when(used(each))), mine.shown?.id, mine.open, accounts.length > 0], () => (shown.length ? shown.map((each) => row(each, used(each))) : el('li', {}, accounts.length ? empty('No account has this name', '') : empty('No account saved yet', 'The ones that the computer makes come here by themselves. Add those that exist already.'))));
    place(more, [fits.length, shown.length], () => (fits.length > shown.length ? button('Show all ' + fits.length, 'link', () => { mine.whole = true; mine.paint(); }) : null));
  }
  function finder() { const input = el('input', { type: 'search', 'aria-label': 'Find an account', autocomplete: 'off', value: mine.find, oninput: () => { mine.find = input.value.trim(); mine.paint(); } }); return input; }
  function row(account, used) {
    const { id, label, state, byHand } = account, rest = 'portal-accounts/' + encodeURIComponent(id), open = mine.open === id, wrong = state === 'attention', change = (look) => button('Change', look, () => put(account), { 'aria-label': 'Change ' + label });
    const words = account.loginEmail + (wrong ? '' : ' · ' + (used ? 'used ' + when(used) : byHand ? 'a person signs in' : account.making ? 'the site has not said yes yet' : 'not used yet'));
    return el('li', { class: 'key', 'data-site': label },
      el('div', { class: 'grow' }, el('div', { class: 'key-name' }, el('b', { text: label }), chip(...(wrong ? ['Needs attention', 'warn'] : byHand ? ['Saved'] : state === 'works' ? ['Works', 'good'] : ['New']))), el('div', { class: 'key-words' }, mine.shown?.id === id ? clear() : el('span', { class: 'small', text: words }), wrong ? el('span', { class: 'small warn', text: account.reason }) : null)),
      el('div', { class: 'acts' }, wrong ? change('main') : null, copies('email', label, () => copy(account.loginEmail, 'Email copied')), looks(id, rest, label),
        account.opens ? el('button', { type: 'button', class: 'btn soft', 'aria-label': 'Open ' + label, title: 'Open the site', on: () => app.open(account.opens, one.id) }, icon('open'), el('span', { class: 'long', text: 'Open' })) : null),
      round('more', 'More for ' + label, () => { mine.open = open ? '' : id; mine.paint(); }, { 'aria-expanded': String(open) }),
      open ? el('div', { class: 'acts key-more' }, wrong ? button('It works again', 'soft', () => mark(rest, { needsAttention: false }, label + ' works again.'), { 'aria-label': label + ' works again' }) : [change('soft'), button('Something is wrong', 'soft', () => trouble(rest, label), { 'aria-label': 'Something is wrong with ' + label })],
        button('Delete', 'bad', async () => {
          if (!await sure('Delete ' + label + '?', 'The saved log-in is deleted here, with its password. The account on the site stays.', 'Delete', 'bad')) return;
          await app.api('DELETE', path + rest); changed(null, id); toast(label + ' is deleted.'); head.querySelector('.btn')?.focus({ preventScroll: true });
        }, { 'aria-label': 'Delete ' + label })) : null);
  }
  // What the server says about one account goes straight onto the page: account, or null for the one that is gone.
  function changed(account, id = account.id) { mine.saves += 1; mine.accounts = [...mine.accounts.filter((each) => each.id !== id), ...(account ? [account] : [])]; mine.open = ''; hide(); mine.paint(); app.changed(); }
  async function mark(rest, data, said) { changed((await app.api('POST', path + rest + '/attention', data)).account); toast(said); }
  function trouble(rest, label) {
    const why = select(Object.fromEntries(ACCOUNT_TROUBLE.map((text) => [text, text])), ACCOUNT_TROUBLE[0], () => {}), window = sheet('What is wrong with ' + label + '?', field('Reason', why), el('p', { class: 'small', text: 'The computer does not use this log-in until somebody puts the right password in or says that it works again.' }),
      el('div', { class: 'acts' }, button('Mark it', 'main', async () => { await mark(rest, { needsAttention: true, reason: why.value }, label + ' needs attention.'); window.close(); }), button('Cancel', 'soft', () => window.close())));
    window.classList.add('small-sheet');
  }
  // A log-in that is put in by hand: a new one, or another password for one that is there.
  function put(account) {
    const { email } = mine.vault, page = el('input', { type: 'text', inputmode: 'url', maxlength: 2000, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }), mail = el('input', { type: 'email', maxlength: 254, autocomplete: 'off', value: account?.byHand ? account.loginEmail : '' }), input = secretBox({ maxlength: 200, minlength: 8 });
    const site = account ? null : select(SITES, 'other', () => fit()), pages = field('Address of the log-in page', page), mails = field('Email of the account', mail), hint = el('p', { class: 'small' }), of = () => (account ? account.site : site.value);
    function fit() {
      const career = of() === 'other';
      pages.hidden = !career || Boolean(account); mails.hidden = career; page.required = !pages.hidden; mail.required = !career;
      if (of() === 'gmail' && !mail.value) mail.value = email || '';
      hint.textContent = !career ? 'For a person: no program ever signs in there.' : email ? 'With ' + email + ', the job email. The computer signs in there with it.' : first + ' has no job email yet, and a career page needs one.';
    }
    const window = sheet(account ? 'Change ' + account.label : 'Add account', el('form', { class: 'keys-form', on: async () => {
      const career = of() === 'other', { account: now } = await app.api('PUT', path + 'portal-accounts', { ...(!career ? { site: of() } : account ? { host: account.host } : { page: page.value.trim() }), loginEmail: career ? email || '' : mail.value.trim(), password: input.value });
      input.value = ''; window.close(); changed(now); toast(now.label + ' is saved.'); // the closed window stands in the page a moment longer, the password does not
    } }, site && field('Site', site), pages, mails, el('div', { class: 'keys-pair' }, field(account ? 'New password' : 'Password', input), bareButton(input)), hint, el('div', { class: 'acts' }, el('button', { type: 'submit', class: 'btn main' }, 'Save'), button('Cancel', 'soft', () => window.close()))));
    window.classList.add('small-sheet'); fit();
    (account ? input : site).focus();
  }
}
