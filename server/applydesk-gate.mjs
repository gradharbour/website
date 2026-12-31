// The page that stands in front of a form: a log-in, a new account, a code or a link from an email, or a choice of ways to go on (docs/APPLYJET-WINDOW.md,
// "Log-ins and new accounts"). This file reads what stands there and does one thing at a time, with a real mouse and real keys. What to do next, and whether
// it may be done at all, is decided in the ApplyJet window (applyjet/gradharbour/window/enter.js). The website itself does not use this file.
// What it never does: press a button of Google, LinkedIn or another service, solve a human check, tick a box for marketing, or put a password anywhere but
// into a password box of the very page that asked for it. No error and no answer carries a password, a code or a link.

// The words of a button, made alike first: small letters, "log in" and "sign on" are "sign in", no arrows and no stars.
const GATE_OTHERS = /google|linked ?in|microsoft|outlook|office 365|\bapple\b|facebook|github|twitter|yahoo|indeed|glassdoor|xing|okta|azure|\bsso\b|single sign|\bemployees?\b|internal|colleague|passkey|password ?less|face id|fingerprint|\bqr\b|phone|mobile|\bsms\b|text message/;
const GATE_WAYS = {
  manual: /^(?:apply manually|(?:fill (?:it )?(?:in|out)|enter (?:my |your )?(?:details|information)) manually|(?:continue|apply|proceed) (?:as (?:a )?guest|without (?:having )?(?:an )?(?:account|signing in|logging in|signing up|registering|registration)))$/,
  mail: /^(?:sign in|sign up|register|continue|create (?:an )?account) (?:with|using|via|by) (?:my |your |an? )?email(?: address)?(?: (?:and|&) (?:a )?password)?$|^use (?:my |your |an )?email(?: address)?(?: instead)?$/,
  make: /^(?:create|open|make|set up) (?:an? |your |my )?(?:new |free |candidate |applicant |careers? |online )*(?:account|profile|sign in)(?: now| here| to apply)?$|^(?:register|sign up)(?: now| here| to apply| for an account| as an? (?:new )?(?:candidate|applicant|user))?$|^(?:i'm |i am )?(?:an? )?new (?:user|candidate|applicant|here)\??(?: (?:register|sign up|create (?:an )?account))?(?: now| here)?$|^(?:not registered(?: yet)?|no account(?: yet)?|(?:don't|do not) have an account(?: yet)?)\??(?: (?:register|sign up|create (?:an )?account|create one))?(?: now| here)?$/,
  in: /^sign in(?: now| here| to (?:apply|continue|your account|my account|your profile))?$|^(?:i )?(?:already )?(?:have an account|registered|a member)\??(?: sign in)?(?: now| here)?$|^(?:existing|returning|registered) (?:users?|candidates?|applicants?)\??(?: sign in)?(?: now| here)?$/,
};
// What sends a page with a password, and one with an email address alone. That one is never sent by "Apply" or "Submit": it could be the application itself.
const GATE_SENDS = /^(?:next|continue|proceed|submit|go|enter|verify|create|save|save (?:and|&) continue|finish|done|sign in (?:and|&) (?:continue|apply)|(?:create account|register|sign up) (?:and|&) (?:continue|apply|sign in))$/;
const GATE_MAIL_SENDS = /^(?:next|continue|proceed|go|start|get started|begin|sign in|sign in or (?:register|sign up|create (?:an )?account)|continue to (?:the )?application|(?:send|email|get) (?:me )?(?:a |the |my )?(?:code|link|verification code)|verify(?: my)?(?: email(?: address)?)?)$/;
// What a tick says. One that has any of the marketing words in it is never ticked, whatever else it says.
const GATE_MARKET = /newsletter|marketing|\balerts?\b|talent (?:pool|community|network|bank)|\b(?:other|future|similar|more|new|relevant|suitable) (?:\w+ )?(?:jobs?|roles?|positions?|opportunit\w+|vacanc\w+|openings?)|\bupdates?\b|\bnews\b|\boffers?\b|promotion|\bevents?\b|keep (?:me|in) (?:\w+ )?(?:informed|posted|updated|touch|contact)|(?:contact|e-?mail|text|call|message|notify) me\b|\breceive\b|subscri|recommend|whatsapp|\bsms\b|text messages?|third part(?:y|ies)/i;
const GATE_TERMS = /\bterms\b|\bprivacy\b|\bpolic(?:y|ies)\b|\bconditions\b|data protection|\bconsent\b|\bagree\b|\baccept\b|\bgdpr\b|acknowledge|\bnotice\b/i;
const GATE_KEEP = /(?:keep me|stay|remain) (?:signed|logged) (?:in|on)|remember (?:me|my|this)|trust this (?:device|computer|browser)|show (?:the |my )?password/i;
// Terms without a box: "By creating an account you agree to ...".
const GATE_BY = /\bby (?:creating|clicking|pressing|selecting|signing|registering|continuing|proceeding|submitting)\b[^.]{0,200}\b(?:agree|accept|consent|acknowledge)\b[^.]{0,200}|\b(?:agree|accept|consent)\b[^.]{0,160}\bby (?:creating|clicking|pressing|signing|registering|continuing|proceeding|submitting)\b[^.]{0,80}/i;
// What a site says after the button was pressed. A question ("Already registered?") says nothing.
const GATE_LOCKED = /\b(?:account|profile|access|sign[- ]?in|log[- ]?in)\b[^.?!\n]{0,40}\b(?:is|has been|was|been)\b[^.?!\n]{0,20}\b(?:locked|disabled|suspended|blocked|deactivated)\b|\btoo many\b[^.?!\n]{0,40}\b(?:attempts|tries|requests|log[- ]?ins|sign[- ]?ins)\b|\btemporarily (?:locked|blocked|disabled)\b/i;
const GATE_EXISTS = /\b(?:account|profile|user|candidate|e-?mail(?: address)?|address|user ?name)\b[^.?!\n]{0,80}\b(?:already (?:exists?|registered|taken|(?:been |in )?used?|associated|linked)|exists already)\b(?!\s*\?)|\balready (?:have |is )?an? (?:account|profile|user)\b[^.?!\n]{0,60}\b(?:with|for|using) (?:this|that|your) e-?mail\b(?![^.!\n]*\?)|\byou already have an? (?:account|profile)\b(?!\s*\?)/i;
const GATE_WEAK = /\bpasswords?\b[^.?!\n]{0,100}\b(?:must|should|needs? to|has to|have to|requires?|at least|minimum|too (?:short|weak|common|simple|long)|not strong|does(?: not|n['’]?t) meet|requirements?|contain|include|stronger|easy to guess|(?:do|does)(?: not|n['’]?t) match)\b|\b(?:stronger|longer|more complex|different) password\b|\bweak password\b/i;
const GATE_REFUSED = /\b(?:incorrect|invalid|wrong|unknown)\b[^.?!\n]{0,40}\b(?:password|credentials|e-?mail|user ?name|log[- ]?in|sign[- ]?in|details|combination|account)\b|\b(?:password|credentials|e-?mail(?: address)?|user ?name|log[- ]?in|sign[- ]?in|details|combination|account)\b[^.?!\n]{0,60}\b(?:incorrect|invalid|wrong|not (?:correct|valid|recogni[sz]ed|found|match)|(?:do|does|did)(?: not|n['’]?t) (?:match|exist)|(?:was|were|is|are)(?: not|n['’]?t) (?:recogni[sz]ed|found|correct|valid))\b|\b(?:could(?: not|n['’]?t)|can(?: ?not|['’]?t)|unable to) (?:sign|log) you (?:in|on)\b|\b(?:sign|log)[- ]?(?:in|on) (?:has )?failed\b|\b(?:no|could(?: not|n['’]?t) find an?|can(?: ?not|['’]?t) find an?) (?:account|user|profile)\b(?![^.!\n]{0,40}\?)/i;
const GATE_CODE_BAD = /\b(?:code|passcode|pin)\b[^.?!\n]{0,60}\b(?:incorrect|invalid|wrong|expired|not (?:correct|valid)|no longer valid|(?:do|does)(?: not|n['’]?t) match)\b|\b(?:incorrect|invalid|wrong|expired)\b[^.?!\n]{0,30}\b(?:code|passcode|pin)\b/i;
// An email is on its way, and a code that goes to a phone or an app: that one is a person's.
const GATE_SENT = /\b(?:we(?: have|['’]ve)?|has been|have been|was|just)\b[^.?!\n]{0,40}\b(?:sent|e-?mailed)\b[^.?!\n]{0,80}\b(?:e-?mail|link|message|inbox|you)\b|\b(?:e-?mail|message|link) (?:has been|was|is) (?:just )?(?:sent|on its way)\b|\bcheck your (?:e-?mail|inbox|mail)\b|\b(?:verify|confirm|activate|validate) your (?:e-?mail(?: address)?|account|registration)\b|\b(?:verification|confirmation|activation) (?:e-?mail|link)\b/i;
// An account was made a moment ago: "Your account has been created. Please sign in."
const GATE_MADE = /\b(?:account|profile|registration)\b[^.?!\n]{0,30}\b(?:has been|have been|was|is|now)\b (?:now )?(?:successfully )?(?:created|complete|completed|registered|set up|ready|activated|confirmed|successful)\b|\b(?:account|profile) (?:successfully )?created\b|\bthank you for (?:registering|signing up)\b/i;
const GATE_PHONE = /\bsms\b|text message|\btexted\b|authenticat(?:or|ion) app|to your (?:phone|mobile)|(?:phone|mobile)(?: number)? ending/i;
const GATE_SHUT_IN = 'header, nav, footer, aside, [role=banner], [role=navigation], [role=contentinfo], [role=complementary]';
const GATE_LOUD = '[role=alert], [aria-live=assertive], [class*="error" i], [class*="alert" i], [class*="invalid" i], [class*="danger" i], [class*="warn" i], [id*="error" i], [data-automation-id*="error" i], .feedback, .message, .notice, .toast';

// Reads the page. Runs inside the page and marks the boxes and buttons it speaks of (data-gh-gate), so that the next step finds them again.
// kind: 'in' (sign in), 'in-email' (the email address first), 'new' (a new account), 'code', 'confirm' (a link in an email), 'choose' (only ways to go on), 'person'
//   (what: 'others' only buttons of other services, 'phone' a code that goes to a phone, 'change' another page with passwords) or null: nothing of all this
// in, new, mail: what the form for it has: boxes (their names), send, terms (ticks to set, by: only words), market (ticks to take away), left (what else it insists on),
//   shows (the email addresses it shows instead of a box for one)
// ways: the buttons that lead on. words: what the site says of the last try, plain: the same from the whole text (a page may say it from the start)
// letter: it says that an email is on its way. made: it says that an account was made. human: a human check that nobody has done yet. boxes: there is something to fill in. same: not loaded anew since
// the last look. print: changes whenever the page does
const BROWSER_GATE = `(() => {${BROWSER_HELPERS}${BROWSER_HUMAN}
  const OTHERS = ${GATE_OTHERS}, WAYS = { manual: ${GATE_WAYS.manual}, mail: ${GATE_WAYS.mail}, make: ${GATE_WAYS.make}, in: ${GATE_WAYS.in} }, SENDS = ${GATE_SENDS}, MAIL_SENDS = ${GATE_MAIL_SENDS};
  const MARKET = ${GATE_MARKET}, TERMS = ${GATE_TERMS}, KEEP = ${GATE_KEEP};
  const tidy = (text) => String(text || '').replace(/\\s+/g, ' ').trim();
  const said = (b) => tidy(tidy(buttonText(b)).toLowerCase().replace(/[’‘]/g, "'").replace(/\\(?opens in (a )?new (tab|window)\\)?/, '').replace(/\\b(?:log|sign)[ -]?(?:in|on)\\b/g, 'sign in').replace(/\\bsign[ -]?up\\b/g, 'sign up').replace(/\\be-mail\\b/g, 'email').replace(/[^a-z0-9'?&]+/g, ' '));
  const same = document.documentElement.hasAttribute('data-gh-seen');
  document.documentElement.setAttribute('data-gh-seen', '');
  for (const old of document.querySelectorAll('[data-gh-gate]')) old.removeAttribute('data-gh-gate');
  const mark = (el, name) => { el.setAttribute('data-gh-gate', name); return true; };
  const BUTTONS = 'button, input[type=submit], input[type=button], [role=button], a';
  const PLAIN = ['hidden', 'submit', 'button', 'image', 'reset', 'checkbox', 'radio', 'file', 'search', 'range', 'color'];
  const typable = (el) => { const at = el.getBoundingClientRect(); return !PLAIN.includes(el.type) && shown(el) && at.width >= 8 && at.height >= 8 && getComputedStyle(el).opacity !== '0' && !el.disabled && !trap(el); };
  // An open dialog is the place, if it has something of this in it. Not one about cookies, and not a chat.
  const speaks = (part) => [...part.querySelectorAll('input')].some((el) => typable(el) && (el.type === 'password' || roleOf(el) === 'email')) || [...part.querySelectorAll(BUTTONS)].some((b) => shown(b) && Object.values(WAYS).some((words) => words.test(said(b))));
  const roleOf = (el) => {
    const words = describe(el);
    if (el.type === 'password') return 'password';
    if (el.type === 'email' || /e-?mail/.test(words)) return /confirm|verify|repeat|re-?enter|re-?type|again/.test(words) ? 'again' : 'email';
    if (/middle|preferred|nick|company|employer|referr/.test(words)) return null;
    if (/first ?(name)? ?(and|&|\\+|\\/) ?(last|family|sur) ?name/.test(words)) return 'name';
    if (/first.?name|given.?name|forename/.test(words)) return 'first';
    if (/last.?name|surname|family.?name/.test(words)) return 'last';
    if (/user.?(name|id)\\b|log.?in.?(name|id)\\b|account.?(name|id)\\b/.test(words)) return 'user';
    if (/full.?name|your name/.test(words)) return 'name';
    if (/phone|mobile/.test(words)) return 'phone';
    return null;
  };
  const only = (dialog) => { // one button and nothing to decide: "Before you apply ... OK"
    const all = [...dialog.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')].filter((b) => shown(b) && !/^(close|x|×)?$/.test(said(b)));
    return all.length === 1 && /^(ok|okay|continue|got it|next|proceed|start|begin)$/.test(said(all[0])) && !dialog.querySelector('input:not([type=hidden]), select, textarea')
      && !/agree|consent|accept|terms|certif|declar|confirm/i.test(dialog.innerText || '') ? all[0] : null;
  };
  const dialogs = [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]')]
    .filter((one) => shown(one) && !/cookie|consent|gdpr|onetrust|cookiebot|didomi|usercentrics|truste/i.test([one.id, one.getAttribute('class'), one.getAttribute('aria-label')].join(' '))).reverse();
  const root = dialogs.find((one) => speaks(one) || only(one)) || document.body;
  if (!root) return { kind: null, same, boxes: false, print: '' };
  // The edge of the page (its header, its footer) counts only where nothing else is.
  const edge = (el) => { const part = el.closest(${JSON.stringify(GATE_SHUT_IN)}); return Boolean(part) && root.contains(part) && part !== root; };
  const all = [...root.querySelectorAll('input')].filter(typable), inner = all.filter((el) => !edge(el));
  const boxes = inner.some((el) => el.type === 'password') || !all.some((el) => el.type === 'password') ? inner : all;
  const buttons = [...root.querySelectorAll(BUTTONS)].filter((b) => shown(b) && !b.matches('[type=reset]') && said(b));
  const after = (a, b) => Boolean(a.compareDocumentPosition(b) & 4);
  const submits = (part) => { const own = [...part.querySelectorAll('button[type=submit], input[type=submit], form button:not([type])')].filter((b) => shown(b) && !OTHERS.test(said(b))); return own.length === 1 ? own : []; };

  // The buttons that can send what stands in a box, the nearest behind it first. In a language we do not read: the one button that sends the form.
  const knownOf = (part, box, words) => buttons.filter((b) => part.contains(b) && after(box, b) && !OTHERS.test(said(b)) && words.some((one) => one.test(said(b))));
  const sendsOf = (part, box, words) => { const known = knownOf(part, box, words); return known.length ? known : submits(part).filter((b) => after(box, b)); };
  // The part of the page around a password: as far out as its button, and a little further if the email address stands there.
  const partOf = (box, words) => {
    let part = box.parentElement;
    while (part !== root && part.parentElement && !sendsOf(part, box, words).length) part = part.parentElement;
    if (box.type !== 'password') return part;
    const mail = (one) => boxes.some((el) => one.contains(el) && after(el, box) && ['email', 'user'].includes(roleOf(el)));
    for (let far = part, i = 0; i < 4; i++, far = far.parentElement) { if (mail(far)) return far; if (far === root || !far.parentElement) break; }
    return part;
  };
  const short = (el) => tidy(((el.labels && el.labels[0] ? wordsIn(el.labels[0]) : '') || el.getAttribute('aria-label') || headOf([el])?.words || el.placeholder || el.name || 'a box without a name').replace(/[*✱]/g, '')).slice(0, 60);
  const labelOf = (el) => [...(el.labels || []), el.closest('label')].filter(Boolean).find(shown) || null;
  const on = (el) => el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true';
  // What a form has: every box by what it is for, its ticks, and what it insists on and we do not know.
  const formOf = (name, part, box, words, strangers = []) => {
    const has = {}, left = [];
    for (const el of boxes.filter((one) => part.contains(one) && !one.readOnly && !strangers.some((other) => other.contains(one)))) {
      let role = roleOf(el);
      if (role === 'password' && has.password) role = 'repeat';
      if (role === 'email' && has.email) role = 'again';
      if (role && !has[role] && !(role === 'phone' && !required(el))) has[role] = el;
      else if (!role && required(el) && !held(el)) left.push(short(el));
    }
    for (const el of part.querySelectorAll('select, textarea, [role=combobox], button[aria-haspopup=listbox]')) if (shown(el) && !el.disabled && required(el) && empty(el)) left.push(short(el));
    for (const el of part.querySelectorAll('input[type=radio]')) if (el.required && !el.disabled && (shown(el) || labelOf(el)) && !part.querySelector('input[name="' + CSS.escape(el.name) + '"]:checked')) left.push(tidy(headOf([...part.querySelectorAll('input[name="' + CSS.escape(el.name) + '"]')])?.words || short(el)).slice(0, 60));
    const terms = [], market = [];
    for (const el of part.querySelectorAll('input[type=checkbox], [role=checkbox]')) {
      if (el.disabled || !(shown(el) || labelOf(el))) continue;
      const about = describe(el), needed = required(el);
      if (KEEP.test(about)) continue;
      if (MARKET.test(about)) { if (needed) left.push(short(el)); else if (on(el)) market.push(el); }
      else if (on(el)) continue;
      else if (TERMS.test(about)) terms.push(el);
      else if (needed) left.push(short(el));
    }
    const sends = sendsOf(part, box, words), send = sends.find((b) => !b.matches('a')) || sends[0];
    for (const [role, el] of Object.entries(has)) mark(el, name + '-' + role);
    terms.forEach((el, i) => mark(el, name + '-terms-' + i));
    market.forEach((el, i) => mark(el, name + '-market-' + i));
    if (send) mark(send, name + '-send');
    // Terms that are only words: whoever presses the button accepts them.
    const near = part !== root && part.parentElement !== document.body && part.parentElement ? part.parentElement : part, by = name === 'in' ? '' : (${GATE_BY}.exec(wordsIn(near)) || [''])[0];
    if (by && MARKET.test(by)) left.push(tidy(by).slice(0, 60));
    // Whose password is it? Without a box for the address, the one that stands in the form or above it. A link for writing to somebody is none.
    const written = [];
    if (!has.email && !has.user) {
      for (const el of part.querySelectorAll('input')) if ((el.readOnly || el.disabled) && shown(el)) written.push(el.value);
      for (const walk = document.createTreeWalker(root, 4); walk.nextNode();) {
        const words = walk.currentNode, by = words.parentElement;
        if (words.data.includes('@') && by && shown(by) && !edge(by) && !by.closest('a[href^="mailto:"], script, style') && (part.contains(words) || after(words, part))) written.push(words.data);
      }
    }
    return { boxes: Object.keys(has), send: Boolean(send), words: send ? tidy(buttonText(send)).slice(0, 40) : '', off: Boolean(send) && (send.disabled || send.getAttribute('aria-disabled') === 'true'),
      terms: terms.length, by: Boolean(by), market: market.length, left: [...new Set(left)].slice(0, 3),
      shows: [...new Set((written.join(' ').match(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g) || []).map((one) => one.toLowerCase()))].slice(0, 5) };
  };

  const seen = { in: null, new: null, mail: null };
  let other = false;
  // A box with dots can also ask for a code or the answer to a question. No password goes there.
  const dots = boxes.filter((el) => el.type === 'password'), secrets = dots.filter((el) => el.getAttribute('autocomplete') !== 'one-time-code' && (/pass.?word/.test(describe(el)) || !/\\b(code|otp|pin|passcode|token|answer)\\b|one.?time|verification|security/.test(describe(el))));
  if (dots.length > secrets.length) other = true;
  const WORDS = [WAYS.in, WAYS.make, WAYS.mail, SENDS], groups = new Map();
  for (const el of secrets) { const part = partOf(el, WORDS); if (!groups.has(part)) groups.set(part, []); groups.get(part).push(el); }
  // Sign in, or a new account? Two boxes for a password say it, else the first button behind the box, else the box itself.
  const kindOf = (part, mine) => {
    if (mine.length > 2) return null;
    const fresh = (el) => el.getAttribute('autocomplete') === 'new-password';
    if (mine.length === 2) return /confirm|verify|repeat|re-?enter|re-?type|again|match/.test(describe(mine[1])) || mine.every(fresh) ? 'new' : null;
    const sends = sendsOf(part, mine[0], WORDS), next = sends.find((b) => !b.matches('a')) || sends[0], words = next ? said(next) : '';
    if (WAYS.make.test(words)) return 'new';
    if (WAYS.in.test(words) || mine[0].getAttribute('autocomplete') === 'current-password') return 'in';
    return fresh(mine[0]) || /new.?password|(create|choose|set) (a |your )?password/.test(describe(mine[0])) ? 'new' : 'in';
  };
  for (const [part, mine] of groups) {
    const kind = kindOf(part, mine), strangers = [...groups.keys()].filter((one) => one !== part && part.contains(one));
    if (!kind) other = true;
    else if (!seen[kind]) seen[kind] = formOf(kind, part, mine[mine.length - 1], kind === 'new' ? [WAYS.make, SENDS] : [WAYS.in, WAYS.mail, SENDS], strangers);
  }
  const text = (root.innerText || '').slice(0, 12000), codes = codeBoxes().filter((el) => root.contains(el));
  let kind = seen.in ? 'in' : seen.new ? 'new' : other ? 'person' : null, what = kind === 'person' ? 'change' : null;
  if (!kind && codes.length) {
    const about = wordsIn(codes[0].closest('form') || root) + ' ' + text.slice(0, 1500);
    if (${GATE_PHONE}.test(about) && !/e-?mail/i.test(about)) { kind = 'person'; what = 'phone'; } else kind = 'code';
  }
  if (!kind) {
    // The email address alone. Not where more is asked than that: such a page is a step of the application, and the form filler does it.
    const first = boxes.find((el) => ['email', 'user'].includes(roleOf(el)) && !/newsletter|subscri|alert|search/.test(describe(el)));
    const part = first && partOf(first, [WAYS.in, WAYS.mail, MAIL_SENDS]);
    // Only a button whose words we know: "Apply" behind an email box could send an application.
    if (first && knownOf(part, first, [WAYS.in, WAYS.mail, MAIL_SENDS]).length) {
      const more = [...part.querySelectorAll('input, select, textarea')].filter((el) => fillable(el) && !el.disabled && !['email', 'user', 'again'].includes(roleOf(el)));
      if (!more.length && /\\b(?:sign|log)[- ]?(?:in|on|up)\\b|\\baccount\\b|\\bregist|\\bpassword\\b|welcome back|verif|to (?:start|begin|continue|apply)/i.test(text) && !/newsletter|job alerts?|talent community|notify me/i.test(wordsIn(part))) {
        seen.mail = formOf('mail', part, first, [WAYS.in, WAYS.mail, MAIL_SENDS]);
        kind = 'in-email';
      }
    }
  }
  const letter = ${GATE_SENT}.test(text);
  if (!kind && letter && !all.length) kind = 'confirm';
  // The ways that lead on. Never a button of another service, and none of the edge of the page.
  const ways = {}, free = buttons.filter((b) => !b.hasAttribute('data-gh-gate') && !OTHERS.test(said(b)) && !edge(b) && !b.disabled);
  for (const [way, words] of Object.entries(WAYS)) { const b = free.find((one) => words.test(said(one)) && !one.hasAttribute('data-gh-gate')); if (b) ways[way] = mark(b, 'way-' + way); }
  if (kind === 'confirm') { const b = free.find((one) => /^(?:continue|next|proceed|done|i(?:'ve| have) (?:verified|confirmed)(?: my email(?: address)?)?)$/.test(said(one))); if (b) ways.next = mark(b, 'way-next'); }
  if (!kind && root !== document.body) { const b = only(root); if (b) ways.on = mark(b, 'way-on'); }
  if (!kind && Object.keys(ways).length && !formHere()) kind = 'choose';
  if (!kind && !formHere() && buttons.some((b) => !edge(b) && OTHERS.test(said(b)) && /^(sign in|sign up|continue|register) (with|using|via)\\b/.test(said(b)))) { kind = 'person'; what = 'others'; }
  // What the site says of the last try, in the order in which it counts.
  const order = kind === 'code' ? [['code', ${GATE_CODE_BAD}], ['locked', ${GATE_LOCKED}]] : kind === 'new' ? [['locked', ${GATE_LOCKED}], ['exists', ${GATE_EXISTS}], ['weak', ${GATE_WEAK}], ['refused', ${GATE_REFUSED}]] : [['locked', ${GATE_LOCKED}], ['refused', ${GATE_REFUSED}], ['exists', ${GATE_EXISTS}]];
  const read = (words) => (order.find(([, one]) => one.test(words)) || [null])[0];
  const loud = [...document.querySelectorAll(${JSON.stringify(GATE_LOUD)})].filter(shown).map((el) => tidy(el.innerText)).filter((one) => one && one.length < 600).join('\\n').slice(0, 4000);
  let sum = 0;
  for (const one of location.href + '\\n' + text) sum = (sum * 31 + one.codePointAt(0)) | 0;
  return { host: location.hostname.toLowerCase(), url: location.origin + location.pathname, safe: location.protocol === 'https:' || /(^|\\.)localhost$/.test(location.hostname), kind, what, in: seen.in, new: seen.new, mail: seen.mail, ways,
    words: read(loud), plain: read(text), letter, made: ${GATE_MADE}.test(text), human: toDo || /i'?m not a robot|(?:verify|confirm|prove) (that )?you(?:'re| are) (?:(?:a )?human|not a robot)/i.test(text),
    boxes: formHere() || formFrame() !== null || Boolean(document.querySelector('button[aria-haspopup=listbox], [role=radio]')), busy: document.readyState !== 'complete' || [...root.querySelectorAll('[aria-busy=true], [role=progressbar]')].some(shown), same, print: sum + ':' + text.length };
})()`;
async function gateLook(cdp, sessionId) {
  // The page may go on to the next one in the middle of a look.
  for (let i = 0; ; i++) {
    try { return await browserEval(cdp, sessionId, BROWSER_GATE); } catch (error) { if (i === 4 || /^The browser /.test(error.message)) throw error; await browserWait(400); }
  }
}

// ---------- One thing at a time ----------
const gateFind = (mark) => `document.querySelector('[data-gh-gate="${mark}"]')`;
// Is this box still the one that was meant? The page is asked right before the words are typed: the same host, https (or this very computer), and for a password a
// password box. Then what stands in it is selected, so the words take its place.
const GATE_READY = (mark, host, secret) => `(() => {
  const el = ${gateFind(mark)};
  if (!el || el.disabled || el.readOnly || (el.type === 'password') !== ${secret} || location.hostname.toLowerCase() !== ${JSON.stringify(host)} || !(location.protocol === 'https:' || /(^|\\.)localhost$/.test(location.hostname))) return false;
  el.focus();
  if (el.value) el.select();
  return document.activeElement === el;
})()`;
// Types words into a box as a person does. They go to the keyboard of the page, never into a script. true: the box holds as many characters as were typed.
async function gatePut(cdp, sessionId, mark, words, { host, secret = false }) {
  const at = await browserEval(cdp, sessionId, GATE_AIM(mark));
  if (at?.free) await gateMouse(cdp, sessionId, at);
  if (!await browserEval(cdp, sessionId, GATE_READY(mark, host, secret))) return false;
  await cdp.send('Input.insertText', { text: words }, sessionId);
  return await browserEval(cdp, sessionId, `${gateFind(mark)}?.value.length`) === words.length;
}

// Where a tick is pressed: on its box, or on the left of its label, where the box is drawn. In the middle of a label there often stands a link to the terms.
const GATE_TICK_AT = (mark) => `(() => {${BROWSER_HELPERS}
  const el = ${gateFind(mark)};
  if (!el) return null;
  const own = el.getBoundingClientRect(), label = [...(el.labels || []), el.closest('label')].filter(Boolean).find(shown), target = shown(el) && own.width >= 8 && own.height >= 8 ? el : label || el;
  target.scrollIntoView({ block: 'center', inline: 'nearest' });
  const r = target.getBoundingClientRect(), x = target === el ? r.left + r.width / 2 : r.left + Math.min(10, r.width / 2), y = target === el ? r.top + r.height / 2 : r.top + Math.min(12, r.height / 2), hit = document.elementFromPoint(x, y);
  return { on: el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true', x, y, free: Boolean(hit) && !hit.closest('a[href]') && (target.contains(hit) || hit.contains(target)) };
})()`;
// Sets a tick, or takes it away. true: it stands as it should.
async function gateTick(cdp, sessionId, mark, want = true) {
  const at = await browserEval(cdp, sessionId, GATE_TICK_AT(mark));
  if (!at) return false;
  if (at.on === want) return true;
  if (at.free) await gateMouse(cdp, sessionId, at);
  await browserWait(150);
  if ((await browserEval(cdp, sessionId, GATE_TICK_AT(mark)))?.on === want) return true;
  await browserEval(cdp, sessionId, `${gateFind(mark)}?.click()`);
  await browserWait(150);
  return (await browserEval(cdp, sessionId, GATE_TICK_AT(mark)))?.on === want;
}
async function gateMouse(cdp, sessionId, { x, y }) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId);
}

// What the mouse would hit there: the button, something in it, or a cover of the page that says the same (Workday lays one over it). Anything else gets no click:
// then the page itself presses the button. Either way it is pressed once, for each press can be one more try at the site.
const GATE_AIM = (mark) => `(() => {${BROWSER_HELPERS}
  const el = ${gateFind(mark)};
  if (!el || !shown(el)) return null;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { off: true };
  if (el.target && el.target !== '_self') el.removeAttribute('target'); // in this page, not in a new one that nobody follows
  el.scrollIntoView({ block: 'center', inline: 'nearest' });
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y), cover = hit?.closest('button, a, [role=button], input');
  return { x, y, free: Boolean(hit) && (el.contains(hit) || Boolean(cover) && buttonText(cover) === buttonText(el)) };
})()`;
// Presses a button. false: it is not there, or stays switched off.
async function gatePress(cdp, sessionId, mark) {
  let at = null;
  for (let i = 0; i < 20; i++) { at = await browserEval(cdp, sessionId, GATE_AIM(mark)); if (!at?.off) break; await browserWait(150); } // until the page has seen what was typed
  if (!at || at.off) return false;
  if (at.free) await gateMouse(cdp, sessionId, at);
  else await browserEval(cdp, sessionId, `${gateFind(mark)}?.click()`).catch(() => { /* the page went on */ });
  await browserSettle(cdp, sessionId, 10000);
  return true;
}

// Opens the link of an email in a page of its own, behind the others, presses its one button "Confirm" if it has one, and closes it.
const GATE_CONFIRM = `(() => {${BROWSER_HELPERS}
  const all = [...document.querySelectorAll('button, input[type=submit], [role=button], a')].filter((b) => shown(b) && /^(confirm|verify|activate)( (my|your))?( (e-?mail|e-?mail address|account|registration))?$/i.test(buttonText(b).replace(/\\s+/g, ' ')));
  if (all.length !== 1) return false;
  all[0].setAttribute('data-gh-gate', 'way-confirm');
  return true;
})()`;
async function gateLink(cdp, link) {
  let address = null;
  try { address = new URL(link); } catch { return false; }
  if (address.username || address.password || gateNever(address.hostname) || !(address.protocol === 'https:' || (address.protocol === 'http:' && /(^|\.)localhost$/.test(address.hostname)))) return false;
  const { targetId } = await cdp.send('Target.createTarget', { url: address.href, background: true });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await browserSettle(cdp, sessionId);
    if (await browserEval(cdp, sessionId, GATE_CONFIRM).catch(() => false)) await gatePress(cdp, sessionId, 'way-confirm');
    return true;
  } finally { await cdp.send('Target.closeTarget', { targetId }).catch(() => { /* it closed by itself */ }); }
}

// Sites where a person signs in and nobody else: the job sites (job-boards.mjs) and the big accounts that other sites lean on. No password and no code is asked for them.
const GATE_NEVER = /(?:^|\.)(?:google|googleusercontent|gmail|microsoft|microsoftonline|live|outlook|office|apple|icloud|facebook|github|yahoo)\.(?:com|ie|net|org|io|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/;
const gateNever = (host) => GATE_NEVER.test(String(host || '').toLowerCase()) || connectionSiteOf(host) !== 'other';
