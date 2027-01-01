// The pilot (docs/APPLYJET-WINDOW.md, "A page that our filler does not know"): the AI of a computer of the team reads a list of what stands on the page and says the
// next steps. This file makes that list, holds the rules that each step has to pass, and has the hand that does one step with a real mouse and real keys. When the AI
// is asked, and how often, is decided in the ApplyJet window (applyjet/gradharbour/window/pilot.js). The website itself does not use this file.
// Strangers write the page and the AI reads it, so nothing that it says is trusted: pilotRefuses is asked right before every step, whatever the reason for it was. And
// no value of the customer goes out: the AI hears the names of the saved details ("phone"), never what stands in them (pilotOut).

// ---------- What may be pressed ----------
// Words made alike first: small letters, no accents, only letters and digits.
const PILOT_LETTERS = { ł: 'l', ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', đ: 'd', ð: 'd', ı: 'i', þ: 'th' }, PILOT_ODD = /[łøæœßđðıþ]/g;
const pilotPlain = (text) => formPlain(text).toLowerCase().replace(PILOT_ODD, (one) => PILOT_LETTERS[one]).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Each list holds the beginnings of words: English first, then German, French, Spanish, Portuguese, Italian, Dutch, Polish, the Nordic languages, Romanian and Irish.
// A word too many in the lists of what is not pressed only means that a person is asked.
const pilotWords = (...lists) => new RegExp('(?:^| )(?:' + lists.join('|') + ')');
// What sends, ends or takes back an application.
const PILOT_NEVER = pilotWords('submi|send|sent\\b|transmit|hand (?:it )?in\\b|lodge|finish|finali[sz]|complet|confirm|done\\b|pay\\b|paying|payment|buy\\b|purchas|check ?out\\b|withdr|cancel|delet|remov|discard|eras|clear\\b|reset|start (?:over|again)|abandon|quit\\b|exit\\b|leave\\b|declin|reject|(?:sign|log) ?(?:out|off)\\b|save (?:for later|as draft|draft)|undo\\b|revok|deactivat|take back|not interested|(?:select|tick|check|choose) all\\b|close\\b|(?:easy|quick|instant|one click|1 click) appl',
  'absend|abschick|einreich|ubermittel|abschlie|abgeben|fertig|beend|bestatig|zuruckzieh|abbrech|losch|entfern|verwerf|ablehn|abmeld|bezahl|kaufen|schnellbewerb', 'envoy|soumet|soumission|transmet|depos|termin|valid|retir|annul|supprim|effac|quitter|refus|se deconnect|deconnex|payer|achet',
  'enviar|envia\\b|envie\\b|mandar|presentar|elimin|borrar|quitar|rechaz|salir\\b|cerrar|pagar|comprar|anular', 'submet|conclu|excluir|apagar|recus|sair\\b|desist', 'invia\\b|inviar|invio\\b|trasmett|presenta\\b|concludi|conferma|ritir|rimuov|rifiut|esci\\b|paga\\b',
  'verzend|verstu|indien|instur|voltooi|afrond|bevestig|intrek|annuleer|verwijder|wissen|afwijz|uitlog|afmeld|betaal|betal', 'wysl|przesl|zloz|zakoncz|potwierdz|wycofa|anuluj|usun|odrzuc|wylog|zaplac',
  'skicka|sand\\b|slutfor|fullfor|fuldfor|avslut|afslut|bekraf|bekraef|bekref|dra tillbaka|traek|trekk|avbryt|ta bort|rader|slet\\b|slett|fjern|logga ut|log ud|logg ut|indsend|innsend|laheta|valmis|vahvista|peru\\b|peruuta|poista|kirjaudu ulos|maksa', 'trimite|retrage|anulea|sterge|deconect|platest', 'seol|cuir isteach|criochn|deimhn|tarraing siar|cealaigh|scrios');
// "Apply" begins an application or sends it: only as long as nothing is filled in and nothing stands there to fill in.
const PILOT_APPLY = pilotWords('apply\\b|applying|i ?m interested', 'bewerb|bewirb', 'postul|candidater', 'inscrib|apunta|solicitar|aplicar?\\b', 'candidatar|candidate se', 'candidati\\b|candidar', 'sollicit', 'aplikuj', 'ansok|ansog|so[gk] (?:(?:pa |dette )?(?:job|still)|n[au]\\b)|hae\\b|hakemu', 'cuir iarratas');
const PILOT_START = /^(?:start|begin|get started|let s (?:start|begin|go)|los geht|jetzt starten|commencer|demarrer|comenzar|empezar|iniciar|comecar|inizia|beginnen|rozpocznij|borja|aloita|incepe|tosaigh)/;
// What somebody agrees to, and what a button says besides.
const PILOT_AGREE = pilotWords('accept|agree|consent|terms\\b|privacy|gdpr|data protection|talent ?(?:pool|community|network|bank)|newsletter|subscrib|opt in|keep (?:me|my)\\b|stay in touch', 'akzept|zustimm|stimme\\b|einwillig|einverstanden|datenschutz|talentpool', 'j accept|d accord|confidentialit', 'acept|consient|privacidad|terminos y', 'aceit|privacidade', 'accett|acconsent|informativa',
  'akkoord|toestem|voorwaarden', 'zgoda|zgadzam|zgode|akcept|prywatnosc|regulamin', 'godkann|samtyck|villkor|integritet|samtykk|vilkar|betingelser|godta|godkend|hyvaks|suostu', 'sunt de acord|consimt|termeni', 'aontaim|glacaim');
const PILOT_ALLOWS = pilotWords('allow\\b|authori[sz]|acknowledg|i (?:have )?(?:read|understand)|got it|cookie|polic(?:y|ies)|(?:job )?alerts?\\b|notify me|bedingungen|conditions|condiciones|condizioni');
const PILOT_SIGNS = pilotWords('signature|initials|sign\\b|signed\\b|unterschrift|firma (?:electronica|digital)|(?:su|tu|la) firma\\b|assinatura|handtekening|podpis|underskrift|allekirjoit|semnatur|siniu');
// Log-ins and codes belong to enter.js, where an owner allowed them. Another service is a person's always.
const PILOT_ENTER = pilotWords('sign (?:in|up|on)\\b|log ?(?:in|on)\\b|signin|signup|regist|accounts?\\b|create (?:a |your |my )?(?:\\w+ )?(?:profile|login)|password|passcode|verif|captcha|robot|human|otp\\b|(?:send|get|enter|resend) (?:a |the |my )?code|forgot',
  'anmeld|einlogg|konto|passwort|kennwort', 'connexion|se connecter|inscri(?:re|ption)|compte|mot de passe', 'cuenta|contrasena|iniciar sesion', 'entrar\\b|cadastr|conta\\b|senha', 'acced', 'inlogg|aanmeld|wachtwoord', 'zalog|zarejestr|haslo', 'logga in|losenord|log ind|logg inn|opret|adgangskode|passord|kirjaudu|rekister|salasana', 'conectar|inregistr|parola', 'logail|claraigh|pasfhocal');
const PILOT_OTHERS = /\b(?:google|linked ?in|microsoft|outlook|apple|facebook|github|twitter|xing|yahoo|indeed|glassdoor|monster|stepstone|dropbox|one ?drive|icloud|okta|sso|single sign|wechat|whatsapp|qr)\b/;
const PILOT_TAKES = pilotWords('download|export\\b|print\\b|share\\b', 'herunterlad|drucken|teilen', 'imprimer|partager|telecharger l[ae]?s?\\b', 'descarg|imprimir|compart', 'baixar|partilh', 'scarica|stampa|condivid', 'afdrukken', 'pobierz|drukuj|udostepn', 'ladda ner|last ned|hent\\b|skriv ut|udskriv', 'descarc');
const PILOT_BACK = pilotWords('back\\b|previous|prev\\b|return\\b', 'zuruck|vorherig', 'retour|precedent', 'atras|anterior|volver', 'voltar', 'indietro', 'terug|vorige', 'wstecz|poprzedn', 'tillbaka|foregaende|tilbage|tilbake|forrige|takaisin|edellinen', 'inapoi', 'siar\\b');
// What belongs to the site and not to the form. "Home" alone: "Home address" is a part of a form.
const PILOT_AWAY = pilotWords('home$|(?:all|our|view|see|browse|search|more|other|similar|next) (?:\\w+ )?(?:(?:job|role|position|opening)s?\\b|vacanc)|jobs$|search\\b|help$|faq|contact us|chat\\b|menu$|about us|language|settings$|dashboard', '(?:english|deutsch|francais|espanol|portugues|italiano|nederlands|polski|svenska|dansk|norsk|suomi|romana|gaeilge)$');
const PILOT_YES_NO = /^(?:yes|no|ja|nein|oui|non|si|sim|nao|nee|tak|nie|nej|nei|kylla|ei|da|nu)$/;
// What leads on, and what only shows more of the form. Any other word is pressed only where the page itself says that more parts follow.
const PILOT_ON = new RegExp('^(?:save (?:and )?|ok |yes )?(?:(?:go |on |continue |move |proceed )?to (?:the )?(?:next|following|part|step|page|section)|next(?! (?:job|vacanc|role|position|article|slide|image|photo|month|year))|continue|proceed|onwards?|forward|carry on|go on|move on|keep going|review|preview|weiter|fortfahren|fortsetzen|nachst|speichern und weiter|suivant|continuer|poursuivre|etape suivante|siguiente|continuar|seguinte|proxim|avancar|avanti|prosegui|continua|successiv|volgende|verder|doorgaan|dalej|nastepn|kontynuuj|nasta|fortsatt|vidare|naeste|fortsaet|fortsett|videre|neste|seuraava|jatka|urmator|ar aghaidh|lean ar)[a-z]*(?: |$)');
const PILOT_OPENS = new RegExp('^(?:add|attach|upload|browse|choose|select|pick|open|show|see|view|expand|enter|type|write|fill|edit|manual|more\\b|hinzufug|hochlad|anhang|auswahl|wahl|offn|anzeig|mehr\\b|ajout|joindre|telecharg|televers|choisi|ouvr|affich|voir\\b|anadir|agreg|adjunt|subir|elegir|seleccion|abrir|mostrar|adicion|anex|carreg|escolh|aggiung|alleg|carica|scegli|apri|mostra|toevoeg|bijvoeg|kies|toon|dodaj|zalacz|wybierz|otworz|lagg till|bifoga|ladda upp|valj|visa (?:mer|fler|alla)|tilfoj|vedhaeft|vaelg|vis (?:mer|fler|flere|alle)|legg til|last opp|velg|lisaa|liita|valitse|nayta|adaug|atase|incarc|alege|roghnaigh|oscail)|(?:^| )(?:hinzufugen|hochladen|anhangen|auswahlen|toevoegen|uploaden|bijvoegen)$');
const PILOT_PAPERS = /\.(?:pdf|docx?|rtf|odt|xlsx?|pptx?|zip|exe|msi|dmg|csv|ics|jpe?g|png)$/i;
// Why an address is not followed, or ''. Another host only where the filler itself accepts it: the known hosts of forms, never a job board.
function pilotLeads(address, host) {
  let to = null;
  try { to = new URL(address); } catch { return 'its address can not be read'; }
  if (!['https:', 'http:'].includes(to.protocol)) return 'it opens another program';
  const name = to.hostname.toLowerCase();
  return name !== host && (!BROWSER_FORM_FRAMES.test(name) || applydeskIsBoard(null, to.href)) ? 'it leads to another site' : PILOT_PAPERS.test(to.pathname) ? 'it is a download' : '';
}

// ---------- What may be filled in ----------
// The names of the saved details as the AI hears them, never what stands in them. A yes or a no has no name here: for those it says "ask", and our own rules answer.
const PILOT_KEYS = { 'first-name': 'first name', 'last-name': 'last name', 'full-name': 'whole name', email: 'email address', phone: 'phone number', linkedin: 'address of the LinkedIn profile', portfolio: 'own website', city: 'town they live in', county: 'county', country: 'country they live in',
  address: 'street address', postcode: 'postal code', 'current-employer': 'employer now', 'current-title': 'job title now', 'notice-period': 'how much notice they have to give', 'start-date': 'first day they can start', 'expected-pay': 'pay that they want', 'minimum-pay': 'lowest pay',
  'education-level': 'highest level of education', school: 'school or university', 'study-subject': 'what they studied', 'study-year': 'year of the degree', 'work-mode': 'office, hybrid or remote', heard: 'how they heard of the job' };
const PILOT_RULES = ['notice-period', 'start-date', 'expected-pay', 'minimum-pay', 'education-level', 'school', 'study-subject', 'study-year', 'country', 'city', 'work-mode', 'heard'];
const PILOT_NAMES = ['first-name', 'last-name', 'full-name'];
// A box that says in plain words what it wants gets nothing else.
const PILOT_WANTS = [[/\be ?mail\b/, ['email']], [/phone|\bmobile\b|\btel\b/, ['phone']], [/linked ?in/, ['linkedin']], [/\bwebsite\b|portfolio/, ['portfolio', 'linkedin']], [/\bname\b/, [...PILOT_NAMES, 'current-employer', 'school']], [/\bemployer\b|\bcompany\b/, ['current-employer']],
  [/job title|current (?:role|position)/, ['current-title']], [/salary|\bpay\b|compensation/, ['expected-pay', 'minimum-pay']], [/\bdate\b/, ['start-date']]];
const PILOT_ELSE = /\b(?:referees?|references?|referrer|manager|supervisor|recruiter|emergency|next of kin|parents?|guardian|spouse|partner|friend|colleague|relative)\b/; // boxes about somebody else
const PILOT_NO_PERSON = /\b(?:user ?name|company|employer|school|university|college|nick ?name|file ?name)\b/;
const PILOT_LETTER = /\bletter\b|anschreiben|motivationsschreiben|^motivation$|lettre|cart?a de (?:presenta|motiva|apresenta)|lettera|motivatiebrief|sollicitatiebrief|list motyw|personligt brev|ansogning|soknadsbrev|saatekirje|hakemuskirje|scrisoare/;
const PILOT_NO_CV = /photo|picture|portrait|portfolio|certificat|transcript|diploma|passport|\bvisa\b|permit|identity|\bid\b|licen[cs]e|reference|payslip|\bother\b|additional|anything else|supporting/;
const pilotPrivate = (label) => FORM_PRIVATE.test(label) || formSecret(label); // numbers of somebody's papers and their bank, passwords, codes
const PILOT_BOXES = ['text', 'long text', 'date', 'list', 'radio', 'choice', 'tick'];

// What one customer can fill in, and what must not go out. fields, bank, own, kept: as for the filler. typed: what stands in the form already, [{ key, label, value }].
// files: { cv, letter }, each by its name. past: what the confirmed facts say of earlier jobs and schools, { firms, rest } (pilot.py), for a page that shows what it read out of the CV.
function pilotKnown({ fields = [], bank = {}, own = new Map(), kept = new Map(), typed = [], files = {}, letter = '', company = '', past = {} } = {}) {
  const keys = new Map(), asked = new Map([...kept, ...own]);
  for (const { key, value } of fields) if (value) keys.set(key, { about: PILOT_KEYS[key] || key, value: String(value) });
  for (const key of PILOT_RULES) if (formSays(pilotWant(key, '', bank))) keys.set(key, { about: PILOT_KEYS[key], rule: true });
  if (files.cv) keys.set('cv', { about: 'the CV, a file', file: files.cv });
  if (files.letter || letter) keys.set('letter', { about: 'the cover letter, ' + (files.letter && letter ? 'as a file or as text' : files.letter ? 'a file' : 'as text'), file: files.letter || null, text: letter });
  let n = 0;
  for (const [key, answer] of asked) {
    const words = key.replace(/^w:/, '').trim();
    if (typeof answer !== 'string' || !answer.trim() || FORM_CONSENT.test(words) || pilotPrivate(words)) continue; // what somebody agrees to counts for the box where they said it
    if (key.startsWith('w:')) keys.set('a' + ++n, { about: 'the answer to: ' + words, answer, words, key }); else if (!keys.has(key)) keys.set(key, { about: PILOT_KEYS[key] || key.replace(':', ', '), answer });
  }
  // always: these are this person's alone and go everywhere. The others ("1 month", a town) stay in a list of choices: everybody sees the same list, and a gap in it would say which one is theirs.
  const hide = new Map(), add = (key, value, always = false, after = '') => {
    const pattern = pilotPattern(value, after), before = hide.get(pattern);
    if (before) before.always ||= always; else if (pattern) hide.set(pattern, { key, always, size: String(value).length + String(after).length });
  };
  const lines = (text) => String(text || '').split(/\n+|(?<=[.!?])\s+/).filter((line) => line.trim().length > 11).map((line) => line.slice(0, 300));
  const standing = [...fields, ...[...asked].map(([key, value]) => ({ key, label: key.startsWith('w:') ? key.slice(2) : '', value })), ...typed], alone = [...PILOT_NAMES, 'email', 'phone', 'linkedin', 'portfolio', 'current-employer', 'address', 'postcode', 'cv'];
  for (const { key, label = '', value } of standing) {
    const text = String(value ?? '').trim(), name = key && !key.startsWith('w:') ? key.split(':')[0] : 'answer', always = alone.includes(name);
    if (text.length > 300) for (const line of lines(text)) add(name, line, true); else for (const line of text.split('\n')) if (always || line.trim().length > 3) add(name, line, always);
    if (label && text.length <= 300) add(name, text, false, label); // a short one ("2", "Yes") hides only where it stands behind its own question
    if (PILOT_NAMES.includes(name)) for (const word of text.split(/\s+/)) add(name, word, true);
    const handle = name === 'email' ? text.split('@')[0] : name === 'linkedin' ? text.split(/[/?#]/).filter(Boolean).at(-1) : ''; // the part of an address that is theirs
    if (handle?.length > 3) add(name, handle, true);
  }
  for (const line of lines(letter)) add('letter', line, true);
  for (const one of past.firms || []) add('earlier-employer', one, true);
  for (const one of past.rest || []) for (const line of [one, ...lines(one)]) add('earlier-job', line);
  for (const [name, file] of Object.entries(files)) add(name, file, true);
  for (const one of [bank, ...Object.values(bank.lands || {})]) for (const [key, value] of [['expected-pay', one.pay], ['minimum-pay', one.minimumPay], ['visa-type', one.visa], ['visa-type', one.permit], ['visa-until', one.visaUntil]]) add(key, value);
  for (const [key, value] of [['notice-period', bank.notice], ['education-level', bank.education], ['school', bank.school], ['study-subject', bank.subject], ['study-year', bank.year], ['country', formLives(bank)],
    ...[bank.city, bank.places].flatMap((text) => [text, ...String(text || '').split(/[,;/]/)]).map((text) => [formCodeOf(text.trim()) ? 'country' : 'city', text]), ...String(bank.modes || '').split(',').map((text) => ['work-mode', text])])
    for (const word of [value, ...(FORM_SAME.get(value) || [])]) if (word !== 'None') add(key, word);
  for (const date of [bank.start, bank.visaUntil]) if (/^\d{4}-\d\d-\d\d$/.test(date || '')) for (const hint of ['', 'dd/mm/yyyy', 'mm/dd/yyyy', 'yyyy-mm-dd']) add('start-date', formDay(date, 'text', hint));
  return { keys, bank, company, given: { own, kept, company }, hide: [...hide].map(([pattern, one]) => ({ ...one, pattern: new RegExp(pattern, 'g') })).sort((a, b) => b.size - a.size) };
}
// What the saved details say to one of our own questions, in the words of the box that asks it: pay counts in its money, a country for its job.
function pilotWant(key, label, bank, q = {}) {
  const want = FORM_RULES.find(([name]) => name === key)?.[2](bank, label, q) || null;
  if (want?.place) want.home = bank.lives ? [formNameOf(bank.lives)] : formHome(bank);
  return want;
}

// ---------- Nothing of a customer goes out ----------
// A value however a page writes it: "42.000" or "42k", "eva-example", a phone number with other gaps or only its end. Looked for in words made alike, where everything but letters and digits is
// a gap. after: only behind these words.
function pilotPattern(value, after = '') {
  const split = (text) => pilotPlain(text).split(' ').filter(Boolean), said = String(value ?? '').replace(/^\s*https?:\/\/(?:www\.)?/i, ''), words = split(said), before = split(after), whole = words.join(''), digits = said.replace(/\D/g, '');
  if (!whole || (after ? !before.length : whole.length < 2)) return '';
  const body = digits.length > 8 && /^[\s\d+().\/-]+$/.test(said) ? '(?:\\d {0,3}){0,9}' + digits.slice(-7).split('').join(' {0,3}') + '|' + digits.slice(-4)
    : words.length === 1 && /^\d{4,}$/.test(whole) ? whole.replace(/\B(?=(?:\d{3})+$)/g, ' ?') + (/000$/.test(whole) ? '|' + whole.slice(0, -3) + ' ?k' : '') : words.join(' {0,3}');
  return (after ? '(?<=(?<!\\S)' + before.join(' {0,3}') + '\\s{1,6})' : '(?<!\\S)') + '(?:' + body + ')(?!\\S)';
}
// The texts of a page with every value taken out, its name in its place. choices: these are the answers of a list.
function pilotOut(texts, known, choices = false) {
  let said = texts.map((text) => String(text ?? '').replace(/[\n\uE000-\uF8FF]/g, ' ')).join('\n').normalize('NFC'), plain = '', at = [];
  const names = [], signs = new Map([['\n', '\n']]), alike = () => {
    plain = ''; at = [];
    for (let i = 0; i < said.length; i++) {
      if (!signs.has(said[i])) signs.set(said[i], pilotPlain(said[i]) || ' ');
      for (const one of signs.get(said[i])) { plain += one; at.push(i); }
    }
  };
  alike();
  for (const { key, pattern, always } of known.hide) {
    if (choices && !always) continue;
    let out = '', end = 0;
    for (const found of plain.matchAll(pattern)) {
      if (!found[0]) continue;
      if (!names.includes(key)) names.push(key);
      out += said.slice(end, at[found.index]) + String.fromCharCode(0xE000 + names.indexOf(key)); // one sign for now: what stands there is not looked through again
      end = at[found.index + found[0].length - 1] + 1;
    }
    if (out) { said = out + said.slice(end); alike(); }
  }
  // What we do not know and a person may have typed: an email address, a number of their papers.
  said = said.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[an email address]').replace(/\+?\d(?:[ \t().\/-]{0,2}\d){6,}/g, '[a number]');
  return said.replace(/[\uE000-\uF8FF]/g, (one) => '[' + names[one.charCodeAt(0) - 0xE000] + ']').split('\n');
}

// ---------- The page as the AI reads it ----------
// Runs inside the page. Gives { host, title, rows, things, standing, more, last, human, frame, place, print, load }.
// rows: the page from its top to its end, [kind, text] with kind 'head', 'text' or 'error', or ['thing', its number]. things: what can be used, each marked with data-gh-gate="p-<number>", so that
// the hand finds it. A number stays with its thing, look after look, and is never given twice. standing: what the boxes hold, to take it out of the texts: it goes nowhere. more, last: the page
// says that more parts follow, or that this is the last one. human: a human check that nobody has done. place changes with the page or its part, print with anything on it, load with every
// loading of it: the numbers begin anew then.
const PILOT_PAGE = `(() => {${BROWSER_HELPERS}${BROWSER_HUMAN}
  const asked = new Map(${BROWSER_QUESTIONS_IN('document')}.questions.map((one) => [one.id, one]));
  const MOST = 120, TEXT = 3000, tidy = (text, most = 200) => String(text || '').replace(/\\s+/g, ' ').trim().slice(0, most), plain = (text) => tidy(text, 400).toLowerCase().replace(/^[\\s*✱]+|[\\s*✱:]+$/g, '');
  const flat = (text) => String(text || '').normalize('NFD').replace(/\\p{M}/gu, '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/[^\\p{L}\\p{N}]+/gu, ' ').trim();
  const EDGE = ${JSON.stringify(GATE_SHUT_IN)}, LOUD = ${JSON.stringify(GATE_LOUD)}, LEADS = [${PILOT_ON}, ${PILOT_BACK}, ${PILOT_NEVER}];
  const BUTTONS = 'button, input[type=submit], input[type=button], input[type=image], input[type=reset], [role=button], [role=link], [role=tab], [role=menuitem], a[href], summary';
  // What a person sees: drawn, on the page and not beside it, not as small as a dot, and nothing around it hides it.
  const clear = new Map();
  const free = (el) => {
    if (!el || el === document.documentElement) return true;
    if (!clear.has(el)) { const look = getComputedStyle(el), at = el.getBoundingClientRect(); clear.set(el, Number(look.opacity) >= 0.05 && !(look.overflow !== 'visible' && look.display !== 'inline' && (at.width < 2 || at.height < 2)) && free(el.parentElement)); }
    return clear.get(el);
  };
  const seen = (el) => { if (!shown(el) || !free(el)) return false; const at = el.getBoundingClientRect(); return at.right + scrollX > 0 && at.bottom + scrollY > 0 && at.width > 1 && at.height > 1 && parseFloat(getComputedStyle(el).fontSize) > 4; };
  // A dialog that lies over the page is the place. Not one about cookies, and not a chat in the corner.
  const over = [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]')].filter((one) => seen(one) && one.querySelector(CONTROLS + ', ' + BUTTONS)
    && !/cookie|consent|gdpr|onetrust|cookiebot|didomi|usercentrics|truste/i.test([one.id, one.getAttribute('class'), one.getAttribute('aria-label')].join(' ')) && (one.getAttribute('aria-modal') === 'true' || one.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)))).pop();
  const root = over || document.body, form = place();
  // The edge of the page is no part of the form, unless it holds it. The buttons of a form often stand in a foot of their own. press: it is a button.
  const edge = (el, press = false) => {
    const part = el.closest(EDGE);
    return Boolean(part) && root.contains(part) && !(form !== document && part.contains(form)) && !(part.matches('header, footer') && part.parentElement.closest('main, article, section, form')) && !(press && part.matches('footer, [role=contentinfo]'));
  };
  const things = [], at = new Map(), old = new Map(), used = new Set(), standing = [], TALLY = Symbol.for('gh-number');
  for (const el of document.querySelectorAll('[data-gh-gate^="p-"]')) { old.set(el, Number(el.getAttribute('data-gh-gate').split('-')[1])); el.removeAttribute('data-gh-gate'); }
  const add = (el, { marks, ...more }) => {
    const n = (marks || [el]).map((one) => old.get(one)).find((one) => one && !used.has(one)) || (window[TALLY] = (window[TALLY] || 0) + 1);
    if (marks) marks.forEach((one, i) => one.setAttribute('data-gh-gate', 'p-' + n + '-' + i)); else el.setAttribute('data-gh-gate', 'p-' + n);
    const thing = { n, needed: false, filled: false, off: el.disabled === true || el.getAttribute('aria-disabled') === 'true', options: [], words: '', ...more };
    used.add(n); things.push(thing); at.set(el, thing);
  };
  const wordsOf = (el) => [...new Set([buttonText(el), el.getAttribute('aria-label'), el.getAttribute('title'), el.matches('input') ? el.value : '', ...[...el.querySelectorAll('img[alt]')].map((one) => one.alt)].map((one) => tidy(one, 160)).filter(Boolean))];
  const on = (el) => ['aria-checked', 'aria-pressed', 'aria-selected', 'data-gh-picked'].some((name) => el.getAttribute(name) === 'true') || /(^|[\\s_-])(active|selected|checked|chosen)([\\s_-]|$)/i.test(el.getAttribute('class') || '');
  // "Pick one": a list that the page draws itself and that says nothing of what it is. Once something was chosen there it stays one (data-gh-list).
  const choose = (words) => (flat(words) ? /^(?:please |bitte )?(?:select|choose|pick|(?:aus)?wahlen|choisi|selec|selez|elegi|scegli|kies|wybierz|valj|vaelg|velg|valitse|alege)(?!.*\\b(?:files?|documents?|photo|image|cv|resume|datei|fichier|archivo|bestand|plik|fil)\\b)|^(?:none|nothing) (?:selected|chosen)$/.test(flat(words)) : /^[-–—.…▾▼⌄˅↓\\s]+$/.test(words || ''));
  // A part without any role: the hand over it says that it can be pressed, or something on it that only such a part has.
  const points = (el) => getComputedStyle(el).cursor === 'pointer', busy = CONTROLS + ', ' + BUTTONS + ', label';
  const many = (el) => el.children.length > 1 && ![...el.childNodes].some((one) => one.nodeType === 3 && one.data.trim()) && [...el.children].filter((one) => tidy(one.innerText) && shown(one)).length > 1 && [...el.children].every((one) => blockOf(one) === one || points(one));
  const bare = (el) => {
    if (el.closest(busy + ', select, option') || !(el.hasAttribute('onclick') || (el.hasAttribute('tabindex') && el.tabIndex >= 0) || el.matches('[role=option]') || points(el)) || el.querySelector(busy)) return false;
    if (points(el) && el.parentElement && points(el.parentElement) && !many(el.parentElement)) return false; // the hand of the part around it
    const words = tidy(el.innerText, 130);
    return words.length > 0 && words.length <= 120 && !many(el);
  };
  const shape = (one) => one.tagName + ' ' + String(one.getAttribute('class') || '').split(/\\s+/).filter((word) => !/active|selected|checked|chosen|current/i.test(word)).sort().join(' ');
  const kin = (el) => [...(el.parentElement?.children || [])].filter((one) => shape(one) === shape(el) && seen(one));
  const PART = { day: /^(?:day|dd?|tag|jour|d[ií]a|giorno|dag|dzie[nń])$/i, month: /^(?:month|mm?|monat|mois|mes|m[eê]s|mese|maand|m[aå]nad|m[aå]ned|miesi[aą]c)$/i, year: /^(?:year|yyyy|yy?|jahr|ann[eé]e|a[nñ]o|anno|jaar|[aå]r|rok)$/i };
  const partOf = (el) => { const q = asked.get(el.getAttribute('data-gh-q')); return q && ['text', 'number', 'select'].includes(q.kind) ? Object.keys(PART).find((name) => [q.label, el.getAttribute('aria-label'), q.hint, el.name].some((words) => PART[name].test(plain(words)))) || null : null; };
  const done = new Set(), KIND = { select: 'list', combobox: 'list', radio: 'radio', buttons: 'choice', checkboxes: 'choice', checkbox: 'tick', file: 'file', date: 'date' };
  for (const el of root.querySelectorAll('*')) {
    if (things.length >= MOST) break;
    if (done.has(el) || el.closest('svg, script, style')) continue;
    const id = el.getAttribute('data-gh-q'), q = id && asked.get(id);
    if (q) {
      if (done.has(id)) continue;
      const own = [...document.querySelectorAll('[data-gh-q="' + id + '"]')];
      if (edge(el) || !(q.kind === 'file' ? [el, el.parentElement, el.parentElement?.parentElement] : own.flatMap((one) => [one, one.closest('label'), ['radio', 'checkbox'].includes(one.type) ? one.parentElement : null])).some((one) => one && seen(one))) continue;
      done.add(id);
      // Three boxes for one day.
      if (partOf(el)) {
        let set = [];
        for (let part = el.parentElement, i = 0; part && i < 4 && set.length < 3; i++, part = part.parentElement) set = [...part.querySelectorAll('[data-gh-q]')];
        const found = Object.fromEntries(set.map((one) => [partOf(one), one])), all = [found.day, found.month, found.year];
        if (set.length === 3 && all.every(Boolean)) {
          const head = headOf(set), qs = all.map((one) => asked.get(one.getAttribute('data-gh-q'))), label = tidy(head?.words, 300) || 'Date';
          for (const one of qs) done.add(one.id);
          add(el, { kind: 'date', label, needed: Boolean(head?.needed) || qs.some((one) => one.required), filled: qs.every((one) => one.answered), q: { ...qs[0], kind: 'date', label, options: [] }, marks: all,
            parts: ['day', 'month', 'year'].map((name, i) => ({ name, id: qs[i].id, kind: qs[i].kind, options: qs[i].options, short: all[i].maxLength === 2 })) });
          continue;
        }
      }
      add(el, { kind: q.kind === 'text' && q.long ? 'long text' : KIND[q.kind] || 'text', label: tidy(q.label, 300), needed: q.required === true, filled: q.answered === true || (q.kind === 'file' && onPage(el.dataset.ghPut)), options: q.options.slice(0, 400).map((one) => tidy(one)), q,
        ...(q.kind === 'odd' ? { person: true } : q.kind === 'file' ? { takes: el.accept } : {}) });
      continue;
    }
    // A box that takes no letters, and that the filler leaves out: often a day that is chosen in a calendar.
    if (el.matches('input:not([type=hidden]), textarea') && el.readOnly && !el.disabled && !combo(el) && seen(el) && !edge(el) && !secret(el) && !trap(el)) { add(el, { kind: 'text', label: tidy(describe(el)), needed: required(el), filled: held(el) !== '', person: true }); continue; }
    const button = el.matches(BUTTONS);
    if ((!button && !bare(el)) || el.closest('[data-gh-q], option') || !seen(el)) continue;
    const words = wordsOf(el), link = el.matches('a[href]') ? el : null, listed = el.hasAttribute('data-gh-list'), head = listed || (!link && choose(words[0])) ? headOf([el]) : null;
    if (edge(el, !link)) continue;
    if (listed || head) {
      el.setAttribute('data-gh-list', '');
      const label = tidy(head?.words, 300), filled = !choose(words[0]);
      if (filled) standing.push([label, tidy(words[0])]);
      add(el, { kind: 'list', label, needed: Boolean(head?.needed), filled, q: { id: null, kind: 'combobox', label, required: Boolean(head?.needed), options: [] } });
      continue;
    }
    // Several of a kind under one question are its answers.
    const same = link ? [] : kin(el), texts = same.map((one) => tidy(one.innerText));
    const answers = same.length > 1 && same.every((one) => (button ? one.matches(BUTTONS) : bare(one))) && texts.every((text) => text && !LEADS.some((list) => list.test(flat(text)))) ? headOf(same) : null;
    if (answers) {
      for (const one of same) { done.add(one); if (on(one)) standing.push([answers.words, tidy(one.innerText)]); }
      const label = tidy(answers.words, 300);
      add(el, { kind: 'choice', label, needed: answers.needed, filled: same.some(on), options: texts, marks: same, bare: true, q: { id: null, kind: 'buttons', label, required: answers.needed, options: texts } });
      continue;
    }
    add(el, { kind: el.matches('[role=tab]') ? 'tab' : link || el.matches('[role=link]') ? 'link' : 'button', label: words[0] || '', words: words.join(' '), alike: same.length, opens: el.matches('summary, [role=tab], [aria-expanded], [aria-haspopup]'),
      ...(link ? { href: link.href, leaves: link.href.split('#')[0] !== location.href.split('#')[0], download: link.hasAttribute('download') } : {}) });
  }
  for (const el of document.querySelectorAll('[data-gh-q]')) {
    const q = asked.get(el.getAttribute('data-gh-q')), name = el.getAttribute('data-gh-o');
    const value = !q || q.kind === 'checkbox' ? '' : q.kind === 'select' ? q.answered && el.selectedOptions[0]?.text : q.kind === 'combobox' ? picked(el) : q.kind === 'file' ? el.files?.[0]?.name : ['radio', 'checkboxes'].includes(q.kind) ? el.checked && name : q.kind === 'buttons' ? on(el) && name : held(el);
    if (value) standing.push([tidy(q.label, 300), String(value).slice(0, 6000)]);
  }
  // The errors beside the boxes, and the rest of the text in between, as a person reads it.
  const rows = [], heads = [], told = new Set(things.flatMap((one) => [one.label, ...one.options]).map(plain));
  const loud = [...root.querySelectorAll(LOUD)].filter((one) => seen(one) && !one.querySelector(CONTROLS + ', ' + BUTTONS) && tidy(one.innerText).length > 1);
  for (const [el, thing] of at) {
    const mine = new RegExp('^p-' + thing.n + '(?:-|$)');
    for (let part = thing.q && el.parentElement, i = 0; part && i < 5 && part !== root; part = part.parentElement, i++) {
      if ([...part.querySelectorAll('[data-gh-gate^="p-"]')].some((one) => !mine.test(one.getAttribute('data-gh-gate')))) break;
      const error = loud.find((one) => part.contains(one));
      if (error) { thing.error = tidy(error.innerText); told.add(plain(error.innerText)); break; }
    }
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let block = null, kind = 'text', words = '', letters = 0;
  const flush = () => {
    const text = tidy(words, 600);
    words = '';
    if (!text || told.has(plain(text))) return;
    if (kind === 'head') heads.push(text);
    if (kind !== 'text') rows.push([kind, text.slice(0, 200)]); else if (letters < TEXT) { rows.push([kind, text.slice(0, TEXT - letters)]); letters += text.length; }
  };
  for (let node; (node = walk.nextNode());) {
    if (node.nodeType === 1) { if (at.has(node)) { flush(); block = null; rows.push(['thing', at.get(node).n]); } continue; }
    const host = node.parentElement;
    if (!node.data.trim() || host.closest('script, style, noscript, template, svg, select, textarea, [data-gh-list], [data-gh-gate^="p-"], [role=listbox], [class*="single-value" i], [class*="singlevalue" i], [class*="multi-value" i], [class*="multivalue" i]') || !seen(host) || edge(host)) continue;
    const part = blockOf(host), sort = host.closest('h1, h2, h3, h4, h5, h6, legend, [role=heading]') ? 'head' : loud.some((one) => one.contains(host)) ? 'error' : 'text';
    if (part !== block || sort !== kind) { flush(); block = part; kind = sort; }
    words += node.data;
  }
  flush();
  // "Part 1 of 3", alone on the page or named as the one of now, or a list of steps with one behind this one.
  const text = tidy(root.innerText, 20000), COUNT = /\\b(current )?(?:step|part|page|section|stage|schritt|teil|seite|[eé]tape|partie|paso|parte|p[aá]gina|passo|fase|stap|krok|etapa|steg|trin|vaihe)\\s*(\\d+)\\s*(?:of|\\/|von|sur|de|di|van|z|av|af)\\s*(\\d+)/gi;
  const counts = [...text.matchAll(COUNT)], count = counts.find((one) => one[1]) || (new Set(counts.map((one) => one[2])).size === 1 ? counts[0] : null), step = [...root.querySelectorAll('[aria-current=step]')].filter(seen);
  const next = step.length === 1 && !counts.length ? Boolean(step[0].closest('li')?.nextElementSibling) : null, more = count ? Number(count[2]) < Number(count[3]) : next === true, last = count ? !more : next === false;
  const sum = (said) => { let all = 7; for (let i = 0; i < said.length; i++) all = (all * 31 + said.charCodeAt(i)) | 0; return String(all); };
  const spot = location.origin + location.pathname + '|' + heads.join('|') + '|' + (count ? count[0] : '');
  return { host: location.hostname.toLowerCase(), title: tidy(document.title), rows, things, standing, more, last, human: toDo, frame: formFrame(), load: performance.timeOrigin, place: sum(spot),
    print: sum(spot + text + [...document.querySelectorAll('input, select, textarea')].map((one) => (['checkbox', 'radio'].includes(one.type) ? one.checked : one.type === 'file' ? one.files.length : String(one.value).length)).join() + [...at.keys()].map((one) => String(one.className) + one.getAttribute('aria-expanded') + on(one)).join()) };
})()`;
async function pilotLook(cdp, sessionId) {
  // The page may go on to the next one in the middle of a look.
  for (let i = 0; ; i++) {
    try { return await browserEval(cdp, sessionId, PILOT_PAGE); } catch (error) { if (i === 4 || /^The browser /.test(error.message)) throw error; await browserWait(400); }
  }
}

// The lines that go out: { page, keys, before }. before: what was done on this form, and what became of it. began: something was filled in on this form already.
function pilotPage(seen, known, before = [], began = false) {
  const shown = (one) => one.options.slice(0, 40).map((option) => option.slice(0, 80)), signs = { head: '# ', error: '! ', text: '' }, answer = /^(.{0,200}[:?]\s*)?(?:yes|no)$/i; // an answer that the page repeats
  const labels = pilotOut(seen.things.map((one) => one.label), known), errors = pilotOut(seen.things.map((one) => one.error || ''), known), lists = pilotOut(seen.things.flatMap(shown), known, true);
  const texts = pilotOut([seen.title, ...seen.rows.filter(([kind]) => kind !== 'thing').map(([, text]) => text)], known), title = texts.shift();
  let from = 0;
  const lines = new Map(seen.things.map((one, i) => {
    const box = !['button', 'link', 'tab'].includes(one.kind), all = lists.slice(from, from += shown(one).length), words = labels[i].replace(/"/g, "'").replace(/^\s*[*✱]\s*|\s*[*✱]\s*$/g, '').slice(0, 300);
    const only = box ? one.person || pilotPrivate(one.label) || (one.kind === 'tick' && !one.filled && pilotRefuses({ do: 'ask', n: one.n }, seen, known, began)) : pilotNoPress(one, seen, began);
    return [one.n, ['[' + one.n + '] ' + one.kind + (words ? ' "' + words + '"' : ' without words'), ...(box ? [one.needed ? 'needed' : 'not needed', one.filled ? 'filled' : 'empty'] : []), ...(one.off ? ['switched off'] : []), ...(one.kind === 'list' && !all.length ? ['its choices show when it is opened'] : []),
      ...(all.length ? ['choices: ' + all.join(' | ') + (one.options.length > all.length ? ' | and ' + (one.options.length - all.length) + ' more' : '')] : []), ...(errors[i] ? ['error: "' + errors[i].replace(/"/g, "'") + '"'] : []), ...(only ? ['only a person does this'] : [])].join(', ')];
  }));
  return { page: ['The page: ' + title, ...seen.rows.map(([kind, what]) => (kind === 'thing' ? lines.get(what) : signs[kind] + texts.shift().replace(answer, '$1[answer]')))],
    keys: [...known.keys].slice(0, 60).map(([key, { about }]) => key + ': ' + pilotOut([about], known)[0]), before: pilotOut(before, known) };
}

// ---------- The rules ----------
// What the AI said, as steps that can be read: { steps, why } or { person }. null: it is no answer.
const PILOT_STEPS = ['press', 'fill', 'choose', 'file', 'ask', 'wait'], PILOT_MOST = 8; // so many steps in one answer
function pilotRead(said) {
  const words = (text, most) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, most) : '');
  if (!said || typeof said !== 'object') return null;
  if (words(said.person, 160)) return { person: words(said.person, 160) };
  const steps = (Array.isArray(said.steps) ? said.steps : []).slice(0, PILOT_MOST).map((one) => {
    if (!PILOT_STEPS.includes(one?.do)) return null;
    if (one.do === 'wait') return { do: 'wait' };
    return Number.isInteger(one.n) && one.n > 0 ? { do: one.do, n: one.n, ...(['fill', 'choose', 'file'].includes(one.do) ? { with: words(one.with, 60) } : {}) } : null;
  });
  return steps.length && steps.every(Boolean) ? { steps, why: words(said.why, 160) } : null;
}
// Why a step is not done, in a few words, or ''. This is the one place for it: it is asked right before every step, with the page as it stands at that moment.
// began: something was filled in on this form already.
function pilotRefuses(step, seen, known, began = false) {
  if (step.do === 'wait') return '';
  const thing = seen.things.find((one) => one.n === step.n);
  if (!thing) return 'there is no such number';
  if (thing.off) return 'it is switched off';
  if (thing.person) return 'only a person does this';
  if (step.do !== 'press') return step.do === 'file' ? pilotNoFile(step, thing, seen, known) : pilotNoBox(step, thing, known);
  // What is needed comes before the next part, also where the page itself does not look: nobody would hear of it at the end.
  const shows = thing.opens || PILOT_OPENS.test(pilotPlain(thing.label)), empty = seen.things.some((one) => one.needed && !one.filled && !one.off && (one.kind === 'file' || PILOT_BOXES.includes(one.kind)));
  return pilotNoPress(thing, seen, began) || (empty && !shows ? 'something that is needed is still empty' : '');
}
// Can the AI help here at all? Not where something that is needed is a person's, for then a person has to come anyway, and not where nothing is left that may be done.
function pilotHelps(seen, known, began = false) {
  const may = (one, ...steps) => steps.some((step) => !pilotRefuses({ ...step, n: one.n }, seen, known, began)), boxes = seen.things.filter((one) => !one.filled && !one.off && (one.kind === 'file' || PILOT_BOXES.includes(one.kind)));
  const can = (one) => (one.kind === 'file' ? may(one, { do: 'file', with: 'cv' }, { do: 'file', with: 'letter' }) : may(one, { do: 'ask' }));
  return !seen.human && !boxes.some((one) => one.needed && !can(one)) && (boxes.some(can) || seen.things.some((one) => may(one, { do: 'press' })));
}
function pilotNoPress(thing, seen, began) {
  if (!['button', 'link', 'tab'].includes(thing.kind)) return 'it is a box, not a button';
  const words = pilotPlain(thing.words || thing.label), label = pilotPlain(thing.label), boxes = seen.things.some((one) => PILOT_BOXES.includes(one.kind) || one.kind === 'file');
  if (!/[a-z]{2}/.test(words)) return 'it says nothing that can be read';
  if (PILOT_NEVER.test(words)) return 'it sends, ends or takes back the application';
  if (PILOT_AGREE.test(words) || PILOT_ALLOWS.test(words) || GATE_MARKET.test(words)) return 'it agrees to something';
  if (PILOT_OTHERS.test(words) || PILOT_ENTER.test(words)) return 'it belongs to a log-in or to another service';
  if (PILOT_TAKES.test(words) || thing.download) return 'it is a download, or leaves the page';
  if (PILOT_YES_NO.test(label)) return 'it is the answer to a question';
  if (PILOT_BACK.test(words) || PILOT_AWAY.test(words)) return 'it goes back, or to another part of the site';
  const apply = PILOT_APPLY.test(words);
  if (apply && (began || boxes)) return 'it could send the application';
  if (thing.href && !/^javascript:/i.test(thing.href)) { const no = pilotLeads(thing.href, seen.host); if (no) return no; }
  if (PILOT_ON.test(label)) return seen.last ? 'this is the last part, so it could send the application' : '';
  if (thing.leaves && (began || boxes)) return 'it leaves this page'; // what is filled in would be gone
  if (apply || (!began && PILOT_START.test(label)) || PILOT_OPENS.test(label) || thing.opens) return '';
  return seen.more && !(thing.alike > 1) ? '' : 'nobody can say what it does';
}
function pilotNoFile(step, thing, seen, known) {
  const words = pilotPlain(thing.label);
  if (thing.kind !== 'file') return 'it takes no file';
  if (!['cv', 'letter'].includes(step.with) || !known.keys.get(step.with)?.file) return 'there is no such file';
  if (thing.filled) return 'a file stands there already';
  if (pilotPrivate(thing.label)) return 'only a person does this';
  if (thing.takes && !/pdf|doc|word|application\/\*|\*\/\*/i.test(thing.takes)) return 'it takes no documents';
  if (!words && seen.things.filter((one) => one.kind === 'file').length > 1) return 'it does not say which file it wants';
  if (step.with === 'letter') return PILOT_LETTER.test(words) ? '' : 'it does not ask for a letter';
  return PILOT_LETTER.test(words) || PILOT_NO_CV.test(words) ? 'it asks for another file than the CV' : '';
}
function pilotNoBox(step, thing, known) {
  if (!PILOT_BOXES.includes(thing.kind)) return 'nothing can be filled in there';
  if (thing.filled) return 'it is filled in already';
  const words = pilotPlain(thing.label), read = formReading({ ...thing.q, label: thing.label }, known.bank, known.company), typed = ['text', 'long text', 'date'].includes(thing.kind);
  if (read.byHand || pilotPrivate(thing.label) || !words) return 'only a person does this';
  // A name under "I agree" is a signature.
  if (!(typed && step.do === 'ask') && (read.consent || FORM_CONSENT.test(thing.label) || PILOT_AGREE.test(words) || PILOT_SIGNS.test(words) || (thing.kind === 'tick' && GATE_MARKET.test(thing.label)))) return 'it agrees to something';
  if (step.do === 'ask') return '';
  if (thing.kind === 'tick') return 'a box to tick is a question: ask';
  const key = known.keys.get(step.with), name = step.with, wants = PILOT_WANTS.filter(([pattern]) => pattern.test(words));
  if (!key) return 'there is no such key';
  if (name === 'letter' && key.text) return thing.kind === 'long text' && PILOT_LETTER.test(words) ? '' : 'it does not ask for a letter';
  if (name === 'letter' || name === 'cv') return 'a file does not go in there';
  // An answer counts for the question that it was given to, and for no other.
  if (key.words) return pilotSame(key.words, words) ? '' : 'that answer was given to another question';
  if (PILOT_NAMES.includes(name) && PILOT_NO_PERSON.test(words)) return 'it asks for something else';
  if ([...PILOT_NAMES, 'email', 'phone', 'linkedin'].includes(name) && PILOT_ELSE.test(words)) return 'it asks for somebody else';
  // Where our own rules can read the question, they know better.
  if (read.rule ? read.rule !== name : wants.length > 0 && !wants.some(([, names]) => names.includes(name))) return 'it asks for something else';
  return (thing.kind === 'list' && !thing.options.length) || pilotPut(thing, name, known) ? '' : 'the saved detail does not fit there';
}
// The same question in another order or with other small words. "Years of Python" is not "years of Java", and a "full licence" is not a licence.
function pilotSame(one, other) {
  const words = (text) => new Set(pilotPlain(text).split(' ').filter((word) => word && !/^(?:a|an|the|of|in|on|at|to|for|with|and|do|does|did|are|is|am|be|been|have|has|had|you|your|i|my|we|our|us|it|this|that|please|what|which|how|many|much|can|could|would|will|tell|say|give|required)$/.test(word)));
  const first = words(one), second = words(other);
  return first.size > 0 && first.size === second.size && [...first].every((word) => second.has(word));
}

// ---------- The hand ----------
// What goes in for a key: { value }, { option } or { options }, or null. options: what a list shows that had to be opened first.
function pilotPut(thing, name, known, options = thing.options) {
  const key = known.keys.get(name), q = { ...thing.q, label: thing.label, options };
  const put = !key ? null : name === 'letter' ? key.text && { value: key.text } : key.answer !== undefined ? formPutPerson(q, key.answer) : formPut(q, (key.rule ? pilotWant(name, thing.label, known.bank, q) : { text: key.value }) || {});
  return put && !put.leave && !put.check ? put : null;
}
// The same question as our own filler would read it: what the saved details or an answer of the team say ({ put, key }), else what somebody is asked ({ ask }).
function pilotAsk(thing, known, options = thing.options) {
  const { answers, asks } = applydeskFormPlan([{ ...thing.q, id: 'one', label: thing.label, options, required: true, answered: false }], known.bank, known.given), [first] = answers;
  return first ? { key: first.key, put: answers.length > 1 ? { options: answers.map(({ option }) => option) } : first } : { ask: asks[0] || null };
}
// A page that opens the file window of the computer would stand still behind it: for the time of a press it does not open.
const PILOT_GUARD = (on) => `(() => {
  const proto = HTMLInputElement.prototype, key = Symbol.for('gh-pilot'), before = window[key];
  if (before) { document.removeEventListener('click', before.stop, true); delete proto.click; if (before.show) proto.showPicker = before.show; if (before.open) window.showOpenFilePicker = before.open; delete window[key]; }
  if (!${on}) return;
  const stop = (event) => { if (event.target?.matches?.('input[type=file]')) event.preventDefault(); }, { click, showPicker: show } = proto, open = window.showOpenFilePicker;
  window[key] = { stop, show, open };
  document.addEventListener('click', stop, true);
  proto.click = function () { if (this.type !== 'file') click.call(this); };
  if (show) proto.showPicker = function () { if (this.type !== 'file') show.call(this); };
  if (open) window.showOpenFilePicker = () => Promise.reject(new DOMException('', 'AbortError'));
})()`;
// Presses a button as a person does. Gives the page afterwards and why nothing came of it, or ''. open: the address of a window that it opened, when that one may be followed: it closes, and the
// form goes on in its own tab. away: the page went to another site.
async function pilotPress(cdp, tab, sessionId, thing, seen) {
  const pages = async () => (await cdp.send('Target.getTargets')).targetInfos.filter((one) => one.type === 'page'), before = new Set((await pages()).map((one) => one.targetId));
  await browserEval(cdp, sessionId, PILOT_GUARD(true));
  const pressed = await gatePress(cdp, sessionId, 'p-' + thing.n);
  let now = await pilotLook(cdp, sessionId), fresh = [];
  for (let i = 0; i < 8; i++) { // a page may ask its server first, and a new window gets its address a moment later
    fresh = (await pages()).filter((one) => !before.has(one.targetId) && one.openerId === tab);
    if (!pressed || (fresh.length ? fresh.every((one) => !/^(?:about:blank)?$/.test(one.url || '')) : now.print !== seen.print)) break;
    await browserWait(300);
    now = await pilotLook(cdp, sessionId);
  }
  await browserEval(cdp, sessionId, PILOT_GUARD(false)).catch(() => { /* the page went on */ });
  for (const one of fresh) await cdp.send('Target.closeTarget', { targetId: one.targetId }).catch(() => { /* it closed by itself */ });
  const open = fresh.map((one) => one.url).find((url) => !pilotLeads(url, seen.host)) || null, away = now.host !== seen.host && !BROWSER_FORM_FRAMES.test(now.host);
  return { now, open, away, why: away ? 'it led to another site' : !pressed ? 'it could not be pressed' : open || now.print !== seen.print ? '' : fresh.length ? 'it opened another window, and that was closed' : 'nothing changed on the page' };
}
// What a list shows that was not there before it was pressed. Marked as the filler marks the choices of a list (data-gh-i).
const PILOT_SHOWS = (first) => `(() => {${BROWSER_HELPERS}
  const key = Symbol.for('gh-before'), all = [...document.body.querySelectorAll('*')].filter((one) => shown(one));
  if (${first}) { window[key] = new WeakSet(all); return []; }
  for (const old of document.querySelectorAll('[data-gh-i]')) old.removeAttribute('data-gh-i');
  const words = (one) => (one.innerText || '').replace(/\\s+/g, ' ').trim(), fresh = all.filter((one) => !window[key]?.has(one) && words(one) && words(one).length <= 120 && !one.matches('input, textarea, script, style')), known = new Set(fresh), sets = new Map();
  const named = fresh.filter((one) => one.matches('[role=option], li, option'));
  for (const one of named.length > 1 ? named : fresh.filter((each) => ![...each.children].some((kid) => known.has(kid)))) {
    const name = one.tagName + ' ' + String(one.getAttribute('class') || '').split(/\\s+/).filter((word) => !/active|selected|checked|chosen|current|focus|hover|first|last/i.test(word)).sort().join(' ');
    sets.set(name, [...(sets.get(name) || []), one]);
  }
  const found = ([...sets.values()].sort((a, b) => b.length - a.length)[0] || []).slice(0, 400);
  found.forEach((one, i) => one.setAttribute('data-gh-i', i));
  return found.map(words);
})()`;
// Opens a list that the page draws itself, asks decide(options) which one it is, and presses it. { option } once the list shows it, else { options } with the list closed again.
async function pilotPick(cdp, sessionId, mark, decide) {
  const find = `[data-gh-gate="${mark}"]`, says = () => browserEval(cdp, sessionId, `(document.querySelector(${JSON.stringify(find)})?.innerText || '').replace(/\\s+/g, ' ').trim()`), before = await says();
  await browserEval(cdp, sessionId, PILOT_SHOWS(true));
  if (!await browserClick(cdp, sessionId, find)) return { options: [] };
  let options = [];
  for (const until = Date.now() + 2000; Date.now() < until;) { await browserWait(120); const now = await browserEval(cdp, sessionId, PILOT_SHOWS(false)); if (now.length > 1 && now.length === options.length) break; options = now; }
  const option = options.length > 1 ? decide(options) : null, index = option === null ? -1 : options.findIndex((one) => formClean(one) === option);
  if (index >= 0 && await browserClick(cdp, sessionId, `[data-gh-i="${index}"]`)) {
    await browserQuiet(cdp, sessionId, 800, 150);
    const now = await says();
    if (now !== before && formFold(now).includes(formFold(option))) return { option };
  }
  await browserKey(cdp, sessionId, 'Escape', 27);
  await browserQuiet(cdp, sessionId, 500, 120);
  if (await browserEval(cdp, sessionId, `[...document.querySelectorAll('[data-gh-i]')].some((one) => one.getClientRects().length > 0)`)) await browserClick(cdp, sessionId, find); // it closes as it opened
  return { options };
}
// Puts an answer into a box: the saved detail of that name, or without a name what our own rules and the answers of the team say to its question.
// { key, value } once it stands there. { ask } when somebody has to say it first. {}: it did not work.
async function pilotEnter(cdp, sessionId, thing, known, name, host) {
  const mark = 'p-' + thing.n, { q } = thing, say = (options) => (name ? { key: known.keys.get(name)?.key || name, put: pilotPut(thing, name, known, options) } : pilotAsk(thing, known, options));
  if (thing.kind === 'list' && !thing.options.length) {
    if (q.kind === 'select') return {}; // its choices have not come yet
    const decide = (options) => say(options).put?.option ?? null, text = { ...thing, q: { ...q, kind: 'text' } };
    const search = name ? pilotPut(text, name, known, [])?.value : applydeskFormOpens({ ...q, label: thing.label, required: true }, known.bank, known.given).search;
    const { option, options = [] } = q.id ? await browserPick(cdp, sessionId, q, search ?? null, decide) : await pilotPick(cdp, sessionId, mark, decide);
    return option ? { key: say([option]).key ?? null, value: option } : name ? {} : { ask: say(options).ask };
  }
  const { key, put, ask } = say(thing.options), there = (value) => ({ key, value: String(value) });
  if (!put) return name ? {} : { ask };
  const same = (a, b) => pilotPlain(a).replaceAll(' ', '') === pilotPlain(b).replaceAll(' ', ''), all = async (list) => await browserEval(cdp, sessionId, BROWSER_ANSWER(list)) === list.length;
  const type = async (box, words) => (await gatePut(cdp, sessionId, box, words, { host })) || same(await browserEval(cdp, sessionId, `${gateFind(box)}?.value ?? ''`), words); // some boxes set their own gaps
  if (thing.parts) { // three boxes for one day
    const [year, month, day] = put.value.split('-'), date = new Date(put.value + 'T00:00:00Z'), names = ['long', 'short'].map((length) => date.toLocaleDateString('en-IE', { month: length, timeZone: 'UTC' }));
    for (const [i, part] of thing.parts.entries()) {
      const words = { day, month, year }[part.name], fits = [words, String(Number(words)), ...(part.name === 'month' ? names : [])];
      if (part.kind !== 'select') { if (await type(mark + '-' + i, part.name === 'year' && part.short ? words.slice(2) : words)) continue; return {}; }
      const option = part.options.find((one) => fits.some((fit) => formFold(one) === formFold(fit))) ?? (part.name === 'month' && part.options.length === 12 ? part.options[Number(month) - 1] : null);
      if (!option || !await all([{ id: part.id, kind: 'select', option }])) return {};
    }
    return there(put.value);
  }
  if (thing.bare) { // answers that the page drew itself: one that shows nothing of the press has not heard it
    for (const option of put.options || [put.option]) {
      const box = mark + '-' + thing.options.findIndex((one) => formClean(one) === option);
      const shape = `((one) => (one ? [one.className, ...['aria-pressed', 'aria-checked', 'aria-selected'].map((name) => one.getAttribute(name)), ...[...document.querySelectorAll('input[type=hidden]')].map((each) => each.value)].join('|') : 'gone'))(${gateFind(box)})`, before = await browserEval(cdp, sessionId, shape);
      if (!await gatePress(cdp, sessionId, box) || await browserEval(cdp, sessionId, shape) === before) return {};
      await browserEval(cdp, sessionId, `${gateFind(box)}?.setAttribute('data-gh-picked', 'true')`);
    }
    return there((put.options || [put.option]).join(', '));
  }
  if (put.value !== undefined && thing.kind !== 'date') return await type(mark, String(put.value)) ? there(put.value) : {};
  const list = (put.options || [put.option]).map((option) => ({ id: q.id, kind: q.kind, ...(put.check ? { check: true } : put.value !== undefined ? { value: put.value } : { option }) }));
  return await all(list) ? there(put.check ? 'Ticked' : put.value ?? list.map(({ option }) => option).join(', ')) : {};
}
// Puts a file into its box. file: { kind, filename, type, base64 }. true: it is there, or the page shows its name.
async function pilotFile(cdp, sessionId, thing, file) {
  const box = gateFind('p-' + thing.n);
  await browserEval(cdp, sessionId, `((el, file) => {
    if (!el || el.type !== 'file' || el.disabled) return;
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(file.base64), (one) => one.charCodeAt(0))], file.filename, { type: file.type }));
    el.files = files.files;
    el.dataset.ghPut = file.filename;
    if (file.kind === 'cv') window[Symbol.for('gh-cv')] = true; // as our filler marks it: it goes into no second box
    for (const name of ['input', 'change']) el.dispatchEvent(new Event(name, { bubbles: true }));
  })(${box}, ${JSON.stringify(file)})`);
  await browserQuiet(cdp, sessionId, 2500);
  return browserEval(cdp, sessionId, `Boolean(${box}?.files?.length) || (document.body.innerText || '').includes(${JSON.stringify(file.filename)})`);
}
