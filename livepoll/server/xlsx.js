'use strict';
// 엑셀 파일(.xlsx)을 바깥 프로그램 없이 만든다. .xlsx는 XML 몇 개를 담은 압축 파일이다.
// workbook([{ name, rows, widths?, filter? }]) → Buffer
//  rows: 배열의 배열. 숫자는 숫자 칸으로, 나머지는 글자 칸으로 들어간다(글자 칸은 수식으로 해석되지 않는다).
//  한 줄에 모양을 주려면 head([...]) 또는 title([...])로 감싼다.
const zlib = require('node:zlib');

const mark = (kind) => (row) => Object.defineProperty(row, 'kind', { value: kind });
const head = mark('head'); // 표의 머리 줄: 굵게, 옅은 바탕, 아래 줄
const title = mark('title'); // 덩어리의 제목: 굵고 크게

const STYLE = { body: 0, head: 1, title: 2 };
const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="3"><font><sz val="11"/><name val="맑은 고딕"/><family val="2"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/><family val="2"/></font><font><b/><sz val="13"/><name val="맑은 고딕"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1E9D9"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF2B2D3A"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="3">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// XML에 쓸 수 없는 글자(제어 문자, 짝이 없는 대리 문자)를 지우고 특수 글자를 바꾼다.
const clean = (s) => String(s).toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
const esc = (s) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const colName = (i) => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
// 화면에서 차지하는 폭: 한글은 두 칸
const textWidth = (v) => Math.max(0, ...String(v ?? '').split('\n').map((l) => [...l].reduce((n, c) => n + (c.codePointAt(0) > 0x2e7f ? 2 : 1), 0)));

function sheetXml({ rows, widths, filter }) {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const width = Array.from({ length: cols }, (_, c) => (widths && widths[c]) || Math.min(60, Math.max(10, ...rows.filter((r) => r.kind !== 'title').map((r) => textWidth(r[c]) + 2))));
  const body = rows.map((r, i) => {
    const s = STYLE[r.kind] || STYLE.body;
    const cells = r.map((v, c) => {
      if (v === '' || v === null || v === undefined) return s === STYLE.head ? `<c r="${colName(c)}${i + 1}" s="${s}"/>` : '';
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${colName(c)}${i + 1}" s="${s}"><v>${v}</v></c>`;
      return `<c r="${colName(c)}${i + 1}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v).slice(0, 32000)}</t></is></c>`;
    }).join('');
    return `<row r="${i + 1}">${cells}</row>`;
  }).join('');
  const pane = filter ? '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>' : '<sheetView workbookViewId="0"/>';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
    + `<sheetViews>${pane}</sheetViews><cols>${width.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${body}</sheetData>${filter && rows.length > 1 ? `<autoFilter ref="A1:${colName(cols - 1)}${rows.length}"/>` : ''}<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

// 압축 파일: 파일마다 앞머리 + 내용, 끝에 차례표
function zip(files) {
  const parts = [];
  const table = [];
  let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, 'utf8');
    const data = zlib.deflateRawSync(raw);
    const fn = Buffer.from(name, 'ascii');
    const meta = Buffer.alloc(26); // 필요 버전 ~ 덧붙임 길이: 앞머리와 차례표가 함께 쓰는 부분
    meta.writeUInt16LE(20, 0);
    meta.writeUInt16LE(8, 4);
    meta.writeUInt16LE(0x21, 8); // 1980-01-01
    meta.writeUInt32LE(zlib.crc32(raw), 10);
    meta.writeUInt32LE(data.length, 14);
    meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(fn.length, 22);
    parts.push(Buffer.from('504b0304', 'hex'), meta, fn, data);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    table.push(Buffer.from('504b01021400', 'hex'), meta, rest, fn);
    at += 30 + fn.length + data.length;
  }
  const dir = Buffer.concat(table);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

function workbook(sheets) {
  const ns = 'http://schemas.openxmlformats.org/';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  return zip([
    ['[Content_Types].xml', `${xml}<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>'],
    ['_rels/.rels', `${xml}<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${xml}<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`
      + `${sheets.some((s) => s.filter && s.rows.length > 1) ? `<definedNames>${sheets.map((s, i) => (s.filter && s.rows.length > 1 ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(s.name)}'!$A$1:$${colName(Math.max(...s.rows.map((r) => r.length)) - 1)}$${s.rows.length}</definedName>` : '')).join('')}</definedNames>` : ''}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `${xml}<Relationships xmlns="${ns}package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${ns}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}

module.exports = { workbook, head, title };
