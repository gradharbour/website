// Writes docs/DATA-MAP.md: what every table, column, stored file and setting of the site holds.
//   node scripts/data-map.mjs
// The words come from docs/data-map.json, which is written by hand. Names, types, what must be filled and the links come from the migrations: they run here,
// in a database in memory. server/check-data-map.mjs uses the same functions. It fails when the words and the migrations do not fit together, or when the page is old.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const SOURCE = 'docs/data-map.json', PAGE = 'docs/DATA-MAP.md';
const root = new URL('../', import.meta.url);
// Without \r: on a Windows computer the files have other line ends.
export const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r/g, '');
export const readMap = () => JSON.parse(read(SOURCE));

// ---------- The database as the migrations leave it ----------
// { last, count, missing, tables: { name: { since, columns: { name: { type, must, first, key, since, link, codes } } } } }
// missing: files in drizzle/ that the journal does not name. The live database gets them all the same, and here they did not run.
export function readSchema() {
  const db = new DatabaseSync(':memory:'), since = {}, tables = {};
  const columnsOf = (table) => db.prepare('SELECT name, type, "notnull" AS must, dflt_value AS first, pk AS key FROM pragma_table_info(?)').all(table);
  const tablesNow = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const tags = JSON.parse(read('drizzle/meta/_journal.json')).entries.map((entry) => entry.tag);
  const missing = readdirSync(new URL('drizzle/', root)).filter((name) => name.endsWith('.sql') && !tags.includes(name.slice(0, -4)));
  for (const tag of tags) {
    for (const part of read(`drizzle/${tag}.sql`).split('--> statement-breakpoint')) if (part.replace(/--.*/g, '').trim()) db.exec(part);
    for (const { name } of tablesNow()) for (const column of ['', ...columnsOf(name).map((one) => '.' + one.name)]) since[name + column] ??= tag;
  }
  for (const { name, sql } of tablesNow()) {
    const columns = {}, codes = codesIn(sql);
    for (const one of columnsOf(name)) columns[one.name] = { type: one.type, must: Boolean(one.must || one.key), first: one.first, key: Boolean(one.key), since: since[name + '.' + one.name], codes: codes[one.name] };
    for (const one of db.prepare('SELECT "from" AS own, "table" AS other, "to" AS target FROM pragma_foreign_key_list(?)').all(name)) {
      columns[one.own].link = one.other + '.' + (one.target || columnsOf(one.other).find((column) => column.key).name);
    }
    tables[name] = { since: since[name], columns };
  }
  db.close();
  return { last: tags.at(-1), count: tags.length, missing, tables };
}
// The codes a column may hold: CHECK (x IN ('a', 'b')), also when it may be empty: CHECK (x IS NULL OR x IN ('a', 'b')). Other conditions say nothing about codes.
function codesIn(sql) {
  const codes = {}, plain = sql.replace(/'(?:[^']|'')*'|--.*/g, (one) => (one[0] === "'" ? one : ''));
  for (const [, empty, column, list] of plain.matchAll(/\bCHECK\s*\(\s*(?:[`"]?(\w+)[`"]?\s+IS\s+NULL\s+OR\s+)?[`"]?(\w+)[`"]?\s+IN\s*\(([^()]*)\)\s*\)/gi)) {
    if (!empty || empty === column) codes[column] = [...list.matchAll(/'((?:[^']|'')*)'|(-?\d+)/g)].map(([, text, number]) => text?.replaceAll("''", "'") ?? number);
  }
  return codes;
}

// ---------- The kinds of the Database page ----------
// The files of the server are joined into one and export nothing, so the first line of every entry in server/data-kinds.mjs is read as text.
export function readKinds() {
  const kinds = {};
  for (const [, kind, group, name, one, table] of read('server/data-kinds.mjs').matchAll(/^ {2}(\w+): \{ group: '(\w+)', name: '([^']+)', one: '([^']+)',.*? table: '(\w+)'/gm)) kinds[kind] = { group, name, one, table };
  return kinds;
}

// ---------- What the code of the server names ----------
// Its files without the checks: [{ name, text }].
const serverFiles = () => readdirSync(new URL('server/', root)).filter((name) => name.endsWith('.mjs') && !/^(?:check|eval)-/.test(name)).map((name) => ({ name, text: read('server/' + name) }));
const placeOf = (name, text, index) => `server/${name}:${text.slice(0, index).split('\n').length}`;
// Every file the code writes: [{ where, store, start }]. start is the fixed text its name begins with, such as candidate-cvs/, or null when it cannot be told.
// stores: BUCKET holds the files of the site, BACKUPS their copies, STUDIO is the notebook of the scrape studio (studio-run.mjs), which holds no files but keys.
export function readFileNames() {
  const texts = serverFiles();
  const startOf = (value, own, before, depth = 0) => {
    const fixed = /^['"`]([^'"`$]*)/.exec(value.trim())?.[1], called = /^\w+/.exec(value.trim())?.[0];
    if (fixed !== undefined || !called || depth > 4) return fixed || null;
    // The value of a const above it in the same file, else of a const or function anywhere.
    const line = new RegExp(`\\b${called} = (?:\\([^)]*\\) => )?(.+)`, 'g'), made = new RegExp(`function ${called}\\([^)]*\\) \\{[^}]*?return (.+)`);
    const near = [...own.slice(0, before).matchAll(line)].at(-1)?.[1] ?? texts.map(({ text }) => made.exec(text)?.[1] ?? [...text.matchAll(line)][0]?.[1]).find(Boolean);
    return near ? startOf(near, own, before, depth + 1) : null;
  };
  return texts.flatMap(({ name, text }) => [...text.matchAll(/\b(env\.BUCKET|env\.BACKUPS|store)\.put\(\s*(.+)/g)].map((found) => ({
    where: placeOf(name, text, found.index), store: found[1] === 'store' ? 'STUDIO' : found[1].slice(4), start: startOf(found[2], text, found.index) })));
}
export const fixedStart = (name) => name.split('<')[0];
// Every line that reads or saves a setting of crm_settings by its name: [{ where, setting }].
export function readSettings() {
  const named = /(?:\bcrmSetting\([^,'"`]+, ?|\bcrm_settings(?: \w+)? WHERE (?:\w+\.)?key ?= ?|\bINTO crm_settings \(key[^)]*\)\s*(?:VALUES \(|SELECT ))'([\w-]+)'/g;
  return serverFiles().flatMap(({ name, text }) => [...text.matchAll(named)].map((found) => ({ where: placeOf(name, text, found.index), setting: found[1] })));
}

// ---------- The page ----------
// The way of a role, from the customer to the answer of the employer. Every arrow is a column of the table it points to.
export const CHAIN = [['candidates', 'Customer'], ['matches', 'Role', 'candidate_id'], ['application_cv_versions', 'CV for the role', 'match_id'], ['applications', 'Application', 'cv_version_id'], ['application_updates', 'Answer', 'application_id']];
const PERSONAL = { yes: 'yes', some: 'some: only numbers or team addresses that lead to a person', no: 'no' };
const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\n/g, ' ');
const code = (text) => (text === '' ? 'empty' : '`' + text + '`');
const list = (all) => all.join(', ');

export function writePage(map, schema, kinds) {
  const names = Object.keys(map.tables), inGroup = (group) => names.filter((name) => map.tables[name].group === group);
  const total = Object.values(schema.tables).reduce((sum, table) => sum + Object.keys(table.columns).length, 0);
  const toTable = (name) => `[${name}](#${name})`, toLink = (link) => { const [table, column] = link.split('.'); return `${toTable(table)}.${column}`; };
  const lines = ['# The data map', '', '<!-- Written by scripts/data-map.mjs. Change the words in docs/data-map.json, never here. -->', '', map.about, '',
    `State: ${Object.keys(schema.tables).length} tables with ${total.toLocaleString('en-IE')} columns, after the migration \`${schema.last}\`.`, ''];

  lines.push('## How to read this page', '',
    '- The tables stand in groups. Pick the group that fits your question, then the table. Every name is a link.',
    '- Every table says what it holds, what one row is, whether it has personal data, how long it is kept and what removes it, and where Operations > Database shows it.',
    '- **Personal data**: `yes` is a name, an address, a phone number or the words of a person. `some` is only a number or a team address that leads to a person. `no` is nothing about a person.',
    '- **Must be filled** comes from the database: `yes` means that a row without it is refused. A code behind it is what stands there when nobody says anything.',
    '- Codes stand in this type: `active`. The site saves the code, and the pages show words for it. A code that is not listed here is refused by the database, or is not written by any code.',
    '- **Points to** names the table and column where the same number stands.',
    '- To change the words, edit `docs/data-map.json` and run `node scripts/data-map.mjs`. A migration needs its lines there too: `server/check-data-map.mjs` says which ones.', '');

  lines.push('## Groups', '');
  for (const [group, { name, about }] of Object.entries(map.groups)) lines.push(`- **${name}** (${inGroup(group).length}). ${about} ${list(inGroup(group).map(toTable))}`);

  lines.push('', '## The way of a role', '', 'From the customer to the answer of the employer. The name on an arrow is the column that holds the number of the box before it.', '', '```mermaid', 'flowchart LR',
    ...CHAIN.map(([table, name]) => `  ${table}["${name}<br/>${table}"]`), ...CHAIN.slice(1).map(([table, , column], index) => `  ${CHAIN[index][0]} -->|${column}| ${table}`), '```', '');

  lines.push('## Rules that hold in every table', '', '| What | How it is written |', '| --- | --- |', ...Object.entries(map.rules).map(([name, text]) => `| ${cell(name)} | ${cell(text)} |`), '');

  for (const [group, { name }] of Object.entries(map.groups)) {
    lines.push(`## ${name}: the tables`, '');
    for (const table of inGroup(group)) {
      const said = map.tables[table], columns = schema.tables[table]?.columns ?? {};
      const shown = (said.page ?? []).map((kind) => (kinds[kind]?.table === table ? kinds[kind].name : `inside ${kinds[kind]?.name}`));
      lines.push(`### ${table}`, '', said.about, '', `- One row: ${said.row}.`, `- Personal data: ${PERSONAL[said.personal]}.`, `- Kept: ${said.kept}`,
        `- On the Database page: ${shown.length ? list(shown) : 'not shown'}.`, '', '| Column | Type | Must be filled | What it holds |', '| --- | --- | --- | --- |');
      for (const [column, one] of Object.entries(columns)) {
        const entry = said.columns[column] ?? '', { about, values, link, json } = typeof entry === 'string' ? { about: entry } : entry;
        const words = [about, json && `Holds: ${json}`, values && Object.entries(values).map(([value, text]) => `<br>${code(value)}: ${text}`).join(''), link && `Points to ${toLink(link)}.`].filter(Boolean);
        const first = one.must && one.first !== null ? `, else ${code(one.first.replace(/^'(.*)'$/s, '$1'))}` : '';
        lines.push(`| \`${column}\` | ${one.type.toLowerCase()}${one.key ? ', key' : ''} | ${one.must ? 'yes' : 'no'}${first} | ${cell(words.join(' '))} |`);
      }
      lines.push('');
    }
  }

  lines.push('## Stored files', '', 'Files do not stand in the database. The site keeps them in its file store (`BUCKET`) and copies them every night into the backup store (`BACKUPS`).', '',
    '| Name in the store | Store | Type | What it is | Kept |', '| --- | --- | --- | --- | --- |');
  for (const [name, { store, type, about, link, kept }] of Object.entries(map.files)) lines.push(`| \`${name}\` | \`${store}\` | ${cell(type)} | ${cell(about + (link ? ` Points to ${toLink(link)}.` : ''))} | ${cell(kept)} |`);

  lines.push('', '## Keys', '', 'Some places hold many small things, each under a name. `<...>` stands for what the name is about, such as the number of a customer.', '');
  for (const [place, keys] of Object.entries(map.keys)) {
    lines.push(`### Keys of ${place}`, '', '| Key | What it says |', '| --- | --- |', ...Object.entries(keys).map(([key, text]) => `| \`${key}\` | ${cell(text)} |`), '');
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL(PAGE, root), writePage(readMap(), readSchema(), readKinds()));
  console.log('Written: ' + PAGE);
}
