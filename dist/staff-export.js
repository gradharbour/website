// Excel and CSV files for the CRM export (Operations > Settings > Export, docs/CRM.md). The server sends plain sheets
// (GET /api/staff/crm/export): fixed labelled columns, one row per submission, times as ISO text. This file turns them
// into a real .xlsx workbook in the browser, with no library: one sheet per form type, a bold frozen header row with
// filters, column widths, and real Excel dates in Irish time. Google Sheets opens the same file (File, Import, Upload).
// A CSV holds one sheet. Text that starts with =, +, - or @ is made safe so a spreadsheet never runs it as a formula.
// Nothing here touches the page, so server/check-crm.mjs tests it in Node.

const encoder = new TextEncoder();

// ---------- Dates ----------
const dublin = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

// The wall-clock time in Ireland for an ISO time, or the day itself for YYYY-MM-DD. null when it is not a date.
function irishParts(value, type) {
  const text = String(value ?? '');
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (day) return { y: Number(day[1]), m: Number(day[2]), d: Number(day[3]), h: 0, mi: 0, s: 0, dayOnly: true };
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return null;
  const date = new Date(text);
  if (Number.isNaN(date.valueOf())) return null;
  const parts = Object.fromEntries(dublin.formatToParts(date).map(({ type: name, value: part }) => [name, part]));
  const result = { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), h: Number(parts.hour), mi: Number(parts.minute), s: Number(parts.second) };
  return type === 'date' ? { ...result, h: 0, mi: 0, s: 0, dayOnly: true } : result;
}

// Excel stores a date as days since 30 Dec 1899, and the time of day as a fraction.
export function excelDate(value, type = 'datetime') {
  const parts = irishParts(value, type);
  if (!parts) return null;
  return (Date.UTC(parts.y, parts.m - 1, parts.d, parts.h, parts.mi, parts.s) - EXCEL_EPOCH) / 86400000;
}

const pad = (number) => String(number).padStart(2, '0');
// The same date as text for CSV: "2026-12-06 14:30" in Irish time, or "2026-12-06" for a day.
export function csvDate(value, type = 'datetime') {
  const parts = irishParts(value, type);
  if (!parts) return String(value ?? '');
  const day = parts.y + '-' + pad(parts.m) + '-' + pad(parts.d);
  return parts.dayOnly ? day : day + ' ' + pad(parts.h) + ':' + pad(parts.mi);
}

// ---------- Excel workbook ----------
const xml = (text) => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

export function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

// Sheet names: at most 31 characters, none of []:*?/\ and each one different.
function sheetNames(sheets) {
  const used = new Set();
  return sheets.map((sheet, index) => {
    let name = String(sheet.name || 'Sheet ' + (index + 1)).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet ' + (index + 1);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = name.slice(0, 27) + ' (' + n + ')';
    used.add(name.toLowerCase());
    return name;
  });
}

// Styles: 0 plain, 1 header (bold on a light fill), 2 date and time, 3 date, 4 text that wraps (it has line breaks).
const STYLES = HEAD + `<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd mmm yyyy hh:mm"/>`
  + '<numFmt numFmtId="165" formatCode="dd mmm yyyy"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE3EFE9"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function textCell(ref, value, style = 0) {
  const text = String(value).slice(0, 32767);
  const space = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t${space}>${xml(text)}</t></is></c>`;
}

function worksheet(sheet) {
  const columns = sheet.columns.length ? sheet.columns : [{ label: 'No data', type: 'text' }];
  const last = columnName(columns.length - 1);
  const height = sheet.rows.length + 1;
  const widths = columns.map((column) => Math.max(10, String(column.label).length + 4));
  const lines = ['<row r="1">' + columns.map((column, index) => textCell(columnName(index) + '1', column.label, 1)).join('') + '</row>'];
  sheet.rows.forEach((row, rowIndex) => {
    const r = rowIndex + 2;
    const cells = columns.map((column, index) => {
      const value = row[index];
      if (value == null || value === '') return '';
      const ref = columnName(index) + r;
      if (column.type === 'number' && typeof value === 'number' && Number.isFinite(value)) {
        widths[index] = Math.max(widths[index], String(value).length + 2);
        return `<c r="${ref}"><v>${value}</v></c>`;
      }
      if (column.type === 'datetime' || column.type === 'date') {
        const serial = excelDate(value, column.type);
        if (serial !== null) {
          widths[index] = Math.max(widths[index], column.type === 'date' ? 13 : 18);
          return `<c r="${ref}" s="${column.type === 'date' ? 3 : 2}"><v>${serial}</v></c>`;
        }
      }
      const text = String(value);
      const longest = Math.max(...text.split('\n').map((line) => line.length));
      widths[index] = Math.max(widths[index], Math.min(60, longest + 2));
      return textCell(ref, text, text.includes('\n') ? 4 : 0);
    }).join('');
    lines.push(`<row r="${r}">${cells}</row>`);
  });
  const ref = 'A1:' + last + height;
  return HEAD + `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><dimension ref="${ref}"/>`
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    + '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>'
    + '<cols>' + widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${Math.min(60, width)}" customWidth="1"/>`).join('') + '</cols>'
    + '<sheetData>' + lines.join('') + `</sheetData><autoFilter ref="${ref}"/></worksheet>`;
}

// The whole workbook as the bytes of an .xlsx file (a zip of XML parts).
export function buildXlsx(sheets) {
  const names = sheetNames(sheets);
  const files = [
    ['[Content_Types].xml', HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + '</Types>'],
    ['_rels/.rels', HEAD + `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', HEAD + `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>`
      + names.map((name, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('') + '</sheets><definedNames>'
      + sheets.map((sheet, index) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${xml(names[index].replace(/'/g, "''"))}'!$A$1:$${columnName(Math.max(sheet.columns.length, 1) - 1)}$${sheet.rows.length + 1}</definedName>`).join('')
      + '</definedNames></workbook>'],
    ['xl/_rels/workbook.xml.rels', HEAD + `<Relationships xmlns="${PACKAGE_REL}">`
      + sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, worksheet(sheet)]),
  ];
  return zip(files.map(([name, text]) => ({ name, data: encoder.encode(text) })));
}

// ---------- Zip (stored, no compression) ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;
    const local = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, day, 2], [14, crc, 4], [18, size, 4], [22, size, 4],
      [26, name.length, 2], [28, 0, 2]].forEach(([at, value, bytes]) => bytes === 4 ? local.setUint32(at, value, true) : local.setUint16(at, value, true));
    parts.push(new Uint8Array(local.buffer), name, file.data);
    const entry = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, day, 2], [16, crc, 4], [20, size, 4], [24, size, 4],
      [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]
      .forEach(([at, value, bytes]) => bytes === 4 ? entry.setUint32(at, value, true) : entry.setUint16(at, value, true));
    directory.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + size;
  }
  const directorySize = directory.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, directorySize, 4], [16, offset, 4], [20, 0, 2]]
    .forEach(([at, value, bytes]) => bytes === 4 ? end.setUint32(at, value, true) : end.setUint16(at, value, true));
  const all = [...parts, ...directory, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// ---------- CSV ----------
export function buildCsv(sheet) {
  const cell = (value, type) => {
    if (type === 'number' && typeof value === 'number' && Number.isFinite(value)) return String(value);
    let text = type === 'datetime' || type === 'date' ? csvDate(value, type) : String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const lines = [sheet.columns.map((column) => cell(column.label, 'text')).join(',')]
    .concat(sheet.rows.map((row) => sheet.columns.map((column, index) => cell(row[index], column.type)).join(',')));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// ---------- Download (browser only) ----------
export function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
