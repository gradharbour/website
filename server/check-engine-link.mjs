import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';

// The link between Operations and the tool that finds roles and writes CVs (docs/AGENT-LINK.md): the one list of settings and how a
// customer's values are put together, beats, orders, evaluations, facts, the pause, and the routes of Operations for all of it.
// Two customers and two keys everywhere: nothing of one ever shows up at the other.

// ---------- The list of settings ----------
const settingsSource = await readFile(new URL('engine-settings.mjs', import.meta.url), 'utf8');
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const list = new Function('fail', 'stmt', settingsSource + '\nreturn { ENGINE_CATALOGUE, ENGINE_GROUPS, engineCustomerKeys, engineTeamKeys, engineShared, engineMerge, engineChange, engineScoresFit, engineRev, engineTeamValues };')(
  (status, message) => { throw new Refused(status, message); }, null);
const refused = (work, pattern) => assert.throws(work, (error) => error.status === 422 && pattern.test(error.message), String(pattern));
{
  const { ENGINE_CATALOGUE: all, engineCustomerKeys: own } = list;
  assert.equal(new Set(all.map((entry) => entry.key)).size, all.length, 'each setting is there once');
  for (const entry of all) {
    assert(list.ENGINE_GROUPS.some((group) => group.id === entry.group), entry.key + ' has a group');
    assert(entry.label && !/[\u2014!]/.test(entry.label + (entry.hint || '')), entry.key + ' has a plain label');
    assert(['ops', 'settings'].includes(entry.who) && entry.home, entry.key + ' says who and where');
  }
  // What ApplyJet's own files know (config/schema.json, and settings/schedule in db/schema.json of version b2d7988, 24 Dec 2026). A fixed copy,
  // because the tool is not in this repository yet. Every value of the list was also set once through its own config.put: none was refused.
  const template = /^([^{}/\\:*?"<>|]|\{(name|code|company|role|date)\})+$/;
  const sites = ['indeed', 'linkedin', 'greenhouse', 'ashby', 'lever', 'workday', 'irishjobs', 'jobsie', 'himalayas', 'jobicy', 'weworkremotely'];
  const sections = ['summary', 'skills', 'experience', 'projects', 'education', 'certifications'];
  const percent = (value) => Number.isInteger(value) && value >= 0 && value <= 100;
  const knows = {
    'resume.template': (value) => ['classic', 'modern', 'compact'].includes(value),
    'resume.font': (value) => ['Calibri', 'Arial', 'Georgia', 'Cambria', 'Garamond', 'Helvetica', 'Times New Roman', 'Verdana'].includes(value),
    'resume.page': (value) => ['auto', 'A4', 'Letter'].includes(value), 'resume.space': (value) => ['tight', 'normal', 'airy'].includes(value),
    'resume.name_align': (value) => ['left', 'center'].includes(value), 'resume.heading_caps': (value) => typeof value === 'boolean', 'resume.heading_line': (value) => typeof value === 'boolean',
    // A name must hold the company or the code, and may not be the name of the letter.
    'resume.file_name': (value) => template.test(value) && value.length <= 120 && /\{(company|code)\}/.test(value) && value !== '{name}-Letter-{code}',
    'resume.contact': (value) => value.length <= 12 && value.every((id) => ['city', 'phone', 'email', 'linkedin', 'website'].includes(id)),
    'resume.limits.ats': percent, 'resume.limits.aim': percent, 'resume.limits.keywords': percent, 'schedule.min_fit': percent, 'schedule.max_per_run': percent,
    'schedule.days': (value) => value.every((day) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(day)),
    'schedule.slots': (value) => value.every((slot) => /^\d\d:\d\d$/.test(slot.start) && /^\d\d:\d\d$/.test(slot.end) && Object.keys(slot).length === 2),
    ...Object.fromEntries(sites.map((id) => ['sources.sites.' + id + '.on', (value) => typeof value === 'boolean'])),
    ...Object.fromEntries(sections.map((id) => ['resume.sections.' + id + '.on', (value) => typeof value === 'boolean'])),
  };
  for (const entry of own) {
    if (entry.key.startsWith('gh.')) continue;
    assert(knows[entry.key], entry.key + ' is a path the tool knows');
    const values = entry.kind === 'switch' ? [true, false] : entry.kind === 'choice' ? entry.choices.map((choice) => choice.value) : entry.kind === 'list' ? [entry.choices.map((choice) => choice.value)] : [entry.standard];
    for (const value of entry.standard === null ? values : [...values, entry.standard]) assert(knows[entry.key](value), entry.key + ' takes ' + JSON.stringify(value));
  }
  // Default, then everybody's value, then the own value. A value nobody chose and the look decides is left out.
  const nobody = list.engineShared(null);
  const plain = list.engineMerge(nobody, {});
  assert.deepEqual([plain['schedule.min_fit'], plain['resume.limits.ats'], plain['resume.limits.aim'], plain['gh.jobs'], plain['sources.sites.workday.on'], plain['resume.sections.projects.on']], [70, 60, 85, 'suggest', false, true]);
  assert(!('resume.font' in plain) && !('running' in plain) && !('dailyCap' in plain));
  const shared = list.engineShared(JSON.stringify({ customer: { 'schedule.min_fit': 80, 'resume.limits.aim': 80, 'gh.note': 'x', 'gh.gone': 1, 'gh.skills': 9 }, team: { sameJob: 3, nothing: 1 } }));
  assert.deepEqual(shared, { customer: { 'schedule.min_fit': 80, 'resume.limits.aim': 80, 'gh.note': 'x' }, team: { sameJob: 3 } }, 'an unknown key and a value outside the choices count as not saved');
  assert.deepEqual(list.engineTeamValues(shared), { autoStart: false, autoClose: false, studioOpen: true, remindHours: 4, sameJob: 3 });
  const both = list.engineMerge(shared, { 'schedule.min_fit': 90, 'resume.limits.ats': 85, 'sources.sites.linkedin.on': false });
  assert.deepEqual([both['schedule.min_fit'], both['gh.note'], both['sources.sites.linkedin.on']], [90, 'x', false]);
  assert.equal(both['resume.limits.aim'], 85, 'a goal for everybody that lies under one customer\'s lowest score is lifted to it');
  for (const broken of ['{', '[]', 'null', '"x"']) assert.deepEqual(list.engineShared(broken), { customer: {}, team: {} });
  // Refusals.
  const change = (values, saved = {}) => list.engineChange(saved, values, own);
  assert.deepEqual(change({ 'schedule.min_fit': 80, 'gh.skills': null }, { 'gh.skills': 4, 'gh.summary': 50 }), { 'gh.summary': 50, 'schedule.min_fit': 80 }, 'null takes the own value away');
  refused(() => change({ 'gh.unknown': 1 }), /no setting "gh\.unknown"/);
  refused(() => change({ constructor: 1 }), /no setting/);
  refused(() => change({ 'schedule.min_fit': 75 }), /"Lowest fit" is one of: 60, 70, 80, 90/);
  refused(() => change({ 'schedule.min_fit': '70' }), /Lowest fit/);
  for (const low of [59, 55, 0, 90]) refused(() => change({ 'resume.limits.ats': low }), /under 60 is never accepted/);
  refused(() => change({ 'gh.note': 'n'.repeat(601) }), /600 characters/);
  refused(() => change({ 'schedule.days': [] }), /at least one/);
  refused(() => change({ 'schedule.days': ['mon', 'someday'] }), /at least one/);
  for (const slots of [[], [{ start: '10:00', end: '09:00' }], [{ start: '8', end: '9' }], [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '14:00' }], 'x']) refused(() => change({ 'schedule.slots': slots }), /one start and one end/);
  refused(() => change({ dailyCap: 5 }), /not changed here/);
  refused(() => change({ sameJob: 5 }), /not changed here/);
  for (const nothing of [null, [], {}, 'x']) refused(() => change(nothing), /Send the settings/);
  assert.deepEqual(change({ 'schedule.days': ['sun', 'mon', 'mon'] })['schedule.days'], ['mon', 'sun'], 'the days in their order, each once');
  assert.deepEqual(change({ 'schedule.slots': [{ start: '09:00', end: '24:00', more: 1 }] })['schedule.slots'], [{ start: '09:00', end: '24:00' }]);
  assert.equal(list.engineScoresFit(nobody, { 'resume.limits.ats': 85 }), true);
  assert.equal(list.engineScoresFit(shared, { 'resume.limits.ats': 85 }), false, 'the goal for everybody is 80');
  // settingsRev is short and changes with each part.
  const parts = { revPermission: 12, revSwitch: 4, revSettings: 3, revGoal: 25, revCv: '1f2e3d4a', revFacts: 2 };
  const rev = list.engineRev(parts, [{ expiresOn: '2027-01-31' }, { expiresOn: '2026-12-31' }], '2026-12-24T10:00:00.000Z');
  assert.match(rev, /^p12\.a4\.e3\.g25\.c1f2e3d4a\.s2-20270131\.f2\.d[0-9a-z]+$/);
  assert(rev.length <= 64 && list.engineRev(Object.fromEntries(Object.keys(parts).map((name) => [name, 99999])), Array(9).fill({ expiresOn: '2027-01-31' }), '2099-12-24T10:00:00.000Z').length <= 64);
  assert.equal(list.engineRev({}, [], null), 'p0.a0.e0.g0.c0.s0.f0.d0');
}
console.log('Passed the list of settings: known paths and values, the order of the three places, the refusals and settingsRev.');
