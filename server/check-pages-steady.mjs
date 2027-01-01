// Every page of Operations opens still and without asking for anything twice. The pages are taken from the menu itself, so a new one is checked without a word about it here.
// In a real Chrome, with a small team's worth of made-up records (scripts/busy-site.mjs) and with every answer 80 ms late, as over a real connection.
//   first visit    the page before stays until the new one is drawn, so nothing moves before one's eyes; the menu shows the new one at once
//   second visit   nothing moves either
//   a slow server  the new page comes after half a second at the latest, with its name; the rest follows in one go, so nothing moves then either
//   in a hurry     three presses one after the other end on the last page, alone
//   one customer   each tab of their window opens still too, whichever answer comes last
import assert from 'node:assert/strict';

process.env.SLOW ||= '80';
const { openBrowser } = await import('../scripts/browser-probe.mjs');
const { as, makeWorld, worker } = await import('../scripts/data-world.mjs');
const { busy } = await import('../scripts/busy-site.mjs');
const { faultsOf } = await import('../scripts/page-faults.mjs');

const world = await makeWorld(['use']);
busy(world);
Object.assign(world.env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'made-up', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'made-up' }); // the site can connect mailboxes, as the live one can
const browser = await openBrowser('pages-steady', { worker, env: world.env, people: { owner: as('owner') } });
if (!browser) { console.log('SKIP the pages of Operations open still: no Chrome here'); process.exit(0); }

// What moves without a press is counted by the browser itself; 0.01 is a line of text that shifts by a few points.
const WATCH = `globalThis.moved = []; const nameOf = (node) => { const one = node?.nodeType === 1 ? node : node?.parentElement; return one ? one.tagName.toLowerCase() + (one.id ? '#' + one.id : '') + '.' + String(one.className).trim().split(/\\s+/)[0] : '?'; };
  new PerformanceObserver((list) => { for (const one of list.getEntries()) moved.push({ value: one.value, tab: one.sources.some(({ node }) => { const part = node?.nodeType === 1 ? node : node?.parentElement; return part?.closest('.cd-ws-body') && !part.closest('.cvs-open'); }), what: one.sources.slice(0, 3).map((part) => nameOf(part.node) + ' ' + Math.round(part.previousRect.y) + ' > ' + Math.round(part.currentRect.y)).join(', ') }); }).observe({ type: 'layout-shift', buffered: true }); 1`;
const settled = 'new Promise((done) => setTimeout(() => { const all = moved; moved = []; done(all); }, 120))';
const names = { active: "[...document.querySelectorAll('.s-view.is-active')].map((one) => one.id + (one.classList.contains('is-coming') ? ' comes' : '')).join(', ')", marked: "document.querySelector('#staff-tabs a[aria-current]')?.hash.slice(1)" };
const moves = async (view, counts = () => true) => { const all = (await view.run(settled)).filter(counts), sum = all.reduce((n, one) => n + one.value, 0); return sum < 0.01 ? '' : sum.toFixed(3) + ': ' + all.map((one) => one.what).join(' | '); };
const go = async (view, page) => { await view.run(`location.hash = '#${page}'; 1`); await view.until(`${names.active} === '${page}' && !document.querySelector('.is-filling')`, page); await view.quiet(); };

for (const [shape, size, title] of [['a computer', { width: 1440, height: 900 }, '28px'], ['a phone', { width: 390, height: 844, phone: true }, '24px']]) {
  const view = await browser.open('owner', '/staff', size);
  await view.ask('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  await view.goto('/staff');
  await view.quiet();
  assert.equal(await moves(view), '', `Operations, opened on ${shape}, moves`);
  const pages = await view.run("[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((one) => one.hash.slice(1))");
  assert.ok(pages.length > 15, 'the menu has its pages');
  for (const visit of ['first', 'second']) {
    for (const page of pages) {
      const from = view.requests.length, what = `${page}, ${visit} visit on ${shape},`;
      await go(view, page);
      let moved = await moves(view);
      const asked = view.requests.slice(from).filter((one) => one.startsWith('GET /api/')), twice = asked.filter((one, at) => asked.indexOf(one) !== at);
      assert.deepEqual(twice, [], what + ' asks for something twice');
      assert.ok(await view.run('document.documentElement.scrollWidth <= innerWidth'), what + ' is wider than the window');
      assert.deepEqual(await view.run(faultsOf(page)), [], what + ' does not look right');
      const head = await view.run(`(() => { const one = [...document.querySelectorAll('#${page} h2')].find((node) => node.checkVisibility()); return one && getComputedStyle(one).fontSize; })()`);
      assert.equal(head, title, what + ' has a title of the same size as every other page');
      // A page comes after half a second whatever is missing, and a computer that is busy with other work can need longer. So one that moved is opened anew: what is wrong with it moves each time.
      for (let more = 2; moved && more; more -= 1) {
        await view.goto('/staff');
        await view.quiet();
        await moves(view);
        await go(view, page);
        moved = await moves(view);
      }
      assert.equal(moved, '', what + ' moves');
    }
  }
  assert.deepEqual(view.problems, [], 'no page has a problem');
  await view.close();
}

// A slow server: the menu answers the press at once, the page before stays where it was and can be read, and after half a second the new one is there with what it has, from its top.
{
  const view = await browser.open('owner', '/staff#today', { width: 1440, height: 900 });
  await view.quiet();
  browser.late('owner', 'GET /api/staff/data', 1500);
  await view.until('(scrollTo(0, 300), Math.round(scrollY) === 300)', 'the page is there, and long enough to stand in its middle');
  // Where the window stands is part of what is seen: Chrome goes to the part an address names, and must not take the page before along.
  const seen = await view.run(`new Promise((done) => { const from = performance.now(), told = []; document.querySelector('#staff-tabs a[href="#database"]').click();
    const look = () => { const now = ${names.active} + ' at ' + Math.round(scrollY), at = performance.now() - from; if (told.at(-1)?.now !== now) told.push({ now, marked: ${names.marked}, at }); if (at > 900) done(told); else setTimeout(look, 5); }; setTimeout(look, 5); })`);
  assert.deepEqual(seen.map((one) => one.now), ['today, database comes at 300', 'database at 0'], 'the page before stays where it is, then the new one stands alone: ' + JSON.stringify(seen));
  assert.equal(seen[0].marked, 'database', 'the menu shows the new page at once');
  assert.ok(seen[1].at > 300 && seen[1].at < 1200, 'a slow answer holds the page for half a second: ' + Math.round(seen[1].at) + ' ms');
  const shown = `(({ children: [first] }) => [first.firstElementChild, first.lastElementChild].map((one) => getComputedStyle(one).opacity))(document.getElementById('database'))`;
  assert.deepEqual(await view.run(shown), ['1', '0'], 'it shows its name, and not what is still being drawn');
  await view.until(shown + ".join() === '1,1'", 'the rest of the page');
  browser.late('owner', 'GET /api/staff/data');
  await view.quiet();
  // A link to a part of a page (the emails under Growth): what stands above it comes later, and the window goes there again.
  browser.late('owner', '*', 700);
  await view.run("location.hash = '#mailings'; 1");
  await view.until(`${names.active} === 'growth' && !document.querySelector('.is-filling')`, 'Growth');
  await view.until("(({ top }) => top >= 0 && (top < 200 || scrollY + innerHeight >= document.documentElement.scrollHeight - 2))(document.getElementById('mailings').getBoundingClientRect())", 'the part that was asked for');
  browser.late('owner', '*');
  await view.quiet();
  // Three presses in a hurry. The last one counts, and no page is left half open.
  await view.run("location.hash = '#growth'; setTimeout(() => { location.hash = '#team'; }, 40); setTimeout(() => { location.hash = '#contacts'; }, 90); 1");
  await view.until(`${names.active} === 'contacts' && ${names.marked} === 'contacts'`, 'the last of three pages');
  await view.quiet();
  assert.equal(await view.run(names.active), 'contacts', 'one page is open');
  // The page before gives the keyboard up at once, so the new one can take it. Who turns back before the new one is there has it where it was.
  await view.goto('/staff');
  await view.goto('/staff#today');
  await view.quiet();
  browser.late('owner', 'GET /api/staff/data', 1500);
  assert.deepEqual(await view.run(`(async () => { const one = [...document.querySelectorAll('#today button')].find((node) => node.checkVisibility()), told = []; one.focus();
    for (const page of ['today', 'database', 'today']) { if (location.hash !== '#' + page) location.hash = '#' + page; await new Promise((done) => setTimeout(done, 70)); told.push(document.activeElement === one ? 'the button' : document.activeElement.tagName); }
    return told; })()`), ['the button', 'BODY', 'the button'], 'the keyboard, on the way to a page and back again');
  browser.late('owner', 'GET /api/staff/data');
  await view.quiet();
  // Overview, opened from a page that belongs to it as well (Pipeline), draws what it asked for.
  await view.goto('/staff#pipeline');
  await view.quiet();
  await view.run("location.hash = '#today'; 1");
  await view.until(`${names.active} === 'today'`, 'Overview');
  await view.quiet();
  assert.ok((await view.text('#today')).includes('Applications and answers by week'), 'Overview shows what it asked for');
  assert.deepEqual(view.problems, []);
  await view.close();
}

// Every page with a server that needs 0.7 seconds for each answer, on a computer and a phone at the same time.
browser.late('owner', '*', 700);
await Promise.all([{ width: 1440, height: 900 }, { width: 390, height: 844, phone: true }].map(async (size) => {
  const view = await browser.open('owner', '/staff', size);
  await view.ask('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  await view.goto('/staff');
  await view.quiet();
  await moves(view);
  for (const page of await view.run("[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((one) => one.hash.slice(1))")) {
    await go(view, page);
    await view.until("!document.querySelector('.is-filling')", page + ' with all it has');
    assert.equal(await moves(view), '', page + ' moves when the server is slow, ' + size.width + ' wide');
  }
  assert.deepEqual(view.problems, []);
  await view.close();
}));
browser.late('owner', '*');

// The window of one customer, each of its tabs, on a phone and a tablet. The answers come in the opposite order, one after the other: what stands on top of a tab is there last, and nothing moves away under a finger.
// Only what is in the tab counts: the page behind the window cannot be pressed, and the CV that stands open beside the list waits for its file, which does not exist here.
{
  const TABS = ['overview', 'jobs', 'timeline', 'details', 'services', 'resume', 'emails', 'account'];
  const views = await Promise.all([{ width: 390, height: 844, phone: true }, { width: 820, height: 1180, phone: true }].map(async (size) => {
    const view = await browser.open('owner', '/staff', size);
    await view.ask('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
    return Object.assign(view, { size });
  }));
  let visit = 0;
  const opens = (tab, how) => Promise.all(views.map(async (view) => {
    const from = view.requests.length;
    await view.goto(`/staff?${visit += 1}#customers?customer=busy-1&tab=${tab}`);
    await view.sees('.cd-ws-body');
    await view.quiet();
    assert.equal(await moves(view, (one) => one.tab), '', `${tab} of a customer moves ${how}, ${view.size.width} wide`);
    return [...new Set(view.requests.slice(from).map((one) => one.split('?')[0]).filter((one) => one.startsWith('GET /api/staff/') && (one.includes('/busy-1') || one.endsWith('/board'))))];
  }));
  for (const tab of TABS) {
    const [asked] = await opens(tab, 'as it opens');
    assert.ok(asked.length, tab + ' asks for something');
    asked.forEach((one, at) => browser.late('owner', one, (asked.length - at) * 200));
    await opens(tab, 'when its first answer comes last');
    for (const one of asked) browser.late('owner', one);
  }
  for (const view of views) { assert.deepEqual(view.problems.filter((one) => !/ 404 .*\/cv\/ver-/.test(one)), []); await view.close(); }
}

// The mouse rests on the name of a page: what the page asked the last time is asked before the press. Nothing opens by that, and nothing is asked twice.
{
  const view = await browser.open('owner', '/staff', { width: 1440, height: 900 }), name = '#staff-tabs a[href="#database"]';
  await view.quiet();
  await go(view, 'database');
  const learnt = JSON.parse(await view.run("localStorage.getItem('gh-first-asks')")).database.map((path) => 'GET ' + path);
  assert.ok(learnt.includes('GET /api/staff/data'), 'the browser wrote down what the page asked: ' + learnt);
  const rest = async () => { // the page is loaded anew, and the mouse goes to the name
    await view.goto('/staff');
    await view.quiet();
    const from = view.requests.length, { x, y } = await view.run(`(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(document.querySelector('${name}').getBoundingClientRect())`);
    await view.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 400 });
    await view.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    return () => view.requests.slice(from).filter((one) => one.startsWith('GET /api/'));
  };
  const until = async (what, test) => { for (let i = 0; i < 250; i += 1) { if (test()) return; await new Promise((done) => setTimeout(done, 20)); } assert.fail(what); };
  let asked = await rest();
  await until('the questions go out before the press', () => learnt.every((one) => asked().includes(one)));
  await view.quiet();
  assert.equal(await view.run(names.active), 'my-work', 'resting on a name opens nothing');
  browser.late('owner', 'GET /api/staff/data', 3000); // whoever asks now waits: the page has its answer already
  await view.click(name);
  await view.until(`${names.active} === 'database'`, 'the page');
  assert.match(await view.text('#database'), /records/, 'the page is there with what it shows');
  assert.deepEqual(asked().filter((one, at, all) => all.indexOf(one) !== at), [], 'no question goes out twice');
  browser.late('owner', 'GET /api/staff/data');
  // The early question failed: the page asks itself.
  browser.answer('owner', 'GET /api/staff/data', 503, { error: 'A synthetic fault.' });
  asked = await rest();
  await until('the question that fails', () => asked().includes('GET /api/staff/data'));
  await view.quiet();
  browser.answer('owner', 'GET /api/staff/data');
  await view.click(name);
  await view.until("/records/.test(document.getElementById('database').innerText)", 'what the page asked itself');
  await view.close();
}

// The log-in ended while the page was opening: what it says then has the whole width, without an empty place for a menu.
{
  browser.answer('owner', 'GET /api/session', 200, { user: null });
  const view = await browser.open('owner', '/staff', { width: 1440, height: 900 });
  await view.sees('#staff-signin', 'Log in');
  const { left, right } = await view.run("(({ left, right }) => ({ left, right: innerWidth - right }))(document.getElementById('main').getBoundingClientRect())");
  assert.ok(Math.abs(left - right) < 20, `what it says stands in the middle: ${left} at the left, ${right} at the right`);
  await view.close();
}

await browser.close();
console.log('PASS every page of Operations opens still, on a computer and on a phone, with answers that come late');
process.exit(0);
