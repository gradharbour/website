// "This computer" (COMPUTERS.md in the docs of the website): what it needs to write CVs, how far that is, and the log-ins of the two that write. The program behind the window gets what is
// missing and says what changes here (needs.py), so nobody has to press anything again. Everything else in the app works without any of it.
import { button, chip, el, line, meter, place, sheet, toast, toggle } from '/staff-app-kit.js';
import { ask } from '/work.js';

const NAME = { office: 'LibreOffice', claude: 'Claude', chatgpt: 'ChatGPT' }, WRITE = ['claude', 'chatgpt'];
const USE = { office: 'Makes the PDF of a CV.', claude: 'Writes the CVs.', chatgpt: 'Writes too, for the customers you allow it for.' };
const STEP = { checks: 'Checks it', unpacks: 'Unpacks it. This takes a minute', tries: 'Tries it', updates: 'Brings it up to date' };
const LEARNS = { claude: '“Help improve Claude”', chatgpt: '“Improve the model for everyone”' };
const AGAIN = 20000; // while this window is open, the program looks more often
const mb = (bytes) => Math.round(bytes / 1e6);
const part = ({ done, size }) => (size ? Math.min(1, done / size) : 0);
const loaded = ({ step, done, size }) => STEP[step] || 'Loads it' + (size ? ': ' + mb(done) + ' of ' + mb(size) + ' MB' : done ? ': ' + mb(done) + ' MB' : '');

// state() -> { computer, trouble } of the window. heard(computer): it knows better now. renew(): the window starts again with the new version, unless a form is under way. -> { open(), draw(), strip() }
export function thisComputer({ state, heard, renew }) {
  let box = null, parts = {}, timer = 0;
  const does = async (what, more = {}) => { heard(await ask('computer', { what, ...more })); draw(); };

  // One of the three that a CV needs. Its bar and the words beside it are moved on by draw(), so nothing is built anew for them.
  function thing(kind, one, main) {
    const name = NAME[kind], small = one.wrong ? el('span', { class: 'small warn', text: one.wrong + '.' }) : USE[kind], press = (word, look, on) => button(word, look, on, { 'aria-label': word + ': ' + name });
    const gets = (word) => press(word, 'soft', () => does('get', { kind })), logs = (word) => press(word, main ? 'main' : 'soft', () => does('login', { kind })), tests = (word, look = 'link') => press(word, look, () => does('test', { kind }));
    if (one.is === 'comes') { const now = state().computer[kind]; return line(name, el('span', { class: 'small', role: 'status' }, meter(part(now), name), el('span', { text: loaded(now) }))); }
    if (one.is === 'waits') return line(name, small, one.wrong ? gets('Try now') : chip('Comes next'));
    if (one.is === 'missing') return line(name, small, gets('Get it'));
    if (one.is === 'out') return line(name, one.wrong ? small : 'Log in once, with your own account. The page of its maker opens in your browser.', logs('Log in'));
    if (one.is === 'login') return line(name, 'Log in on the page that is open in your browser. This window sees it by itself.', press('Open it again', 'soft', () => does('login', { kind })));
    if (one.is === 'asks') return line(name, el('div', {}, el('span', { class: 'small', text: 'It must not learn from what customers write. Switch that off in your account, then tick this.' }),
      el('label', { class: 'pick' }, el('input', { type: 'checkbox', onchange: ({ currentTarget: tick }) => does('agree', { kind }).catch((error) => { tick.checked = false; toast(error.message, 'stop'); }) }), el('span', { text: LEARNS[kind] + ' is off' })),
      press('Open that page', 'link', () => does('learning', { kind }))));
    if (one.is === 'tests') return line(name, 'Writes a page for a made-up advert. This takes a minute.', chip('Test', 'work'));
    if (kind === 'office') return line(name, small, chip('Works', 'good'));
    return line(name, small, one.wrong ? tests('Test again', 'soft') : [tests(one.works ? 'Test again' : 'Test'), chip(one.works ? 'Works' : 'Logged in', 'good')]);
  }
  function rest(it) {
    const newest = async () => { const { newer } = await ask('computer', { what: 'update' }); if (newer && await renew()) return; toast(newer ? 'A new version came in. It starts by itself when no form is under way and nobody uses this window.' : 'This is the newest version.'); };
    return [line('Memory and disk', (it.memory ? it.memory + ' GB of memory are free: it works on ' + (it.most > 1 ? 'up to ' + it.most + ' customers' : 'one customer') + ' at a time. ' : '') + it.disk + ' GB of the disk are free.', it.disk < 3 ? chip('Make room', 'warn') : null),
      line('Starts with the computer', 'The work goes on after every start.', toggle('Starts with the computer', it.starts, (on) => does('starts', { on }))),
      line('Version', it.version, button('Bring up to date now', 'link', newest))];
  }
  function draw() {
    const { computer: it, trouble } = state();
    if (!box?.open || !it) return;
    place(parts.said, [trouble, it.stops], () => (trouble ? el('p', { class: 'note warn', text: trouble }) : it.stops ? el('p', { class: 'note', text: 'No CVs yet: ' + it.stops + '. Everything else works already.' }) : el('p', { class: 'note good', text: 'Ready. It writes CVs and fills in forms.' })));
    place(parts.browser, it.browser, () => line('Browser', it.browser ? it.browser + ' opens this app, and each customer’s own accounts.' : 'There is none. Get Google Chrome from google.com/chrome.', it.browser ? chip('Works', 'good') : null));
    const next = WRITE.some((kind) => ['on', 'tests', 'asks', 'login'].includes(it[kind].is)) ? '' : WRITE.find((kind) => it[kind].is === 'out'); // the one large button: nobody writes yet
    for (const kind of Object.keys(NAME)) {
      const { done, size, step, ...one } = it[kind], text = loaded(it[kind]);
      place(parts[kind], [one, kind === next], () => thing(kind, one, kind === next));
      const bar = one.is === 'comes' && parts[kind].querySelector('.meter');
      if (!bar) continue; // during a press nothing is built (place): the row comes right after it, with the numbers of that moment
      bar.style.setProperty('--part', part(it[kind]));
      if (bar.nextSibling.textContent !== text) bar.nextSibling.textContent = text;
    }
    place(parts.rest, [it.memory, it.most, it.disk, it.starts, it.version], () => rest(it));
  }
  function open() {
    if (box?.open) return box;
    parts = Object.fromEntries(['said', 'browser', 'claude', 'chatgpt', 'office', 'rest'].map((name) => [name, el('div', {})]));
    box = sheet('This computer', el('div', { class: 'this-pc' }, Object.values(parts)));
    const look = () => does('look').catch((error) => toast(error.message, 'stop'));
    box.addEventListener('close', () => { clearInterval(timer); if (state().computer?.welcome) does('seen').catch(() => {}); });
    clearInterval(timer); timer = setInterval(look, AGAIN);
    draw(); look();
    return box;
  }
  // What stands above the pages while no CV can be written here.
  const strip = () => { const stops = state().computer?.stops; return stops ? ['This computer can’t write CVs yet: ' + stops + '.', /on (?:its|their) way/.test(stops) ? 'news' : 'warn', button('This computer', 'soft', () => { open(); })] : null; };
  return { open, draw, strip };
}
