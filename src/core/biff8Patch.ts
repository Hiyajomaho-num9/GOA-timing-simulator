// Lossless binary BIFF8 (.xls) cell-level patcher.
// Modifies only the targeted cell records inside the OLE2 /Workbook stream,
// preserving 100% of original styles (ixfe/XF/FONT/BORDER/FILL), column widths,
// row heights, merged cells, freeze panes, drawings, History sheet, extra CFB
// streams, and original MTK RC4 ("VelvetSweatshop") encryption when present.
import * as XLSX from 'xlsx';
import type { PatchItem } from './types';
import {
  findBiff8Filepass,
  isOle2Buffer,
  transformBiff8Rc4Stream,
} from './mtkXlsDecrypt';

const REC_FORMULA = 0x0006;
const REC_EOF = 0x000a;
const REC_CONTINUE = 0x003c;
const REC_BOUNDSHEET = 0x0085;
const REC_MULRK = 0x00bd;
const REC_MULBLANK = 0x00be;
const REC_DBCELL = 0x00d7;
const REC_LABELSST = 0x00fd;
const REC_DIMENSIONS = 0x0200;
const REC_BLANK = 0x0201;
const REC_NUMBER = 0x0203;
const REC_LABEL = 0x0204;
const REC_BOOLERR = 0x0205;
const REC_STRING = 0x0207;
const REC_ROW = 0x0208;
const REC_INDEX = 0x020b;
const REC_RK = 0x027e;
const REC_BOF = 0x0809;

const SINGLE_CELL_RECS = new Set<number>([
  REC_RK,
  REC_NUMBER,
  REC_LABELSST,
  REC_LABEL,
  REC_BLANK,
  REC_BOOLERR,
  REC_FORMULA,
]);

type BiffRecord = {
  id: number;
  data: Uint8Array;
};

type BoundSheetEntry = {
  name: string;
  lbPlyPos: number;
  globalRecIndex: number;
};

type CellPatch = {
  row: number; // 0-based
  col: number; // 0-based
  value: string | number | null;
};

/**
 * Patch an original OLE2 BIFF8 .xls buffer in-place at the cell record level,
 * preserving all formatting, styles, layout, extra streams, and encryption.
 */
export function patchBiff8Xls(
  source: ArrayBuffer,
  patches: PatchItem[],
): Uint8Array {
  if (!isOle2Buffer(source)) {
    throw new Error('源文件不是有效的 BIFF8 (.xls) 二进制格式。');
  }

  const cfb = XLSX.CFB.read(new Uint8Array(source), { type: 'array' });
  const entry = XLSX.CFB.find(cfb, '/Workbook') ?? XLSX.CFB.find(cfb, '/Book');
  if (!entry || !entry.content) {
    throw new Error('BIFF8 (.xls) 文件缺少 Workbook 流。');
  }

  const rawStream = Uint8Array.from(entry.content);
  const fp = findBiff8Filepass(rawStream);
  if (fp && !fp.salt) {
    throw new Error(`暂不支持无损回写此加密方案的 .xls（type=${fp.encType}, v=${fp.vMajor}.${fp.vMinor}）。`);
  }

  // Decrypt in memory while keeping FILEPASS intact at its exact original size.
  const plainStream = fp?.salt
    ? transformBiff8Rc4Stream(rawStream, fp.salt, { neutralizeFilepass: false })
    : rawStream;

  // Coalesce patches per (sheet, row, col) so only final net values are written.
  const dedup = new Map<string, { sheet: string; patch: CellPatch }>();
  for (const p of patches) {
    if (typeof p.newValue === 'number' && !Number.isFinite(p.newValue)) {
      throw new Error('不能导出非有限数值：' + p.cell);
    }
    const pos = parseBiff8CellAddress(p.cell);
    const key = `${p.sheet}!${pos.row0}:${pos.col0}`;
    dedup.set(key, { sheet: p.sheet, patch: { row: pos.row0, col: pos.col0, value: p.newValue } });
  }
  const patchMap = new Map<string, CellPatch[]>();
  for (const item of dedup.values()) {
    const list = patchMap.get(item.sheet) ?? [];
    list.push(item.patch);
    patchMap.set(item.sheet, list);
  }

  if (patchMap.size === 0) {
    return new Uint8Array(source.slice(0));
  }

  // 1. Parse Workbook Globals (BOF .. EOF) and collect BOUNDSHEET entries.
  const { records: globalsRecs, nextPos: globalsEnd } = readSubstreamRecords(plainStream, 0);
  const boundSheets: BoundSheetEntry[] = [];
  for (let i = 0; i < globalsRecs.length; i += 1) {
    const rec = globalsRecs[i];
    if (rec.id !== REC_BOUNDSHEET) continue;
    const dv = asDataView(rec.data);
    const lbPlyPos = dv.getUint32(0, true);
    const name = decodeBoundSheetName(rec.data);
    boundSheets.push({ name, lbPlyPos, globalRecIndex: i });
  }

  if (boundSheets.length === 0) {
    throw new Error('BIFF8 Workbook 缺少 BOUNDSHEET 记录。');
  }

  // Verify every patched sheet exists in BOUNDSHEET.
  const sheetByName = new Map(boundSheets.map((s) => [s.name, s]));
  for (const sheetName of patchMap.keys()) {
    if (!sheetByName.has(sheetName)) {
      throw new Error('BIFF8 找不到工作表：' + sheetName);
    }
  }

  // 2. Slice the stream into [prefix (globals + any gap), sheet0, sheet1, ...] ordered by lbPlyPos.
  const sortedSheets = [...boundSheets].sort((a, b) => a.lbPlyPos - b.lbPlyPos);
  const firstSheetPos = sortedSheets[0].lbPlyPos;
  if (firstSheetPos < globalsEnd) {
    throw new Error('BIFF8 BOUNDSHEET 偏移异常。');
  }
  const globalsGap = plainStream.subarray(globalsEnd, firstSheetPos);

  type SheetSegment = {
    entry: BoundSheetEntry;
    oldOffset: number;
    records: BiffRecord[];
    tailBytes: Uint8Array;
    layoutChanged: boolean;
  };

  const segments: SheetSegment[] = [];
  for (let i = 0; i < sortedSheets.length; i += 1) {
    const s = sortedSheets[i];
    const segEnd = i + 1 < sortedSheets.length ? sortedSheets[i + 1].lbPlyPos : plainStream.length;
    const { records, nextPos } = readSubstreamRecords(plainStream, s.lbPlyPos, segEnd);
    const tailBytes = plainStream.subarray(nextPos, segEnd);

    const cellPatches = patchMap.get(s.name);
    let layoutChanged = false;
    let patchedRecords = records;
    if (cellPatches && cellPatches.length > 0) {
      const res = applyCellPatchesToSheet(records, cellPatches);
      patchedRecords = res.records;
      layoutChanged = res.layoutChanged;
    }

    segments.push({
      entry: s,
      oldOffset: s.lbPlyPos,
      records: patchedRecords,
      tailBytes,
      layoutChanged,
    });
  }

  // 3. Compute new stream offsets, update BOUNDSHEET.lbPlyPos and unmodified sheets' INDEX.rgibRw[].
  const globalsBytesLen = serializedRecordsLength(globalsRecs);
  let cursor = globalsBytesLen + globalsGap.length;
  for (const seg of segments) {
    const newOffset = cursor;
    const delta = newOffset - seg.oldOffset;

    // Update BOUNDSHEET lbPlyPos in globals (in-place 4 bytes; globals size NEVER changes).
    const bsRec = globalsRecs[seg.entry.globalRecIndex];
    asDataView(bsRec.data).setUint32(0, newOffset >>> 0, true);

    // Shift absolute DBCELL pointers inside INDEX (0x020B) for unmodified shifted sheets.
    if (!seg.layoutChanged && delta !== 0) {
      shiftWorksheetIndexOffsets(seg.records, delta);
    }

    cursor += serializedRecordsLength(seg.records) + seg.tailBytes.length;
  }

  // 4. Assemble finalized plaintext Workbook stream.
  const assembled = new Uint8Array(cursor);
  let writePos = writeRecordsInto(assembled, 0, globalsRecs);
  if (globalsGap.length > 0) {
    assembled.set(globalsGap, writePos);
    writePos += globalsGap.length;
  }
  for (const seg of segments) {
    writePos = writeRecordsInto(assembled, writePos, seg.records);
    if (seg.tailBytes.length > 0) {
      assembled.set(seg.tailBytes, writePos);
      writePos += seg.tailBytes.length;
    }
  }

  // 5. Re-encrypt with the exact original RC4 salt if the source file was encrypted.
  const finalStream = fp?.salt
    ? transformBiff8Rc4Stream(assembled, fp.salt, { neutralizeFilepass: false })
    : assembled;

  entry.content = finalStream;
  entry.size = finalStream.length;
  const out = XLSX.CFB.write(cfb, { type: 'array' }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

// ---------- Sheet-level cell patching ----------

function applyCellPatchesToSheet(
  origRecords: BiffRecord[],
  patches: CellPatch[],
): { records: BiffRecord[]; layoutChanged: boolean } {
  let records: BiffRecord[] = origRecords.map((r) => ({ id: r.id, data: Uint8Array.from(r.data) }));
  let layoutChanged = false;

  for (const patch of patches) {
    const res = patchSingleCellInRecords(records, patch);
    records = res.records;
    if (res.layoutChanged) layoutChanged = true;
  }

  if (layoutChanged) {
    // Strip optional INDEX (0x020B) and DBCELL (0x00D7) from the modified sheet so
    // Excel never sees stale relative DBCELL offsets; Excel rebuilds them transparently.
    let depth = 0;
    records = records.filter((r) => {
      if (r.id === REC_BOF) {
        depth += 1;
        return true;
      }
      if (r.id === REC_EOF) {
        depth -= 1;
        return true;
      }
      if (depth === 1 && (r.id === REC_INDEX || r.id === REC_DBCELL)) {
        return false;
      }
      return true;
    });
  }

  return { records, layoutChanged };
}

function patchSingleCellInRecords(
  records: BiffRecord[],
  patch: CellPatch,
): { records: BiffRecord[]; layoutChanged: boolean } {
  let depth = 0;
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec.id === REC_BOF) {
      depth += 1;
      continue;
    }
    if (rec.id === REC_EOF) {
      depth -= 1;
      continue;
    }
    if (depth !== 1) continue;

    // 1. Single-cell records (RK, NUMBER, LABELSST, LABEL, BLANK, BOOLERR, FORMULA)
    if (SINGLE_CELL_RECS.has(rec.id) && rec.data.length >= 6) {
      const dv = asDataView(rec.data);
      const rw = dv.getUint16(0, true);
      const col = dv.getUint16(2, true);
      if (rw === patch.row && col === patch.col) {
        const ixfe = dv.getUint16(4, true);
        const replacement = encodeCellRecord(patch.row, patch.col, ixfe, patch.value);
        let removeCount = 1;
        // If replacing a FORMULA whose cached result was a STRING (0x0207) (+ optional CONTINUE), remove cached string too.
        if (rec.id === REC_FORMULA && i + 1 < records.length && records[i + 1].id === REC_STRING) {
          removeCount += 1;
          while (i + removeCount < records.length && records[i + removeCount].id === REC_CONTINUE) {
            removeCount += 1;
          }
        }
        const sameSize = removeCount === 1 && replacement.data.length === rec.data.length;
        records.splice(i, removeCount, replacement);
        return { records, layoutChanged: !sameSize };
      }
    }

    // 2. MULRK (0x00BD): [rw(2), colFirst(2), N * (ixfe(2), rk(4)), colLast(2)]
    if (rec.id === REC_MULRK && rec.data.length >= 12) {
      const dv = asDataView(rec.data);
      const rw = dv.getUint16(0, true);
      if (rw !== patch.row) continue;
      const colFirst = dv.getUint16(2, true);
      const colLast = dv.getUint16(rec.data.length - 2, true);
      const count = colLast - colFirst + 1;
      if (patch.col < colFirst || patch.col > colLast || rec.data.length !== 6 + count * 6) continue;

      const k = patch.col - colFirst;
      const ixfe = dv.getUint16(4 + k * 6, true);
      // Fast zero-shift path: overwrite 4-byte RK in place when new value fits in RK.
      if (typeof patch.value === 'number') {
        const rk = encodeRkNumber(patch.value);
        if (rk !== undefined) {
          dv.setUint32(4 + k * 6 + 2, rk, true);
          return { records, layoutChanged: false };
        }
      }
      // Split MULRK around the patched column.
      const pieces: BiffRecord[] = [];
      if (k > 0) {
        pieces.push(sliceMulRk(rec.data, rw, colFirst, 0, k));
      }
      pieces.push(encodeCellRecord(patch.row, patch.col, ixfe, patch.value));
      if (k + 1 < count) {
        pieces.push(sliceMulRk(rec.data, rw, colFirst + k + 1, k + 1, count - k - 1));
      }
      records.splice(i, 1, ...pieces);
      return { records, layoutChanged: true };
    }

    // 3. MULBLANK (0x00BE): [rw(2), colFirst(2), N * ixfe(2), colLast(2)]
    if (rec.id === REC_MULBLANK && rec.data.length >= 8) {
      const dv = asDataView(rec.data);
      const rw = dv.getUint16(0, true);
      if (rw !== patch.row) continue;
      const colFirst = dv.getUint16(2, true);
      const colLast = dv.getUint16(rec.data.length - 2, true);
      const count = colLast - colFirst + 1;
      if (patch.col < colFirst || patch.col > colLast || rec.data.length !== 6 + count * 2) continue;

      if (patch.value === null) {
        return { records, layoutChanged: false };
      }
      const k = patch.col - colFirst;
      const ixfe = dv.getUint16(4 + k * 2, true);
      const pieces: BiffRecord[] = [];
      if (k > 0) {
        pieces.push(sliceMulBlank(rec.data, rw, colFirst, 0, k));
      }
      pieces.push(encodeCellRecord(patch.row, patch.col, ixfe, patch.value));
      if (k + 1 < count) {
        pieces.push(sliceMulBlank(rec.data, rw, colFirst + k + 1, k + 1, count - k - 1));
      }
      records.splice(i, 1, ...pieces);
      return { records, layoutChanged: true };
    }
  }

  // 4. Target cell did not exist in the worksheet yet -> insert cleanly.
  if (patch.value === null) {
    return { records, layoutChanged: false };
  }

  ensureDimensionsContain(records, patch.row, patch.col);
  ensureRowRecordContains(records, patch.row, patch.col);
  const inserted = encodeCellRecord(patch.row, patch.col, 0x000f, patch.value);
  const insertIdx = findCellInsertIndex(records, patch.row, patch.col);
  records.splice(insertIdx, 0, inserted);
  return { records, layoutChanged: true };
}

// ---------- BIFF8 Record Encoders ----------

function encodeCellRecord(
  row: number,
  col: number,
  ixfe: number,
  value: string | number | null,
): BiffRecord {
  if (value === null) {
    const data = new Uint8Array(6);
    const dv = asDataView(data);
    dv.setUint16(0, row, true);
    dv.setUint16(2, col, true);
    dv.setUint16(4, ixfe, true);
    return { id: REC_BLANK, data };
  }
  if (typeof value === 'number') {
    const rk = encodeRkNumber(value);
    if (rk !== undefined) {
      const data = new Uint8Array(10);
      const dv = asDataView(data);
      dv.setUint16(0, row, true);
      dv.setUint16(2, col, true);
      dv.setUint16(4, ixfe, true);
      dv.setUint32(6, rk, true);
      return { id: REC_RK, data };
    }
    const data = new Uint8Array(14);
    const dv = asDataView(data);
    dv.setUint16(0, row, true);
    dv.setUint16(2, col, true);
    dv.setUint16(4, ixfe, true);
    dv.setFloat64(6, value, true);
    return { id: REC_NUMBER, data };
  }
  // String -> BIFF8 LABEL (0x0204): preserves exact ixfe without mutating global SST/EXTSST.
  if (value.length > 255) {
    throw new Error('BIFF8 单元格字符串长度超过 255 字符限制。');
  }
  let highByte = false;
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0xff) {
      highByte = true;
      break;
    }
  }
  const strBytes = highByte ? value.length * 2 : value.length;
  const data = new Uint8Array(9 + strBytes);
  const dv = asDataView(data);
  dv.setUint16(0, row, true);
  dv.setUint16(2, col, true);
  dv.setUint16(4, ixfe, true);
  dv.setUint16(6, value.length, true);
  data[8] = highByte ? 1 : 0;
  if (highByte) {
    for (let i = 0; i < value.length; i += 1) {
      dv.setUint16(9 + i * 2, value.charCodeAt(i), true);
    }
  } else {
    for (let i = 0; i < value.length; i += 1) {
      data[9 + i] = value.charCodeAt(i) & 0xff;
    }
  }
  return { id: REC_LABEL, data };
}

function encodeRkNumber(value: number): number | undefined {
  if (!Number.isSafeInteger(value)) return undefined;
  if (value < -536870912 || value > 536870911) return undefined;
  return ((value << 2) | 0x02) >>> 0;
}

function sliceMulRk(
  origData: Uint8Array,
  row: number,
  newColFirst: number,
  startIdx: number,
  count: number,
): BiffRecord {
  const srcDv = asDataView(origData);
  if (count === 1) {
    const data = new Uint8Array(10);
    const dv = asDataView(data);
    dv.setUint16(0, row, true);
    dv.setUint16(2, newColFirst, true);
    dv.setUint16(4, srcDv.getUint16(4 + startIdx * 6, true), true);
    dv.setUint32(6, srcDv.getUint32(4 + startIdx * 6 + 2, true), true);
    return { id: REC_RK, data };
  }
  const data = new Uint8Array(6 + count * 6);
  const dv = asDataView(data);
  dv.setUint16(0, row, true);
  dv.setUint16(2, newColFirst, true);
  data.set(origData.subarray(4 + startIdx * 6, 4 + (startIdx + count) * 6), 4);
  dv.setUint16(4 + count * 6, newColFirst + count - 1, true);
  return { id: REC_MULRK, data };
}

function sliceMulBlank(
  origData: Uint8Array,
  row: number,
  newColFirst: number,
  startIdx: number,
  count: number,
): BiffRecord {
  const srcDv = asDataView(origData);
  if (count === 1) {
    const data = new Uint8Array(6);
    const dv = asDataView(data);
    dv.setUint16(0, row, true);
    dv.setUint16(2, newColFirst, true);
    dv.setUint16(4, srcDv.getUint16(4 + startIdx * 2, true), true);
    return { id: REC_BLANK, data };
  }
  const data = new Uint8Array(6 + count * 2);
  const dv = asDataView(data);
  dv.setUint16(0, row, true);
  dv.setUint16(2, newColFirst, true);
  data.set(origData.subarray(4 + startIdx * 2, 4 + (startIdx + count) * 2), 4);
  dv.setUint16(4 + count * 2, newColFirst + count - 1, true);
  return { id: REC_MULBLANK, data };
}

// ---------- Sheet metadata helpers ----------

function ensureDimensionsContain(records: BiffRecord[], row: number, col: number): void {
  let depth = 0;
  for (const r of records) {
    if (r.id === REC_BOF) { depth += 1; continue; }
    if (r.id === REC_EOF) { depth -= 1; continue; }
    if (depth === 1 && r.id === REC_DIMENSIONS && r.data.length >= 12) {
      const dv = asDataView(r.data);
      const rwMic = dv.getUint32(0, true);
      const rwMac = dv.getUint32(4, true);
      const colMic = dv.getUint16(8, true);
      const colMac = dv.getUint16(10, true);
      if (rwMac === 0 && colMac === 0) {
        dv.setUint32(0, row, true);
        dv.setUint32(4, row + 1, true);
        dv.setUint16(8, col, true);
        dv.setUint16(10, col + 1, true);
      } else {
        if (row < rwMic) dv.setUint32(0, row, true);
        if (row + 1 > rwMac) dv.setUint32(4, row + 1, true);
        if (col < colMic) dv.setUint16(8, col, true);
        if (col + 1 > colMac) dv.setUint16(10, col + 1, true);
      }
      return;
    }
  }
}

function ensureRowRecordContains(records: BiffRecord[], row: number, col: number): void {
  let depth = 0;
  let insertRowIdx = -1;
  let dimIdx = -1;
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    if (r.id === REC_BOF) { depth += 1; continue; }
    if (r.id === REC_EOF) { depth -= 1; continue; }
    if (depth !== 1) continue;
    if (r.id === REC_DIMENSIONS) dimIdx = i;
    if (r.id === REC_ROW && r.data.length >= 6) {
      const dv = asDataView(r.data);
      const rw = dv.getUint16(0, true);
      if (rw === row) {
        const colMic = dv.getUint16(2, true);
        const colMac = dv.getUint16(4, true);
        if (colMac === 0) {
          dv.setUint16(2, col, true);
          dv.setUint16(4, col + 1, true);
        } else {
          if (col < colMic) dv.setUint16(2, col, true);
          if (col + 1 > colMac) dv.setUint16(4, col + 1, true);
        }
        return;
      }
      if (rw < row) insertRowIdx = i + 1;
    }
  }
  const rowData = new Uint8Array(16);
  const dv = asDataView(rowData);
  dv.setUint16(0, row, true);
  dv.setUint16(2, col, true);
  dv.setUint16(4, col + 1, true);
  dv.setUint16(6, 0x00ff, true);
  dv.setUint32(12, 0x000f0100, true);
  const at = insertRowIdx >= 0 ? insertRowIdx : dimIdx >= 0 ? dimIdx + 1 : 1;
  records.splice(at, 0, { id: REC_ROW, data: rowData });
}

function findCellInsertIndex(records: BiffRecord[], row: number, col: number): number {
  let depth = 0;
  let afterLastCellOrRow = -1;
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    if (r.id === REC_BOF) { depth += 1; continue; }
    if (r.id === REC_EOF) { depth -= 1; continue; }
    if (depth !== 1) continue;

    if (SINGLE_CELL_RECS.has(r.id) && r.data.length >= 4) {
      const dv = asDataView(r.data);
      const rw = dv.getUint16(0, true);
      const c = dv.getUint16(2, true);
      if (rw > row || (rw === row && c > col)) return i;
      afterLastCellOrRow = i + 1;
    } else if ((r.id === REC_MULRK || r.id === REC_MULBLANK) && r.data.length >= 6) {
      const dv = asDataView(r.data);
      const rw = dv.getUint16(0, true);
      const colFirst = dv.getUint16(2, true);
      if (rw > row || (rw === row && colFirst > col)) return i;
      afterLastCellOrRow = i + 1;
    } else if (r.id === REC_ROW && r.data.length >= 2) {
      const rw = asDataView(r.data).getUint16(0, true);
      if (rw <= row) afterLastCellOrRow = Math.max(afterLastCellOrRow, i + 1);
    }
  }
  return afterLastCellOrRow >= 0 ? afterLastCellOrRow : Math.max(1, records.length - 1);
}

function shiftWorksheetIndexOffsets(records: BiffRecord[], delta: number): void {
  let depth = 0;
  for (const r of records) {
    if (r.id === REC_BOF) { depth += 1; continue; }
    if (r.id === REC_EOF) { depth -= 1; continue; }
    if (depth === 1 && r.id === REC_INDEX && r.data.length > 16) {
      const dv = asDataView(r.data);
      for (let off = 16; off + 4 <= r.data.length; off += 4) {
        const oldPtr = dv.getUint32(off, true);
        if (oldPtr > 0) {
          dv.setUint32(off, (oldPtr + delta) >>> 0, true);
        }
      }
      return;
    }
  }
}

// ---------- Stream & Record I/O Helpers ----------

function readSubstreamRecords(
  stream: Uint8Array,
  startPos: number,
  limitPos = stream.length,
): { records: BiffRecord[]; nextPos: number } {
  const dv = asDataView(stream);
  const records: BiffRecord[] = [];
  let pos = startPos;
  let depth = 0;
  while (pos + 4 <= limitPos) {
    const id = dv.getUint16(pos, true);
    const len = dv.getUint16(pos + 2, true);
    const end = pos + 4 + len;
    if (end > limitPos) {
      throw new Error(`BIFF8 记录越界：id=0x${id.toString(16)} @${pos} len=${len}`);
    }
    records.push({ id, data: Uint8Array.from(stream.subarray(pos + 4, end)) });
    pos = end;
    if (id === REC_BOF) depth += 1;
    else if (id === REC_EOF) {
      depth -= 1;
      if (depth <= 0) break;
    }
  }
  return { records, nextPos: pos };
}

function serializedRecordsLength(records: BiffRecord[]): number {
  let total = 0;
  for (const r of records) total += 4 + r.data.length;
  return total;
}

function writeRecordsInto(target: Uint8Array, offset: number, records: BiffRecord[]): number {
  const dv = asDataView(target);
  let pos = offset;
  for (const r of records) {
    dv.setUint16(pos, r.id, true);
    dv.setUint16(pos + 2, r.data.length, true);
    target.set(r.data, pos + 4);
    pos += 4 + r.data.length;
  }
  return pos;
}

function decodeBoundSheetName(data: Uint8Array): string {
  if (data.length < 8) return '';
  const cch = data[6];
  const flags = data[7];
  const highByte = (flags & 1) !== 0;
  let out = '';
  if (highByte) {
    const dv = asDataView(data);
    for (let i = 0; i < cch && 8 + i * 2 + 1 < data.length; i += 1) {
      out += String.fromCharCode(dv.getUint16(8 + i * 2, true));
    }
  } else {
    for (let i = 0; i < cch && 8 + i < data.length; i += 1) {
      out += String.fromCharCode(data[8 + i]);
    }
  }
  return out;
}

function parseBiff8CellAddress(cell: string): { row0: number; col0: number } {
  const match = /^([A-Z]+)([1-9][0-9]*)$/i.exec(cell.trim());
  if (!match) throw new Error('无效 cell 地址：' + cell);
  let col = 0;
  for (const ch of match[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (col < 1 || col > 256 || row < 1 || row > 65536) {
    throw new Error('cell 地址超过 BIFF8 (.xls) 范围：' + cell);
  }
  return { row0: row - 1, col0: col - 1 };
}

function asDataView(u8: Uint8Array): DataView {
  return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
}
