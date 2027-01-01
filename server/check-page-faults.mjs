// What a person sees at once and a program does not: a button pulled out of shape, words cut off, two buttons on each other, something beyond the edge, an empty place. Every page of Operations is measured
// (scripts/page-faults.mjs) at the sizes people have: a founder's laptop with its low window first, a small one, tablets, the narrowest phone, a phone lying down. check-pages-steady does the same at 1440 and 390.
// In a real Chrome, with a small team's worth of made-up records (scripts/busy-site.mjs), whose names are as long as in real life, and on a quiet site with next to nothing on it, where the empty places are.
// The pages are taken from the menu itself. On a wide screen each is measured twice: as it opens, and with everything unfolded, because what is unfolded changes how a page lies (an
// alert unfolds itself, 31 December 2026: it squeezed a panel of the Overview to 42 points on the live site, and no made-up site had an alert).
import assert from 'node:assert/strict';

process.env.SLOW ||= '10';
const { openBrowser } = await import('../scripts/browser-probe.mjs');
const { as, makeWorld, worker } = await import('../scripts/data-world.mjs');
const { busy } = await import('../scripts/busy-site.mjs');
const { faultsOf } = await import('../scripts/page-faults.mjs');

const site = async (name, fill = () => {}) => {
  const world = await makeWorld(['use']);
  fill(world);
  Object.assign(world.env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'made-up', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'made-up' }); // the site can connect mailboxes, as the live one can
  return openBrowser('page-faults-' + name, { worker, env: world.env, people: { owner: as('owner') } });
};
const browser = await site('busy', busy);
if (!browser) { console.log('SKIP every button of Operations keeps its shape: no Chrome here'); process.exit(0); }

const go = async (view, page) => { await view.run(`location.hash = '#${page}'; 1`); await view.until(`[...document.querySelectorAll('.s-view.is-active')].map((one) => one.id).join() === '${page}' && !document.querySelector('.is-filling')`, page); await view.quiet(); };
const found = [];
const everyPage = async (on, kind, width, height) => {
  const view = await on.open('owner', '/staff', { width, height, phone: width < 700 });
  await view.quiet();
  const pages = await view.run("[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((one) => one.hash.slice(1))");
  assert.ok(pages.length > 15, 'the menu has its pages');
  for (const page of pages) {
    await go(view, page);
    // With everything unfolded a long column may stand beside a short one, so then only what is wrong with a panel itself counts.
    const measure = async (how) => found.push(...(await view.run(faultsOf(page))).filter((one) => !how || !one.startsWith('under ')).map((one) => `${kind}, ${width} by ${height}, ${page}${how}: ${one}`));
    await measure('');
    if (width < 1000 || !await view.run(`(() => { const folds = [...document.querySelectorAll('#${page} details:not([open])')].filter((one) => one.checkVisibility()); for (const one of folds) one.open = true; return folds.length; })()`)) continue;
    await view.quiet();
    await measure(' unfolded');
  }
  assert.deepEqual(view.problems, [], 'no page has a problem');
  await view.close();
};
for (const [width, height] of [[1536, 639], [1280, 800], [1024, 768], [820, 1180], [360, 740], [844, 390]]) await everyPage(browser, 'busy', width, height);
let few = null;
const quiet = await site('quiet', (world) => { few = world; });
for (const [width, height] of [[1536, 639], [1280, 800]]) await everyPage(quiet, 'quiet', width, height);
// "Email the team" stands under the shorter column of the page Team: beside few computers on their side, beside more of them on the other. While somebody looks it stays where it is, also when the
// list grows; it goes over with the next visit.
{
  const view = await quiet.open('owner', '/staff', { width: 1536, height: 639 }), under = () => view.run("(() => { const at = (id) => Math.round(document.getElementById(id).getBoundingClientRect().left), one = at('team-email'); return one === at('computers') ? 'computers' : one === at('access') ? 'access' : 'nothing'; })()");
  await view.quiet();
  await go(view, 'team');
  assert.equal(await under(), 'computers', 'beside no computer it stands on their side');
  for (const [name, mark] of [['olga-desk', 'a'], ['sam-laptop', 'b']]) few.put(`INSERT INTO agent_keys (name, key_hash, created_by, created_at, holder, label, system) VALUES ('${name}', '${mark.repeat(64)}', 'owner@example.com', '2026-07-01T10:00:00.000Z', 'owner@example.com', '${name.toUpperCase()}', 'windows')`);
  await view.run("import('/staff-computers.js').then(({ openComputers }) => openComputers()).then(() => 1)");
  await view.sees('#computer-list', 'SAM-LAPTOP');
  assert.equal(await under(), 'computers', 'nothing goes over while somebody looks');
  await go(view, 'settings');
  await go(view, 'team');
  assert.equal(await under(), 'access', 'the next time it stands on the other side');
  assert.deepEqual(await view.run(faultsOf('team')), [], 'and no place is empty');
  await view.goto('/staff#computers');
  await view.sees('#computer-list', 'SAM-LAPTOP');
  await view.until("Math.round(document.getElementById('team-email').getBoundingClientRect().left) === Math.round(document.getElementById('access').getBoundingClientRect().left)", 'so it does when a link leads straight here');
  await view.close();
}
await quiet.close();
assert.deepEqual(found, [], 'every page looks right');

// The measuring itself: each kind of fault, made on purpose, is named.
{
  const view = await browser.open('owner', '/staff#control', { width: 1536, height: 639 });
  await view.quiet();
  const after = async (rules) => { await view.run(`globalThis.wrong ||= new CSSStyleSheet(); wrong.replaceSync(${JSON.stringify(rules)}); document.adoptedStyleSheets = [wrong]; 1`); return (await view.run(faultsOf('control'))).join(' | '); };
  assert.equal(await after(''), '', 'Control is right to start with');
  assert.match(await after('html body.staff-page .ctl-strip { align-items: stretch !important; height: 97px !important; }'), /to decide" is pulled out of shape: \d+ by \d+/, 'a row that pulls its buttons');
  assert.match(await after('html body.staff-page .ctl-strip button { overflow: hidden !important; width: 40px !important; min-width: 0 !important; }'), /to decide" is cut off: \d+ in 40/, 'words longer than their button');
  assert.match(await after('html body.staff-page .ctl-strip button + button { margin-left: -60px !important; }'), /lie on each other/, 'two buttons on each other');
  assert.match(await after('html body.staff-page .ctl-strip { transform: translateX(3000px) !important; }'), /stands beyond the edge/, 'a button beyond the edge');
  assert.match(await after('html body.staff-page #control .portal-panel, html body.staff-page #control .portal-panel * { padding-left: 0 !important; margin-left: 0 !important; }'), /touches the edge of its box/, 'words at the edge of their box');
  assert.match(await after('html body.staff-page #control .portal-panel { width: 42px !important; }'), /is squeezed to 42 points/, 'a panel without room');
  assert.match(await after('html body.staff-page #control .portal-panel { padding-bottom: 300px !important; }'), /ends with \d+ points of nothing/, 'an empty place at the end of a panel');
  assert.match(await after('html body.staff-page #control .portal-panel :is(h2, h3) { position: relative !important; left: 3000px !important; }'), /runs over the edge of its box/, 'words beyond their panel');
  // A name under a column may be wider than the column, as long as it keeps off the next name.
  const graph = (names) => view.run(`(() => {
    const make = (tag, name, ...kids) => { const one = document.createElement(tag); one.className = name; one.append(...kids); return one; }, plot = make('ol', 'ch-plot', ...${JSON.stringify(names)}.map((name) => make('li', '', make('button', 'ch-cell', make('span', 'ch-label', name)))));
    plot.style.setProperty('--n', 2); plot.style.width = '100px';
    document.getElementById('made-up')?.remove(); const stage = make('div', 'ch-stage', plot); stage.id = 'made-up'; document.querySelector('#control .portal-panel').append(stage); return 1;
  })()`).then(() => after(''));
  assert.equal(await graph(['', 'This week']), '', 'a name wider than its column, beside an empty one');
  assert.match(await graph(['Last week', 'This week']), /"Last week" and "This week" touch each other under a graph/, 'two names without room');
  await view.run("document.getElementById('made-up').remove()");
  for (const words of ['[object Object]', 'since undefined', 'NaN %', 'To null']) {
    assert.match(await view.run(`(() => { const one = document.createElement('p'); one.id = 'made-up'; one.textContent = ${JSON.stringify(words)}; document.querySelector('#control .portal-panel').append(one); return 1; })()`).then(() => after('')), /"[^"]+" is no word that a person writes/, words);
    await view.run("document.getElementById('made-up').remove()");
  }
  await view.close();
}
await browser.close();
console.log('PASS every button, field, tab and title of Operations keeps its shape on six screens, and the measuring finds what is wrong');
