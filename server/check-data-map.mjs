// The data map (docs/data-map.json, docs/DATA-MAP.md) against the database, the Database page and the file store. A migration that adds a table or a column fails
// here until its meaning is written down. Every line of a failure says what to do.
import assert from 'node:assert/strict';
import { PAGE, SOURCE, CHAIN, fixedStart, read, readFileNames, readKinds, readMap, readSchema, readSettings, writePage } from '../scripts/data-map.mjs';

const map = readMap(), schema = readSchema(), kinds = readKinds(), written = readFileNames(), settings = readSettings();
const { tables } = schema, columnOf = (link) => { const [table, column] = String(link).split('.'); return tables[table]?.columns[column]; };
const parts = [];
// problems: sentences that say what to do. done: the line when there are none.
const part = (problems, done) => { if (problems.length) parts.push(...problems); else console.log('PASS ' + done); };
const entry = (table, column) => { const said = map.tables[table]?.columns?.[column]; return typeof said === 'string' ? { about: said } : said; };
const columns = Object.entries(tables).flatMap(([table, { columns: all }]) => Object.entries(all).map(([column, one]) => ({ table, column, name: `${table}.${column}`, one, said: entry(table, column) })));
assert(Object.keys(tables).length > 100 && columns.length > 1000 && Object.keys(kinds).length > 20 && written.length > 10 && settings.length > 20, 'the script reads the tables, the kinds of the Database page, the names of stored files and the settings');

// ---------- The migrations ----------
part(schema.missing.map((name) => `drizzle/${name}: drizzle/meta/_journal.json does not name this migration, so the tests and the data map do not know what it changes. Add its name at the end of the journal.`),
  `all ${schema.count} migrations stand in the journal`);

// ---------- Every table and column, and none that is not there ----------
{
  const problems = [];
  for (const [table, { since, columns: all }] of Object.entries(tables)) {
    if (!map.tables[table]) problems.push(`${table}: the migration ${since} made this table, and ${SOURCE} does not say what it holds. Add it with group, about, row, personal, kept and a line for each of its ${Object.keys(all).length} columns.`);
  }
  for (const { table, name, one, said } of columns) if (map.tables[table] && !said?.about) problems.push(`${name}: the migration ${one.since} made this column, and ${SOURCE} does not say what it means. Add a line for it.`);
  for (const [table, said] of Object.entries(map.tables)) {
    if (!tables[table]) { problems.push(`${table}: ${SOURCE} names this table, but the database has none with that name. Correct the name, or take it out.`); continue; }
    for (const column of Object.keys(said.columns ?? {})) if (!tables[table].columns[column]) problems.push(`${table}.${column}: ${SOURCE} names this column, but the table has none with that name. Correct the name, or take it out.`);
    if (!map.groups[said.group]) problems.push(`${table}: "group" is ${JSON.stringify(said.group)}. Use one of ${Object.keys(map.groups).join(', ')}.`);
    if (!['yes', 'some', 'no'].includes(said.personal)) problems.push(`${table}: "personal" is ${JSON.stringify(said.personal)}. Write yes, some or no.`);
    for (const key of ['about', 'row', 'kept']) if (!said[key]?.trim()) problems.push(`${table}: "${key}" is empty. Write it.`);
  }
  part(problems, `every table and column has its meaning: ${Object.keys(tables).length} tables, ${columns.length.toLocaleString('en-IE')} columns`);
}

// ---------- Codes ----------
{
  const problems = [], coded = columns.filter(({ one, said }) => one.codes && said);
  for (const { name, one, said } of coded) {
    const here = Object.keys(said.values ?? {}), missing = one.codes.filter((code) => !here.includes(code)), wrong = here.filter((code) => !one.codes.includes(code));
    const shown = (codes) => codes.map((code) => JSON.stringify(code)).join(', ');
    if (missing.length || wrong.length) problems.push(`${name}: the database takes ${shown(one.codes)}.${missing.length ? ` Say in "values" what ${shown(missing)} means.` : ''}${wrong.length ? ` Take ${shown(wrong)} out of "values".` : ''}`);
  }
  part(problems, `the codes of ${coded.length} columns are the ones the database takes`);
}

// ---------- Links ----------
{
  const problems = [];
  let links = 0;
  for (const { name, one, said } of columns) {
    if (one.link && said && said.link !== one.link) problems.push(`${name}: in the database this column points to ${one.link}. Write "link": "${one.link}".`);
    if (said?.link) { links++; if (!columnOf(said.link)) problems.push(`${name}: "link" is ${JSON.stringify(said.link)}, and there is no such column. Write table.column.`); }
  }
  for (const [index, [table, , column]] of CHAIN.entries()) if (column && !tables[table]?.columns[column]) problems.push(`scripts/data-map.mjs: the way of a role goes from ${CHAIN[index - 1][0]} to ${table} by ${column}, and there is no such column. Correct CHAIN.`);
  for (const [name, { link }] of Object.entries(map.files)) if (link && !columnOf(link)) problems.push(`${name}: "link" is ${JSON.stringify(link)}, and there is no such column. Write table.column.`);
  part(problems, `${links} links between columns, and each points to a column that is there`);
}

// ---------- The Database page ----------
{
  const problems = [];
  for (const [kind, { table }] of Object.entries(kinds)) if (map.tables[table] && !map.tables[table].page?.includes(kind)) problems.push(`${table}: the Database page shows it as "${kind}" (server/data-kinds.mjs). Add "${kind}" to its "page".`);
  for (const [table, { page = [] }] of Object.entries(map.tables)) for (const kind of page) if (!kinds[kind]) problems.push(`${table}: "page" names the kind "${kind}", which server/data-kinds.mjs does not have. Take it out.`);
  part(problems, `the ${Object.keys(kinds).length} kinds of the Database page stand at their tables`);
}

// ---------- Stored files ----------
{
  const problems = [], files = Object.entries(map.files), studio = Object.keys(map.keys.STUDIO ?? {});
  for (const { where, store, start } of written) {
    if (!start) problems.push(`${where}: this line writes into the store ${store}, and the check cannot tell how the name begins. Let the name begin with a fixed text, such as 'candidate-cvs/' + id.`);
    else if (store === 'STUDIO' ? !studio.some((key) => fixedStart(key) === start) : !files.some(([name, said]) => said.store === store && fixedStart(name) === start)) {
      problems.push(`${where}: this line writes ${start}<...> into the store ${store}, and ${SOURCE} does not say what that is. Add it to ${store === 'STUDIO' ? '"keys", under STUDIO' : `"files", with "store": "${store}"`}.`);
    }
  }
  for (const [name, said] of files) {
    if (!written.some(({ store, start }) => store === said.store && fixedStart(name) === start)) problems.push(`${name}: ${SOURCE} names this file, but no line of the code writes it into the store ${said.store}. Correct it, or take it out.`);
    for (const key of ['about', 'type', 'kept']) if (!said[key]?.trim()) problems.push(`${name}: "${key}" is empty. Write it.`);
  }
  part(problems, `every file the code stores is on the map: ${files.length} names in ${new Set(files.map(([, { store }]) => store)).size} stores`);
}

// ---------- Settings ----------
{
  const names = new Map(settings.map(({ where, setting }) => [setting, where])), known = map.keys.crm_settings ?? {};
  part([...names].filter(([setting]) => !known[setting]).map(([setting, where]) => `${where}: this line uses the setting "${setting}", and ${SOURCE} does not say what it holds. Add it to "keys", under crm_settings.`),
    `the ${names.size} settings that the code reads by name are on the map`);
}

// ---------- Keys, and how the texts are written ----------
{
  const problems = [];
  for (const place of Object.keys(map.keys)) if (place !== 'STUDIO' && !tables[place] && !columnOf(place)) problems.push(`"keys" names ${place}, which is no table and no column. Write table or table.column.`);
  let texts = 0;
  const look = (value, where) => {
    if (typeof value !== 'string') { for (const [key, one] of Object.entries(value ?? {})) look(one, where ? where + ' > ' + key : key); return; }
    texts++;
    if (value.length > 240) problems.push(`${where}: this text has ${value.length} letters. Make it 240 or fewer.`);
    if (/[\u2013\u2014]/.test(value)) problems.push(`${where}: this text has a long dash. Use a comma, a colon or a full stop.`);
  };
  look(map, '');
  part(problems, `${texts.toLocaleString('en-IE')} short texts, none over 240 letters and none with a long dash`);
}

// ---------- The page ----------
// Only when all of the above is right: a page of a map with holes says nothing.
if (!parts.length) part(writePage(map, schema, kinds) === read(PAGE) ? [] : [`${PAGE} is not what the script writes now.`], `${PAGE} is what the script writes now`);

assert(!parts.length, `${parts.length} things to put right in the data map. Afterwards run: node scripts/data-map.mjs\n- ` + parts.join('\n- '));
