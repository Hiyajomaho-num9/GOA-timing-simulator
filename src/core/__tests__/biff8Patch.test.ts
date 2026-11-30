import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { patchBiff8Xls } from '../biff8Patch';
import { transformBiff8Rc4Stream } from '../mtkXlsDecrypt';
import { parseXlsxBuffer } from '../xlsxParser';
import { findCmdRegister, findP2pRegister } from '../mt9603P2p';

function toArrayBuffer(u8: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (!(u8 instanceof Uint8Array)) return u8;
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

function makeSampleMt9603Biff8(): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ver = XLSX.utils.aoa_to_sheet([
    ['Panel Interface', 'CMPI'],
    ['Project Name', 'MT9603_DEMO'],
  ]);
  const panel = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['ID', 'Name', 'Attribute', 'Value'],
    [16, 'PanelVTotal', '', 2250],
    [36, 'PanelHTotal', '', 4400],
    [37, 'PanelMinHTotal', '', 4320],
  ]);
  const general = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Value.2d'],
    ['ISP_Drveir common_Setting', 'set_5', '', '', '', 'TCBKC', '', '0x12', 75],
    ['P2P_CMD0', 'CH0_CMD0', '', '', 'CMPI', 'TCBKC', '', '0x40', '0x1504'],
    ['', 'CH1_CMD0', '', '', 'CMPI', 'TCBKC', '', '0x44', '0x1504'],
  ]);
  const gpio = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Bit', 'Type', 'Value.2d'],
    ['GPO6_CPV1', 'Repeat_mode_SEL', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry0_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_cmd1_LCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_cmd2_PCNT', '', '', '', '', '', '', '', '', 1200],
  ]);
  const tail = XLSX.utils.aoa_to_sheet([
    ['Version', 'Note'],
    ['1.0', 'Tail sheet must remain readable after offset shifts'],
  ]);
  XLSX.utils.book_append_sheet(wb, ver, 'Version');
  XLSX.utils.book_append_sheet(wb, panel, 'Panel');
  XLSX.utils.book_append_sheet(wb, general, 'GENERAL');
  XLSX.utils.book_append_sheet(wb, gpio, 'GPIO');
  XLSX.utils.book_append_sheet(wb, tail, 'Notes');
  const raw = XLSX.write(wb, { type: 'array', bookType: 'biff8' }) as ArrayBuffer | Uint8Array;
  return toArrayBuffer(raw);
}

/**
 * Stamp a distinctive custom ixfe (e.g. 0x0042) onto a target cell record inside a BIFF8 stream
 * and optionally add a custom CFB extra stream + VelvetSweatshop RC4 FILEPASS encryption.
 */
function instrumentBiff8(
  baseBuf: ArrayBuffer,
  opts: { customIxfe?: number; encrypt?: boolean; extraCfbStream?: boolean } = {},
): ArrayBuffer {
  const cfb = XLSX.CFB.read(new Uint8Array(baseBuf), { type: 'array' });
  const entry = XLSX.CFB.find(cfb, '/Workbook')!;
  let stream: Uint8Array = Uint8Array.from(entry.content as Uint8Array);

  // Stamp custom ixfe onto GENERAL!I3 (row 2, col 8 -> set_5) and GENERAL!I4 (row 3, col 8 -> CH0_CMD0)
  if (opts.customIxfe !== undefined) {
    const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    let pos = 0;
    const sheetOffsets: number[] = [];
    while (pos + 4 <= stream.length) {
      const id = dv.getUint16(pos, true);
      const len = dv.getUint16(pos + 2, true);
      if (id === 0x0085) sheetOffsets.push(dv.getUint32(pos + 4, true));
      if (id === 0x000a) break;
      pos += 4 + len;
    }
    // GENERAL is sheet index 2
    let p = sheetOffsets[2];
    let depth = 0;
    while (p + 4 <= stream.length) {
      const id = dv.getUint16(p, true);
      const len = dv.getUint16(p + 2, true);
      if (id === 0x0809) depth += 1;
      else if (id === 0x000a) { depth -= 1; if (depth === 0) break; }
      if (depth === 1 && (id === 0x027e || id === 0x0203 || id === 0x00fd || id === 0x0204)) {
        const rw = dv.getUint16(p + 4, true);
        const col = dv.getUint16(p + 6, true);
        if ((rw === 2 || rw === 3) && col === 8) {
          dv.setUint16(p + 8, opts.customIxfe, true);
        }
      }
      p += 4 + len;
    }
  }

  if (opts.encrypt) {
    // Insert a Standard RC4 FILEPASS (0x002F, 54 bytes body) right after Globals BOF (0x0809)
    const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    const bofTotal = 4 + dv.getUint16(2, true);
    const fpBodyLen = 54;
    const fpRec = new Uint8Array(4 + fpBodyLen);
    const fdv = new DataView(fpRec.buffer);
    fdv.setUint16(0, 0x002f, true);
    fdv.setUint16(2, fpBodyLen, true);
    fdv.setUint16(4, 0x0001, true); // RC4
    fdv.setUint16(6, 0x0001, true); // vMajor
    fdv.setUint16(8, 0x0001, true); // vMinor
    const salt = new Uint8Array(16);
    for (let i = 0; i < 16; i += 1) salt[i] = (i * 17 + 5) & 0xff;
    fpRec.set(salt, 10);

    const expanded = new Uint8Array(stream.length + fpRec.length);
    expanded.set(stream.subarray(0, bofTotal), 0);
    expanded.set(fpRec, bofTotal);
    expanded.set(stream.subarray(bofTotal), bofTotal + fpRec.length);

    // Shift all BOUNDSHEET lbPlyPos by fpRec.length
    const edv = new DataView(expanded.buffer);
    let pos = 0;
    while (pos + 4 <= expanded.length) {
      const id = edv.getUint16(pos, true);
      const len = edv.getUint16(pos + 2, true);
      if (id === 0x0085) {
        edv.setUint32(pos + 4, edv.getUint32(pos + 4, true) + fpRec.length, true);
      }
      if (id === 0x000a) break;
      pos += 4 + len;
    }

    stream = transformBiff8Rc4Stream(expanded, salt, { neutralizeFilepass: false });
  }

  entry.content = stream;
  entry.size = stream.length;

  if (opts.extraCfbStream) {
    XLSX.CFB.utils.cfb_add(cfb, '/CustomExtraData', new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  }

  const out = XLSX.CFB.write(cfb, { type: 'array' }) as Uint8Array;
  return toArrayBuffer(out);
}

function readCellIxfe(buf: ArrayBuffer, sheetIndex: number, targetRow: number, targetCol: number): number | undefined {
  const cfb = XLSX.CFB.read(new Uint8Array(buf), { type: 'array' });
  const entry = XLSX.CFB.find(cfb, '/Workbook')!;
  const stream = Uint8Array.from(entry.content as Uint8Array);
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  let pos = 0;
  const offsets: number[] = [];
  while (pos + 4 <= stream.length) {
    const id = dv.getUint16(pos, true);
    const len = dv.getUint16(pos + 2, true);
    if (id === 0x0085) offsets.push(dv.getUint32(pos + 4, true));
    if (id === 0x000a) break;
    pos += 4 + len;
  }
  let p = offsets[sheetIndex];
  let depth = 0;
  while (p + 4 <= stream.length) {
    const id = dv.getUint16(p, true);
    const len = dv.getUint16(p + 2, true);
    if (id === 0x0809) depth += 1;
    else if (id === 0x000a) { depth -= 1; if (depth === 0) break; }
    if (depth === 1 && (id === 0x027e || id === 0x0203 || id === 0x00fd || id === 0x0204 || id === 0x0201)) {
      if (dv.getUint16(p + 4, true) === targetRow && dv.getUint16(p + 6, true) === targetCol) {
        return dv.getUint16(p + 8, true);
      }
    }
    p += 4 + len;
  }
  return undefined;
}

describe('patchBiff8Xls lossless binary BIFF8 (.xls) cell-level patcher', () => {
  test('preserves cell ixfe style, extra CFB streams, and tail sheets when patching numbers and hex strings', () => {
    const base = makeSampleMt9603Biff8();
    const styled = instrumentBiff8(base, { customIxfe: 0x0037, extraCfbStream: true });

    const patched = patchBiff8Xls(styled, [
      { sheet: 'GENERAL', cell: 'I3', group: 'ISP_Drveir common_Setting', name: 'set_5', oldValue: 75, newValue: 99 },
      { sheet: 'GENERAL', cell: 'I4', group: 'P2P_CMD0', name: 'CH0_CMD0', oldValue: '0x1504', newValue: '0x2804' },
      { sheet: 'GPIO', cell: 'K8', group: 'GPO6_CPV1', name: 'gpo6_entry0_cmd2_PCNT', oldValue: 1200, newValue: 1350 },
    ]);

    const patchedAb = toArrayBuffer(patched);
    // Verify custom style index (ixfe = 0x0037) survived verbatim on BOTH numeric and string patched cells!
    assert.equal(readCellIxfe(patchedAb, 2, 2, 8), 0x0037);
    assert.equal(readCellIxfe(patchedAb, 2, 3, 8), 0x0037);

    // Verify unrelated CFB stream survived untouched!
    const cfb = XLSX.CFB.read(patched, { type: 'array' });
    const extra = XLSX.CFB.find(cfb, '/CustomExtraData');
    assert.ok(extra);
    assert.deepEqual(Array.from(extra.content as Uint8Array), [0xde, 0xad, 0xbe, 0xef]);

    // Verify round-trip parse reads all new values AND trailing sheet 'Notes' intact!
    const reparsed = parseXlsxBuffer(patchedAb, 'MT9603_sample.xls', 60, 'auto');
    assert.equal(findP2pRegister(reparsed.p2pConfig!, 'set_5')?.value, 99);
    assert.equal(findCmdRegister(reparsed.p2pConfig!, 0, 0)?.value, 0x2804);
    assert.equal(reparsed.gpos[0].entries[0].pcnt, 1350);
    assert.equal(reparsed.workbook.Sheets.Notes?.B2?.v, 'Tail sheet must remain readable after offset shifts');
  });

  test('round-trips RC4-encrypted BIFF8 (.xls), keeping original encryption and shifting subsequent sheets cleanly', () => {
    const base = makeSampleMt9603Biff8();
    const encrypted = instrumentBiff8(base, { customIxfe: 0x002a, encrypt: true });

    const patched = patchBiff8Xls(encrypted, [
      { sheet: 'GENERAL', cell: 'I4', group: 'P2P_CMD0', name: 'CH0_CMD0', oldValue: '0x1504', newValue: '0x3404' },
      { sheet: 'GENERAL', cell: 'I5', group: 'P2P_CMD0', name: 'CH1_CMD0', oldValue: '0x1504', newValue: '0x3404' },
      { sheet: 'GPIO', cell: 'K8', group: 'GPO6_CPV1', name: 'gpo6_entry0_cmd2_PCNT', oldValue: 1200, newValue: 1420 },
    ]);

    const reparsed = parseXlsxBuffer(toArrayBuffer(patched), 'MT9603_enc.xls', 60, 'auto');
    assert.equal(reparsed.wasEncrypted, true);
    assert.equal(findCmdRegister(reparsed.p2pConfig!, 0, 0)?.value, 0x3404);
    assert.equal(findCmdRegister(reparsed.p2pConfig!, 0, 1)?.value, 0x3404);
    assert.equal(reparsed.gpos[0].entries[0].pcnt, 1420);
    assert.equal(reparsed.workbook.Sheets.Notes?.B2?.v, 'Tail sheet must remain readable after offset shifts');
  });

  test('handles cell clearing, float64 numbers, inserting missing cells, and rejects invalid inputs', () => {
    const base = makeSampleMt9603Biff8();
    const patched = patchBiff8Xls(base, [
      { sheet: 'GENERAL', cell: 'I3', group: 'g', name: 'n', oldValue: 75, newValue: 12.75 },
      { sheet: 'GENERAL', cell: 'I5', group: 'g', name: 'n', oldValue: '0x1504', newValue: null },
      { sheet: 'Notes', cell: 'C3', group: 'g', name: 'n', oldValue: null, newValue: 'Inserted' },
    ]);
    const wb = XLSX.read(patched, { type: 'array' });
    assert.equal(wb.Sheets.GENERAL.I3?.v, 12.75);
    assert.equal(wb.Sheets.GENERAL.I5?.v, undefined);
    assert.equal(wb.Sheets.Notes.C3?.v, 'Inserted');

    assert.throws(() => patchBiff8Xls(new ArrayBuffer(16), [{ sheet: 'GPIO', cell: 'A1', group: '', name: '', oldValue: 0, newValue: 1 }]));
    assert.throws(() => patchBiff8Xls(base, [{ sheet: 'MissingSheet', cell: 'A1', group: '', name: '', oldValue: 0, newValue: 1 }]));
    assert.throws(() => patchBiff8Xls(base, [{ sheet: 'GPIO', cell: 'K8', group: '', name: '', oldValue: 0, newValue: Number.NaN }]));
  });
});
