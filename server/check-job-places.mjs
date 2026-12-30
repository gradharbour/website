import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';

// The words of employers about where a job is, how it is done and its contract (server/job-places.mjs), as they stand in real lists. No database.
const probeFile = new URL('../dist/server/job-places-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace('export default createWorker(',
  'export const __probe = { lands: jpLands, one: jpOne, land: jpLandOf, name: jpNameOf, way: jpWay, terms: jpTerms, fits: ssFits, with: ssWithCountry };\nexport default createWorker('));
const { __probe: P } = await import(probeFile.href);
await rm(probeFile);

// ---------- The countries of a place ----------
for (const [place, codes, way = ''] of [
  ['Dublin', 'IE'], ['Dublin, Ireland', 'IE'], ['Dublin 2, Co. Dublin', 'IE'], ['IE-Dublin', 'IE'], ['Naas, Co. Kildare', 'IE'], ['Remote - Ireland', 'IE'], ['Cork / Limerick', 'IE'], ['Munster', 'IE'],
  ['Dublin, OH', 'US'], ['Dublin, Ohio', 'US'], ['Dublin, California, United States', 'US'], ['Newbridge, Edinburgh, United Kingdom', 'GB'], ['Ashbourne, UK', 'GB'], ['Longford, Gloucestershire', 'GB'], ['Gournay-en-Bray, France', 'FR'],
  ['London', 'GB'], ['London, Ontario', 'CA'], ['London, UK', 'GB'], ['Belfast', 'GB'], ['Belfast, Northern Ireland', 'GB'], ['Cambridge, MA', 'US'], ['Cambridge', 'GB'], ['Perth', 'AU'], ['Perth, WA', 'AU'], ['Seattle, WA', 'US'], ['Norfolk, VA', 'US'],
  ['Atlanta, Georgia', 'US'], ['Tbilisi, Georgia', 'GE'], ['T’bilisi, Georgia / Yerevan', 'AM GE'], ['Georgia', 'GE'], ['Remote, Georgia', 'GE'], ['Vancouver, CA', 'CA'], ['San Francisco, CA', 'US'], ['Bend, OR', 'US'], ['Indianapolis, IN', 'US'], ['Bengaluru, IN', 'IN'], ['Toronto, ON', 'CA'],
  ['Amsterdam / Dublin, Netherlands', 'IE NL'], ['London or Dublin', 'GB IE'], ['UK&I', 'GB IE'], ['DACH', 'AT CH DE'], ['Nordics', 'DK FI NO SE'], ['USA - Remote', 'US', 'remote'], ['us', ''], ['Join us in Berlin', 'DE'],
  ['München', 'DE'], ['Łódź', 'PL'], ['København', 'DK'], ['Zürich (CH)', 'CH'], ['São Paulo', 'BR'], ['Côte d’Ivoire', 'CI'], ['Hong Kong', 'HK'], ['Seoul, South Korea', 'KR'],
  ['Remote', '', 'remote'], ['', ''], [null, ''], ['2 Locations', ''], ['Head Office', ''], ['Hybrid', '', 'hybrid'], ['Latin America', ''], ['Remote - LATAM', '', 'remote'],
]) assert.equal(P.lands(place, way), codes, String(place));
// From home anywhere in Europe or in the world is no country, and never a job in an office.
for (const [place, codes, way = ''] of [['Remote - EMEA', 'EU', 'remote'], ['Remote (Europe)', 'EU', 'remote'], ['Europe', 'EU'], ['European Union', 'EU'], ['Europe', '', 'office'], ['Europe', '', 'hybrid'], ['Dublin / Remote - Europe', 'EU IE', 'hybrid'],
  ['Europe, Estonia, Tallinn', 'EE'], ['Remote, Worldwide', 'WW', 'remote'], ['Anywhere', 'WW'], ['Global', 'WW', 'remote'], ['Global', '', 'office'], ['Spain / Remote, Worldwide / Remote - Europe', 'ES EU WW', 'remote'], ['Remote - EMEA, Ireland', 'EU IE', 'remote'], ['New York City, Toronto, EMEA, or Remote', 'CA EU US'], ['Remote, Germany, EMEA', 'DE', 'remote']]) assert.equal(P.lands(place, way), codes, place + ' ' + way);
assert.deepEqual(['Germany', 'germany', 'DE', 'Deutschland', 'UK', 'GB', 'US', 'United States of America', 'Czech Republic'].map(P.land), ['DE', 'DE', 'DE', 'DE', 'GB', 'GB', 'US', 'US', 'CZ']);
for (const word of ['', null, 'Berlin', 'Europe', 'EU', 'Scotland', 'Northern Ireland', 'Munster', 'XX', 'nonsense']) assert.equal(P.land(word), '', String(word));
assert.deepEqual(['IE', 'GB', 'US', 'GE', 'XX'].map(P.name), ['Ireland', 'United Kingdom', 'United States', 'Georgia', '']);

// ---------- Does a place fit what somebody typed? ----------
for (const [place, want, answer] of [['Dublin 8, Ireland', 'Dublin', true], ['Sandyford', 'Dublin', true], ['Dublin, Ohio', 'Dublin', false], ['Cork', 'Dublin', false], ['Remote', 'Dublin', null], ['Remote, Europe', 'Ireland', null], ['Remote, Europe', 'United States', false],
  ['Berlin', 'Germany', true], ['Berlin', 'DE', true], ['Munich', 'Berlin', false], ['Remote - EMEA', 'Remote in Europe', true], ['Naas, Co. Kildare', 'Naas, Co. Kildare', true], ['Belfast', 'Ireland', false], ['Newbridge, Edinburgh, UK', 'Newbridge', false]]) assert.equal(P.fits(place, [want]), answer, place + ' for ' + want);
assert.equal(P.fits('Berlin', []), true, 'nothing wanted: everything fits');
assert.deepEqual([P.with('Dublin', 'IE'), P.with('Dublin, IE', 'IE'), P.with('Austin, TX', 'US'), P.with('London, UK', 'United Kingdom'), P.with('', 'Germany'), P.with('Remote', 'Ireland'), P.with('Dublin', '')],
  ['Dublin, Ireland', 'Dublin, IE', 'Austin, TX', 'London, UK', 'Germany', 'Remote, Ireland', 'Dublin']);

// ---------- From home, hybrid or in an office ----------
for (const [job, way] of [
  [{ mode: 'remote' }, 'remote'], [{ mode: 'Hybrid' }, 'hybrid'], [{ mode: 'onsite' }, 'office'], [{ mode: 'on-site' }, 'office'], [{ mode: '', place: 'Remote - Ireland' }, 'remote'], [{ place: 'Hybrid, Dublin' }, 'hybrid'], [{ place: 'Head Office' }, ''],
  [{ type: 'Freelance-Remote' }, 'remote'], [{ type: 'Head office' }, ''], [{ title: 'Engineer (Remote)' }, 'remote'], [{ title: 'Remote Sensing Engineer' }, ''], [{ title: 'Hybrid Cloud Engineer' }, ''], [{ title: 'Nurse - Hybrid' }, 'hybrid'], [{ title: 'Account Executive, Remote in Germany' }, 'remote'],
  [{ mode: 'hybrid', text: 'This is a fully remote role.' }, 'hybrid'], [{ text: 'We work in a hybrid model.' }, 'hybrid'], [{ text: 'You will be in our Dublin office 3 days a week.' }, 'hybrid'], [{ text: 'Two to three days per week in the office.' }, 'hybrid'],
  [{ text: 'This role is fully remote.' }, 'remote'], [{ text: 'This is not a remote role.' }, 'office'], [{ text: 'Five days a week in the office.' }, 'office'], [{ text: '#LI-Remote' }, 'remote'],
  [{ place: 'Office Based - London, UK', text: 'We are a remote-first company.' }, 'office'], [{ place: 'Home based - EMEA / Office Based - London' }, 'remote'], [{ place: 'Dublin Office' }, ''],
  [{ text: 'A remote role with a hybrid schedule.' }, ''], [{ text: 'Benefits: work from anywhere for four weeks a year.' }, ''], [{ text: 'You build hybrid clouds.' }, ''], [{}, ''],
]) assert.equal(P.way(job), way, JSON.stringify(job));

// ---------- The kind of contract ----------
for (const [type, title, terms] of [['Full Time', '', 'full'], ['full-time', '', 'full'], ['Employee: Full Time', '', 'full'], ['Fulltime Permanent', '', 'full perm'], ['fixed_term / part time', '', 'part contract'], ['Permanent / full or part time', '', 'full part perm'],
  ['Freelance', '', 'contract'], ['intern', '', 'intern'], ['Old Church Vets, Ballyshannon [4078]', '', ''], [null, 'GTM Recruiter (12 month FTC)', 'contract'], [null, 'Technical Recruiter, Contract', 'contract'], [null, 'Contracts Manager', ''], [null, 'Contract Administrator', ''],
  [null, 'Internal Auditor', ''], [null, 'Legal Intern, Dublin', 'intern'], ['full-time', 'Temporary Works Engineer', 'full'], ['Fulltime Permanent', 'Cleaner - Part Time', 'part perm'], ['Fulltime Permanent', 'Deli Assistant - Full & Part Time', 'full part perm'], ['', '', '']]) assert.equal(P.terms(type, title), terms, type + ' / ' + title);
console.log('Places, countries, ways of working and contracts are read as people mean them.');
