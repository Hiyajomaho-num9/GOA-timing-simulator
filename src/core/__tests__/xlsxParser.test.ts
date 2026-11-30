import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseXlsxBuffer } from '../xlsxParser';
import { decodeGraffitoString, md5 } from '../mtkXlsDecrypt';

// Build a minimal MT9216-style workbook with Panel + GPIO sheets.
function buildWorkbook(): ArrayBuffer {
  const wb = XLSX.utils.book_new();

  // Panel sheet: name in col B (idx 1), value in col D (idx 3). Row 1 is header.
  const panel = XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', 'Field', 'Value'],
    ['Panel', 'PanelHTotal', '', 2170],
    ['Panel', 'PanelVTotal', '', 1140],
  ]);
  XLSX.utils.book_append_sheet(wb, panel, 'Panel');

  // GPIO sheet: group in col A (idx 0), name in col B (idx 1), value in col K (idx 10).
  // One GPO (index 1) with one entry: enable=1, level=1, cmd0 fcnt, cmd1 lcnt=0, cmd2 pcnt=10.
  const gpio = XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', '', '', '', '', '', '', '', '', 'Value'],
    ['GPO1_TEST', 'Combin_Type_SEL', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'Repeat_mode_SEL', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'Repeat_Count_num', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'Mask_region_EN', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO1_TEST', 'entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO1_TEST', 'entry0_cmd0_', '', '', '', '', '', '', '', '', 0x8001],
    ['GPO1_TEST', 'entry0_cmd1_', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'entry0_cmd2_', '', '', '', '', '', '', '', '', 10],
  ]);
  XLSX.utils.book_append_sheet(wb, gpio, 'GPIO');

  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

test('parseXlsxBuffer: detects MT9216 when no 9603 markers present', () => {
  const parsed = parseXlsxBuffer(buildWorkbook(), 'sample.xlsx', 60);
  assert.equal(parsed.soc, 'mt9216');
});

test('parseXlsxBuffer: timing uses PanelHTotal + 1', () => {
  const parsed = parseXlsxBuffer(buildWorkbook(), 'sample.xlsx', 60);
  assert.equal(parsed.timing.htotalRegister, 2170);
  assert.equal(parsed.timing.htotal, 2171);
  assert.equal(parsed.timing.vtotal, 1140);
  assert.equal(parsed.timing.frameRate, 60);
});

test('parseXlsxBuffer: builds one GPO with correct entry decode (packed-fcnt)', () => {
  const parsed = parseXlsxBuffer(buildWorkbook(), 'sample.xlsx', 60);
  assert.equal(parsed.gpos.length, 1);
  const gpo = parsed.gpos[0];
  assert.equal(gpo.index, 1);
  assert.equal(gpo.group, 'GPO1_TEST');
  assert.equal(gpo.repeatMode, 0);
  assert.equal(gpo.entries.length, 1);
  const e = gpo.entries[0];
  assert.equal(e.enabled, true);
  // packed-fcnt: level from fcnt bit 0x4000. fcnt=0x8001 -> 0x4000 not set -> level 0,
  // but entry0_Trigger_Value=1 also sets level. normalizeEntry for packed-fcnt uses fcnt bits,
  // so level should come from fcnt (0x8001 -> low). Verify against actual decode.
  assert.equal(e.level, 0); // 0x8001: enable bit set, level bit (0x4000) clear -> low
  assert.equal(e.pcnt, 10);
  assert.equal(e.lcnt, 0);
});

test('parseXlsxBuffer: cell refs captured for patch round-trip', () => {
  const parsed = parseXlsxBuffer(buildWorkbook(), 'sample.xlsx', 60);
  const gpo = parsed.gpos[0];
  const pcntCell = gpo.entries[0].cells?.pcnt;
  assert.ok(pcntCell, 'pcnt cell ref captured');
  assert.equal(pcntCell?.sheet, 'GPIO');
  assert.ok(pcntCell?.address.match(/K\d+/), `pcnt cell in K column, got ${pcntCell?.address}`);
});

test('parseXlsxBuffer: detectSocProfile picks MT9603 from filename', () => {
  const parsed = parseXlsxBuffer(buildWorkbook(), 'MT9603_sample.xlsx', 60);
  assert.equal(parsed.soc, 'mt9603');
});

test('parseXlsxBuffer: detectSocProfile routes MT9219 -> mt9216 and MT9016 -> mt9603 (filename & Version sheet)', () => {
  // Filename routing
  assert.equal(parseXlsxBuffer(buildWorkbook(), 'MT9219_panel.xlsx', 60).soc, 'mt9216');
  assert.equal(parseXlsxBuffer(buildWorkbook(), '9219_demo_sample.xlsx', 60).soc, 'mt9216');
  assert.equal(parseXlsxBuffer(buildWorkbook(), 'MT9016_panel.xlsx', 60).soc, 'mt9603');
  assert.equal(parseXlsxBuffer(buildWorkbook(), '9016_demo_sample.xlsx', 60).soc, 'mt9603');

  // Version sheet MT9219 takes priority even when Panel Interface is CSPI
  const wb9219 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb9219, XLSX.utils.aoa_to_sheet([
    ['Item', 'Value'],
    ['Panel Interface', 'CSPI'],
    ['Project Name', 'MT9219_CSPI_TEST'],
  ]), 'Version');
  XLSX.utils.book_append_sheet(wb9219, XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', 'Field', 'Value'],
    ['Panel', 'PanelHTotal', '', 2170],
    ['Panel', 'PanelVTotal', '', 1140],
  ]), 'Panel');
  XLSX.utils.book_append_sheet(wb9219, XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', '', '', '', '', '', '', '', '', 'Value'],
    ['GPO1_TEST', 'entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO1_TEST', 'entry0_cmd0_', '', '', '', '', '', '', '', '', 0x8001],
    ['GPO1_TEST', 'entry0_cmd1_', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'entry0_cmd2_', '', '', '', '', '', '', '', '', 10],
  ]), 'GPIO');
  const buf9219 = XLSX.write(wb9219, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  assert.equal(parseXlsxBuffer(buf9219, 'renamed.xlsx', 60, 'auto').soc, 'mt9216');

  // Version sheet MT9016 routes to mt9603 even without P2P interface keywords
  const wb9016 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb9016, XLSX.utils.aoa_to_sheet([
    ['Item', 'Value'],
    ['Project Name', 'MT9016_DEMO'],
  ]), 'Version');
  XLSX.utils.book_append_sheet(wb9016, XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', 'Field', 'Value'],
    ['Panel', 'PanelHTotal', '', 4400],
    ['Panel', 'PanelVTotal', '', 2250],
  ]), 'Panel');
  XLSX.utils.book_append_sheet(wb9016, XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', '', '', '', '', '', '', '', '', 'Value'],
    ['GPO1_TEST', 'entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO1_TEST', 'entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO1_TEST', 'entry0_cmd0_', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'entry0_cmd1_', '', '', '', '', '', '', '', '', 0],
    ['GPO1_TEST', 'entry0_cmd2_', '', '', '', '', '', '', '', '', 100],
  ]), 'GPIO');
  const buf9016 = XLSX.write(wb9016, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  assert.equal(parseXlsxBuffer(buf9016, 'renamed.xlsx', 60, 'auto').soc, 'mt9603');
});

test('parseXlsxBuffer: skips Attribute=ignore rows and mismatched Interface rows', () => {
  const wb = XLSX.utils.book_new();
  const version = XLSX.utils.aoa_to_sheet([
    ['Item', 'Value'],
    ['Panel Interface', 'CSPI'],
    ['Project Name', '9603_TEST_60'],
  ]);
  XLSX.utils.book_append_sheet(wb, version, 'Version');
  const panel = XLSX.utils.aoa_to_sheet([
    ['ID', 'Name', 'Attribute', 'Value'],
    ['36', 'PanelHTotal', 'ignore', 9999],
    ['36', 'PanelHTotal', '', 4400],
    ['16', 'PanelVTotal', '', 2250],
  ]);
  XLSX.utils.book_append_sheet(wb, panel, 'Panel');
  const gpio = XLSX.utils.aoa_to_sheet([
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Pad', 'CName', 'Value'],
    ['GPO1_STV', 'gpo1_entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO1_STV', 'gpo1_entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO1_STV', 'gpo1_entry0_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO1_STV', 'gpo1_entry0_cmd1_LCNT', '', '', '', '', '', '', '', '', 10],
    ['GPO1_STV', 'gpo1_entry0_cmd2_PCNT', '', '', 'CEDS', '', '', '', '', '', 999],
    ['GPO1_STV', 'gpo1_entry0_cmd2_PCNT', '', '', 'CSPI', '', '', '', '', '', 500],
    ['GPO9_DEAD', 'gpo9_entry0_enable', 'Ignore', '', '', '', '', '', '', '', 1],
    ['GPO9_DEAD', 'gpo9_entry0_cmd2_PCNT', 'Ignore', '', '', '', '', '', '', '', 123],
  ]);
  XLSX.utils.book_append_sheet(wb, gpio, 'GPIO');
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsed = parseXlsxBuffer(bytes, 'renamed.xlsx', 60, 'auto');
  assert.equal(parsed.soc, 'mt9603');
  assert.equal(parsed.panelInterface, 'CSPI');
  assert.equal(parsed.timing.panelHtotal, 4400);
  assert.equal(parsed.gpos.length, 1);
  assert.equal(parsed.gpos[0].entries[0].pcnt, 500);
});

test('mtkXlsDecrypt: pure-TS MD5 and Graffito ** XOR decoder match RFC 1321 and MTK spec', () => {
  const hex = (bytes: Uint8Array) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(hex(md5(new Uint8Array([]))), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(hex(md5(new TextEncoder().encode('abc'))), '900150983cd24fb0d6963f7d28e17f72');
  // Encode "MT9603" with XOR_KEY = [100, 89, 10, 10, 89, 100]
  const key = [100, 89, 10, 10, 89, 100];
  const encoded = '**' + Array.from('MT9603').map((ch, i) => String(ch.charCodeAt(0) ^ key[i % 6])).join('**');
  assert.equal(decodeGraffitoString(encoded), 'MT9603');
});
