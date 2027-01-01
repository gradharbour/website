import assert from 'node:assert/strict';
import { fillApp } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, worker } from '../scripts/data-world.mjs';

// The ApplyJet app draws its parts again whenever something moved, every few seconds and also while somebody presses (dist/staff-app-kit.js, "A press and a page that moves"). Here the two
// meet on purpose, in a real Chrome: a press does all of its work first, and a press on something that came under the finger a moment ago does not count. Nobody in it is real.
const site = await makeWorld(['use']);
await fillApp(site);
const browser = await openBrowser('the presses in the app', { worker, env: site.env, people: { owner: as('owner') } });
if (!browser) { console.log('Skipped the presses in the app: no Chrome on this computer.'); process.exit(0); }
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); }), quoted = JSON.stringify;
try {
  const page = await browser.open('owner', '/staff/app#customers', { width: 1536, height: 780 });
  await page.sees('.top .doing span'); await page.quiet();
  // A part of its own, drawn with the pieces of the app, over everything else: draw(n) draws it again, with other rows or in another order.
  await page.run(`(async () => { const { el, button, fold, place, sheet, sure } = await import('/staff-app-kit.js'), box = el('div', { id: 'try' });
    for (const [name, value] of Object.entries({ position: 'fixed', inset: '80px auto auto 40px', width: '460px', 'z-index': 50, background: 'canvas', padding: '10px' })) box.style.setProperty(name, value);
    document.body.append(box); globalThis.heard = []; Object.assign(globalThis, { sheet, sure, el });
    globalThis.draw = (n, rows = ['Aldermoor', 'Brindlewick', 'Calder']) => place(box, [n, rows], () => [
      el('form', { on: () => { heard.push('sent'); } }, el('fieldset', { class: 'ask' }, ['One month', 'Two months'].map((word) => el('label', { class: 'pick' }, el('input', { type: 'radio', name: 'notice', value: word, onchange: () => heard.push(word) }), el('span', { text: word })))), el('button', { type: 'submit', class: 'btn main', text: 'Fill it in' })),
      fold('More', el('p', { text: 'What is in it' })),
      el('ul', {}, rows.map((name) => el('li', { 'data-job': name }, el('b', { text: name }), button('Approve', 'main', () => heard.push('approved ' + name)), button('Open', 'soft', () => heard.push('opened ' + name)))))]);
    draw(1); })()`);
  const heard = () => page.run('heard.splice(0)'), spotOf = (css, text) => page.run(`(() => { const { left, top, width, height } = sight(${quoted(css)}, ${quoted(text)}).getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`);
  const mouse = (type, spot, clickCount = 1) => page.ask('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount }), row = (name) => `#try [data-job=${name}] button`, said = () => page.run("document.querySelector('#app-toast:not([hidden])')?.textContent || ''");
  const press = async (spot, during = null, clicks = 1) => { await mouse('mouseMoved', spot); await mouse('mousePressed', spot, clicks); await during?.(); await mouse('mouseReleased', spot, clicks); await wait(90); };
  let n = 1;
  const again = (rows) => page.run(`draw(${n += 1}${rows ? ', ' + quoted(rows) : ''})`), calm = () => wait(350);

  // ---------- The part wants to be drawn again while the button is down: the press does its work first ----------
  await calm(); await press(await spotOf('#try label', 'Two months'), again);
  assert.deepEqual(await heard(), ['Two months'], 'a choice is made although news came during the press');
  await calm(); await press(await spotOf('#try button', 'Fill it in'), again);
  assert.deepEqual(await heard(), ['sent'], 'a form goes out although news came during the press');
  await calm(); await press(await spotOf('#try summary', 'More'), again);
  assert.equal(await page.run("document.querySelector('#try details').open"), true, 'a fold opens although news came during the press');
  assert.equal(await page.run(`draw(${n})`), false, 'and what waited was drawn right after it');

  // ---------- What stood there a moment ago ----------
  // A row above goes away, and the next one comes under the pointer. Nobody sees that in the same moment: the press was meant for the row that went, so it does not count, and the app says so.
  await calm(); const there = await spotOf(row('Brindlewick'), 'Approve'); await mouse('mouseMoved', { x: 2, y: 2 });
  await again(['Aldermoor', 'Calder']); await press(there);
  assert.deepEqual([await heard(), await said()], [[], 'The page moved just then. Press again.']);
  await calm(); await press(there); assert.deepEqual([await heard(), await said()], [['approved Calder'], ''], 'a moment later it is seen, and counts');
  // Something new where nothing stood before is no aim either. What stands where it stood counts at once, also when it was drawn anew.
  await again(['Aldermoor', 'Calder', 'Dunmarrow']); await press(await spotOf(row('Dunmarrow'), 'Open')); assert.deepEqual(await heard(), []);
  await calm(); await again(['Aldermoor', 'Calder', 'Everleigh']); await press(await spotOf(row('Calder'), 'Open')); assert.deepEqual(await heard(), ['opened Calder']);
  // What stands there long enough counts, although something else went on moving meanwhile.
  await calm(); await again(['Aldermoor', 'Calder', 'Everleigh', 'Fennimore']); await wait(150); await page.run("import('/staff-app-kit.js').then(({ moves }) => moves())"); await wait(180); await press(await spotOf(row('Fennimore'), 'Open')); assert.deepEqual(await heard(), ['opened Fennimore']);
  // The second half of a double click says nothing. A key and a press by a program always count: they name what they press.
  await calm(); await page.run("document.getElementById('app-toast')?.remove(); 1"); await again(['Calder', 'Everleigh']); await press(await spotOf(row('Calder'), 'Approve'), null, 2); assert.deepEqual([await heard(), await said()], [[], '']);
  await again(['Everleigh']); await page.run(`document.querySelector('${row('Everleigh')}').click()`); assert.deepEqual(await heard(), ['approved Everleigh']);
  // The press of this check itself is the one of a person: what did not count is pressed again.
  await again(['Aldermoor', 'Everleigh']); await page.click(row('Everleigh'), 'Approve'); assert.deepEqual(await heard(), ['approved Everleigh']);
  // A question over the page: the second half of a double click never says yes.
  await calm(); await page.run("sure('Send 12 emails?', 'They go out at once.', 'Send').then((yes) => heard.push(yes ? 'yes' : 'no')); 1"); await wait(60);
  const yes = await spotOf('dialog button', 'Send'); await press(yes, null, 2); await wait(60); assert.deepEqual(await heard(), []); await calm(); await press(yes); await wait(60); assert.deepEqual(await heard(), ['yes']); // calm: the question has to stand there for 0.3 s as well
  await page.run("document.getElementById('try').remove(); 1");

  // ---------- "Your turn": what somebody reads stays, whatever comes in front of it ----------
  const shown = () => page.text('.turn .what'), news = async () => { site.add('staff_activity', { tracking_id: 'made-up', actor_kind: 'staff', actor_id: 'owner', actor_email: 'owner@example.com', action: 'Tailored CV added', subject_id: 'made-up', occurred_at: iso(0) }); await page.run("window.dispatchEvent(new Event('online'))"); };
  await page.sees('.turn'); await page.click('[aria-label="Your turn"] .filter .btn', 'CVs'); await page.sees('.turn[data-kind=decide]');
  const before = await shown(), number = Number(await page.text('[aria-label=\"Your turn\"] .count')), low = site.row("SELECT v.id FROM applydesk_queue q JOIN matches m ON m.id = q.match_id JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE q.state = 'ready-to-decide' AND v.ats_score < 85 LIMIT 1");
  assert.ok(low, 'a role whose CV is not good enough yet');
  site.put('UPDATE application_cv_versions SET ats_score = 100 WHERE id = ?', low.id); await news();
  await page.until(`Number(document.querySelector('[aria-label=\"Your turn\"] .count').textContent) === ${number + 1}`, 'one more waits'); await page.quiet();
  assert.equal(await shown(), before, 'a better one that came in front of it does not take its place');
  // ---------- An answer that moves the whole page while the button is down ----------
  // The server is away, and the line that says so comes in above everything: after the press, not under it.
  const filter = '[aria-label="Your turn"] .filter .btn', on = () => page.run(`document.querySelector('${filter}[aria-pressed=true]').textContent`), ask = () => page.run("window.dispatchEvent(new Event('online'))");
  assert.match(await on(), /CVs/); browser.answer('owner', 'GET /api/staff/app/pulse', 503, { error: 'Made-up trouble.' }); await wait(3200); page.requests.length = 0;
  await press(await spotOf(filter, 'All'), async () => { await ask(); await page.quiet(); await wait(120); assert.ok(page.requests.some((one) => one.startsWith('GET /api/staff/app/pulse'))); });
  assert.match(await on(), /All/); await page.sees('.trouble', 'Made-up trouble.');
  browser.answer('owner', 'GET /api/staff/app/pulse'); page.problems.length = 0;
  assert.deepEqual(page.problems, []);
  console.log('Presses in the app: a press does its work before its part is drawn again; what came under the finger a moment ago does not count; "Your turn" keeps what somebody reads.');
} finally { await browser.close(); }
