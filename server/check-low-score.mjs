// A lowest ATS score of 75 or 80 for one customer (docs/APPLYJET-APP.md, "The lowest score"), with made-up customers (scripts/app-world.mjs): Lena has one, Otto has not.
//   1. only an owner gives it, to one customer: not to everybody, not to many, and copying the settings of a customer does not bring it along
//   2. a CV between the two scores goes the whole way for Lena (uploaded, the door, the form, the application written down) and nowhere for Otto
//   3. an admin may take it away, and from then on it is 85 again
//   4. the pages say the score of the customer they are about
//   node server/build.mjs && node --no-warnings --import ./scripts/d1-limits.mjs server/check-low-score.mjs
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { as, makeWorld, worker, origin, iso, day } from '../scripts/data-world.mjs';
import { fillApp } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { faultsOf } from '../scripts/page-faults.mjs';
import { SCORERS, tooLow } from '../dist/staff-scores.js';

const ROOMS = '/api/staff/app/rooms', E = '/api/staff/engine', own = (id) => '/api/staff/candidates/' + id + '/engine', names = ['found', 'cv', 'apply', 'you', 'sent'], hex = () => randomBytes(16).toString('hex');
const applying = { services: ['application-support'], running: 1, cap: 12, facts: 'confirmed', goal: 5, pass: 'auto', real: true };
const site = await makeWorld(['use']), { call, count, put, add, row, rows, env } = site;
await fillApp(site, [{ ...applying, id: 'lena', name: 'Lena Lower', decide: [77, 74], low: [76] }, { ...applying, id: 'otto', name: 'Otto Usual', decide: [90, 77] }, { ...applying, id: 'mona', name: 'Mona More', decide: [] }]);
const role = (customer, score, n = 0) => rows('SELECT m.id, m.url, m.review_cv_id AS cv FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.candidate_id = ? AND v.ats_score = ? ORDER BY m.rowid', customer, score)[n];
const saved = (id) => JSON.parse(row('SELECT settings_json AS json FROM engine_settings WHERE candidate_id = ?', id)?.json || '{}')['resume.limits.ats'];
const version = async (id) => (await call(own(id))).version;
const change = async (id, settings, { who = 'owner', status = 200 } = {}) => call(own(id), { method: 'PUT', who, data: { version: await version(id), change: settings } }, status);
const lowest = (value) => ({ settings: { 'resume.limits.ats': value } });

// A computer of the team, for everybody.
const key = 'gha_' + 'l'.repeat(43);
add('agent_keys', { name: 'pc-low', label: 'Computer', scope: 'all', key_hash: createHash('sha256').update(key).digest('hex'), holder: 'owner@example.com', works: 'auto', created_by: 'owner@example.com', created_at: iso(-10) });
const agent = async (path, { method = 'GET', data, body, headers = {} } = {}, status = 200) => {
  const answer = await worker.fetch(new Request(origin + path, { method, headers: { authorization: 'Bearer ' + key, 'CF-Connecting-IP': '198.51.100.7', ...(data ? { 'content-type': 'application/json' } : {}), ...headers }, body: data ? JSON.stringify(data) : body }), env, { waitUntil() {} }), text = await answer.text();
  assert.equal(answer.status, status, `${method} ${path}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
};
const mail = (id) => row('SELECT email FROM candidates WHERE id = ?', id).email;
let copies = 0;
const PDF = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n';
const upload = async (customer, { url }, score, status) => {
  const who = { candidateId: customer, email: mail(customer) }, body = Buffer.from(PDF + '\n'.repeat(copies += 1)), sha = createHash('sha256').update(body).digest('hex');
  await agent('/api/agent/leases', { method: 'POST', data: { ...who, stage: 'tailor', seconds: 3600 } }, 200);
  const answer = await agent('/api/agent/cv', { method: 'PUT', body, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(), 'x-candidate-id': customer, 'x-candidate-email': who.email, 'x-job-url': url, 'x-content-sha256': sha, 'x-ats-score': String(score), 'x-filename': 'cv.pdf' } }, status);
  return { ...answer, sha };
};

// ---------- 1. Who gives it, and to whom ----------
{
  for (const low of [74, 70, 60, 0, 79, 100]) assert.match((await change('lena', lowest(low), { status: 422 })).error, /The lowest ATS score is one of 75, 80, 85, 90, 95/, String(low));
  assert.match((await change('lena', lowest(75), { who: 'admin', status: 403 })).error, /^Only an owner sets a lowest ATS score under 85/);
  assert.equal(saved('lena'), undefined, 'nothing was saved');
  const given = await change('lena', lowest(75));
  assert.deepEqual([given.own['resume.limits.ats'], given.settings['resume.limits.ats'], given.settings['resume.limits.aim'], given.odd], [75, 75, 90, {}]);
  assert.equal(row("SELECT actor_email AS who FROM staff_activity WHERE action = 'Changed the engine settings' AND candidate_id = 'lena'").who, 'owner@example.com', 'the log says who');

  // Not to everybody, not to many, and it is not copied.
  const all = await call(E + '/defaults'), many = { customers: [{ id: 'otto', version: await version('otto') }], change: lowest(75) };
  assert.match((await call(E + '/defaults', { method: 'PUT', data: { version: all.version, change: { customer: { 'resume.limits.ats': 75 } } } }, 422)).error, /one of 85, 90, 95\. Only an owner sets a lower one, for one customer/);
  assert.match((await call(E + '/bulk', { data: many }, 422)).error, /for one customer/);
  put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('engine', ?, 'made-up', ?)", JSON.stringify({ customer: { 'resume.limits.ats': 75 } }), iso(0));
  assert.equal((await call(own('otto'))).settings['resume.limits.ats'], 85, 'written for everybody by another way, it counts for nobody');
  put("DELETE FROM crm_settings WHERE key = 'engine'");
  await change('lena', { settings: { 'gh.skills': 4 } }, { who: 'admin' });
  assert.equal(saved('lena'), 75, 'an admin changes another setting, and it stays');
  await change('otto', { copyFrom: 'lena' });
  assert.deepEqual([saved('otto'), (await call(own('otto'))).own['gh.skills']], [undefined, 4], 'the settings are copied, the lower score is not');

  // Who may choose what: the page offers it to an owner. An admin sees the one that is there.
  const offered = async (id, who) => (await call(own(id), { who })).catalogue.find((entry) => entry.key === 'resume.limits.ats').choices.map((choice) => choice.value);
  assert.deepEqual([await offered('otto', 'owner'), await offered('otto', 'admin'), await offered('lena', 'admin')], [[75, 80, 85, 90, 95], [85, 90, 95], [75, 85, 90, 95]]);
  assert.deepEqual((await call(E + '/defaults')).catalogue.find((entry) => entry.key === 'resume.limits.ats').choices.map((choice) => choice.value), [85, 90, 95]);
  // And the program that writes the CVs hears of it.
  const heard = async (id) => (await agent('/api/agent/people/' + id, { headers: { 'X-Candidate-Email': mail(id) } })).settings['resume.limits.ats'];
  assert.deepEqual([await heard('lena'), await heard('otto')], [75, 85]);
}
console.log('Passed: only an owner gives one customer a lowest score of 75 or 80; never everybody, never many, and it is not copied.');

// ---------- 2. The way of a CV ----------
const card = (data, id) => names.flatMap((room) => data.rooms[room].cards.map((one) => ({ ...one, room }))).find((one) => one.id === id);
const [lena77, lena76, lena74, otto90, otto77] = [role('lena', 77), role('lena', 76), role('lena', 74), role('otto', 90), role('otto', 77)];
{
  // Uploaded.
  assert.match((await upload('otto', otto77, 77, 422)).error, /scores 77 on ATS Hound\. A tailored CV needs 85 or more/);
  assert.match((await upload('lena', lena77, 74, 422)).error, /scores 74 on ATS Hound\. A tailored CV needs 75 or more/);
  const made = await upload('lena', lena77, 77, 201);
  lena77.sha = made.sha;
  assert.equal(row('SELECT ats_score AS score FROM application_cv_versions WHERE id = (SELECT review_cv_id FROM matches WHERE id = ?)', lena77.id).score, 77);

  // In the rooms and on the board. All of them were made today.
  put("UPDATE application_cv_versions SET created_at = ? WHERE candidate_id IN ('lena', 'otto')", iso(0));
  const data = await call(ROOMS), of = (id) => data.customers.find((one) => one.id === id);
  assert.ok(count.calls <= 4, count.calls + ' database calls for the rooms');
  assert.deepEqual([of('lena').floor, of('otto').floor, data.floor], [75, 85, 85]);
  assert.deepEqual([lena77, lena76, lena74, otto90, otto77].map(({ id }) => card(data, id).kind), ['good', 'good', 'low', 'good', 'low']);
  const board = await call('/api/staff/app'), on = (id) => board.customers.find((one) => one.id === id);
  assert.deepEqual([on('lena').floor, on('otto').floor, on('lena').jobs.decide, on('otto').jobs.decide, on('lena').jobs.write, on('otto').jobs.write], [75, 85, 2, 1, 1, 1]);
  assert.deepEqual([on('lena').cv.good, on('otto').cv.good], [3, 1], 'the good ones of today');
  const queue = (await call('/api/staff/apply-queue?state=ready-to-decide')).items, item = (id) => queue.find((one) => one.matchId === id);
  assert.deepEqual([item(lena77.id).atsLimits.lowest, item(otto77.id).atsLimits.lowest], [75, 85]);
  assert.deepEqual([tooLow(77, 'ats-hound', { lowest: 75 }), tooLow(74, 'ats-hound', { lowest: 75 }), tooLow(77, 'ats-hound', { lowest: 85 }), tooLow(86, 'ats-hound', { lowest: 90 }), tooLow(77, 'ats-hound'), SCORERS['ats-hound'].lowest], [false, true, true, false, true, 85]);

  // By hand.
  assert.match((await call(`/api/staff/apply-queue/${lena74.id}/decide`, { data: { decision: 'approve' } }, 409)).error, /scores 74 on ATS Hound\. Nothing goes to an employer under 75/);
  assert.match((await call(`/api/staff/apply-queue/${otto77.id}/decide`, { data: { decision: 'approve' } }, 409)).error, /scores 77 on ATS Hound\. Nothing goes to an employer under 85/);
  await call(`/api/staff/apply-queue/${lena76.id}/decide`, { data: { decision: 'approve' } });

  // Through the door by itself, and then its form.
  await agent('/api/agent/beat', { method: 'POST', data: { schema: 'gradharbour.applyjet.beat.v1', app: 'v1', take: 0 } });
  const went = rows("SELECT match_id AS id FROM applydesk_queue WHERE state = 'ready-to-apply' AND decided_by = 'applydesk@system'").map(({ id }) => id).sort();
  assert.deepEqual(went, [lena77.id, otto90.id].sort(), 'the 77 of Lena goes, the 77 of Otto does not');
  const work = await agent('/api/agent/window'), begins = (customer) => (work.people.find((one) => one.id === customer)?.roles || []).filter((one) => one.go).map(({ id }) => id).sort();
  assert.deepEqual([begins('lena'), begins('otto')], [[lena77.id, lena76.id].sort(), [otto90.id]], 'their forms begin by themselves');
  assert.equal((await agent('/api/agent/window/roles/' + lena76.id + '/open', { method: 'POST', data: {} })).whose.role, lena76.id);
  // ApplyJet presses Submit by itself from 85 on, for everybody: with a lower score a person looks at the form first.
  const sends = (customer, on) => call('/api/staff/applydesk/send', { method: 'PUT', data: { customer, on } }), press = (id, status) => agent(`/api/agent/window/roles/${id}/send`, { method: 'POST', data: {} }, status);
  await sends('lena', true); await sends('otto', true);
  assert.match((await press(lena76.id, 409)).error, /no score of 85 or more on ATS Hound, so a person presses Submit/);
  assert.equal(rows('SELECT pressed_at AS at FROM window_forms WHERE match_id = ?', lena76.id).some(({ at }) => at), false, 'and nothing says that it was pressed');
  await agent('/api/agent/window/roles/' + otto90.id + '/open', { method: 'POST', data: {} });
  assert.deepEqual(await press(otto90.id, 200), { press: true });
  await sends('lena', false); await sends('otto', false);
  // Approved long ago, or by another way: with 77 no form of Otto opens.
  put("UPDATE matches SET decision = 'approved', decided_at = ? WHERE id = ?", iso(0), otto77.id); put("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = ?", otto77.id);
  assert.match((await agent('/api/agent/window/roles/' + otto77.id + '/open', { method: 'POST', data: {} }, 409)).error, /under 85/);

  // Written down as sent.
  const sent = async (customer, { id, url }, sha) => {
    await agent('/api/agent/leases', { method: 'POST', data: { candidateId: customer, email: mail(customer), stage: 'apply', seconds: 3600 } });
    return (await agent('/api/agent/sync', { method: 'POST', data: { schema: 'gradharbour.applyjet.push.v3', records: [{ key: hex(), kind: 'application', candidateId: customer, email: mail(customer), url, cvSha256: sha, submittedOn: day(0) }] } })).results[0];
  };
  put('UPDATE application_cv_versions SET sha256 = ? WHERE id = ?', 'b'.repeat(64), otto77.cv);
  assert.match((await sent('otto', otto77, 'b'.repeat(64))).error, /scores 77 on ATS Hound\. A new application needs a CV with 85 or more/);
  assert.equal((await sent('lena', lena77, lena77.sha)).state, 'created');
}
console.log('Passed: a CV of 77 goes to the form for a customer with 75, one of 74 does not, and nothing changes for the others.');

// ---------- 3. Taken away ----------
{
  put("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = ?", lena76.id); put("UPDATE matches SET decision = 'pending', decided_at = NULL WHERE id = ?", lena76.id); put('DELETE FROM window_forms');
  await change('lena', lowest(85), { who: 'admin' });
  const data = await call(ROOMS + '?customer=lena');
  assert.deepEqual([data.customers.find((one) => one.id === 'lena').floor, card(data, lena76.id).kind], [85, 'low']);
  assert.match((await call(`/api/staff/apply-queue/${lena76.id}/decide`, { data: { decision: 'approve' } }, 409)).error, /under 85/);
  await change('lena', lowest(80), { who: 'admin', status: 403 });
  await change('lena', lowest(80));
  assert.equal(card(await call(ROOMS + '?customer=lena'), lena76.id).kind, 'low', '76 is under 80');
  await change('lena', { clear: ['resume.limits.ats'] }, { who: 'admin' });
  assert.equal((await call(own('lena'))).settings['resume.limits.ats'], 85);
  await change('lena', lowest(75));
}
console.log('Passed: an admin takes it away, and from then on it is 85 again.');

// ---------- 4. What the pages say ----------
// Lena has 76, which goes on, and 74, which does not. Of Otto an approved one with 77 waits for a better CV.
const browser = await openBrowser('low-score', { worker, env, people: { owner: as('owner') } });
if (!browser) { console.log('SKIP what the pages say: no Chrome here'); process.exit(0); }
{
  const pictures = process.env.PICTURES;
  if (pictures) await mkdir(pictures, { recursive: true });
  for (const look of [{ width: 1366, height: 768, theme: 'light' }, { width: 390, height: 844, theme: 'dark', phone: true }]) {
    const page = await browser.open('owner', '/staff-app-kit.js', look), slot = (id) => `.slot[data-job="${id}"]`;
    const fine = async (what, root) => {
      if (pictures) await writeFile(join(pictures, `${what.replace(/\W+/g, '-')}-${look.width}.png`), Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      assert.deepEqual(await page.run(faultsOf(root)), [], `${what}, ${look.width} wide`);
    };
    const go = async (path) => { await page.goto(path); await page.quiet(); };
    // The rooms of each of them.
    await go('/staff/app#rooms');
    for (const [id, text, low, lowText] of [['lena', '75+ goes to the form', lena74.id, 'Under 75: it does not go out'], ['otto', '85+ goes to the form', otto77.id, 'Under 85: it does not go out']]) {
      await page.sees(`.goal[data-customer=${id}] .open`); await page.click(`.goal[data-customer=${id}] .open`);
      await page.until(`[...document.querySelectorAll('.door')].some((one) => one.textContent.includes('${text}'))`, text);
      await page.until(`(document.querySelector('${slot(low)}')?.textContent || '').includes('${lowText}')`, lowText);
      if (id === 'lena') assert.deepEqual(await page.run(`['${lena76.id}', '${lena74.id}'].map((id) => document.querySelector('.slot[data-job="' + id + '"] .score').classList.contains('low'))`), [false, true], 'the colour goes by her own score');
      await fine('the rooms of ' + id, '.rooms');
    }
    await page.click(`.goal[data-customer=otto] .open`);
    await page.click('[aria-label="Goals and rules"]'); await page.sees('.rules .rule[data-customer=lena]');
    assert.match(await page.text('.sheet'), /A CV under 85 never goes on\. Lena Lower: under 75\./);
    await fine('the rules', '.sheet');
    if (!look.phone) await page.sideways(async (name) => { assert.deepEqual(await page.run(faultsOf('.sheet')), [], 'the rules, ' + name); });
    await page.click('.sheet [aria-label="Close"]'); await page.until(`!document.querySelector('.sheet')`, 'the window closes');
    // The page of the customer: her CVs, and his.
    for (const [id, tab, words] of [['lena', 'cv', 'under 75: it is not sent'], ['otto', 'cv', 'under 85: it is not sent']]) {
      await go(`/staff/app#c/${id}/${tab}`);
      await page.until(`document.querySelector('main, body').textContent.includes('${words}')`, id + ': ' + words);
      await fine('the CVs of ' + id, '.part');
      if (!look.phone) await page.sideways(async (name) => { assert.deepEqual(await page.run(faultsOf('.part')), [], 'the CVs of ' + id + ', ' + name); });
    }
  }
}
console.log('Passed: the pages say 75 where it is about Lena and 85 for everybody else, on a computer, a phone and a tablet.');
await browser.close();
process.exit(0);
