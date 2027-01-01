// Adding a computer of the team with one line (docs/COMPUTERS.md): the systems, the words, and what is seen of it live. Operations > Team > Computers (staff-computers.js) and the
// window "Install" of the app (staff-app-install.js) both draw this, each in its own look. Presentation only: server/computers.mjs says who may add one.
export const SYSTEM = { windows: 'Windows', mac: 'Mac', linux: 'Linux' };
// In the order of the server (COMPUTER_STEPS). With "window" the app is there, and what comes after it goes on inside the app.
const STEPS = [['opened', 'The line was started there'], ['python', 'Python'], ['program', 'The program of GradHarbour'], ['joined', 'The computer is on the team'], ['window', 'ApplyJet is open there'],
  ['office', 'LibreOffice'], ['claude', 'Claude is installed'], ['login', 'Logged in to Claude or ChatGPT'], ['test', 'Test with a made-up advert']];
const LOOK = 4000;
// Which step comes next. Whoever logged in before there was a window did it in the terminal: that computer has no screen, and never gets one.
const nextOf = (there) => STEPS.find(([step]) => !there[step] && !(step === 'window' && there.login))?.[0];

// What a person does there, in three steps. until: how long the line is good, in words.
export const HOW = (system, until) => [
  { windows: 'Press the Windows key, type PowerShell and open it.', mac: 'Open Terminal. You find it with Cmd and Space.', linux: 'Open Terminal.' }[system],
  'Paste the line and press Enter. It is good once, until ' + until + '.',
  'ApplyJet opens after about a minute. What is missing comes by itself. Log in to Claude there, with your own account.'];

// The system of the device that somebody holds, '' when no line is for it: a phone or a tablet. An iPad says that it is a Mac.
export function systemHere({ userAgent, maxTouchPoints } = navigator) {
  if (/Android|iPhone|iPad|iPod|CrOS/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return '';
  return /Windows/.test(userAgent) ? 'windows' : /Macintosh/.test(userAgent) ? 'mac' : /Linux|X11/.test(userAgent) ? 'linux' : '';
}

// How far the computer of one line is. answer: GET /api/staff/computers. -> { steps: [{ text, tone, small, at }], text, bad, done }. tone: good, now, wait, warn (somebody has to do something) or bad.
export function progress(answer, id, until) {
  const row = answer.joining.find((one) => one.id === id), waits = answer.requests.some((one) => one.id === id), here = row && answer.computers.find((one) => one.name === row.name), stuck = row?.stuck, there = row?.steps || {};
  const next = stuck ? '' : nextOf(there); // nothing goes on while it is stopped or waits
  const steps = [...STEPS.map(([step, text]) => {
    if (stuck?.step === step) return { text, tone: stuck.asks ? 'warn' : 'bad', small: stuck.text };
    if (there[step] && step === 'joined' && waits) return { text, tone: 'warn', small: 'An owner has to allow it. The rest goes on meanwhile.' };
    return { text, tone: there[step] ? 'good' : row && step === next ? 'now' : 'wait', at: there[step] };
  }), { text: 'First sync with GradHarbour', tone: here?.lastSeenAt ? 'good' : there.test ? 'now' : 'wait', at: here?.lastSeenAt }];
  const [text, more] = !row ? (Date.now() > Date.parse(until) ? ['This line is over. Make a new one.', { bad: true, done: true }] : ['Waiting for the computer.'])
    : here?.lastSeenAt && there.test ? [here.label + ' is added and works. You can close this window. Its name can be changed in the list.', { done: true }]
      : waits && there.test ? ['Everything is ready. An owner has to allow it, then it begins by itself. You can close this window.', { done: true }]
        : stuck && !there.window ? (stuck.asks ? ['That computer waits for you.'] : ['It stopped. Put that right on the computer, then make a new line here and paste it there.', { bad: true }])
          : there.window ? [(here?.label || 'The computer') + ' has ApplyJet now. The rest goes on there: More, This computer.']
            : ['It goes on by itself. This takes about a minute.'];
  return { steps, text, ...more };
}

// Looks every four seconds how far it is, until it is done. read() -> GET /api/staff/computers. Returns what ends it.
export function follow(read, id, until, seen) {
  let timer = 0, open = true;
  const look = async () => {
    let now = null;
    try { if (!document.hidden) now = progress(await read(), id, until); } catch { /* the next look tells */ }
    if (!open) return;
    if (now) seen(now);
    if (!now?.done) timer = setTimeout(look, LOOK);
  };
  timer = setTimeout(look, 0);
  return () => { open = false; clearTimeout(timer); };
}

// A computer that somebody began to add and that does not work yet, for a list: { tone, word, text }, or null when the computer on the list tells it itself.
export function joins({ steps, stuck, name }, computers) {
  if (steps.test || computers.some((one) => one.name === name && one.lastSeenAt)) return null;
  const nameOf = (step) => STEPS.find(([key]) => key === step)?.[1] || 'Setting up';
  return stuck?.asks ? { tone: 'warn', word: 'Waits for you', text: stuck.text } : stuck ? { tone: 'bad', word: 'Stopped', text: nameOf(stuck.step) + ': ' + stuck.text }
    : { tone: 'info', word: 'Being added', text: 'Now: ' + nameOf(nextOf(steps) || 'test') + '.' };
}
