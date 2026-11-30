import * as XLSX from 'xlsx';
import type { CellRef, CombinType, EntryEncoding, GpoConfig, GpoEntry, LogicLevel, ParsedWorkbook, SheetRow, SocProfile } from './types';
import { makeTimingBase } from './time';
import { decodeWorkbookGraffito, decryptMtkXlsBuffer } from './mtkXlsDecrypt';
import { parseMt9603P2pConfig } from './mt9603P2p';

const GPIO_SHEET = 'GPIO';
const PANEL_SHEET = 'Panel';
const VALUE_COL_GPIO = 10;
const VALUE_COL_PANEL = 3;
const ATTR_COL = 2;
const INTERFACE_COL_GPIO = 4;
export type SocProfileSelection = SocProfile | 'auto';

export function parseXlsxBuffer(buffer: ArrayBuffer, fileName: string, frameRate = 60, socProfile: SocProfileSelection = 'auto'): ParsedWorkbook {
  if (!Number.isFinite(frameRate) || frameRate <= 0) throw new Error('frameRate 必须是正数。');
  const decrypted = decryptMtkXlsBuffer(buffer);
  const workbook = XLSX.read(decrypted.buffer, { type: 'array', cellDates: false });
  decodeWorkbookGraffito(workbook);
  for (const name of [PANEL_SHEET, GPIO_SHEET]) {
    if (!workbook.Sheets[name]) throw new Error('XLSX 缺少必需工作表：' + name);
  }
  const panelInterface = detectPanelInterface(workbook);
  const soc = socProfile === 'auto' ? detectSocProfile(workbook, fileName, panelInterface) : socProfile;
  const timing = parseTiming(workbook, frameRate, soc);
  const gpioRows = parseRows(workbook, GPIO_SHEET, VALUE_COL_GPIO, {
    filterAttribute: true,
    interfaceCol: INTERFACE_COL_GPIO,
    activeInterface: panelInterface,
  });
  const gpos = buildGpos(gpioRows, soc);
  if (!gpos.some((gpo) => gpo.entries.length > 0)) throw new Error('GPIO 工作表没有可识别的 GPO entry。');
  const p2pConfig = soc === 'mt9603' ? parseMt9603P2pConfig(workbook, panelInterface, timing) : undefined;
  const sourceFormat: 'xlsx' | 'xls' = decrypted.isOle2 || /\.xls$/i.test(fileName) ? 'xls' : 'xlsx';
  return {
    workbook,
    fileName,
    soc,
    timing,
    gpioRows,
    gpos,
    sourceFormat,
    wasEncrypted: decrypted.wasEncrypted,
    panelInterface,
    p2pConfig,
  };
}

function parseTiming(workbook: XLSX.WorkBook, frameRate = 60, soc: SocProfile = 'mt9216') {
  const panelRows = parseRows(workbook, PANEL_SHEET, VALUE_COL_PANEL, { filterAttribute: true });
  const htotalRegister = requiredCount(panelRows, 'PanelHTotal', soc === 'mt9603' ? 2 : 0);
  const vtotal = requiredCount(panelRows, 'PanelVTotal', 1);
  const panelMinHtotal = findNumeric(panelRows, 'PanelMinHTotal');
  const panelMinVtotal = findNumeric(panelRows, 'PanelMinVTotal');
  const panelDclk = findNumeric(panelRows, 'PanelDCLK');
  const htotalArg = soc === 'mt9603' ? htotalRegister - 1 : htotalRegister;
  return makeTimingBase(htotalArg, vtotal, frameRate, { soc, panelMinHtotal, panelMinVtotal, panelDclk });
}

function requiredCount(rows: SheetRow[], name: string, minimum: number): number {
  const value = findNumeric(rows, name);
  if (value === undefined || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error('Panel 缺少有效 ' + name + '（必须是大于等于 ' + minimum + ' 的整数）。');
  }
  return value;
}

type ParseRowOptions = {
  filterAttribute?: boolean;
  interfaceCol?: number;
  activeInterface?: string;
};

function parseRows(workbook: XLSX.WorkBook, sheetName: string, valueCol: number, options: ParseRowOptions = {}): SheetRow[] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) return [];
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const rows: SheetRow[] = [];
  for (let r = range.s.r + 1; r <= range.e.r; r += 1) {
    const group = cellText(sheet, r, 0);
    const name = cellText(sheet, r, 1);
    if (!group && !name) continue;
    if (options.filterAttribute && isIgnoredAttribute(cellText(sheet, r, ATTR_COL))) continue;
    if (options.interfaceCol !== undefined && options.activeInterface) {
      const rowIface = cellText(sheet, r, options.interfaceCol);
      if (rowIface && !matchesInterface(rowIface, options.activeInterface)) continue;
    }
    const valueAddress = XLSX.utils.encode_cell({ r, c: valueCol });
    rows.push({
      sheet: sheetName,
      row: r + 1,
      group,
      name,
      value: cellRaw(sheet, r, valueCol),
      valueCell: { sheet: sheetName, address: valueAddress, row: r + 1, col: valueCol + 1 },
    });
  }
  return rows;
}

function isIgnoredAttribute(attr: string): boolean {
  return attr.trim().toLowerCase() === 'ignore';
}

function matchesInterface(rowIface: string, activeInterface: string): boolean {
  const target = activeInterface.trim().toLowerCase();
  if (!target) return true;
  const tokens = rowIface
    .toLowerCase()
    .split(/[,;/|\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.some((token) => token === target || token === 'all');
}

function detectPanelInterface(workbook: XLSX.WorkBook): string | undefined {
  const version = workbook.Sheets.Version;
  if (!version || !version['!ref']) return undefined;
  const range = XLSX.utils.decode_range(version['!ref']);
  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 40); r += 1) {
    const key = cellText(version, r, 0).toLowerCase();
    if (key === 'panel interface' || key === 'interface') {
      const value = cellText(version, r, 1);
      if (value) return value;
    }
  }
  return undefined;
}

function findNumeric(rows: SheetRow[], name: string): number | undefined {
  const row = rows.find((r) => normalize(r.name) === normalize(name));
  return row ? parseNumber(row.value) : undefined;
}

function buildGpos(rows: SheetRow[], soc: SocProfile = 'mt9216'): GpoConfig[] {
  const groups = new Map<number, SheetRow[]>();
  for (const row of rows) {
    const idx = parseGpoIndex(row.group);
    if (idx === undefined) continue;
    if (isCommonGpoGroup(row.group)) continue;
    const list = groups.get(idx) ?? [];
    list.push(row);
    groups.set(idx, list);
  }

  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, groupRows]) => buildGpo(index, groupRows, soc));
}

function buildGpo(index: number, rows: SheetRow[], soc: SocProfile): GpoConfig {
  const group = rows.find((r) => r.group)?.group ?? `GPO${index.toString(16).toUpperCase()}`;
  const get = (name: string, fallback = 0) => parseNumber(rows.find((r) => normalize(r.name) === normalize(name))?.value) ?? fallback;
  const cells: Partial<Record<string, CellRef>> = {};
  for (const row of rows) cells[row.name] = row.valueCell;

  const entryEncoding: EntryEncoding = soc === 'mt9603' ? 'split-fields' : 'packed-fcnt';
  const entries = parseGpoEntries(rows, entryEncoding);

  return {
    index,
    soc,
    entryEncoding,
    code: `GPO${index}`,
    group,
    label: group.replace(/^GPO\d+_?/i, '') || group,
    combinType: clampCombin(get('Combin_Type_SEL', get('Logic_function'))),
    combinSel: get('GPO_Combin_SEL'),
    maskEnabled: get('Mask_region_EN') === 1,
    regionVst: get('Region_VST'),
    regionVend: get('Region_VEND'),
    regionPst: get('Region_pst'),
    regionPend: get('Region_pend'),
    regionOtherValue: asLevel(get('Region_other_Value')),
    repeatCount: get('Repeat_Count_num'),
    repeatMode: get('Repeat_mode_SEL') === 1 ? 1 : 0,
    lineRepeatStartpoint: get('Line_repeat_Startpoint'),
    perFrameInv: get(`gpo${index.toString(16).toLowerCase()}_per_frame_inv`) === 1,
    frameCntReset: get('Frame_CNTreset') === 1,
    entries,
    rows,
    cells,
  };
}

function parseGpoEntries(rows: SheetRow[], entryEncoding: EntryEncoding): GpoEntry[] {
  const entryMap = new Map<number, Partial<GpoEntry>>();
  for (const row of rows) {
    const entryIndex = parseEntryIndex(row.name);
    if (entryIndex === undefined) continue;
    const partial = entryMap.get(entryIndex) ?? emptyEntry(entryIndex);
    applyEntryRow(partial, row, parseNumber(row.value) ?? 0, entryEncoding);
    entryMap.set(entryIndex, partial);
  }
  return [...entryMap.values()]
    .map((entry) => normalizeEntry(entry as GpoEntry, entryEncoding))
    .sort((a, b) => a.index - b.index);
}

function parseEntryIndex(name: string): number | undefined {
  const match = name.match(/entry(\d+)/i);
  return match ? Number(match[1]) : undefined;
}

function emptyEntry(index: number): Partial<GpoEntry> {
  return { index, fcnt: 0, lcnt: 0, pcnt: 0, enabled: false, level: 0, frameCount: 0, cells: {} };
}

function applyEntryRow(entry: Partial<GpoEntry>, row: SheetRow, value: number, encoding: EntryEncoding): void {
  const cmd = row.name.match(/entry\d+_cmd([012])_/i)?.[1];
  if (/entry\d+_enable/i.test(row.name)) setEntryEnable(entry, row, value);
  else if (/entry\d+_Trigger_Value/i.test(row.name)) setEntryLevel(entry, row, value);
  else if (cmd === '0') setEntryFcnt(entry, row, value, encoding);
  else if (cmd === '1') setEntryCount(entry, row, 'lcnt', value);
  else if (cmd === '2') setEntryCount(entry, row, 'pcnt', value);
}

function setEntryEnable(entry: Partial<GpoEntry>, row: SheetRow, value: number): void {
  entry.enabled = value === 1 || Boolean(value & 0x8000);
  entry.cells = { ...(entry.cells ?? {}), enable: row.valueCell };
}

function setEntryLevel(entry: Partial<GpoEntry>, row: SheetRow, value: number): void {
  entry.level = asLevel(value);
  entry.cells = { ...(entry.cells ?? {}), level: row.valueCell };
}

function setEntryFcnt(entry: Partial<GpoEntry>, row: SheetRow, value: number, encoding: EntryEncoding): void {
  entry.fcnt = value;
  entry.frameCount = encoding === 'split-fields' ? value : value & 0xff;
  entry.cells = { ...(entry.cells ?? {}), fcnt: row.valueCell };
}

function setEntryCount(entry: Partial<GpoEntry>, row: SheetRow, key: 'lcnt' | 'pcnt', value: number): void {
  entry[key] = value;
  entry.cells = { ...(entry.cells ?? {}), [key]: row.valueCell };
}

function normalizeEntry(entry: GpoEntry, encoding: EntryEncoding): GpoEntry {
  const fcnt = entry.fcnt ?? 0;
  const split = encoding === 'split-fields';
  return {
    ...entry,
    fcnt,
    lcnt: entry.lcnt ?? 0,
    pcnt: entry.pcnt ?? 0,
    enabled: split ? Boolean(entry.enabled) : Boolean(fcnt & 0x8000),
    level: split ? asLevel(entry.level ?? 0) : (fcnt & 0x4000 ? 1 : 0) as LogicLevel,
    frameCount: split ? (entry.frameCount ?? fcnt ?? 0) : fcnt & 0xff,
    cells: entry.cells ?? {},
  };
}

function parseGpoIndex(group: string): number | undefined {
  const match = String(group ?? '').match(/^GPO(\d+|[A-F])/i);
  if (!match) return undefined;
  return /[A-F]/i.test(match[1]) ? Number.parseInt(match[1], 16) : Number.parseInt(match[1], 10);
}

function parseNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const parsed = text.toLowerCase().startsWith('0x') ? Number.parseInt(text, 16) : Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function clampCombin(value: number): CombinType {
  return Math.max(0, Math.min(7, value)) as CombinType;
}

function asLevel(value: number): LogicLevel {
  return value ? 1 : 0;
}

const SOC_9216_RE = /(?:^|[^0-9])(?:mt)?(?:9216|9219)(?:[^0-9]|$)/i;
const SOC_9603_RE = /(?:^|[^0-9])(?:mt)?(?:9603|9633|9618|9016)(?:[^0-9]|$)/i;

function detectSocProfile(workbook: XLSX.WorkBook, fileName: string, panelInterface?: string): SocProfile {
  // 1. Explicit chip model in filename takes highest priority
  if (SOC_9216_RE.test(fileName)) return 'mt9216';
  if (SOC_9603_RE.test(fileName)) return 'mt9603';
  // 2. Explicit chip model in Main / Version sheets takes priority over generic interface fallback
  const main = workbook.Sheets.Main;
  const version = workbook.Sheets.Version;
  const mainText = main ? JSON.stringify(XLSX.utils.sheet_to_json(main, { header: 1, raw: false, defval: '' })).toLowerCase() : '';
  const versionText = version ? JSON.stringify(XLSX.utils.sheet_to_json(version, { header: 1, raw: false, defval: '' })).toLowerCase() : '';
  const sheetText = `${mainText} ${versionText}`;
  if (SOC_9216_RE.test(sheetText)) return 'mt9216';
  if (SOC_9603_RE.test(sheetText)) return 'mt9603';
  // 3. Fallback: P2P tconless markers default to mt9603
  const combined = `${sheetText} ${(panelInterface ?? '').toLowerCase()}`;
  if (/cmpi|cspi|chpi|ceds|tcon[_\s-]*less/.test(combined)) return 'mt9603';
  return 'mt9216';
}

function isCommonGpoGroup(group: string): boolean {
  return /^GPO\d+_\d+\s+Common setting/i.test(String(group ?? ''));
}

function normalize(value: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

function cellText(sheet: XLSX.WorkSheet, r: number, c: number): string {
  const raw = cellRaw(sheet, r, c);
  return raw === undefined || raw === null ? '' : String(raw).trim();
}

function cellRaw(sheet: XLSX.WorkSheet, r: number, c: number): string | number | null {
  const address = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[address];
  return cell ? (cell.v as string | number | null) : null;
}
