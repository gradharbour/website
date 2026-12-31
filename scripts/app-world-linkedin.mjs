// Made-up LinkedIn work for the ApplyJet app (dist/staff-app-linkedin.js and dist/staff-app-people.js): to look at by hand (scripts/app-show.mjs) and for its check (server/check-app-linkedin.mjs).
//   const site = await makeWorld(['use']); await fillApp(site); const computer = fillLinkedin(site);
//   await computer(worker)      takes the next piece the way a computer of the team does, and answers with made-up words. true when there was one
// Nobody in it is real, and nobody of it is on LinkedIn.
import { createHash } from 'node:crypto';
import { iso, origin } from './data-world.mjs';

const KEY = 'gha_' + 'm'.repeat(43), OWNER = 'owner@example.com';
const day = (days) => new Date(iso(days)).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' }); // requests are counted by the day in Ireland
export const PAGE = (name) => [name, 'Data Assistant at Northlight', 'Dublin, County Dublin, Ireland', 'Contact info', '212 connections', 'About', 'I am a hard working person who likes data and people. I am looking for new opportunities.', 'Experience', 'Data Assistant',
  'Northlight · Full-time', 'Jan 2023 - Present', 'Weekly reports.', 'Shop Assistant', 'Fennimore Foods · Part-time', 'Jun 2020 - Dec 2022', 'Education', 'Fictional University', 'MSc Business Analytics', 'Skills', 'Excel', 'Teamwork'].join('\n');
const SEEN = { banner_custom: false, banner_positioning: false, banner_contact: false, photo: true, photo_recent: true, photo_face: false, custom_url: false, contact_link: true, same_handle: true, featured: 0, recommendations: 1, top_skills_endorsed: 2, last_activity: 'month' };
const BETTER = { ...SEEN, banner_custom: true, banner_positioning: true, banner_contact: true, photo_face: true, custom_url: true, featured: 3, recommendations: 2, top_skills_endorsed: 3, last_activity: 'week' };
const TEXTS = [
  ['headline', 'Headline', '', '', 'Data Assistant at Northlight | Weekly sales reports in Excel and Power BI | Python and SQL for clean customer lists | Open to Data Analyst roles in Dublin', 'Data Assistant at Northlight'],
  ['about', 'About', '', '', 'Every Monday the sales team at Northlight opens a report that I built. It says what sold, where, and what changed since last week.\n\nI write it in Excel and Power BI. Before that comes the part nobody sees: cleaning the customer lists with Python and SQL, so that the numbers are right.\n\nBefore data I worked in a shop in Cork and served up to 120 customers a day. That is where I learned to explain things in plain words.\n\nI finished my MSc in Business Analytics in 2022, and I am looking for a Data Analyst role in Dublin.\n\nWrite to me here if your team needs somebody who likes a clean table.', 'I am a hard working person who likes data and people. I am looking for new opportunities.'],
  ['role-1', 'Data Assistant at Northlight', 'Data Assistant | Northlight, Dublin | Jan 2023 - Present', 'LinkedIn and the CV say the same dates.', 'I turn sales numbers into a weekly report that the whole team reads.\n\n• Wrote the weekly sales report in Excel and Power BI\n• Cleaned customer lists with Python and SQL', 'Weekly reports.'],
  ['role-2', 'Shop Assistant at Fennimore Foods', 'Shop Assistant | Fennimore Foods, Cork | Jun 2020 - Dec 2022', '', 'I looked after customers on the floor and at the till.\n\n• Served up to 120 customers a day', ''],
  ['skills', 'Skills', '', 'The first three go on top.', 'Data Analysis\nPower BI\nSQL\nMicrosoft Excel\nPython\nData Cleaning\nReporting\nCustomer Service', 'Excel\nTeamwork'],
  ['banner', 'Words for the banner', '', 'The banner is a picture: put these words on one of 1584 x 396 pixels.', 'Clean data. Clear weekly reports.\nExcel, Power BI, Python, SQL', ''],
].map(([id, title, role, hint, text, was]) => ({ id, title, role, hint, text, was }));
const MAX = { headline: 220, about: 2600, skills: 1500, banner: 200 };
const texts = (done = [], more = {}) => JSON.stringify(TEXTS.map((text) => ({ ...text, max: MAX[text.id] || 2000, done: done.includes(text.id), ...more[text.id] })));
const POINTS = { before: { headline: 3, about_open: 2, about_body: 1, current_role: 3, experience_depth: 2, skills: 1 }, after: { headline: 12, about_open: 10, about_body: 9, current_role: 10, experience_depth: 8, skills: 4 } };
const LOST = { before: { headline: ['no role they want', 'no number or result'], about_open: ['begins with "I am"'], about_body: ['101 of 800 characters'] }, after: { about_body: ['no way to reach them at the end'] } };
const saved = JSON.stringify({ ...POINTS, lostBefore: LOST.before, lost: LOST.after });

const words = (first, role, company) => ({ note: `Hi ${first}, I applied for the ${role} role at ${company} this week. I build weekly sales reports in Power BI and SQL, and would be glad to connect.`,
  message: `Hi ${first}, thank you for connecting. I applied for the ${role} role at ${company}. At Northlight I write the weekly sales report in Excel and Power BI. Is there anything you would like to know about my work?`,
  follow: `Hi ${first}, a short second note about the ${role} role at ${company}. I am still very interested. Is there a good way to find out where it stands?` });
// [name, title, company, role, state, days since the request, more]
const LIST = [
  ['Aisling Marsh', 'Talent Acquisition Partner', 'Northlight', 'Data Analyst', 'ready', null], ['Bartosz Zielony', 'Head of Data', 'Aldermoor', 'Reporting Analyst', 'ready', null], ['Clíona Ní Example', 'Senior Recruiter', 'Calder Finch', 'Operations Analyst', 'ready', null],
  ['Dmitri Lake', 'Finance Manager', 'Dunmarrow', 'Finance Assistant', 'ready', null], ['Emer Stone', 'HR Business Partner, Ireland and the United Kingdom, Commercial and Operations Teams', 'Everleigh Systems', 'Support Engineer', 'ready', null], ['Fergal Pine', 'People Lead', 'Fennimore Foods', 'Supply Chain Planner', 'ready', null],
  ['Grace Hollow', 'Recruiter', 'Glenhaven Group', 'Business Analyst', 'ready', null], ['Hugo Marl', 'Team Lead', 'Harrowgate Trust', 'Programme Officer', 'ready', null], ['Isla Fenwick', 'Talent Partner', 'Isleworth & Hart', 'Sales Coordinator', 'ready', null],
  ['Jonas Reed', 'Recruiter', 'Juniper Lane', 'Marketing Executive', 'new', null, { why: 'The note said something that the facts do not: "five years". It was not kept.' }],
  ['Kira Sand', 'Recruiter', 'Northlight', 'Data Analyst', 'sent', 0], ['Lorcan Ash', 'Data Manager', 'Aldermoor', 'Reporting Analyst', 'sent', 0], ['Mina Holt', 'HR Manager', 'Calder Finch', 'Operations Analyst', 'sent', 0],
  ['Niall Brook', 'Recruiter', 'Dunmarrow', 'Finance Assistant', 'sent', 2], ['Oona Field', 'Talent Partner', 'Everleigh Systems', 'Support Engineer', 'sent', 3], ['Pavel Winter', 'Head of Supply', 'Fennimore Foods', 'Supply Chain Planner', 'sent', 5], ['Quinn Harbour', 'Recruiter', 'Glenhaven Group', 'Business Analyst', 'sent', 8],
  ['Rosa Quill', 'Talent Lead', 'Harrowgate Trust', 'Programme Officer', 'accepted', 2], ['Stefan Moss', 'Recruiter', 'Isleworth & Hart', 'Sales Coordinator', 'accepted', 11, { message_at: iso(-9) }], ['Tara Glen', 'HR Partner', 'Juniper Lane', 'Marketing Executive', 'accepted', 6, { message_at: iso(-2) }],
  ['Una Reed', 'Recruiter', 'Northlight', 'Data Analyst', 'answered', 12, { message_at: iso(-10), answered_at: iso(-9) }], ['Viktor Dale', 'Recruiter', 'Aldermoor', 'Reporting Analyst', 'no', 30], ['Wanda Cliff', 'Office Manager', 'Dunmarrow', 'Finance Assistant', 'skip', null],
];

export function fillLinkedin({ add, put, row, env }) {
  add('agent_keys', { name: 'pc-of-linkedin', label: 'The second laptop', scope: 'all', key_hash: createHash('sha256').update(KEY).digest('hex'), holder: OWNER, works: 'auto', created_by: OWNER, created_at: iso(-10), last_seen_at: iso(0), app_version: 'made-up' });
  for (const [id, name] of [['conor', 'conor-obrien'], ['sean', 'sean-o-suilleabhain'], ['tomasz', 'tomasz-nowak'], ['eva', 'eva-example']]) put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.linkedin', ?) WHERE candidate_id = ?", 'https://www.linkedin.com/in/' + name + '-made-up', id);
  // Seán's texts are being put into LinkedIn: two are in, one was changed by hand and is looked at, one has a fault. Conor's profile is delivered, and there are people to write to.
  const work = (id, more) => add('linkedin_work', { candidate_id: id, seen_was_json: JSON.stringify(SEEN), points_json: saved, written_at: iso(-1), written_by: 'pc-of-linkedin', ai: 'Claude', updated_at: iso(-0.5), ...more });
  work('sean', { pasted: PAGE('Seán Ó Súilleabháin'), pasted_by: OWNER, pasted_at: iso(-1.1), seen_json: JSON.stringify({ ...SEEN, banner_custom: true, banner_positioning: true }), texts_json: texts(['headline', 'role-1']),
    problems_json: JSON.stringify([{ id: 'role-2', text: 'Shop Assistant at Fennimore Foods: "on the floor" is not in the facts' }]) });
  work('conor', { seen_json: JSON.stringify(BETTER), texts_json: texts(TEXTS.map(({ id }) => id)), delivered_by: OWNER, delivered_at: iso(-3) });
  const roles = new Map();
  for (const [index, [name, title, company, role, state, ago, more = {}]] of LIST.entries()) {
    if (!roles.has(company)) roles.set(company, row('SELECT id FROM matches WHERE candidate_id = ? AND company = ?', 'conor', company)?.id ?? null);
    const said = words(name.split(' ')[0], role, company), at = iso(ago === null ? -0.2 : -ago - 0.01);
    add('linkedin_people', { id: 'p-' + (index + 1), candidate_id: 'conor', match_id: roles.get(company), name, title, company, url: 'https://www.linkedin.com/in/' + name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z]+/g, '-') + '-made-up', ...(state === 'new' ? {} : said), state,
      added_by: OWNER, added_at: iso(-20 + index / 100), state_by: OWNER, state_at: at, ...(ago === null ? {} : { sent_on: day(-ago), sent_by: OWNER }), ...(['accepted', 'answered'].includes(state) ? { accepted_at: iso(-ago + 1) } : {}), ...more });
  }

  // The computer. It writes the same words whatever it is asked, and what a person changed by hand it finds right.
  return async function computer(worker) {
    const ask = async (path, data) => (await worker.fetch(new Request(origin + '/api/agent/linkedin/' + path, { method: data ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + KEY, 'CF-Connecting-IP': '198.51.100.9', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }), env)).json();
    const { work: piece } = await ask('next');
    if (!piece) return false;
    const { customer, claim, what } = piece, answer = what === 'profile' ? { texts: TEXTS, points: POINTS, lost: LOST, problems: [], ai: 'Claude' } : what === 'check' ? { points: { after: POINTS.after }, lost: { after: LOST.after }, problems: [] }
      : { notes: piece.people.filter(({ name }) => !name.startsWith('Nobody')).map(({ id, name, role, company }) => ({ id, ...words(name.split(' ')[0], role || 'next', company) })), out: piece.people.filter(({ name }) => name.startsWith('Nobody')).map(({ id }) => ({ id, why: 'The note said something that the facts do not.' })), ai: 'Claude' };
    const { ok, error } = await ask('done', { customer, claim, ...answer });
    if (!ok) throw new Error('The computer was refused: ' + error);
    return true;
  };
}
