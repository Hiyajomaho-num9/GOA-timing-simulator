import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseXlsxBuffer } from '../xlsxParser';
import { simulateProject } from '../simulator';
import {
  applyCedsSoeEdit,
  applyP2pCmdByteEdit,
  applyP2pRegisterEdit,
  findCmdRegister,
  findP2pRegister,
  fitMt9603Tp,
} from '../mt9603P2p';
import { AppStore } from '../../state/store';
import { exportPatchedWorkbook } from '../../ui/xlsxPatch';
import { defaultNoLevelShifterConfig, type DraftProject } from '../types';

function toArrayBuffer(u8: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (!(u8 instanceof Uint8Array)) return u8;
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

function makeMt9603WorkbookBuffer(opts: {
  iface: string;
  subpixMapType?: number;
  rbasexWrap?: number;
  split2PairEn?: number;
  ispPairMode?: number;
  rd2ndDeDly?: number;
  generalRows: Array<[string, string, string, string, string | number]>; // [group, name, attr, iface, value]
}): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ver = XLSX.utils.aoa_to_sheet([
    ['Panel Interface', opts.iface],
    ['Project Name', `9603_TEST_${opts.iface}`],
  ]);
  const panel = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['ID', 'Name', 'Attribute', 'Value'],
    [15, 'PanelMaxVTotal', '', 2350],
    [16, 'PanelVTotal', '', 2250],
    [17, 'PanelMinVTotal', '', 2238],
    [33, 'HFDEstart', '', '0xA8'],
    [34, 'HFDEend', '', '0xFA7'],
    [35, 'PanelMaxHTotal', '', 4800],
    [36, 'PanelHTotal', '', 4400],
    [37, 'PanelMinHTotal', '', 4320],
    [52, 'PanelDCLK', '', 594000000],
  ]);
  const gpio = XLSX.utils.aoa_to_sheet([
    ['*Begin*'],
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Bit', 'Type', 'Value.2d'],
    ['GPO6_CPV1', 'Repeat_mode_SEL', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'Repeat_Count_num', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry0_Trigger_Value', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry0_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_cmd1_LCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry0_cmd2_PCNT', '', '', '', '', '', '', '', '', 1200],
    ['GPO6_CPV1', 'gpo6_entry1_enable', '', '', '', '', '', '', '', '', 1],
    ['GPO6_CPV1', 'gpo6_entry1_Trigger_Value', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry1_cmd0_FCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry1_cmd1_LCNT', '', '', '', '', '', '', '', '', 0],
    ['GPO6_CPV1', 'gpo6_entry1_cmd2_PCNT', '', '', '', '', '', '', '', '', 1500],
  ]);
  const genData: Array<Array<string | number>> = [
    ['*Begin*'],
    ['Group', 'Name', 'Attribute', 'Note', 'Interface', 'Bank', 'Sub-Bank', 'Address', 'Value.2d'],
    ['4K2K', 'subpix_map_type', 'hidden', '', '', 'TCBK0', '', '0x00', opts.subpixMapType ?? 0],
    ['', 'rbasex_wrap', 'hidden', '', '', 'TCBK0', '', '0x10', opts.rbasexWrap ?? 5],
    ['', 'split_2pair_en', 'hidden', '', '', 'TCBK0', '', '0x78', opts.split2PairEn ?? 0],
    ['DRD cell mapping', 'rd_2nd_de_dly', 'hidden', '', '', 'TCBK0', '', '0x15', opts.rd2ndDeDly ?? 172],
    ['ISP_CTRL', 'ISPpairmode_SEL', 'hidden', '', 'ISP/CSPI', 'TCBK2', '', '0x0A', opts.ispPairMode ?? 0],
  ];
  for (const [grp, nm, attr, ifc, val] of opts.generalRows) {
    genData.push([grp, nm, attr, '', ifc, 'TCBKC', '', '0x00', val]);
  }
  const general = XLSX.utils.aoa_to_sheet(genData);
  XLSX.utils.book_append_sheet(wb, ver, 'Version');
  XLSX.utils.book_append_sheet(wb, panel, 'Panel');
  XLSX.utils.book_append_sheet(wb, gpio, 'GPIO');
  XLSX.utils.book_append_sheet(wb, general, 'GENERAL');
  const u8 = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  return toArrayBuffer(u8);
}

describe('MT9603 multi-protocol P2P CMD parsing, TP fitting, and live CMD editing', () => {
  test('CSPI 1G1D: auto-detects CSPI, fits set_5 width and EOL phase, edits & exports patch', () => {
    const buf = makeMt9603WorkbookBuffer({
      iface: 'CSPI',
      subpixMapType: 0,
      rbasexWrap: 5,
      generalRows: [
        ['ISP_Drveir common_Setting', 'set_4', '', 'ISP/CSPI', 130],
        ['', 'set_5', '', 'ISP/CSPI', 91],
        ['', 'set_cnt', '', 'ISP/CSPI', 57],
        ['P2P_CMD0', 'CH0_CMD0_Reg0-3', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x14400C00'],
      ],
    });
    const parsed = parseXlsxBuffer(buf, '9603_cspi_sample.xlsx', 60, 'auto');
    assert.equal(parsed.soc, 'mt9603');
    assert.ok(parsed.p2pConfig);
    assert.equal(parsed.p2pConfig.protocol, 'cspi');
    assert.equal(parsed.p2pConfig.architecture, '1g1d');
    assert.equal(parsed.p2pConfig.laneCount, 12);

    const fit = fitMt9603Tp(parsed.p2pConfig, parsed.timing);
    assert.equal(fit.pulsesPerLine, 1);
    assert.equal(fit.widthPcnt, 182); // 91 * 2 PCNT = 612.8ns
    assert.equal(fit.startPcnt, 2120); // HFDEend(2004) + 116
    assert.ok(Math.abs(fit.widthSeconds * 1e9 - 612.8) < 2);

    // Verify wrap-around pulse in simulator (L0.P2120 -> L1.P102, plus wrapped L0 [0..102])
    const project: DraftProject = {
      parsed,
      timing: parsed.timing,
      gpos: parsed.gpos,
      levelShifter: defaultNoLevelShifterConfig(),
      p2pConfig: parsed.p2pConfig,
      measurements: [],
      patches: [],
      dirty: false,
    };
    const sim = simulateProject(project);
    const tp = sim.signals.find((s) => s.id === 'driver_tp:merge');
    assert.ok(tp);
    assert.equal(tp.segments[0].start, 0);
    assert.equal(tp.segments[0].end, 102);
    assert.equal(tp.segments[0].level, 1);

    // Edit set_5 = 75 -> width drops to 150p (~505ns) and patches GENERAL cell
    assert.equal(
      applyP2pRegisterEdit(project, { id: 'set_5', group: 'ISP_Drveir common_Setting', name: 'set_5', format: 'dec' }, 75),
      true,
    );
    assert.equal(project.patches.length, 1);
    assert.equal(project.patches[0].sheet, 'GENERAL');
    assert.equal(project.patches[0].oldValue, 91);
    assert.equal(project.patches[0].newValue, 75);
    assert.equal(fitMt9603Tp(project.p2pConfig!, parsed.timing).widthPcnt, 150);

    // Round-trip export & re-parse preserves edited set_5!
    const exported = exportPatchedWorkbook(parsed.workbook, project.patches, 'xlsx');
    const reparsed = parseXlsxBuffer(
      toArrayBuffer(exported),
      '9603_cspi_patched.xlsx',
      60,
      'auto',
    );
    assert.equal(findP2pRegister(reparsed.p2pConfig!, 'set_5')?.value, 75);
  });

  test('CMPI DRD: auto-detects CMPI + DRD dual-pulse rd_2nd_de_dly, preserves per-channel low byte on TP edit', () => {
    const buf = makeMt9603WorkbookBuffer({
      iface: 'CMPI',
      subpixMapType: 1,
      rbasexWrap: 2,
      split2PairEn: 1,
      rd2ndDeDly: 367,
      generalRows: [
        ['P2P_CMD0', 'CH0_CMD0', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x1504'],
        ['', 'CH1_CMD0', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x1504'],
        ['', 'CH8_CMD0', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x1503'], // 966ch edge COF!
        ['P2P_CMD1', 'CH0_CMD1', '', 'EPI/CEDS/CMPI/CHPI', '0xE0E000'],
      ],
    });
    const parsed = parseXlsxBuffer(buf, '9603_cmpi_drd_sample.xlsx', 60, 'auto');
    assert.equal(parsed.p2pConfig?.protocol, 'cmpi');
    assert.equal(parsed.p2pConfig?.architecture, 'drd');
    assert.equal(parsed.p2pConfig?.laneCount, 12);

    const fit = fitMt9603Tp(parsed.p2pConfig!, parsed.timing);
    assert.equal(fit.pulsesPerLine, 2);
    assert.deepEqual(fit.pulseOffsetsPcnt, [110, 1211]); // 110 + 367*3 = 1211
    assert.equal(fit.widthPcnt, 144); // (21 + 3) * 6 = 144p = 0.485us

    const project: DraftProject = {
      parsed,
      timing: parsed.timing,
      gpos: parsed.gpos,
      levelShifter: defaultNoLevelShifterConfig(),
      p2pConfig: parsed.p2pConfig,
      measurements: [],
      patches: [],
      dirty: false,
    };
    // Change TP byte (bit[15:8]) to 0x20 (32) with syncAll=true -> CH0=0x2004, CH8=0x2003!
    assert.equal(applyP2pCmdByteEdit(project, 0, 1, 0x20, true), true);
    assert.equal(findCmdRegister(project.p2pConfig!, 0, 0)?.value, 0x2004);
    assert.equal(findCmdRegister(project.p2pConfig!, 0, 8)?.value, 0x2003);
    assert.equal(project.patches.length, 3);
    assert.equal(project.patches.find((p) => p.name === 'CH8_CMD0')?.newValue, '0x2003');
  });

  test('CEDS: decodes APN 6.1 CTRE (P2P_CMD2 = 0x7D37 -> Start=311, End=31) and edits cleanly', () => {
    const buf = makeMt9603WorkbookBuffer({
      iface: 'CEDS',
      generalRows: [
        ['P2P_CMD1', 'CH0_CMD1', '', 'EPI/CEDS/CMPI/CHPI', '0x41840'],
        ['P2P_CMD2', 'CH0_CMD2', '', 'EPI/CEDS/CMPI/CHPI', '0x7D37'],
      ],
    });
    const parsed = parseXlsxBuffer(buf, '9603_ceds_sample.xlsx', 60, 'auto');
    assert.equal(parsed.p2pConfig?.protocol, 'ceds');
    const fit = fitMt9603Tp(parsed.p2pConfig!, parsed.timing);
    assert.equal(fit.startPcnt, 311 * 6); // 1866p
    assert.equal(fit.widthPcnt, 31 * 6); // 186p = 0.626us

    const project: DraftProject = {
      parsed,
      timing: parsed.timing,
      gpos: parsed.gpos,
      levelShifter: defaultNoLevelShifterConfig(),
      p2pConfig: parsed.p2pConfig,
      measurements: [],
      patches: [],
      dirty: false,
    };
    assert.equal(applyCedsSoeEdit(project, { soeStart: 300, soeEnd: 40 }, true), true);
    const updated = findCmdRegister(project.p2pConfig!, 2, 0)?.value;
    assert.equal(updated, (40 << 10) | 300);
    assert.equal(fitMt9603Tp(project.p2pConfig!, parsed.timing).widthPcnt, 40 * 6);
  });

  test('ISP & EPI: auto-detects protocol and supports protocol override + manual fallback', () => {
    const ispBuf = makeMt9603WorkbookBuffer({
      iface: 'ISP',
      generalRows: [
        ['ISP_Drveir common_Setting', 'set_5', '', 'ISP/CSPI', 80],
        ['P2P_CMD0', 'CH0_CMD0', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x14400C00'],
      ],
    });
    const ispParsed = parseXlsxBuffer(ispBuf, '9603_ISP.xlsx', 60, 'auto');
    assert.equal(ispParsed.p2pConfig?.protocol, 'isp');
    assert.equal(fitMt9603Tp(ispParsed.p2pConfig!, ispParsed.timing).widthPcnt, 160);

    const epiBuf = makeMt9603WorkbookBuffer({
      iface: 'EPI',
      generalRows: [
        ['P2P_CMD0', 'CH0_CMD0', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x00100000'],
        ['P2P_CMD2', 'CH0_CMD2', '', 'EPI/CEDS/CMPI/CHPI', '0x7D37'],
      ],
    });
    const store = new AppStore();
    store.loadWorkbook(epiBuf, '9603_epi_sample.xlsx', 60);
    assert.equal(store.state.project.p2pConfig?.protocol, 'epi');
    assert.equal(fitMt9603Tp(store.state.project.p2pConfig!, store.state.project.timing!).widthPcnt, 31 * 6);

    // Switching to manual preserves TpGeneratorConfig fallback
    store.setP2pProtocol('manual');
    assert.equal(store.state.project.p2pConfig?.protocol, 'manual');
    assert.ok(store.state.project.simulation?.signals.find((s) => s.id === 'driver_tp:merge'));
  });

  test('CHPI: decodes CTRL_L / CTRL_F registers (APN 6.2) and supports store undo/revert', () => {
    const buf = makeMt9603WorkbookBuffer({
      iface: 'CHPI',
      generalRows: [
        ['P2P_CMD0', 'CH0_CMD0_CTRL-L_Byte0-2', '', 'EPI/ISP/CSPI/CMPI/CHPI', '0x1D2810'],
        ['P2P_CMD3', 'CH0_CMD3_CTRL-L_Byte3[7:0]', '', 'CHPI', '0x03'],
        ['P2P_CMD5', 'CH0_CMD5_CTRL-F_Byte2-5', '', 'CHPI', '0x05040302'],
        ['P2P_CMD6', 'CH0_CMD6_CTRL-F_Byte7,9-11', '', 'CHPI', '0x05040302'],
        ['P2P_CMD7', 'CH0_CMD7_CTRL-F_Byte8', '', 'CHPI', '0x01'],
      ],
    });
    const store = new AppStore();
    store.loadWorkbook(buf, '9603_chpi_sample.xlsx', 60);
    assert.equal(store.state.project.p2pConfig?.protocol, 'chpi');
    // Default slot ctrl_l_b1 = Byte1 of 0x1D2810 = 0x28 = 40
    const fit0 = fitMt9603Tp(store.state.project.p2pConfig!, store.state.project.timing!);
    assert.equal(fit0.widthPcnt, 40 * 6);

    // Edit Byte1 from 0x28 (40) -> 0x32 (50) via store, verify undo + single-cell revert!
    assert.equal(store.editP2pCmdByte(0, 1, 50, '修改 CHPI CTRL_L Byte1', 0), true);
    assert.equal(store.effectivePatches().length, 1);
    assert.equal(findCmdRegister(store.state.project.p2pConfig!, 0, 0)?.value, 0x1d3210);

    const patch = store.effectivePatches()[0];
    assert.equal(store.revertPatch(patch.sheet, patch.cell), true);
    assert.equal(store.effectivePatches().length, 0);
    assert.equal(findCmdRegister(store.state.project.p2pConfig!, 0, 0)?.value, 0x1d2810);

    // Undo restores the edit back!
    assert.equal(store.undo(), true);
    assert.equal(store.effectivePatches().length, 1);
    assert.equal(findCmdRegister(store.state.project.p2pConfig!, 0, 0)?.value, 0x1d3210);
  });

  test('exportPatchedWorkbook sanitizes MTK "History" sheet name for both BIFF8 (.xls) and XLSX exports', () => {
    const buf = makeMt9603WorkbookBuffer({
      iface: 'CSPI',
      generalRows: [['ISP_Drveir common_Setting', 'set_5', '', 'ISP/CSPI', 87]],
    });
    const parsed = parseXlsxBuffer(buf, '9603_with_history.xlsx', 60, 'auto');
    // Inject an MTK-style changelog sheet literally named "History" (as XLSX.read produces from real MTK .xls files)
    parsed.workbook.SheetNames.push('History');
    parsed.workbook.Sheets.History = XLSX.utils.aoa_to_sheet([['Ver', 'Note'], ['0.1', 'Init']]);

    const project: DraftProject = {
      parsed,
      timing: parsed.timing,
      gpos: parsed.gpos,
      levelShifter: defaultNoLevelShifterConfig(),
      p2pConfig: parsed.p2pConfig,
      measurements: [],
      patches: [],
      dirty: false,
    };
    assert.equal(
      applyP2pRegisterEdit(project, { id: 'set_5', group: 'ISP_Drveir common_Setting', name: 'set_5', format: 'dec' }, 95),
      true,
    );

    const biff8 = exportPatchedWorkbook(parsed.workbook, project.patches, 'biff8');
    const reparsedXls = parseXlsxBuffer(toArrayBuffer(biff8), '9603_out.xls', 60, 'auto');
    assert.equal(findP2pRegister(reparsedXls.p2pConfig!, 'set_5')?.value, 95);
    assert.ok(reparsedXls.workbook.SheetNames.includes('History_'));

    const xlsx = exportPatchedWorkbook(parsed.workbook, project.patches, 'xlsx');
    const reparsedXlsx = parseXlsxBuffer(toArrayBuffer(xlsx), '9603_out.xlsx', 60, 'auto');
    assert.equal(findP2pRegister(reparsedXlsx.p2pConfig!, 'set_5')?.value, 95);
  });
});
