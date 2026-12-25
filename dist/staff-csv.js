// Reading a CSV file in the browser, for the imports of Contacts and of Hiring contacts.
// RFC 4180 CSV: quoted cells, doubled quotes, line breaks inside quotes, a byte-order mark, and comma, semicolon or tab.
export function parseCsv(text) {
  const source = text.replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const count = (character) => firstLine.split(character).length - 1;
  const delimiter = count('\t') > count(',') && count('\t') > count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (quoted) {
      if (character === '"' && source[i + 1] === '"') { cell += '"'; i++; } else if (character === '"') quoted = false; else cell += character;
    } else if (character === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (character === delimiter) { row.push(cell); cell = ''; }
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += character;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((cells) => cells.map((value) => value.trim())).filter((cells) => cells.some(Boolean));
}

// The text of a CSV file. Excel's plain "CSV" is Windows-1252, not UTF-8: read as UTF-8, "Seán" lost its fada (QA 23 Dec 2026).
export function csvText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
