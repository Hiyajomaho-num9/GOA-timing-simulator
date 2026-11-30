import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { computeFrameTpRstMetrics, countFramePulses } from '../frameMetrics';
import { AppStore } from '../../state/store';
import { applyEntryChanges } from '../entryEdits';
import { makeTimingBase } from '../time';
import type { SignalTrace } from '../types';

function toArrayBuffer(u8: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (!(u8 instanceof Uint8Array)) return u8;
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

function makeFrameTestWorkbook(opts: {
  iface: 'CMPI' | 'CSPI';
  drd?: boolean;
  stvFallLine: number;
  stvFallPcnt: number;
  rstRiseLine: number;
  rstRisePcnt: number;
  rstFallLine: number;
  rstFallPcnt: number;
}): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ver = XLSX.utils.aoa_to_sheet([
    ['Panel Interface', opts.iface],
    ['Project Name', 'MT9603_FRAME_METRICS_TEST'],
  ]);
  const panel = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['ID', 'Name', 'Attribute', 'Value'],
    [16, 'PanelVTotal', '', 2250],
    [33, 'HFDEstart', '', '0xA8'],
    [34, 'HFDEend', '', '0xFA7'],
    [36, 'PanelHTotal', '', 4400],
    [37, 'PanelMinHTotal', '', 4320],
    [52, 'PanelDCLK', '', 594000000],
  ]);
  const gpio = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Bit', 'Type', 'Value.2d'],
    // STV (by-frame)
    ['GPO1_STV', 'Repeat_mode_SEL', '', '', '', '', '', '', '', '', 1],
    ['GPO1_STV', 'gpo1_entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO1_STV', 'gpo1_entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO1_STV', 'gpo1_entry0_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO1_STV', 'gpo1_entry0_cmd1_LCNT', '', '', '', '', '', '', '', '', 5],
    ['GPO1_STV', 'gpo1_entry0_cmd2_PCNT', '', '', '', '', '', '', '', '', 100],
    ['GPO1_STV', 'gpo1_entry1_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO1_STV', 'gpo1_entry1_Trigger_Value', '', '', '', '', '', '', '', '', 0],
    ['GPO1_STV', 'gpo1_entry1_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO1_STV', 'gpo1_entry1_cmd1_LCNT', '', '', '', '', '', '', '', '', opts.stvFallLine],
    ['GPO1_STV', 'gpo1_entry1_cmd2_PCNT', '', '', '', '', '', '', '', '', opts.stvFallPcnt],
    // RST / BLNK (by-frame)
    ['GPO2_BLNK', 'Repeat_mode_SEL', '', '', '', '', '', '', '', '', 1],
    ['GPO2_BLNK', 'gpo2_entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO2_BLNK', 'gpo2_entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO2_BLNK', 'gpo2_entry0_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO2_BLNK', 'gpo2_entry0_cmd1_LCNT', '', '', '', '', '', '', '', '', opts.rstRiseLine],
    ['GPO2_BLNK', 'gpo2_entry0_cmd2_PCNT', '', '', '', '', '', '', '', '', opts.rstRisePcnt],
    ['GPO2_BLNK', 'gpo2_entry1_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO2_BLNK', 'gpo2_entry1_Trigger_Value', '', '', '', '', '', '', '', '', 0],
    ['GPO2_BLNK', 'gpo2_entry1_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO2_BLNK', 'gpo2_entry1_cmd1_LCNT', '', '', '', '', '', '', '', '', opts.rstFallLine],
    ['GPO2_BLNK', 'gpo2_entry1_cmd2_PCNT', '', '', '', '', '', '', '', '', opts.rstFallPcnt],
    // CPV1 (by-line)
    ['GPO6_CPV1', 'Repeat_mode_SEL', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry0_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_cmd1_LCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_cmd2_PCNT', '', '', '', '', '', '', '', '', 1000],
    ['GPO6_CPV1', 'gpo6_entry1_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry1_Trigger_Value', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry1_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry1_cmd1_LCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry1_cmd2_PCNT', '', '', '', '', '', '', '', '', 1500],
  ]);
  const general = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Value.2d'],
    ['4K2K', 'subpix_map_type', 'hidden', '', '', 'TCBK0', '', '0x00', opts.drd ? 1 : 0],
    ['', 'rbasex_wrap', 'hidden', '', '', 'TCBK0', '', '0x10', opts.drd ? 2 : 5],
    ['', 'split_2pair_en', 'hidden', '', '', 'TCBK0', '', '0x78', opts.drd ? 1 : 0],
    ['DRD cell mapping', 'rd_2nd_de_dly', 'hidden', '', '', 'TCBK0', '', '0x15', 367],
    ['ISP_Drveir common_Setting', 'set_5', '', '', 'ISP/CSPI', 'TCBKC', '', '0x12', 91],
    ['P2P_CMD0', 'CH0_CMD0', '', '', 'CMPI', 'TCBKC', '', '0x40', opts.drd ? '0x1504' : '0x4C04'],
  ]);
  XLSX.utils.book_append_sheet(wb, ver, 'Version');
  XLSX.utils.book_append_sheet(wb, panel, 'Panel');
  XLSX.utils.book_append_sheet(wb, gpio, 'GPIO');
  XLSX.utils.book_append_sheet(wb, general, 'GENERAL');
  return toArrayBuffer(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array);
}

describe('1F TP pulse count and STV↓ → RST↑/↓ (L1 / L2) metrics', () => {
  test('1G1D CMPI: excludes straddling TP pulse at STV↓ and counts only complete pulses', () => {
    // CMPI 1G1D TP is P60..P534 every line.
    // STV↓ @ L14.P515 falls INSIDE L14 TP (P60..P534 -> straddling/贴边 -> EXCLUDED!).
    // First complete TP pulse is L15 (P60..P534).
    // RST↑ @ L2178.P900 -> complete pulses L15..L2178 = 2164 TP!
    // RST↓ @ L2182.P900 -> complete pulses L15..L2182 = 2168 TP!
    const buf = makeFrameTestWorkbook({
      iface: 'CMPI',
      drd: false,
      stvFallLine: 14,
      stvFallPcnt: 515,
      rstRiseLine: 2178,
      rstRisePcnt: 900,
      rstFallLine: 2182,
      rstFallPcnt: 900,
    });
    const store = new AppStore();
    store.loadWorkbook(buf, 'MT9603_1g1d_demo.xlsx', 60);
    store.setDefaultView('frame1');

    const m = store.frameTpRstMetrics();
    assert.ok(m);
    assert.equal(m.tpCount, 2250);
    assert.equal(m.tpPulsesPerLine, 1);
    assert.equal(m.rstAutoDetected, true);
    assert.equal(m.rstSignalId, 'gpo:2:merge');
    assert.equal(m.l1, 2164);
    assert.equal(m.l2, 2168);
    assert.equal(m.rstWidthTp, 4);

    // 1F visible signals automatically include Driver_TP and resolved RST!
    const visIds = store.visibleSignalsForMode().map((s) => s.id);
    assert.ok(visIds.includes('driver_tp:merge'));
    assert.ok(visIds.includes('gpo:2:merge'));

    // Live edit RST rise LCNT +2 -> L1 shifts from 2164 to 2166, RST width drops from 4 to 2!
    const rstGpo = store.state.project.gpos.find((g) => g.index === 2)!;
    assert.equal(applyEntryChanges(store.state.project, rstGpo, rstGpo.entries[0], { lcnt: 2180 }), true);
    store.recalc({ preserveView: true, silent: true });
    const m2 = store.frameTpRstMetrics()!;
    assert.equal(m2.l1, 2166);
    assert.equal(m2.l2, 2168);
    assert.equal(m2.rstWidthTp, 2);
  });

  test('DRD CMPI: counts 4500 TP (2/L) and excludes straddling TP at both STV↓ and RST↑', () => {
    // CMPI DRD TP pulses per line: P110..P254 and P1211..P1355.
    // STV↓ @ L13.P1100 (< P1211 -> L13 2nd pulse P1211..P1355 is COMPLETE and counts as #1!).
    // RST↑ @ L2175.P874 -> L13#2 (1) + L14..L2174*2 (4322) + L2175#1 (1) = 4324!
    // RST↓ @ L2177.P874 -> +4 DRD pulses = 4328!
    const buf = makeFrameTestWorkbook({
      iface: 'CMPI',
      drd: true,
      stvFallLine: 13,
      stvFallPcnt: 1100,
      rstRiseLine: 2175,
      rstRisePcnt: 874,
      rstFallLine: 2177,
      rstFallPcnt: 874,
    });
    const store = new AppStore();
    store.loadWorkbook(buf, 'MT9603_drd_demo.xlsx', 60);
    const m = store.frameTpRstMetrics()!;
    assert.equal(m.tpCount, 4500);
    assert.equal(m.tpPulsesPerLine, 2);
    assert.equal(m.l1, 4324);
    assert.equal(m.l2, 4328);
    assert.equal(m.rstWidthTp, 4);

    // If RST↑ lands INSIDE L2175#1 (P110..P254) at P180 -> straddling pulse excluded -> L1 = 4323!
    const rstGpo = store.state.project.gpos.find((g) => g.index === 2)!;
    assert.equal(applyEntryChanges(store.state.project, rstGpo, rstGpo.entries[0], { pcnt: 180 }), true);
    store.recalc({ preserveView: true, silent: true });
    assert.equal(store.frameTpRstMetrics()!.l1, 4323);
  });

  test('CSPI 1G1D EOL-wrapped TP counts exactly 2250 pulses (not 2251) and supports frame-wrapped RST', () => {
    const buf = makeFrameTestWorkbook({
      iface: 'CSPI',
      drd: false,
      stvFallLine: 14,
      stvFallPcnt: 500,
      // RST wraps to line 2..4 of next frame!
      rstRiseLine: 2,
      rstRisePcnt: 500,
      rstFallLine: 4,
      rstFallPcnt: 500,
    });
    const store = new AppStore();
    store.loadWorkbook(buf, 'MT9603_cspi_wrap.xlsx', 60);
    const tp = store.signalById('driver_tp:merge')!;
    const framePcnt = store.state.project.timing!.pcntPerLine * store.state.project.timing!.vtotal;
    assert.equal(countFramePulses(tp, framePcnt), 2250);

    const m = store.frameTpRstMetrics()!;
    assert.equal(m.tpCount, 2250);
    assert.equal(m.wrappedAroundFrame, true);
    // CSPI 1G1D TP falls at P102 each line:
    // From L14.P500 -> L2.P500 (next frame): L15..L2249 (2235) + L0..L2 (3) = 2238!
    assert.equal(m.l1, 2238);
    assert.equal(m.l2, 2240);
    assert.equal(m.rstWidthTp, 2);
  });

  test('manual RST signal override takes priority over auto-detection', () => {
    const timing = makeTimingBase(4399, 10, 60, { soc: 'mt9603' });
    const lineP = timing.pcntPerLine;
    const tp: SignalTrace = {
      id: 'driver_tp:merge',
      name: 'Driver_TP out',
      kind: 'merge',
      segments: Array.from({ length: 10 }, (_, l) => ({ start: l * lineP + 100, end: l * lineP + 300, level: 1 as const })),
      edges: Array.from({ length: 10 }, (_, l) => [
        { id: `r${l}`, signalId: 'driver_tp:merge', signalName: 'Driver_TP out', at: l * lineP + 100, edge: 'rising' as const, level: 1 as const },
        { id: `f${l}`, signalId: 'driver_tp:merge', signalName: 'Driver_TP out', at: l * lineP + 300, edge: 'falling' as const, level: 0 as const },
      ]).flat(),
    };
    const stv: SignalTrace = {
      id: 'stv:merge',
      name: 'STV out',
      kind: 'merge',
      segments: [{ start: 1 * lineP, end: 2 * lineP + 100, level: 1 }],
      edges: [
        { id: 'sr', signalId: 'stv:merge', signalName: 'STV out', at: 1 * lineP, edge: 'rising', level: 1 },
        { id: 'sf', signalId: 'stv:merge', signalName: 'STV out', at: 2 * lineP + 100, edge: 'falling', level: 0 },
      ],
    };
    const customRst: SignalTrace = {
      id: 'gpo:9:raw',
      name: 'GPO9_CUSTOM raw',
      kind: 'raw',
      segments: [{ start: 7 * lineP + 500, end: 9 * lineP + 500, level: 1 }],
      edges: [
        { id: 'rr', signalId: 'gpo:9:raw', signalName: 'GPO9_CUSTOM raw', at: 7 * lineP + 500, edge: 'rising', level: 1 },
        { id: 'rf', signalId: 'gpo:9:raw', signalName: 'GPO9_CUSTOM raw', at: 9 * lineP + 500, edge: 'falling', level: 0 },
      ],
    };
    const m = computeFrameTpRstMetrics([tp, stv], [customRst], timing, { rstSignalId: 'gpo:9:raw' })!;
    assert.equal(m.rstAutoDetected, false);
    assert.equal(m.rstSignalId, 'gpo:9:raw');
    // STV↓ @ L2.P100 equals L2 TP rise (P100) -> L2 TP is straddling/touching STV↓ -> excluded!
    // Complete pulses strictly inside (L2.P100, L7.P500]: L3..L7 = 5 TP for L1; L3..L9 = 7 TP for L2
    assert.equal(m.l1, 5);
    assert.equal(m.l2, 7);
    assert.equal(m.rstWidthTp, 2);
  });
});
