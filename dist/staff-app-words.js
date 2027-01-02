// What somebody says to the ApplyJet app, as what it does (docs/VOICE.md). No AI and no server: one look through short patterns, far below a millisecond, so a word acts as soon as it is
// heard. Nothing here touches the page: staff-app-voice.js does that, and server/check-app-voice.mjs reads this file without a browser.
//
// understand(said, world) -> { act, … } or null. world: { customers: [{ id, name }], shown: the customer on the screen, labels: the names of the buttons that can be seen,
// numbers: numbers stand on the buttons or a choice is open, turn: what waits for a person [{ id, kind, customer, company }] }
// quick: true on what only looks or goes somewhere. It may act before the sentence is over. Everything else waits for the end of the sentence.

const fold = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}+]+/gu, ' ').trim();
export { fold };

// ---------- Numbers ----------
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }, HEARD = { to: 2, too: 2, tu: 2, for: 4, fore: 4, ate: 8, won: 1, tree: 3, free: 3, sex: 6, tin: 10, first: 1, second: 2, third: 3 };
// Only where a number is expected: "to" and "for" are numbers there, and words everywhere else.
export function numberOf(text) {
  const words = fold(text).split(' ');
  if (/^\d{1,3}$/.test(words.join(''))) return Number(words.join(''));
  const one = (word) => (ONES.includes(word) ? ONES.indexOf(word) : HEARD[word] ?? TENS[word]);
  if (words.length === 1) return one(words[0]) ?? null;
  if (words.length === 2 && TENS[words[0]] && ONES.indexOf(words[1]) > 0 && ONES.indexOf(words[1]) < 10) return TENS[words[0]] + ONES.indexOf(words[1]);
  return null;
}

// ---------- Names ----------
// How names sound that are written in another way. The rest is likeness: letters, and letters that sound alike.
const SOUNDS = { sean: 'shawn shaun shon', siobhan: 'shivaun shivon chevonne shavon', niamh: 'neeve neve nieve neave', aoife: 'eefa efa ifa', caoimhe: 'keeva kiva queeva', saoirse: 'sersha seersha sorsha', oisin: 'usheen osheen ushin', cillian: 'killian', ciaran: 'kieran keiran',
  eoin: 'owen', eoghan: 'owen', tadhg: 'tige tiger tyg', roisin: 'rosheen rosheene', grainne: 'gronya grawnya', aisling: 'ashling ashlin ashlyn', dearbhla: 'dervla', ruairi: 'rory', padraig: 'porrick porrig patrick', fiadh: 'fia', maebh: 'maeve', meabh: 'maeve', sinead: 'shinade', tomasz: 'tomash thomas', jose: 'hosay', joao: 'jwow', xavier: 'zavier', zhang: 'jang' };
const SMALL = new Set(['de', 'la', 'da', 'do', 'dos', 'del', 'der', 'den', 'van', 'von', 'di', 'el', 'al', 'o', 'mc', 'mac', 'ni', 'nic', 'the', 'and', 'of', 'ltd', 'limited', 'plc', 'group', 'ireland', 'inc']);
const sound = (word) => word.replace(/x/g, 'ks').replace(/^(?:kn|gn)/, 'n').replace(/^wr/, 'r').replace(/ph/g, 'f').replace(/gh(?=t|$)/g, '').replace(/sch|sh|ch/g, 'S').replace(/th/g, 't').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/[cqg]/g, 'k')
  .replace(/d/g, 't').replace(/b/g, 'p').replace(/[vw]/g, 'f').replace(/z/g, 's').replace(/h/g, '').replace(/[aeiouy]+/g, 'a').replace(/(.)\1+/g, '$1');
function apart(a, b) { // how many letters are different
  let row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let i = 1; i <= a.length; i += 1) { const next = [i]; for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
export function likeness(said, name) {
  const a = said.replace(/ /g, ''), b = name.replace(/ /g, '');
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (SOUNDS[b]?.split(' ').includes(a)) return 0.97;
  const [x, y] = [sound(a), sound(b)], near = (one, other) => 1 - apart(one, other) / Math.max(one.length, other.length);
  if (x === y && x.length > 2 && Math.abs(a.length - b.length) < 4) return 0.9;
  return Math.max(near(a, b), Math.min(a.length, b.length) > 3 ? near(x, y) * 0.88 : 0);
}
// Every way in which a name is said: the whole name, one word of it, the first word with another one.
function waysOf(name) {
  const words = fold(name).split(' ').filter(Boolean), long = words.filter((word) => word.length > 2 && !SMALL.has(word)), [first] = words;
  return [...new Set([words.join(' '), ...long, ...long.slice(1).map((word) => first + ' ' + word)])];
}
// -> { best: [the ones that fit], sure }. Two that fit equally well are both named: then somebody is asked.
export function among(said, list, nameOf, least = 0.72) {
  const text = fold(said).replace(/^(?:the |customer |mr |mrs |ms )+/, ''), forms = [text, ...(/.s$/.test(text) ? [text.slice(0, -1)] : [])];
  const found = list.map((one) => ({ one, sure: Math.max(...waysOf(nameOf(one)).flatMap((way) => forms.map((form) => likeness(form, way)))) })).filter(({ sure }) => sure >= least).sort((a, b) => b.sure - a.sure);
  return { best: found.filter(({ sure }) => found[0].sure - sure < 0.06).map(({ one }) => one), sure: found[0]?.sure || 0 };
}

// ---------- What can be said ----------
const EVERYBODY = /^(?:everybody|everyone|all|all of them|all (?:the |my )?customers|every customer|the others)$/;
const TAB = [['people', /linked ?in (?:outreach|notes|contacts)|outreach(?: on linked ?in)?|connection (?:notes|requests)/], ['linkedin', /linked ?in(?: profile| texts)?/], ['hr', /(?:hr |h r |recruiter )(?:e ?mails?|mails?|outreach)|(?:e ?mails?|mails?)(?: to hr)?|hr|h r/],
  ['keys', /pass ?words?(?: vault)?|vault|log ?ins?|accounts/], ['cv', /cvs?|cv s|c v s?|cv is|resumes?|(?:cv |the )?facts/], ['jobs', /jobs?|job list|(?:job )?applications?|roles/]];
const SERVICE = '(?:' + TAB.map(([, words]) => words.source).join('|') + ')', tabOf = (text) => TAB.find(([, words]) => new RegExp('^(?:' + words.source + ')$').test(text))?.[0];
const VERB = '(?:open up|open|show me|show|go to|go into|take me to|bring up|see|find|view|display|look at|switch to|jump to)', GOAL = '(?:goals?|gold|gaol|target)', NUM = '(?:\\d{1,3}|[a-z]+(?: (?:one|two|three|four|five|six|seven|eight|nine))?)';
const WHY = [['language', /language|speak|french|german|spanish|dutch|polish|italian/], ['permission', /permission|permit|visa|right to work|sponsor/], ['pay', /pay|paid|money|salary|wage|cheap/], ['level', /level|senior|junior|experience/], ['location', /place|location|far|city|country|where/],
  ['employer', /employer|company|firm/], ['field', /kind|field|role|job|type|industry/], ['other', /other|something else|else/]];
const go = (act, more = {}) => ({ act, quick: true, ...more });
// The formats of a CV that waits, by their numbers over its pages.
const FORMAT = '(?:cv )?(?:formats?|looks?|layouts?|designs?|styles?)', TURN = '(?:(?:show|open|take|use|try|give|read|press|choose|select|switch|flip|change|go|see)(?: me| it| this| the cv| to| in)* )?(?:the )?', NTH = ['first', 'second', 'third', 'fourth'];
const look = (n) => (NTH.includes(n) ? NTH.indexOf(n) + 1 : numberOf(n));

// Each rule: [pattern, what it means]. The first one that fits and gives something counts.
const RULES = [
  // The microphone, and the answers aloud.
  [/^(?:(?:stop|end|quit|finish) (?:listening|the microphone|the mic|microphone|mic|voice(?: control)?)|(?:switch|turn) (?:off (?:the )?(?:microphone|mic|voice(?: control)?)|(?:the )?(?:microphone|mic|voice(?: control)?) off)|(?:microphone|mic|voice) off|go to sleep|good ?bye|bye(?: bye)?)$/, () => ({ act: 'quiet' })],
  [/^stop$/, () => ({ act: 'which-stop' })],
  [/^(?:be quiet|quiet|silence|hush|shut up|mute|sound off|do not speak|dont speak|do not talk|dont talk|stop talking|stop speaking)$/, () => ({ act: 'aloud', on: false })],
  [/^(?:(?:answer|speak|talk|say it|read it) (?:aloud|out loud|loud)|sound on|speak to me|talk to me)$/, () => ({ act: 'aloud', on: true })],
  [/^(?:help|help me|what can i say|what can you do|commands|show commands|voice help)$/, () => go('help')],
  // Yes and no, and the numbers on the buttons.
  [/^(?:yes|yeah|yep|yup|yes please|yes do it|yes yes|do it|sure|confirm|ok|okay|go ahead|correct|that is right|thats right|right)$/, () => ({ act: 'yes' })],
  [/^(?:yes|yeah|ok|okay|sure) (?:please )?(?<what>(?:send|delete|remove|start|switch|confirm|press|do|allow|accept|keep|take)\b.*)$/, ({ what }) => ({ act: 'yes', what })], // the full yes: what goes out or is gone for good wants it
  [/^(?:no|nope|no no|no thanks|dont|do not|dont do it)$/, () => ({ act: 'no' })],
  [/^(?:cancel|never ?mind|forget it)$/, () => ({ act: 'no', cancel: true })],
  [/^(?:show |put |give me |give )?(?:the |all )?(?:numbers|labels|tags|buttons)(?: on)?$/, () => go('numbers', { on: true })],
  [/^(?:hide|no|remove|take away|close|switch off|turn off) (?:the |all )?(?:numbers|labels|tags|buttons)$|^numbers off$/, () => go('numbers', { on: false })],
  [new RegExp(`^(?:(?:press|click|tap|push|open|choose|take|select|number|the) )*(?<n>${NUM})(?: one)?$`), ({ n }, world) => { const at = world.numbers ? numberOf(n) : null; return at ? { act: 'tag', n: at } : null; }],
  [new RegExp(`^(?:(?:press|click|tap|open|choose|take) )*number (?<n>${NUM})$`), ({ n }) => (numberOf(n) ? go('numbers', { on: true }) : null)], // they do not stand there yet
  // Never by voice: Submit, human checks, passwords and log-ins. What goes out, what is gone for good and what lets the software do more by itself wants a yes of its own (ask).
  [/^(?:please )?(?:submit|submit it|submit the (?:form|application)|press submit|click submit|send it|send it off|send the (?:form|application)|send (?:the )?(?:email|emails|message|messages|note|notes))$/, (found, world, words) => (/^send\b/.test(words) ? { act: 'ask', label: words } : { act: 'hand', what: 'submit' })],
  [/^(?:reveal|sign out|log out|save the password|show (?:me )?(?:the |his |her |their )?password|(?:solve|tick|do) the (?:human check|captcha))\b|^i am (?:human|not a robot)$/, () => ({ act: 'hand', what: 'press' })],
  [/^(?:delete|remove|erase|allow|accept|confirm the)\b|^(?:switch|turn) (?:on |off )?(?:the )?(?:real forms|auto ?log ?in|automatic log ?in|chat ?gpt|best jobs|85)\b/, (found, world, words) => ({ act: 'ask', label: words })],
  [/^(?:undo|undue)(?: it| that| this)?$|^take (?:it|that) back$/, () => ({ act: 'undo' })],
  // Where to look.
  [new RegExp(`^(?:${VERB} )?(?:the |all )?(?:rooms?|home|home page|start page|main page|beginning)$|^go home$`), () => go('page', { page: 'rooms' })],
  [new RegExp(`^(?:${VERB} )?(?:the |my |all |all the |all my )?(?:customers?|clients?|customer list|people)$`), () => go('page', { page: 'customers' })],
  [new RegExp(`^(?:${VERB} |only |just )?(?:everybody|everyone|all|all of them)$`), () => go('only', { ids: 'all' })],
  [new RegExp(`^(?:${VERB} )?(?:your|my|the) turn$|^(?:what|who) (?:waits|is waiting|needs me|needs a person|do i have to do|should i do)(?: for me| now| next)?$|^whats? (?:waiting|next)(?: for me)?$|^what is (?:waiting|next)(?: for me)?$|^(?:my |the )?(?:to do|todo)(?: list)?$|^${VERB} what (?:waits|is waiting)(?: for me)?$`), () => go('page', { page: 'turn' })],
  [new RegExp(`^(?:${VERB} )?(?:the |all |all the )?(?:live|life|live view|live page|live forms|forms|open forms)$`), () => go('page', { page: 'live' })],
  [/^(?:move|put|bring|drag|take) (?:the )?(?<job>(?!it\b|this\b|that\b|them\b|all\b|.*\b(?:sentence|paragraph|bullet|line|word|comma|heading|section)s?\b).+?)(?: cv| job| role)? (?<way>first|last|up|down|to the top|to the front|to the bottom|to the end|on top)$/, ({ job, way }) => ({ act: 'arrange', job, way: /^(?:up|down)$/.test(way) ? way : /bottom|end|last/.test(way) ? 'last' : 'first' })],
  [/^(?:next|next one|the next one|next form|next cv|go to the next(?: one)?|following)$/, () => go('next')],
  [/^(?:skip|skip (?:it|this|that|this one|that one|(?:this |the )?(?:role|job|cv)))$/, () => ({ act: 'skip' })],
  [/^(?:before|previous|previous one|the previous(?: one)?|the one before|one before|last one|go to the previous(?: one)?)$/, () => go('before')],
  [/^(?:back|go back|back again|one back|back to all(?: customers)?)$/, () => go('back')],
  [/^(?:close|close it|close this|close that|close (?:the |this )?(?:window|page|form|cv)|exit|done|im done|finished)$/, () => go('close')],
  [/^(?:scroll |page |go |move )?(?:a bit |a little )?(?:further )?(?<way>down|up)(?: a bit| a little| more| further)?$/, ({ way }) => go('scroll', { way })],
  [/^(?:scroll |go )?(?:all the way )?(?:to the |to |the )?(?<way>top|bottom|end)$/, ({ way }) => go('scroll', { way: way === 'end' ? 'bottom' : way })],
  // The windows of the app: every Gmail account, and what runs by itself. The Gmail of one customer opens in their own browser on the computer.
  [new RegExp(`^(?:${VERB} )?(?:the |all |all the )?(?:g ?mails?|(?:g ?mail|google|mail) accounts?|mail ?boxes)$|^(?:who is|whos|which g ?mails? (?:are|is)) (?:signed in|connected|logged in)$`), () => go('window', { window: 'gmail' })],
  [new RegExp(`^(?:${VERB} )?(?:what runs by itself|what is automatic|whats automatic|(?:the |all |all the )?automations?|the automatic things)$`), () => go('window', { window: 'auto' })],
  [new RegExp(`^(?:(?:${VERB}|sign in to|log in to|sign into|log into) )?(?:the )?(?:g ?mail|mail ?box|inbox)(?: account)? (?:of|for) (?<who>.+)$|^(?:(?:${VERB}|sign in to|log in to|sign into|log into) )?(?<who2>.+?)s? (?:g ?mail|mail ?box|inbox)(?: account)?$`), ({ who, who2 }, world) => person('gmail', who || who2, world)],
  // A CV, a form.
  [/^(?:read|read it|read this|read that|read this one|(?:open|show|show me|read|see) (?:the |this |its |me the )?(?:cv|resume)(?: and the advert)?|let me (?:read|see)(?: it)?)$/, () => go('read')],
  [/^(?:read|open|show) (?:the )?(?:cv|resume) (?:for|of) (?<about>.+)$|^read (?<about2>(?!the |facts|it\b).+)$/, ({ about, about2 }, world) => named('read', about || about2, world, true)],
  [new RegExp(`^${TURN}${FORMAT}(?: number| to)? (?<n>${NUM})$|^${TURN}(?<nth>${NTH.join('|')}|(?:number )?(?:one|two|three|four)) ${FORMAT}$`), ({ n, nth }) => (look(n || nth.replace('number ', '')) ? go('format', { n: look(n || nth.replace('number ', '')) }) : null)],
  [new RegExp(`^${TURN}(?:next|other|another) ${FORMAT}$|^flip(?: it| the cv)?$`), () => go('format', { step: 1 })],
  [new RegExp(`^${TURN}(?:last|previous) ${FORMAT}$|^flip (?:it )?back$`), () => go('format', { step: -1 })],
  [new RegExp(`^approve(?: it| this| that| the cv| this cv)?(?: in| with| as)? (?:the )?(?:${FORMAT}(?: number)? (?<n>${NUM})|(?<nth>${NTH.join('|')}) ${FORMAT})$`), ({ n, nth }) => (look(n || nth) ? { act: 'approve', format: look(n || nth) } : null)],
  [/^(?:approve|i approve|approved)(?: it| this| that| this one| that one| the cv| this cv)?$/, () => ({ act: 'approve' })],
  [/^approve (?:the )?(?:cv )?(?:for |of )?(?<about>.+)$/, ({ about }, world) => named('approve', about, world)],
  [/^(?:not this one|not this|not that one|decline|reject|refuse|no good|not good|dont take it|not for (?:him|her|them))(?: it| this| that| this one)?(?:(?: because| the| its| it is| is| too| wrong)* (?<why>.+))?$/, ({ why }) => ({ act: 'decline', why: why ? WHY.find(([, words]) => words.test(why))?.[0] ?? null : null })],
  [new RegExp(`^(?:${VERB}|watch|open up)(?: me)? (?:the |this |that )?(?:form|it live|live form|employers page)$|^(?:the )?form$`), () => go('form')],
  [new RegExp(`^(?:${VERB}|watch) (?:the )?form (?:of|for|from) (?<about>.+)$|^(?:${VERB}|watch) (?<about2>.+?)s? form$`), ({ about, about2 }, world) => named('form', about || about2, world, true)],
  // The goal of the day.
  [new RegExp(`^(?:set |change |put |make |raise |lower )?(?:the |a )?(?:daily |new )?${GOAL} (?:for |of )(?<who>.+?) (?:to|at|is|on) (?<n>${NUM})(?: (?:a|per) day| applications?(?: (?:a|per) day)?)?$`), ({ who, n }, world) => goal(who, n, world)],
  [new RegExp(`^(?:set |change |put |make |raise |lower )?(?:the |a )?(?:daily |new )?${GOAL} (?:to |of |is |at )?(?<n>${NUM})(?: (?:a|per) day| applications?(?: (?:a|per) day)?| jobs?(?: (?:a|per) day)?)? (?:for|to|of) (?<who>.+)$`), ({ who, n }, world) => goal(who, n, world)],
  [new RegExp(`^(?:set |change |put |make )?(?<who>.+?) (?:daily )?${GOAL} (?:to |is |at )?(?<n>${NUM})(?: (?:a|per) day)?$`), ({ who, n }, world) => (/^(?:the|a|new|daily)$/.test(who) ? null : goal(who, n, world))],
  [new RegExp(`^(?<n>${NUM}) (?:applications?|jobs?|forms?)?(?: ?(?:a|per) day)? for (?<who>.+)$`), ({ who, n }, world) => goal(who, n, world)],
  [new RegExp(`^(?<who>.+?) (?<n>${NUM}) (?:applications? |jobs? )?(?:a|per) day$`), ({ who, n }, world) => goal(who, n, world)],
  [new RegExp(`^(?:set |change |put |make )?(?:the |a )?(?:daily |new )?${GOAL} (?:to |of |is |at )?(?<n>${NUM})(?: (?:a|per) day)?$`), ({ n }, world) => goal('', n, world)],
  // The computer, and who it works for.
  [/^(?:pause|paws|halt|hold on|take a break|(?:pause|stop|halt) (?:everything|it all|all|the computers?|work|the work|working|applying|applyjet|for now|now))$/, () => ({ act: 'pause' })],
  [/^(?:start|go on|continue|resume|carry on|unpause|wake up|(?:start|go on|continue|resume|carry on)(?: with)? (?:again|everything|all|the computers?|work|the work|working|applying|applyjet))$/, () => ({ act: 'start' })],
  [/^(?:run|run now|run it|run all|run them|run everything|(?:run|start) (?:for )?(?:everybody|everyone|all customers)|find (?:new )?jobs|look for (?:new )?jobs|search (?:for )?(?:new )?jobs)$/, () => ({ act: 'run' })],
  [/^(?:switch|turn) (?:(?<way>on|off) (?<who>.+)|(?<who2>.+) (?<way2>on|off))$/, ({ way, way2, who, who2 }, world) => onOff(who || who2, (way || way2) === 'on', world)],
  [/^(?:pause|stop|halt) (?:work for |working for |applying for |for )?(?<who>.+)$/, ({ who }, world) => onOff(who, false, world)],
  [/^(?:run now|run|start|begin|go on|continue|work|apply|(?:find|look for|search|search for) (?:new )?jobs)(?: with| for| on)? (?<who>.+)$/, ({ who }, world) => person('run', who, world)],
  // How it stands.
  [/^(?:status|report|news|any news|update|whats up|(?:how is it|hows it|how are things|how are we|how is everything) (?:going|doing)|(?:whats|what is) (?:happening|going on|new)|what are you doing|what does (?:it|the computer) do)(?: today| now)?$|^how many (?:are |were |have (?:we |you )?|did (?:we |you )?)?(?:sent|applications?|applied|apply|send)(?: (?:sent|out|went out|are sent|today|so far|did we send|have we sent))*$/, () => go('status')],
  [/^(?:how is|hows|how about|what about|status of|status for|report on|report for) (?<who>.+?)(?: doing| going)?$|^how many (?:are |were |have (?:we |you )?|did (?:we |you )?)?(?:sent|applications?|applied|apply|send)(?: (?:sent|out|today|so far))* (?:for|of) (?<who2>.+?)(?: today)?$/, ({ who, who2 }, world) => person('status', who || who2, world, {}, true)],
  // Something with a name that is no customer.
  [/^(?:press|click|tap|hit|push|choose|select)(?: on)?(?: the)? (?<label>.+?)(?: button)?$/, ({ label }, world) => ({ act: 'press', label, known: world.labels.includes(label) })],
];
// The words of the page itself: a button that can be seen, by its whole name.
const labelled = (text, world) => (world.labels.includes(text) ? { act: 'press', label: text, known: true } : null);

// ---------- Whom, and which ----------
function person(act, said, world, more = {}, quick = false) {
  const text = said.trim();
  if (/^(?:him|her|them|this customer|this one|this person|it)$/.test(text)) return world.shown ? { act, ids: [world.shown], ...more, quick } : { act: 'who', then: { act, ...more } };
  if (EVERYBODY.test(text)) return { act, ids: 'all', ...more, quick };
  const { best, sure } = among(text, world.customers, (one) => one.name);
  return best.length ? { act, ids: best.map((one) => one.id), sure, ...more, quick } : null;
}
// For everybody at once there is Pause and Start: switching each of them off is done by hand.
function onOff(who, on, world) {
  const meant = person('switch', who, world, { on });
  return meant?.ids === 'all' ? (on ? { act: 'ask', label: 'switch everybody on' } : { act: 'pause' }) : meant;
}
function goal(who, n, world) {
  const number = numberOf(n);
  if (number === null) return null;
  if (!who) return world.shown ? { act: 'goal', ids: [world.shown], goal: number } : { act: 'who', then: { act: 'goal', goal: number } };
  return person('goal', who, world, { goal: number });
}
// Something of "Your turn" or of a room, by the company, by the customer, or both: "Aldermoor", "Seán", "Aldermoor for Seán".
function named(act, said, world, quick = false) {
  const [first, second] = said.split(/ (?:for|of|from) /), firms = [...new Map(world.turn.filter((one) => one.company).map((one) => [one.company, one])).values()];
  const firm = among(first, firms, (one) => one.company, 0.78), whose = among(second || first, world.customers, (one) => one.name, 0.78);
  if (second ? firm.best.length && whose.best.length : firm.sure > whose.sure) return { act, company: firm.best[0].company, ...(second ? { ids: whose.best.map((one) => one.id) } : {}), quick };
  return whose.best.length && !second ? { act, ids: whose.best.map((one) => one.id), quick } : null;
}
// "Open Seán", "Seán's passwords", "the CVs of Conor", "LinkedIn", "only Seán", or the name alone.
const LOOK = `(?:${VERB}|read)`, ONLY = /^(?:only|just|show only|show just|filter(?: by| for)?) (?<who>.+)$/, OF = new RegExp(`^(?:${LOOK} )?(?:the )?(?<what>${SERVICE}) (?:of|for|from) (?<who>.+)$`), HIS = new RegExp(`^(?:${LOOK} )?(?:the )?(?<who>.+?) (?:the )?(?<what>${SERVICE})$`), WHAT = new RegExp(`^(?:${LOOK} )?(?:the |his |her |their )?(?<what>${SERVICE})$`);
const OPEN = new RegExp(`^${VERB} (?:the )?(?:page of |customer )?(?<who>.+)$`);
function customer(text, world) {
  let found = ONLY.exec(text)?.groups;
  if (found) return person('only', found.who, world, {}, true);
  found = WHAT.exec(text)?.groups;
  if (found) return world.shown ? go('customer', { ids: [world.shown], tab: tabOf(found.what) }) : { act: 'who', then: { act: 'customer', tab: tabOf(found.what) } };
  found = OF.exec(text)?.groups || HIS.exec(text)?.groups;
  if (found) { const one = person('customer', found.who, world, { tab: tabOf(found.what) }, true); if (one && one.ids !== 'all') return one; }
  found = OPEN.exec(text)?.groups;
  if (found) { const one = person('customer', found.who, world, {}, true); if (one) return one.ids === 'all' ? go('page', { page: 'customers' }) : one; }
  // The name alone has to be a good likeness: any other word could be one.
  const { best, sure } = among(text, world.customers, (one) => one.name, 0.86);
  return best.length ? go('customer', { ids: best.map((one) => one.id), sure, bare: true }) : null;
}

const POLITE = /^(?:ok(?:ay)?|hey|hi|hello|please|now|so|and|well|um+|uh+|ah+|oh|then|just|apply ?jet|a?pply jet|computer|(?:can|could|would|will) you(?: please)?|i want (?:you )?to|id like (?:you )?to|i would like (?:you )?to|lets|let us|please) (?=.)/, AFTER = /(?<=.) (?:please|thanks|thank you|now|right now)$/;
export function understand(said, world) {
  const whole = { customers: [], labels: [], turn: [], shown: '', numbers: false, ...world };
  let text = fold(said);
  if (!text) return null;
  const typed = /^\s*(?:type|write|dictate|enter)\s+(?<text>.+)$/i.exec(said)?.groups.text; // as it was said, with its capitals
  const one = (words) => {
    for (const [pattern, means] of RULES) { const found = pattern.exec(words), meant = found && means(found.groups || {}, whole, words); if (meant) return meant; }
    const meant = customer(words, whole), known = labelled(words, whole);
    return meant && !(known && meant.act === 'who') ? meant : known;
  };
  for (;;) {
    const meant = one(text);
    if (meant) return meant;
    const less = text.replace(POLITE, '').replace(AFTER, '');
    if (less === text) break;
    text = less;
  }
  if (typed) return { act: 'type', text: typed };
  // Two wishes in one breath: "open Seán and run now". Every part has to be clear, or nothing is done.
  const parts = text.split(/ (?:and then|then|and) /);
  if (parts.length > 1 && parts.length < 5) { const all = parts.map((part) => understand(part, world)); if (all.every((each) => each && !['type', 'yes', 'no', 'tag', 'who', 'many', 'quiet', 'hand', 'ask'].includes(each.act))) return { act: 'many', list: all }; }
  return null;
}
