import * as XLSX from 'xlsx';
import type {
  CellRef,
  ChpiTpByteSlot,
  DraftProject,
  Mt9603P2pConfig,
  P2pProtocol,
  P2pRegisterEntry,
  P2pScanArchitecture,
  PatchItem,
  TimingBase,
} from './types';

export type Mt9603TpFit = {
  protocol: P2pProtocol;
  architecture: P2pScanArchitecture;
  refChannel: number;
  pulsesPerLine: 1 | 2 | 3;
  periodPcnt: number;
  pulseOffsetsPcnt: number[];
  widthPcnt: number;
  widthSeconds: number;
  baseStartPcnt: number;
  startPcnt: number;
  formulaText: string;
  phaseSourceText: string;
  warning?: string;
};

export const P2P_PROTOCOL_LABELS: Record<P2pProtocol, string> = {
  cspi: 'CSPI (华星 8b/9b)',
  isp: 'ISP (友达 8b/9b)',
  cmpi: 'CMPI (群创)',
  ceds: 'CEDS (京东方)',
  epi: 'EPI / EPI 3G (LG)',
  chpi: 'CHPI / USI-T (惠科/三星)',
  manual: '手动模式',
};

export const CHPI_SLOT_META: Record<
  ChpiTpByteSlot,
  { label: string; cmdSlot: number; channelOverride?: number; byteIndex: number }
> = {
  ctrl_l_b0: { label: 'CTRL_L Byte0 (CH0_CMD0[7:0])', cmdSlot: 0, channelOverride: 0, byteIndex: 0 },
  ctrl_l_b1: { label: 'CTRL_L Byte1 (CH0_CMD0[15:8])', cmdSlot: 0, channelOverride: 0, byteIndex: 1 },
  ctrl_l_b2: { label: 'CTRL_L Byte2 (CH0_CMD0[23:16])', cmdSlot: 0, channelOverride: 0, byteIndex: 2 },
  ctrl_l_b3: { label: 'CTRL_L Byte3 (CMD3[7:0])', cmdSlot: 3, byteIndex: 0 },
  ctrl_f_b2: { label: 'CTRL_F Byte2 (CMD5[7:0])', cmdSlot: 5, byteIndex: 0 },
  ctrl_f_b3: { label: 'CTRL_F Byte3 (CMD5[15:8])', cmdSlot: 5, byteIndex: 1 },
  ctrl_f_b4: { label: 'CTRL_F Byte4 (CMD5[23:16])', cmdSlot: 5, byteIndex: 2 },
  ctrl_f_b5: { label: 'CTRL_F Byte5 (CMD5[31:24])', cmdSlot: 5, byteIndex: 3 },
  ctrl_f_b7: { label: 'CTRL_F Byte7 (CH0_CMD6[7:0])', cmdSlot: 6, channelOverride: 0, byteIndex: 0 },
  ctrl_f_b8: { label: 'CTRL_F Byte8 (CMD7[7:0])', cmdSlot: 7, byteIndex: 0 },
};

type ParsedSheetRow = {
  sheet: string;
  row: number;
  group: string;
  name: string;
  attribute: string;
  iface: string;
  rawValue: string | number | null;
  valueCell: CellRef;
};

export function parseMt9603P2pConfig(
  workbook: XLSX.WorkBook,
  panelInterface: string | undefined,
  timing: TimingBase,
): Mt9603P2pConfig | undefined {
  if (!workbook.Sheets.GENERAL) return undefined;

  const panelRows = scanSheetDynamic(workbook, 'Panel');
  const generalRows = scanSheetDynamic(workbook, 'GENERAL');
  const modRows = scanSheetDynamic(workbook, 'MOD');
  const gpioRows = scanSheetDynamic(workbook, 'GPIO');

  const panelLinkExtType = findSheetNum(panelRows, undefined, 'PanelLinkExtType');
  const hfdeStartPx = findSheetNum(panelRows, undefined, 'HFDEstart');
  const hfdeEndPx = findSheetNum(panelRows, undefined, 'HFDEend');

  const gpoRefSyncSel = findSheetNum(gpioRows, /common\s*setting/i, 'gpo_reference_sync_sel');
  const mftReadHdeSt = findSheetNum(modRows, /^mft$/i, 'mft_read_hde_st');

  const nonIgnoredGeneral = generalRows.filter((row) => !isIgnored(row.attribute));
  const detectedProtocol = detectP2pProtocol(panelInterface, panelLinkExtType, nonIgnoredGeneral);

  // Extract 4K2K / DRD / protocol geometry
  const structureType = findSheetNum(nonIgnoredGeneral, /4k2k|cell\s*map/i, 'structure_type');
  const subpixMapType = findSheetNum(nonIgnoredGeneral, /4k2k/i, 'subpix_map_type');
  const rbasexWrap = findSheetNum(nonIgnoredGeneral, /4k2k/i, 'rbasex_wrap');
  const split2PairEn = findSheetNum(nonIgnoredGeneral, /4k2k/i, 'split_2pair_en');
  const ispPairModeSel = findSheetNum(nonIgnoredGeneral, /isp_ctrl/i, 'ISPpairmode_SEL');
  const rd2ndDeDlyTu = findSheetNum(nonIgnoredGeneral, /drd/i, 'rd_2nd_de_dly');
  const epiHsSoeSel = findSheetNum(nonIgnoredGeneral, /epi/i, 'epi_hs_soe_sel');
  const usiiPortNum = findSheetNum(nonIgnoredGeneral, /chpi/i, 'usii_port_num');
  const usiiLaneNum = findSheetNum(nonIgnoredGeneral, /chpi/i, 'usii_lane_num');

  const architecture = inferScanArchitecture(structureType, subpixMapType);
  const bankCount = rbasexWrap !== undefined && rbasexWrap >= 0 && rbasexWrap <= 15
    ? (rbasexWrap + 1) * 2
    : 12;
  let laneCount = bankCount;
  if (detectedProtocol === 'chpi' && usiiPortNum !== undefined && usiiPortNum >= 0) {
    laneCount = (usiiPortNum + 1) * (usiiLaneNum === 1 ? 2 : 1);
  } else if (split2PairEn === 1 || ispPairModeSel === 1) {
    laneCount = bankCount * 2;
  }
  if (!Number.isFinite(laneCount) || laneCount <= 0) laneCount = 12;

  const registers = extractP2pRegisters(nonIgnoredGeneral, panelInterface);
  const availableChannels = listP2pChannels(registers);
  const refChannel = availableChannels[0] ?? 0;

  const dclk = effectiveDclk(timing);
  const defaultWordSec = laneCount / dclk;
  const defaultWordPcnt = Math.max(1, Math.round(defaultWordSec / timing.pcntSeconds));

  return {
    detectedProtocol,
    protocol: detectedProtocol,
    rawInterface: panelInterface,
    architecture,
    laneCount,
    bankCount,
    rd2ndDeDlyTu,
    hfdeStartPx,
    hfdeEndPx,
    gpoRefSyncSel,
    mftReadHdeSt,
    epiHsSoeSel,
    refChannel,
    syncAllChannels: true,
    registers,
    cmpiOverheadPkts: 3,
    cedsStepPcnt: defaultWordPcnt,
    chpiTpByteSlot: 'ctrl_l_b1',
    chpiStepNs: Number((defaultWordSec * 1e9).toFixed(3)),
    phaseOffsetPcnt: 0,
  };
}

export function detectP2pProtocol(
  panelInterface: string | undefined,
  panelLinkExtType: number | undefined,
  generalRows: ParsedSheetRow[],
): P2pProtocol {
  const iface = (panelInterface ?? '').trim().toLowerCase();
  if (/\bcspi\b/.test(iface)) return 'cspi';
  if (/\bisp\b/.test(iface)) return 'isp';
  if (/\bcmpi\b/.test(iface)) return 'cmpi';
  if (/\bceds\b/.test(iface)) return 'ceds';
  if (/\bepi\b/.test(iface)) return 'epi';
  if (/\b(?:chpi|usi[-_]?t|usii)\b/.test(iface)) return 'chpi';

  // Fallback to PanelLinkExtType values observed in MT9603 production tables / APN
  if (panelLinkExtType === 73) return 'cmpi';
  if (panelLinkExtType === 62 || panelLinkExtType === 114) return 'cspi';
  if (panelLinkExtType === 79) return 'chpi';

  // Fallback to active non-zero GENERAL P2P registers
  const hasActiveCmd = (slot: number) =>
    generalRows.some(
      (r) =>
        new RegExp(`^P2P_CMD${slot}$`, 'i').test(r.group) &&
        (parseUint(r.rawValue) ?? 0) > 0,
    );
  const set5 = findSheetNum(generalRows, /isp_dr(?:veir|iver).*common/i, 'set_5') ?? 0;
  const setCnt = findSheetNum(generalRows, /isp_dr(?:veir|iver).*common/i, 'set_cnt') ?? 0;

  if (hasActiveCmd(3) || hasActiveCmd(5) || hasActiveCmd(6) || hasActiveCmd(7)) return 'chpi';
  if (hasActiveCmd(2)) return 'ceds';
  if (hasActiveCmd(1)) return 'cmpi';
  if (set5 > 0 && setCnt > 0) return 'cspi';
  return 'manual';
}

export function fitMt9603Tp(p2p: Mt9603P2pConfig, timing: TimingBase): Mt9603TpFit {
  const linePcnt = Math.max(1, timing.pcntPerLine);
  const dclk = effectiveDclk(timing);
  const lanes = Math.max(1, p2p.laneCount);
  const pulsesPerLine: 1 | 2 | 3 = p2p.architecture === 'drd' ? 2 : p2p.architecture === 'trd' ? 3 : 1;
  const periodPcnt = Math.max(1, Math.round(linePcnt / pulsesPerLine));

  const hfdeStartPcnt = Math.round((p2p.hfdeStartPx ?? 168) / 2);
  const hfdeEndPcnt = Math.round((p2p.hfdeEndPx ?? 4008) / 2);
  const refCh = p2p.refChannel;
  const refHex = refCh.toString(16).toUpperCase();

  let widthPcnt = Math.max(1, Math.round(1.6e-6 / timing.pcntSeconds));
  let baseStartPcnt = 2;
  let formulaText = '';
  let phaseSourceText = '';
  let warning: string | undefined;

  if (p2p.protocol === 'cspi' || p2p.protocol === 'isp') {
    const set5Reg = findP2pRegister(p2p, 'set_5');
    const set5 = set5Reg?.value ?? 0;
    const symSec = lanes / (3 * dclk);
    const widthSec = Math.max(1, set5 > 0 ? set5 : 90) * symSec;
    widthPcnt = Math.max(1, Math.round(widthSec / timing.pcntSeconds));
    if (set5 <= 0) {
      warning = `${p2p.protocol.toUpperCase()}: 未读取到有效 set_5，暂按默认值 90 拟合。`;
    }
    if (p2p.architecture === 'drd') {
      baseStartPcnt = wrapMod(hfdeStartPcnt + 26, periodPcnt);
      phaseSourceText = `DRD HFDEstart(P${hfdeStartPcnt})+26p`;
    } else {
      baseStartPcnt = wrapMod(hfdeEndPcnt + 116, linePcnt);
      phaseSourceText = `EOL HFDEend(P${hfdeEndPcnt})+116p`;
    }
    formulaText = `${p2p.protocol.toUpperCase()} set_5=${set5} × ${(symSec * 1e9).toFixed(3)}ns = ${(widthSec * 1e6).toFixed(3)}us (${widthPcnt}p)`;
  } else if (p2p.protocol === 'cmpi') {
    const cmd0Reg = findCmdRegister(p2p, 0, refCh);
    const cmd0 = cmd0Reg?.value ?? 0;
    const tpByte = (cmd0 >>> 8) & 0xff;
    const overhead = Math.max(0, Math.min(32, Math.round(p2p.cmpiOverheadPkts ?? 3)));
    const pktSec = lanes / dclk;
    const effectivePkts = tpByte > 0 ? tpByte + overhead : 24;
    const widthSec = effectivePkts * pktSec;
    widthPcnt = Math.max(1, Math.round(widthSec / timing.pcntSeconds));
    if (tpByte <= 0) {
      warning = `CMPI: CH${refHex}_CMD0[15:8] 为 0，暂按默认 24 Packet 拟合。`;
    }
    if (p2p.architecture === 'drd') {
      baseStartPcnt = wrapMod(hfdeStartPcnt + 26, periodPcnt);
      phaseSourceText = `DRD HFDEstart(P${hfdeStartPcnt})+26p`;
    } else {
      baseStartPcnt = wrapMod(hfdeStartPcnt - 24, linePcnt);
      phaseSourceText = `HBP HFDEstart(P${hfdeStartPcnt})-24p`;
    }
    formulaText = `CMPI CH${refHex}_CMD0[15:8]=0x${hex2(tpByte)}(${tpByte})+${overhead}pkt × ${(pktSec * 1e9).toFixed(2)}ns = ${(widthSec * 1e6).toFixed(3)}us (${widthPcnt}p)`;
  } else if (p2p.protocol === 'ceds' || p2p.protocol === 'epi') {
    const cmd2Reg = findCmdRegister(p2p, 2, refCh);
    const cmd2 = cmd2Reg?.value ?? 0;
    const soeStart = cmd2 & 0x3ff;
    const soeEnd = (cmd2 >>> 10) & 0xff;
    const stepPcnt = Math.max(1, Math.round(p2p.cedsStepPcnt || Math.round((lanes / dclk) / timing.pcntSeconds)));
    const effectiveEnd = soeEnd > 0 ? soeEnd : 30;
    widthPcnt = Math.max(1, effectiveEnd * stepPcnt);
    baseStartPcnt = soeStart > 0 ? wrapMod(soeStart * stepPcnt, periodPcnt) : wrapMod(hfdeEndPcnt + 60, periodPcnt);
    if (cmd2 === 0) {
      warning = `${p2p.protocol.toUpperCase()}: CH${refHex}_CMD2 (CTRE) 为 0，暂按默认 SOE_End=30 拟合。`;
    }
    const widthSec = widthPcnt * timing.pcntSeconds;
    phaseSourceText = soeStart > 0
      ? `CTRE SOE_Start=${soeStart} × ${stepPcnt}p`
      : `默认行尾估算 P${baseStartPcnt}`;
    formulaText = `${p2p.protocol.toUpperCase()} CH${refHex}_CMD2=0x${(cmd2 >>> 0).toString(16).toUpperCase()} → Start=${soeStart}, End=${soeEnd} × ${stepPcnt}p = ${(widthSec * 1e6).toFixed(3)}us (${widthPcnt}p)`;
  } else if (p2p.protocol === 'chpi') {
    const slot = p2p.chpiTpByteSlot ?? 'ctrl_l_b1';
    const meta = CHPI_SLOT_META[slot];
    const ch = meta.channelOverride ?? refCh;
    const reg = findCmdRegister(p2p, meta.cmdSlot, ch);
    const regVal = reg?.value ?? 0;
    const byteVal = (regVal >>> (meta.byteIndex * 8)) & 0xff;
    const stepNs = p2p.chpiStepNs > 0 ? p2p.chpiStepNs : (lanes / dclk) * 1e9;
    const effectiveCount = byteVal > 0 ? byteVal : 25;
    const widthSec = effectiveCount * stepNs * 1e-9;
    widthPcnt = Math.max(1, Math.round(widthSec / timing.pcntSeconds));
    if (byteVal === 0) {
      warning = `CHPI: ${meta.label} 为 0，暂按默认计数 25 拟合（可切换字节槽位或直接修改 CMD 值）。`;
    }
    baseStartPcnt = p2p.architecture === 'drd'
      ? wrapMod(hfdeStartPcnt + 26, periodPcnt)
      : wrapMod(hfdeStartPcnt, linePcnt);
    phaseSourceText = `CHPI HFDEstart 估算 P${baseStartPcnt}`;
    formulaText = `CHPI ${meta.label}=0x${hex2(byteVal)}(${byteVal}) × ${stepNs.toFixed(2)}ns = ${(widthSec * 1e6).toFixed(3)}us (${widthPcnt}p)`;
  } else {
    baseStartPcnt = 2;
    phaseSourceText = '手动固定起点';
    formulaText = '手动设置正脉宽与周期';
  }

  const startPcnt = wrapMod(baseStartPcnt + Math.round(p2p.phaseOffsetPcnt || 0), linePcnt);
  const pulseOffsetsPcnt = buildLinePulseOffsets(p2p, linePcnt, pulsesPerLine, startPcnt);
  const minGap = computeMinPulseSpacing(pulseOffsetsPcnt, linePcnt);
  let effectiveWidth = Math.max(1, widthPcnt);
  if (effectiveWidth >= minGap) {
    effectiveWidth = Math.max(1, minGap - 1);
    warning = `MT9603 Driver_TP: 拟合宽度 ${widthPcnt}p ≥ 脉冲间隔 ${minGap}p，已自动裁切到 ${effectiveWidth}p。`;
  }

  return {
    protocol: p2p.protocol,
    architecture: p2p.architecture,
    refChannel: refCh,
    pulsesPerLine,
    periodPcnt,
    pulseOffsetsPcnt,
    widthPcnt: effectiveWidth,
    widthSeconds: effectiveWidth * timing.pcntSeconds,
    baseStartPcnt,
    startPcnt,
    formulaText,
    phaseSourceText,
    warning,
  };
}

export function listP2pChannels(registers: P2pRegisterEntry[]): number[] {
  const set = new Set<number>();
  for (const reg of registers) {
    if (reg.channel !== undefined && reg.channel >= 0 && reg.channel <= 11) {
      set.add(reg.channel);
    }
  }
  return [...set].sort((a, b) => a - b);
}

export function findP2pRegister(p2p: Mt9603P2pConfig, id: string): P2pRegisterEntry | undefined {
  return p2p.registers.find((r) => r.id === id);
}

export function findCmdRegister(
  p2p: Mt9603P2pConfig,
  cmdSlot: number,
  channel: number,
): P2pRegisterEntry | undefined {
  return p2p.registers.find((r) => r.cmdSlot === cmdSlot && r.channel === channel);
}

export function parseUint32Input(raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  let value: number;
  if (/^0x[0-9a-f]+$/i.test(text)) {
    value = Number.parseInt(text.slice(2), 16);
  } else if (/^[0-9a-f]+h$/i.test(text)) {
    value = Number.parseInt(text.slice(0, -1), 16);
  } else if (/^\d+$/.test(text)) {
    value = Number.parseInt(text, 10);
  } else {
    return undefined;
  }
  if (!Number.isFinite(value) || value < 0 || value > 0xffffffff) return undefined;
  return value >>> 0;
}

export function formatP2pValue(value: number, format: 'hex' | 'dec'): string | number {
  const u32 = value >>> 0;
  return format === 'hex' ? `0x${u32.toString(16).toUpperCase()}` : u32;
}

/**
 * Mutate a single P2P register (creating a virtual entry if absent from Excel)
 * and append an Excel PatchItem whenever the register is backed by a real CellRef.
 */
export function applyP2pRegisterEdit(
  project: DraftProject,
  spec: {
    id: string;
    group: string;
    name: string;
    cmdSlot?: number;
    channel?: number;
    format: 'hex' | 'dec';
  },
  nextValue: number,
): boolean {
  const p2p = project.p2pConfig;
  if (!p2p) return false;
  const u32 = nextValue >>> 0;
  let reg = findP2pRegister(p2p, spec.id);
  if (!reg) {
    reg = {
      id: spec.id,
      sheet: 'GENERAL',
      group: spec.group,
      name: spec.name,
      cmdSlot: spec.cmdSlot,
      channel: spec.channel,
      value: u32,
      format: spec.format,
      rawValue: formatP2pValue(u32, spec.format),
    };
    p2p.registers.push(reg);
    return true;
  }
  if (reg.value === u32) return false;
  const oldRaw = reg.rawValue;
  const nextRaw = formatP2pValue(u32, reg.format);
  reg.value = u32;
  reg.rawValue = nextRaw;
  if (reg.cell) {
    const patch: PatchItem = {
      sheet: reg.cell.sheet,
      cell: reg.cell.address,
      group: reg.group,
      name: reg.name,
      oldValue: oldRaw,
      newValue: nextRaw,
    };
    project.patches.push(patch);
    project.dirty = true;
  }
  return true;
}

/**
 * Edit a full 32-bit P2P_CMD<slot> register on refChannel (or all active channels in that slot).
 */
export function applyP2pCmdWordEdit(
  project: DraftProject,
  cmdSlot: number,
  nextValue: number,
  syncAll: boolean,
): boolean {
  const p2p = project.p2pConfig;
  if (!p2p) return false;
  const u32 = nextValue >>> 0;
  const targets = syncAll
    ? p2p.registers.filter((r) => r.cmdSlot === cmdSlot && r.channel !== undefined)
    : [];
  if (targets.length === 0) {
    const ch = p2p.refChannel;
    const chHex = ch.toString(16).toUpperCase();
    return applyP2pRegisterEdit(
      project,
      {
        id: `cmd${cmdSlot}:${ch}`,
        group: `P2P_CMD${cmdSlot}`,
        name: `CH${chHex}_CMD${cmdSlot}`,
        cmdSlot,
        channel: ch,
        format: 'hex',
      },
      u32,
    );
  }
  let changed = false;
  for (const reg of targets) {
    if (
      applyP2pRegisterEdit(
        project,
        {
          id: reg.id,
          group: reg.group,
          name: reg.name,
          cmdSlot: reg.cmdSlot,
          channel: reg.channel,
          format: reg.format,
        },
        u32,
      )
    ) {
      changed = true;
    }
  }
  return changed;
}

/**
 * Edit one byte (e.g. CMPI bit[15:8] TP1 width or CHPI CTRL_L/F byte) while preserving
 * all other bytes (e.g. per-channel 960ch/966ch mode in CMPI bit[7:0]!).
 */
export function applyP2pCmdByteEdit(
  project: DraftProject,
  cmdSlot: number,
  byteIndex: number,
  byteValue: number,
  syncAll: boolean,
  channelOverride?: number,
): boolean {
  const p2p = project.p2pConfig;
  if (!p2p) return false;
  const shift = (byteIndex & 3) * 8;
  const mask = ~(0xff << shift);
  const clamped = Math.max(0, Math.min(255, Math.round(byteValue))) & 0xff;

  const targets = channelOverride !== undefined
    ? p2p.registers.filter((r) => r.cmdSlot === cmdSlot && r.channel === channelOverride)
    : syncAll
      ? p2p.registers.filter((r) => r.cmdSlot === cmdSlot && r.channel !== undefined)
      : p2p.registers.filter((r) => r.cmdSlot === cmdSlot && r.channel === p2p.refChannel);

  if (targets.length === 0) {
    const ch = channelOverride ?? p2p.refChannel;
    const chHex = ch.toString(16).toUpperCase();
    const nextWord = ((0 & mask) | (clamped << shift)) >>> 0;
    return applyP2pRegisterEdit(
      project,
      {
        id: `cmd${cmdSlot}:${ch}`,
        group: `P2P_CMD${cmdSlot}`,
        name: `CH${chHex}_CMD${cmdSlot}`,
        cmdSlot,
        channel: ch,
        format: 'hex',
      },
      nextWord,
    );
  }

  let changed = false;
  for (const reg of targets) {
    const nextWord = ((reg.value & mask) | (clamped << shift)) >>> 0;
    if (
      applyP2pRegisterEdit(
        project,
        {
          id: reg.id,
          group: reg.group,
          name: reg.name,
          cmdSlot: reg.cmdSlot,
          channel: reg.channel,
          format: reg.format,
        },
        nextWord,
      )
    ) {
      changed = true;
    }
  }
  return changed;
}

/**
 * Edit CEDS / EPI CTRE (P2P_CMD2) SOE_Start[9:0] and/or SOE_End[7:0] = bits[17:10],
 * preserving upper bits [31:18].
 */
export function applyCedsSoeEdit(
  project: DraftProject,
  changes: { soeStart?: number; soeEnd?: number },
  syncAll: boolean,
): boolean {
  const p2p = project.p2pConfig;
  if (!p2p) return false;
  const targets = syncAll
    ? p2p.registers.filter((r) => r.cmdSlot === 2 && r.channel !== undefined)
    : p2p.registers.filter((r) => r.cmdSlot === 2 && r.channel === p2p.refChannel);

  const pack = (base: number): number => {
    let next = base >>> 0;
    if (changes.soeStart !== undefined) {
      const s = Math.max(0, Math.min(1023, Math.round(changes.soeStart))) & 0x3ff;
      next = ((next & ~0x3ff) | s) >>> 0;
    }
    if (changes.soeEnd !== undefined) {
      const e = Math.max(0, Math.min(255, Math.round(changes.soeEnd))) & 0xff;
      next = ((next & ~(0xff << 10)) | (e << 10)) >>> 0;
    }
    return next;
  };

  if (targets.length === 0) {
    const ch = p2p.refChannel;
    const chHex = ch.toString(16).toUpperCase();
    return applyP2pRegisterEdit(
      project,
      {
        id: `cmd2:${ch}`,
        group: 'P2P_CMD2',
        name: `CH${chHex}_CMD2`,
        cmdSlot: 2,
        channel: ch,
        format: 'hex',
      },
      pack(0),
    );
  }

  let changed = false;
  for (const reg of targets) {
    const nextWord = pack(reg.value);
    if (
      applyP2pRegisterEdit(
        project,
        {
          id: reg.id,
          group: reg.group,
          name: reg.name,
          cmdSlot: reg.cmdSlot,
          channel: reg.channel,
          format: reg.format,
        },
        nextWord,
      )
    ) {
      changed = true;
    }
  }
  return changed;
}

/**
 * Restore a single GENERAL cell value in project.p2pConfig when reverting a patch.
 */
export function restoreP2pRegisterCell(
  p2p: Mt9603P2pConfig | undefined,
  sheet: string,
  cellAddress: string,
  oldValue: string | number | null,
): boolean {
  if (!p2p) return false;
  const upper = cellAddress.toUpperCase();
  const reg = p2p.registers.find((r) => r.cell && r.cell.sheet === sheet && r.cell.address.toUpperCase() === upper);
  if (!reg) return false;
  reg.rawValue = oldValue;
  reg.value = parseUint(oldValue) ?? 0;
  return true;
}

// ---------- Internal helpers ----------

function inferScanArchitecture(structureType?: number, subpixMapType?: number): P2pScanArchitecture {
  if (structureType !== undefined) {
    if (structureType >= 6) return 'trd';
    if (structureType >= 3) return 'drd';
    return '1g1d';
  }
  if (subpixMapType === 2) return 'trd';
  if (subpixMapType === 1) return 'drd';
  return '1g1d';
}

function buildLinePulseOffsets(
  p2p: Mt9603P2pConfig,
  linePcnt: number,
  pulsesPerLine: 1 | 2 | 3,
  startPcnt: number,
): number[] {
  if (pulsesPerLine === 1) return [startPcnt];
  if (pulsesPerLine === 2) {
    // Use exact MT9603 DRD rd_2nd_de_dly (TU = bankCount / DCLK = (bankCount / 2) PCNT) when sensible.
    const tuPcnt = p2p.bankCount / 2;
    const rawDelta = p2p.rd2ndDeDlyTu && p2p.rd2ndDeDlyTu > 0
      ? Math.round(p2p.rd2ndDeDlyTu * tuPcnt)
      : Math.round(linePcnt / 2);
    const delta = rawDelta >= Math.round(linePcnt * 0.4) && rawDelta <= Math.round(linePcnt * 0.6)
      ? rawDelta
      : Math.round(linePcnt / 2);
    return [startPcnt, wrapMod(startPcnt + delta, linePcnt)].sort((a, b) => a - b);
  }
  const third = Math.round(linePcnt / 3);
  return [
    startPcnt,
    wrapMod(startPcnt + third, linePcnt),
    wrapMod(startPcnt + third * 2, linePcnt),
  ].sort((a, b) => a - b);
}

function computeMinPulseSpacing(offsets: number[], linePcnt: number): number {
  if (offsets.length <= 1) return linePcnt;
  let minGap = linePcnt;
  for (let i = 0; i < offsets.length; i += 1) {
    const a = offsets[i];
    const b = i + 1 < offsets.length ? offsets[i + 1] : offsets[0] + linePcnt;
    minGap = Math.min(minGap, b - a);
  }
  return Math.max(1, minGap);
}

function extractP2pRegisters(
  generalRows: ParsedSheetRow[],
  activeInterface?: string,
): P2pRegisterEntry[] {
  const entries: P2pRegisterEntry[] = [];
  const seen = new Set<string>();

  for (const row of generalRows) {
    if (row.iface && activeInterface && !matchesInterface(row.iface, activeInterface)) {
      // Still allow ISP set_4..set_15 / set_cnt if present & non-ignored? No, respect activeInterface
      // so mismatched-interface rows don't shadow active rows.
      continue;
    }

    // 1. P2P_CMD0..P2P_CMD7 (CH0..CHB)
    const cmdGroupMatch = row.group.match(/^P2P_CMD([0-7])$/i);
    if (cmdGroupMatch) {
      const cmdSlot = Number(cmdGroupMatch[1]);
      const chMatch = row.name.match(/^CH([0-9A-B])_CMD([0-7])/i);
      if (chMatch) {
        const ch = Number.parseInt(chMatch[1], 16);
        const id = `cmd${cmdSlot}:${ch}`;
        if (!seen.has(id)) {
          seen.add(id);
          const format = detectFormat(row.rawValue, 'hex');
          entries.push({
            id,
            sheet: row.sheet,
            group: row.group,
            name: row.name,
            channel: ch,
            cmdSlot,
            value: parseUint(row.rawValue) ?? 0,
            format,
            rawValue: row.rawValue,
            cell: row.valueCell,
          });
        }
      }
      continue;
    }

    // 2. ISP / CSPI Driver Common Setting (set_4..set_15 & set_cnt)
    if (/isp_dr(?:veir|iver).*common/i.test(row.group)) {
      const normName = row.name.toLowerCase();
      if (/^set_(?:[4-9]|1[0-5]|cnt)$/.test(normName)) {
        if (!seen.has(normName)) {
          seen.add(normName);
          const format = detectFormat(row.rawValue, 'dec');
          entries.push({
            id: normName,
            sheet: row.sheet,
            group: row.group,
            name: row.name,
            value: parseUint(row.rawValue) ?? 0,
            format,
            rawValue: row.rawValue,
            cell: row.valueCell,
          });
        }
      }
    }
  }

  return entries;
}

function scanSheetDynamic(workbook: XLSX.WorkBook, sheetName: string): ParsedSheetRow[] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) return [];
  const range = XLSX.utils.decode_range(sheet['!ref']);

  // Locate header row (within first 10 rows)
  let headerRow = range.s.r;
  let nameCol = 1;
  let attrCol = 2;
  let ifaceCol = -1;
  let valueCol = sheetName === 'Panel' ? 3 : 8;

  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 9); r += 1) {
    let foundName = -1;
    let foundVal = -1;
    let foundAttr = -1;
    let foundIface = -1;
    for (let c = range.s.c; c <= Math.min(range.e.c, 20); c += 1) {
      const h = cellText(sheet, r, c).toLowerCase();
      if (h === 'name') foundName = c;
      else if (h === 'value' || h.startsWith('value.')) {
        if (foundVal < 0) foundVal = c;
      } else if (h === 'attribute' || h === 'attr') foundAttr = c;
      else if (h === 'interface') foundIface = c;
    }
    if (foundName >= 0 && foundVal >= 0) {
      headerRow = r;
      nameCol = foundName;
      valueCol = foundVal;
      if (foundAttr >= 0) attrCol = foundAttr;
      ifaceCol = foundIface;
      break;
    }
  }

  const rows: ParsedSheetRow[] = [];
  let currentGroup = '';
  for (let r = headerRow + 1; r <= range.e.r; r += 1) {
    const rawGroup = cellText(sheet, r, 0);
    if (rawGroup) currentGroup = rawGroup;
    const name = cellText(sheet, r, nameCol);
    if (!name || name === '-') continue;
    const attribute = attrCol >= 0 ? cellText(sheet, r, attrCol) : '';
    const iface = ifaceCol >= 0 ? cellText(sheet, r, ifaceCol) : '';
    const rawValue = cellRaw(sheet, r, valueCol);
    const address = XLSX.utils.encode_cell({ r, c: valueCol });
    rows.push({
      sheet: sheetName,
      row: r + 1,
      group: currentGroup,
      name,
      attribute,
      iface,
      rawValue,
      valueCell: { sheet: sheetName, address, row: r + 1, col: valueCol + 1 },
    });
  }
  return rows;
}

function findSheetNum(
  rows: ParsedSheetRow[],
  groupPattern: RegExp | undefined,
  name: string,
): number | undefined {
  const target = normalizeName(name);
  const match = rows.find(
    (r) =>
      (!groupPattern || groupPattern.test(r.group)) &&
      normalizeName(r.name) === target,
  );
  return match ? parseUint(match.rawValue) : undefined;
}

function effectiveDclk(timing: TimingBase): number {
  if (timing.panelDclk && Number.isFinite(timing.panelDclk) && timing.panelDclk > 0) {
    return timing.panelDclk;
  }
  return Math.max(1, timing.htotal * timing.vtotal * timing.frameRate);
}

function detectFormat(raw: string | number | null, fallback: 'hex' | 'dec'): 'hex' | 'dec' {
  if (typeof raw === 'string' && /^0x/i.test(raw.trim())) return 'hex';
  if (typeof raw === 'number') return 'dec';
  return fallback;
}

function parseUint(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value >= 0 ? Math.trunc(value) >>> 0 : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const num = text.toLowerCase().startsWith('0x') ? Number.parseInt(text.slice(2), 16) : Number(text);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) >>> 0 : undefined;
}

function isIgnored(attr: string): boolean {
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

function normalizeName(v: string): string {
  return v.trim().toLowerCase().replace(/\s+/g, '');
}

function wrapMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function hex2(v: number): string {
  return (v & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function cellText(sheet: XLSX.WorkSheet, r: number, c: number): string {
  const raw = cellRaw(sheet, r, c);
  return raw === undefined || raw === null ? '' : String(raw).trim();
}

function cellRaw(sheet: XLSX.WorkSheet, r: number, c: number): string | number | null {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr];
  return cell ? (cell.v as string | number | null) : null;
}
