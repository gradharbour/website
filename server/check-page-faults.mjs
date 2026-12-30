// What a person sees at once and a program does not: a button pulled out of shape, words cut off, two buttons on each other, something beyond the edge. Every page of Operations is measured
// (scripts/page-faults.mjs) at the sizes people have: a founder's laptop with its low window first, a small one, tablets, the narrowest phone, a phone lying down. check-pages-steady does the same at 1440 and 390.
// In a real Chrome, with a small team's worth of made-up records (scripts/busy-site.mjs), whose names are as long as in real life. The pages are taken from the menu itself.
import assert from 'node:assert/strict';

process.env.SLOW ||= '10';
const { openBrowser } = await import('../scripts/browser-probe.mjs');
const { as, makeWorld, worker } = await import('../scripts/data-world.mjs');
const { busy } = await import('../scripts/busy-site.mjs');
const { faultsOf } = await import('../scripts/page-faults.mjs');

const world = await makeWorld(['use']);
busy(world);
Object.assign(world.env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'made-up', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'made-up' }); // the site can connect mailboxes, as the live one can
const browser = await openBrowser('page-faults', { worker, env: world.env, people: { owner: as('owner') } });
if (!browser) { console.log('SKIP every button of Operations keeps its shape: no Chrome here'); process.exit(0); }

const go = async (view, page) => { await view.run(`location.hash = '#${page}'; 1`); await view.until(`[...document.querySelectorAll('.s-view.is-active')].map((one) => one.id).join() === '${page}'`, page); await view.quiet(); };
const found = [];
for (const [width, height] of [[1536, 639], [1280, 800], [1024, 768], [820, 1180], [360, 740], [844, 390]]) {
  const view = await browser.open('owner', '/staff', { width, height, phone: width < 700 });
  await view.quiet();
  const pages = await view.run("[...document.querySelectorAll('#staff-tabs a:not([hidden])')].map((one) => one.hash.slice(1))");
  assert.ok(pages.length > 15, 'the menu has its pages');
  for (const page of pages) {
    await go(view, page);
    found.push(...(await view.run(faultsOf(page))).map((one) => `${width} by ${height}, ${page}: ${one}`));
  }
  assert.deepEqual(view.problems, [], 'no page has a problem');
  await view.close();
}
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
  await view.close();
}
await browser.close();
console.log('PASS every button, field, tab and title of Operations keeps its shape on six screens, and the measuring finds what is wrong');
