import {
  defaultTpGeneratorConfig,
  ek86707aSet1OutputCount,
  type ChpiTpByteSlot,
  type DualEk86707aConfig,
  type Ek86707aConfig,
  type Ek86752bConfig,
  type EkSet1Level,
  type Iml7272bConfig,
  type LevelShifterConfig,
  type Mt9603P2pConfig,
  type P2pProtocol,
  type P2pScanArchitecture,
  type TpGeneratorConfig,
} from '../../core/types';
import {
  CHPI_SLOT_META,
  P2P_PROTOCOL_LABELS,
  findCmdRegister,
  findP2pRegister,
  fitMt9603Tp,
  listP2pChannels,
  parseUint32Input,
} from '../../core/mt9603P2p';
import {
  createLevelShifterConfig,
  ek52HumanSummary,
  ek52Hsr,
  ek52IsFourInput,
  ek52PhaseCount,
  hexByte,
  isEkConfig,
  normalizeTpDurationInput,
  normalizeTpPcntInput,
  parseByte,
  parseTpPeriodMode,
  setBits,
  type Ek52InputKey,
  type Ek52RegKey,
  type EkInputKey,
  type ImlInputKey,
  type LevelInputKey,
  type LevelInputModel,
} from '../../state/levelShifterHelpers';
import type { AppStore } from '../../state/store';
import { htmlAttr, htmlText } from '../domUtils';

export function renderLevelShifterHtml(store: AppStore): string {
  const ls = store.state.project.levelShifter;
  const mt9603Tp = store.state.project.timing?.soc === 'mt9603' ? mt9603DriverTpPanel(store) : '';
  const header = `
    <section class="panelSection compactSection">
      <div class="sectionHead">
        <h3>Level Shifter 方案</h3>
        <select id="levelShifterModel" class="inlineSelect">
          <option value="none" ${ls.model === 'none' ? 'selected' : ''}>无 / 仅 SoC GPO</option>
          <option value="single-ek86707a" ${ls.model === 'single-ek86707a' ? 'selected' : ''}>单 EK86707A</option>
          <option value="dual-ek86707a" ${ls.model === 'dual-ek86707a' ? 'selected' : ''}>双 EK86707A</option>
          <option value="single-iml7272b" ${ls.model === 'single-iml7272b' ? 'selected' : ''}>单 iML7272B</option>
          <option value="single-ek86752b" ${ls.model === 'single-ek86752b' ? 'selected' : ''}>单 EK86752B</option>
        </select>
      </div>
    </section>`;
  if (ls.model === 'none') {
    return `${header}${mt9603Tp}<section class="panelSection"><p class="hint">仅显示 SoC GPO 原生波形（STV / CPV / LC / POL 等），不生成外部 Level Shifter 预览。适合 MT9603/9633 Tconless 初版点屏。</p></section>`;
  }
  if (ls.model === 'single-iml7272b') return `${header}${mt9603Tp}${iml7272bPanel(store, ls)}`;
  if (ls.model === 'single-ek86752b') return `${header}${mt9603Tp}${ek86752bPanel(store, ls)}`;
  const isDualEk = ls.model === 'dual-ek86707a';
  return `
    ${header}
    ${mt9603Tp}
    <section class="panelSection">
      <div class="sectionHead">
        <h3>${isDualEk ? '双 EK86707A 共用参数' : '单 EK86707A 参数'}</h3>
        <span class="sectionMeta">${ek86707aSet1OutputCount(ls.set1) * (isDualEk ? 2 : 1)} 路 CK</span>
      </div>
      <div class="ekParamGrid">
        ${ekParamSelect('set1', 'SET1 / CK 路数', ls.set1, [['high', 'HIGH / 8CK'], ['float', 'FLOAT / 4CK'], ['gnd', 'GND / 6CK']], ekParamMeta('set1', ls, isDualEk))}
        ${ekParamSelect('set2', 'SET2 / 间隔', String(ls.set2), boolOptions('LOW/FLOAT 无间隔', 'HIGH 有间隔'), ekParamMeta('set2', ls, isDualEk))}
        ${ekParamSelect('set3', 'SET3 / 细分', String(ls.set3), boolOptions('LOW / 0', 'HIGH / 1'), ekParamMeta('set3', ls, isDualEk))}
        ${ekParamSelect('dualSto', 'Disa_DualSTO', String(ls.dualSto), boolOptions('LOW 跟随STI2', 'HIGH 保持VGL1'), ekParamMeta('dualSto', ls, isDualEk))}
        ${ekParamSelect('ocpEnabled', 'OCP_DIS', String(ls.ocpEnabled), boolOptions('LOW OCP启用', 'HIGH OCP关闭'), ekParamMeta('ocpEnabled', ls, isDualEk))}
        ${ekParamSelect('ocpSel', 'OCP_SEL', ls.ocpSel, [['float', 'FLOAT 110mA 单输入'], ['0', 'GND 180mA 单输入'], ['1', 'HIGH 二输入 CKI1+2']], ekParamMeta('ocpSel', ls, isDualEk))}
        ${ekParamSelect('mode1', 'MODE1 / Pre-charge', ls.mode1, [['extra-high', 'ExtraHigh 3-line'], ['high', 'High 1-line'], ['normal', 'Middle 无预充'], ['low', 'Low 2-line']], ekParamMeta('mode1', ls, isDualEk))}
        ${ekParamSelect('mode2', 'MODE2 / Line-on', ls.mode2, [['0', 'LOW 1-line'], ['1', 'HIGH 随SET3(2/4)']], ekParamMeta('mode2', ls, isDualEk))}
      </div>
    </section>
    <section class="panelSection">
      <div class="sectionHead">
        <h3>EK86707A 输入映射</h3>
        <div class="sectionActions">
          <button id="autoDetectEkInputsBtn" type="button">自动识别空位</button>
          <button id="resetEkInputLocksBtn" type="button">重置自动</button>
        </div>
      </div>
      <div class="mappingGrid">
        ${store.state.project.timing?.soc === 'mt9603' ? '' : levelInputSelect(store, 'ek', 'driverTp', 'Driver_TP', ls.inputs.driverTp)}
        ${levelInputSelect(store, 'ek', 'initTp', 'Init_TP', ls.inputs.initTp)}
        ${levelInputSelect(store, 'ek', 'stv', 'STV', ls.inputs.stv)}
        ${levelInputSelect(store, 'ek', 'cpv1', isDualEk ? 'CPV1 / 奇 CKI' : 'CPV1 / CKI', ls.inputs.cpv1)}
        ${levelInputSelect(store, 'ek', 'cpv2', isDualEk ? 'CPV2 / 偶 CKI' : 'CPV2 / CKI2 / TER', ls.inputs.cpv2)}
        ${isDualEk ? levelInputSelect(store, 'ek', 'ter', 'TER 清除', ls.inputs.ter) : ''}
        ${levelInputSelect(store, 'ek', 'rst', 'RST', ls.inputs.rst)}
        ${levelInputSelect(store, 'ek', 'pol', 'POL', ls.inputs.pol)}
      </div>
    </section>`;
}

export function bindLevelShifterEvents(panel: HTMLElement, store: AppStore): void {
  panel.querySelector<HTMLSelectElement>('#levelShifterModel')?.addEventListener('change', (ev) => {
    const model = (ev.currentTarget as HTMLSelectElement).value as LevelShifterConfig['model'];
    store.pushUndo(`切换 Level Shifter → ${model}`);
    store.state.project.levelShifter = createLevelShifterConfig(model);
    store.clearReference();
    store.state.extraSignalIds = [];
    store.clearManualLevelInputLocks();
    store.recalc({ preserveView: true, clearTransientCursors: true });
  });

  panel.querySelectorAll<HTMLSelectElement>('[data-ls]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!isEkConfig(store.state.project.levelShifter)) return;
      const key = input.dataset.ls as keyof Ek86707aConfig;
      store.pushUndo(`修改 EK86707A ${key}`);
      const current = store.state.project.levelShifter as unknown as Record<string, unknown>;
      current[key] = (key === 'set2' || key === 'set3' || key === 'dualSto' || key === 'ocpEnabled')
        ? input.value === 'true'
        : input.value;
      if (key === 'set1') current.outputCount = ek86707aSet1OutputCount(current.set1 as EkSet1Level);
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  });

  panel.querySelectorAll<HTMLInputElement>('[data-tp-generator]').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.dataset.tpGenerator as keyof TpGeneratorConfig;
      const current = store.state.project.tpGenerator ?? defaultTpGeneratorConfig();
      const normalized = key === 'driverTpPeriod' && (current.driverTpPeriodMode ?? 'line') === 'pcnt'
        ? normalizeTpPcntInput(input.value, store.state.project.timing?.pcntPerLine ?? 0)
        : normalizeTpDurationInput(input.value, key === 'driverTpPeriod');
      input.value = normalized;
      store.pushUndo(`修改 Driver_TP ${key}`);
      store.state.project.tpGenerator = { ...current, [key]: normalized };
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  });

  panel.querySelectorAll<HTMLSelectElement>('[data-tp-generator-mode]').forEach((select) => {
    select.addEventListener('change', () => {
      const current = store.state.project.tpGenerator ?? defaultTpGeneratorConfig();
      const mode = parseTpPeriodMode(select.value);
      store.pushUndo(`切换 Driver_TP 周期模式 → ${mode}`);
      store.state.project.tpGenerator = {
        ...current,
        driverTpPeriodMode: mode,
        driverTpPeriod: mode === 'line' ? '' : current.driverTpPeriod,
      };
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  });

  bindMt9603P2pEvents(panel, store);

  panel.querySelectorAll<HTMLInputElement>('[data-iml-reg]').forEach((input) => {
    input.addEventListener('change', () => {
      if (store.state.project.levelShifter.model !== 'single-iml7272b') return;
      const key = input.dataset.imlReg as keyof Pick<Iml7272bConfig, 'reg01' | 'reg02' | 'reg03' | 'reg04'>;
      store.pushUndo(`修改 iML7272B ${key}`);
      store.state.project.levelShifter[key] = parseByte(input.value, store.state.project.levelShifter[key]);
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  });

  panel.querySelectorAll<HTMLSelectElement>('[data-iml-field]').forEach((select) => {
    inputChangeImlField(select, store);
  });

  panel.querySelectorAll<HTMLInputElement>('[data-ek52-reg]').forEach((input) => {
    input.addEventListener('change', () => {
      if (store.state.project.levelShifter.model !== 'single-ek86752b') return;
      const key = input.dataset.ek52Reg as Ek52RegKey;
      store.pushUndo(`修改 EK86752B ${key}`);
      store.state.project.levelShifter[key] = parseByte(input.value, store.state.project.levelShifter[key]);
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  });

  panel.querySelectorAll<HTMLSelectElement>('[data-ek52-field]').forEach((select) => {
    inputChangeEk52Field(select, store);
  });

  panel.querySelectorAll<HTMLSelectElement>('[data-ls-input]').forEach((select) => {
    select.addEventListener('change', () => {
      const [model, key] = String(select.dataset.lsInput ?? '').split(':') as [LevelInputModel, LevelInputKey];
      const value = select.value || undefined;
      store.pushUndo(`映射 LS 输入 ${key}`);
      if (model === 'ek' && isEkConfig(store.state.project.levelShifter)) {
        store.state.manualEkInputKeys.add(key as EkInputKey);
        store.state.project.levelShifter.inputs[key as EkInputKey] = value;
      } else if (model === 'ek52' && store.state.project.levelShifter.model === 'single-ek86752b') {
        store.state.manualEk52InputKeys.add(key as Ek52InputKey);
        store.state.project.levelShifter.inputs[key as Ek52InputKey] = value;
      } else if (model === 'iml' && store.state.project.levelShifter.model === 'single-iml7272b') {
        store.state.manualImlInputKeys.add(key as ImlInputKey);
        store.state.project.levelShifter.inputs[key as ImlInputKey] = value;
      }
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  });

  const bindAutoDetect = (btnId: string, resetId: string) => {
    panel.querySelector<HTMLButtonElement>(`#${btnId}`)?.addEventListener('click', () => {
      if (!store.state.project.timing) {
        store.notify('warn', '请先导入工作簿再自动识别');
        return;
      }
      const changed = store.autoFillLevelInputsFromSimulation();
      if (changed.length > 0) {
        store.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
        store.notify('ok', `已自动识别：${changed.join('，')}`);
      } else {
        store.notify('info', '没有新的空位可自动识别');
      }
    });
    panel.querySelector<HTMLButtonElement>(`#${resetId}`)?.addEventListener('click', () => {
      const ls = store.state.project.levelShifter;
      if (ls.model === 'none') return;
      store.pushUndo('重置 LS 输入映射');
      ls.inputs = {};
      store.clearManualLevelInputLocks();
      store.recalc({ preserveView: true, clearTransientCursors: false });
    });
  };
  bindAutoDetect('autoDetectEkInputsBtn', 'resetEkInputLocksBtn');
  bindAutoDetect('autoDetectImlInputsBtn', 'resetImlInputLocksBtn');
  bindAutoDetect('autoDetectEk52InputsBtn', 'resetEk52InputLocksBtn');
}

function inputChangeImlField(select: HTMLSelectElement, store: AppStore): void {
  select.addEventListener('change', () => {
    if (store.state.project.levelShifter.model !== 'single-iml7272b') return;
    const ls = store.state.project.levelShifter;
    const v = Number(select.value);
    store.pushUndo(`修改 iML7272B ${select.dataset.imlField}`);
    switch (select.dataset.imlField) {
      case 'lcPower': ls.reg01 = setBits(ls.reg01, 0, 0x03, v); break;
      case 'powerOffPor': ls.reg01 = setBits(ls.reg01, 2, 0x01, v); break;
      case 'twoLineMode': ls.reg01 = setBits(ls.reg01, 3, 0x01, v); break;
      case 'hsrMode': ls.reg01 = setBits(ls.reg01, 4, 0x03, v); break;
      case 'clkPhase': ls.reg04 = setBits(ls.reg04, 0, 0x03, v); break;
      case 'clkMode': ls.reg04 = setBits(ls.reg04, 7, 0x01, v); break;
      case 'clkSlew': ls.reg03 = setBits(ls.reg03, 6, 0x03, v); break;
      case 'ocpBlank': ls.reg03 = setBits(ls.reg03, 0, 0x07, v); break;
    }
    store.recalc({ preserveView: true, clearTransientCursors: false });
  });
}

function inputChangeEk52Field(select: HTMLSelectElement, store: AppStore): void {
  select.addEventListener('change', () => {
    if (store.state.project.levelShifter.model !== 'single-ek86752b') return;
    const ls = store.state.project.levelShifter;
    const v = Number(select.value);
    store.pushUndo(`修改 EK86752B ${select.dataset.ek52Field}`);
    switch (select.dataset.ek52Field) {
      case 'cpv12F2x': ls.reg03 = setBits(ls.reg03, 0, 0x01, v); break;
      case 'chMode': ls.reg0b = setBits(ls.reg0b, 3, 0x07, v); break;
      case 'cpvxSel': ls.reg06 = setBits(ls.reg06, 0, 0x01, v); break;
      case 'hsr': ls.reg08 = setBits(ls.reg08, 4, 0x07, v); break;
      case 'double': ls.reg04 = setBits(ls.reg04, 2, 0x01, v); break;
      case 'en120hz': ls.reg04 = setBits(ls.reg04, 7, 0x01, v); break;
      case 'reverse': ls.reg04 = setBits(ls.reg04, 3, 0x01, v); break;
      case 'dummyClk': ls.reg04 = setBits(ls.reg04, 5, 0x01, v); break;
      case 'clkFallEdge': ls.reg06 = setBits(ls.reg06, 7, 0x01, v); break;
      case 'stv12ClkCtrl': ls.reg07 = setBits(ls.reg07, 6, 0x01, v); break;
      case 'termMode': ls.reg07 = setBits(ls.reg07, 7, 0x01, v); break;
      case 'lsEnable': ls.reg08 = setBits(ls.reg08, 7, 0x01, v); break;
      case 'stv1Reset': ls.reg0b = setBits(ls.reg0b, 6, 0x01, v); break;
      case 'stv2Reset': ls.reg06 = setBits(ls.reg06, 1, 0x01, v); break;
      case 'resetOutReset': ls.reg06 = setBits(ls.reg06, 2, 0x01, v); break;
    }
    store.recalc({ preserveView: true, clearTransientCursors: false });
  });
}

function bindMt9603P2pEvents(panel: HTMLElement, store: AppStore): void {
  panel.querySelector<HTMLSelectElement>('#p2pProtocolSelect')?.addEventListener('change', (ev) => {
    const proto = (ev.currentTarget as HTMLSelectElement).value as P2pProtocol;
    store.setP2pProtocol(proto);
  });

  panel.querySelector<HTMLSelectElement>('#p2pArchSelect')?.addEventListener('change', (ev) => {
    const arch = (ev.currentTarget as HTMLSelectElement).value as P2pScanArchitecture;
    store.updateP2pOptions({ architecture: arch }, `切换扫描架构 → ${arch.toUpperCase()}`);
  });

  panel.querySelector<HTMLSelectElement>('#p2pRefChSelect')?.addEventListener('change', (ev) => {
    const ch = Number((ev.currentTarget as HTMLSelectElement).value);
    if (Number.isFinite(ch)) {
      store.updateP2pOptions({ refChannel: ch }, `切换参考通道 → CH${ch.toString(16).toUpperCase()}`);
    }
  });

  panel.querySelector<HTMLSelectElement>('#p2pLaneSelect')?.addEventListener('change', (ev) => {
    const lanes = Number((ev.currentTarget as HTMLSelectElement).value);
    if (Number.isFinite(lanes) && lanes > 0) {
      store.updateP2pOptions({ laneCount: lanes }, `修改 Lane 数 → ${lanes}`);
    }
  });

  panel.querySelector<HTMLInputElement>('#p2pSyncAllChk')?.addEventListener('change', (ev) => {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    store.updateP2pOptions({ syncAllChannels: checked }, checked ? '开启全通道同步' : '关闭全通道同步');
  });

  panel.querySelector<HTMLInputElement>('#p2pPhaseOffsetInput')?.addEventListener('change', (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const num = Math.round(Number(input.value));
    if (!Number.isFinite(num)) {
      store.notify('warn', '相位偏移请输入整数 PCNT（可正可负）');
      input.value = String(store.state.project.p2pConfig?.phaseOffsetPcnt ?? 0);
      return;
    }
    store.updateP2pOptions({ phaseOffsetPcnt: num }, `校准 TP 相位偏移 ${num >= 0 ? '+' : ''}${num}p`);
  });

  panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-p2p-opt]').forEach((el) => {
    el.addEventListener('change', () => {
      const key = el.dataset.p2pOpt;
      if (key === 'cmpiOverheadPkts') {
        const v = Math.max(0, Math.min(32, Math.round(Number(el.value))));
        if (Number.isFinite(v)) store.updateP2pOptions({ cmpiOverheadPkts: v }, `修改 CMPI 补偿 → +${v}pkt`);
      } else if (key === 'cedsStepPcnt') {
        const v = Math.max(1, Math.min(64, Math.round(Number(el.value))));
        if (Number.isFinite(v)) store.updateP2pOptions({ cedsStepPcnt: v }, `修改 CEDS 步进 → ${v}p`);
      } else if (key === 'chpiTpByteSlot') {
        store.updateP2pOptions({ chpiTpByteSlot: el.value as ChpiTpByteSlot }, `切换 CHPI TP 槽位 → ${el.value}`);
      } else if (key === 'chpiStepNs') {
        const v = Number(el.value);
        if (Number.isFinite(v) && v > 0) store.updateP2pOptions({ chpiStepNs: v }, `修改 CHPI 步进 → ${v}ns`);
      }
    });
  });

  // Direct GENERAL scalar register (e.g. ISP set_4 / set_5 / set_6 / set_cnt)
  panel.querySelectorAll<HTMLInputElement>('[data-p2p-reg]').forEach((input) => {
    input.addEventListener('change', () => {
      const regId = input.dataset.p2pReg!;
      const group = input.dataset.p2pGroup ?? 'ISP_Drveir common_Setting';
      const parsed = parseUint32Input(input.value);
      const maxVal = regId === 'set_cnt' ? 60 : 255;
      if (parsed === undefined || parsed > maxVal) {
        store.notify('warn', `${regId} 必须是 0 ~ ${maxVal} 的整数`);
        const prev = store.state.project.p2pConfig ? findP2pRegister(store.state.project.p2pConfig, regId)?.value ?? 0 : 0;
        input.value = String(prev);
        return;
      }
      store.editP2pRegister({ id: regId, group, name: regId, format: 'dec' }, parsed, `修改 ${regId} = ${parsed}`);
    });
  });

  // Full 32-bit P2P_CMD<slot> hex editor
  panel.querySelectorAll<HTMLInputElement>('[data-p2p-cmd-word]').forEach((input) => {
    input.addEventListener('change', () => {
      const slot = Number(input.dataset.p2pCmdWord);
      const parsed = parseUint32Input(input.value);
      if (!Number.isFinite(slot) || parsed === undefined) {
        store.notify('warn', '请输入合法的十六进制（如 0x4C04）或十进制数值');
        return;
      }
      const chOverride = input.dataset.p2pChOverride !== undefined ? Number(input.dataset.p2pChOverride) : undefined;
      if (chOverride !== undefined && Number.isFinite(chOverride)) {
        const chHex = chOverride.toString(16).toUpperCase();
        store.editP2pRegister(
          {
            id: `cmd${slot}:${chOverride}`,
            group: `P2P_CMD${slot}`,
            name: `CH${chHex}_CMD${slot}`,
            cmdSlot: slot,
            channel: chOverride,
            format: 'hex',
          },
          parsed,
          `修改 CH${chHex}_CMD${slot} = 0x${parsed.toString(16).toUpperCase()}`,
        );
      } else {
        store.editP2pCmdWord(slot, parsed, `修改 P2P_CMD${slot} = 0x${parsed.toString(16).toUpperCase()}`);
      }
    });
  });

  // Single byte inside P2P_CMD<slot> (e.g. CMPI bit[15:8] TP width preserving low byte!)
  panel.querySelectorAll<HTMLInputElement>('[data-p2p-cmd-byte]').forEach((input) => {
    input.addEventListener('change', () => {
      const [slotStr, byteStr] = String(input.dataset.p2pCmdByte ?? '').split(':');
      const slot = Number(slotStr);
      const byteIdx = Number(byteStr);
      const parsed = parseUint32Input(input.value);
      if (!Number.isFinite(slot) || !Number.isFinite(byteIdx) || parsed === undefined || parsed > 255) {
        store.notify('warn', '字节值必须是 0 ~ 255（或 0x00 ~ 0xFF）');
        return;
      }
      const chOverride = input.dataset.p2pChOverride !== undefined ? Number(input.dataset.p2pChOverride) : undefined;
      store.editP2pCmdByte(
        slot,
        byteIdx,
        parsed,
        `修改 CMD${slot} Byte${byteIdx} = ${parsed} (0x${parsed.toString(16).toUpperCase().padStart(2, '0')})`,
        chOverride,
      );
    });
  });

  // CEDS / EPI CTRE SOE_Start[9:0] & SOE_End[7:0] bitfields
  panel.querySelectorAll<HTMLInputElement>('[data-p2p-ceds]').forEach((input) => {
    input.addEventListener('change', () => {
      const field = input.dataset.p2pCeds;
      const parsed = parseUint32Input(input.value);
      const maxVal = field === 'soeStart' ? 1023 : 255;
      if (parsed === undefined || parsed > maxVal) {
        store.notify('warn', `${field === 'soeStart' ? 'SOE_Start' : 'SOE_End'} 范围应为 0 ~ ${maxVal}`);
        return;
      }
      if (field === 'soeStart') {
        store.editCedsSoe({ soeStart: parsed }, `修改 CEDS SOE_Start = ${parsed}`);
      } else {
        store.editCedsSoe({ soeEnd: parsed }, `修改 CEDS SOE_End = ${parsed}`);
      }
    });
  });
}

function mt9603DriverTpPanel(store: AppStore): string {
  const tp = store.state.project.tpGenerator ?? defaultTpGeneratorConfig();
  const timing = store.state.project.timing;
  const p2p = store.state.project.p2pConfig;
  const protocol: P2pProtocol = p2p?.protocol ?? 'manual';
  const detected: P2pProtocol = p2p?.detectedProtocol ?? 'manual';
  const arch: P2pScanArchitecture = p2p?.architecture ?? '1g1d';
  const lanes = p2p?.laneCount ?? 12;
  const refCh = p2p?.refChannel ?? 0;
  const refHex = refCh.toString(16).toUpperCase();
  const syncAll = p2p?.syncAllChannels ?? true;
  const phaseOffset = p2p?.phaseOffsetPcnt ?? 0;

  const fit = p2p && timing && protocol !== 'manual' ? fitMt9603Tp(p2p, timing) : undefined;
  const oneLineUs = timing ? timing.lcntSeconds * 1e6 : 0;
  const linePcnt = timing?.pcntPerLine ?? 0;

  const headerMeta = fit
    ? `起点 L0.P${fit.startPcnt} · ${(fit.widthSeconds * 1e6).toFixed(3)}us · ${fit.pulsesPerLine === 2 ? 'DRD 2x/L' : fit.pulsesPerLine === 3 ? 'TRD 3x/L' : '1x/L'}`
    : `起点 L0.P${Math.max(0, 2 + phaseOffset)}`;

  const channels = p2p ? listP2pChannels(p2p.registers) : [];
  const channelList = channels.length > 0 ? channels : [0];
  const protocolOptions = (['cspi', 'isp', 'cmpi', 'ceds', 'epi', 'chpi', 'manual'] as P2pProtocol[])
    .map((p) => {
      const autoMark = p2p && p === detected && p !== 'manual' ? ' [自动识别]' : '';
      return selectOption(p, `${P2P_PROTOCOL_LABELS[p]}${autoMark}`, protocol);
    })
    .join('');

  const cmdEditorHtml = protocol === 'manual'
    ? manualTpFieldsHtml(tp, oneLineUs, linePcnt)
    : p2pProtocolCmdEditorHtml(p2p, protocol, refCh, refHex, timing);

  const formulaBar = fit
    ? `<div class="p2pFormulaBar">
        <div class="p2pFormulaMain">${htmlText(fit.formulaText)}</div>
        <div class="p2pFormulaSub">相位基准：${htmlText(fit.phaseSourceText)}${phaseOffset !== 0 ? ` ${phaseOffset > 0 ? '+' : ''}${phaseOffset}p` : ''} → L0.P${fit.startPcnt}${fit.pulsesPerLine > 1 ? `（同行脉冲：${fit.pulseOffsetsPcnt.map((p) => `P${p}`).join(' / ')}）` : ''}</div>
      </div>`
    : `<div class="p2pFormulaBar"><div class="p2pFormulaSub">手动模式：直接指定 Driver_TP 正脉冲宽度与周期（切换上方协议即可读取 GENERAL CMD 自动拟合）。</div></div>`;

  return `
    <section class="panelSection">
      <div class="sectionHead">
        <h3>MT9603 Driver_TP (P2P CMD)</h3>
        <span class="sectionMeta">${htmlText(headerMeta)}</span>
      </div>
      ${formulaBar}
      <div class="formGrid">
        <label>P2P 协议
          <select id="p2pProtocolSelect">${protocolOptions}</select>
        </label>
        ${protocol !== 'manual' ? `
          <label>扫描架构 (周期)
            <select id="p2pArchSelect">
              ${selectOption('1g1d', `1G1D (1L = ${oneLineUs.toFixed(2)}us)`, arch)}
              ${selectOption('drd', `DRD 2G1D (0.5L = ${(oneLineUs / 2).toFixed(2)}us)`, arch)}
              ${selectOption('trd', `TRD 3G1D (1/3L = ${(oneLineUs / 3).toFixed(2)}us)`, arch)}
            </select>
          </label>
          <label>参考 Driver 通道
            <select id="p2pRefChSelect">
              ${channelList.map((ch) => {
                const h = ch.toString(16).toUpperCase();
                return selectOption(String(ch), `CH${h}${channels.length > 1 ? ` (共 ${channels.length} 路)` : ''}`, String(refCh));
              }).join('')}
            </select>
          </label>
          <label>物理 Lane 数
            <select id="p2pLaneSelect">
              ${[6, 8, 12, 16, 24].map((n) => selectOption(String(n), `${n} Lanes`, String(lanes))).join('')}
            </select>
          </label>
        ` : ''}
        <label>相位校准偏移 (PCNT)
          <input id="p2pPhaseOffsetInput" type="number" step="1" value="${phaseOffset}" title="对齐示波器实测 T9/Td 的水平微调偏移（正值右移，负值左移）" />
        </label>
      </div>
      ${protocol !== 'manual' ? `
        <label class="check p2pSyncRow">
          <input id="p2pSyncAllChk" type="checkbox" ${syncAll ? 'checked' : ''} />
          <span>修改 CMD 时同步写入全部有效通道（CMPI 改 TP 字节时自动保留各通道低 8 位）</span>
        </label>
      ` : ''}
      ${cmdEditorHtml}
    </section>`;
}

function manualTpFieldsHtml(tp: TpGeneratorConfig, oneLineUs: number, linePcnt: number): string {
  const periodMode = tp.driverTpPeriodMode ?? 'line';
  const periodInput = periodMode === 'line'
    ? `<label>周期 <input value="1L = ${oneLineUs.toFixed(3)}us / ${linePcnt}p" disabled /></label>`
    : periodMode === 'pcnt'
      ? `<label>周期 PCNT <input data-tp-generator="driverTpPeriod" value="${htmlAttr(normalizeTpPcntInput(tp.driverTpPeriod, linePcnt))}" /></label>`
      : `<label>周期时间 <input data-tp-generator="driverTpPeriod" value="${htmlAttr(normalizeTpDurationInput(tp.driverTpPeriod, true))}" placeholder="7.4us" /></label>`;
  return `
    <div class="p2pCmdCard">
      <div class="formGrid">
        <label>正脉冲宽度 <input data-tp-generator="driverTpWidth" value="${htmlAttr(normalizeTpDurationInput(tp.driverTpWidth, false))}" /></label>
        <label>周期模式
          <select data-tp-generator-mode="driverTpPeriodMode">
            ${selectOption('line', '跟随 1 line', periodMode)}
            ${selectOption('time', '固定时间', periodMode)}
            ${selectOption('pcnt', '固定 PCNT', periodMode)}
          </select>
        </label>
        ${periodInput}
      </div>
    </div>`;
}

function p2pProtocolCmdEditorHtml(
  p2p: Mt9603P2pConfig | undefined,
  protocol: P2pProtocol,
  refCh: number,
  refHex: string,
  timing: AppStore['state']['project']['timing'],
): string {
  const cellBadge = (cell?: { sheet: string; address: string }) =>
    cell ? `<span class="p2pCellBadge">${htmlText(cell.sheet)}!${htmlText(cell.address)}</span>` : '<span class="p2pCellBadge virtual">虚拟</span>';
  const hexVal = (v: number) => `0x${(v >>> 0).toString(16).toUpperCase()}`;

  if (protocol === 'cspi' || protocol === 'isp') {
    const set4 = p2p ? findP2pRegister(p2p, 'set_4') : undefined;
    const set5 = p2p ? findP2pRegister(p2p, 'set_5') : undefined;
    const set6 = p2p ? findP2pRegister(p2p, 'set_6') : undefined;
    const setCnt = p2p ? findP2pRegister(p2p, 'set_cnt') : undefined;
    const cmd0 = p2p ? findCmdRegister(p2p, 0, refCh) : undefined;
    const v0 = cmd0?.value ?? 0;
    const regs = [v0 & 0xff, (v0 >>> 8) & 0xff, (v0 >>> 16) & 0xff, (v0 >>> 24) & 0xff];
    return `
      <div class="p2pCmdCard">
        <div class="p2pCardTitle">${protocol.toUpperCase()} 寄存器（修改实时重绘并记入 Excel 修改表）</div>
        <div class="formGrid">
          <label><span>set_5 / SD_REG5 (TP 脉宽) ${cellBadge(set5?.cell)}</span>
            <input type="number" min="0" max="255" data-p2p-reg="set_5" data-p2p-group="${htmlAttr(set5?.group ?? 'ISP_Drveir common_Setting')}" value="${set5?.value ?? 0}" />
          </label>
          <label><span>set_4 / SD_REG4 ${cellBadge(set4?.cell)}</span>
            <input type="number" min="0" max="255" data-p2p-reg="set_4" data-p2p-group="${htmlAttr(set4?.group ?? 'ISP_Drveir common_Setting')}" value="${set4?.value ?? 0}" />
          </label>
          <label><span>set_6 / SD_REG6 ${cellBadge(set6?.cell)}</span>
            <input type="number" min="0" max="255" data-p2p-reg="set_6" data-p2p-group="${htmlAttr(set6?.group ?? 'ISP_Drveir common_Setting')}" value="${set6?.value ?? 0}" />
          </label>
          <label><span>set_cnt ${cellBadge(setCnt?.cell)}</span>
            <input type="number" min="0" max="60" data-p2p-reg="set_cnt" data-p2p-group="${htmlAttr(setCnt?.group ?? 'ISP_Drveir common_Setting')}" value="${setCnt?.value ?? 0}" />
          </label>
          <label><span>CH${refHex}_CMD0 (Reg0~3 Hex) ${cellBadge(cmd0?.cell)}</span>
            <input data-p2p-cmd-word="0" value="${htmlAttr(hexVal(v0))}" />
          </label>
        </div>
        <div class="p2pByteCaption">CH${refHex}_CMD0 拆解：Reg0=${regs[0]} · Reg1=${regs[1]} · Reg2=${regs[2]} · Reg3=${regs[3]}</div>
      </div>`;
  }

  if (protocol === 'cmpi') {
    const cmd0 = p2p ? findCmdRegister(p2p, 0, refCh) : undefined;
    const cmd1 = p2p ? findCmdRegister(p2p, 1, refCh) : undefined;
    const v0 = cmd0?.value ?? 0;
    const v1 = cmd1?.value ?? 0;
    const lowByte = v0 & 0xff;
    const tpByte = (v0 >>> 8) & 0xff;
    const overhead = p2p?.cmpiOverheadPkts ?? 3;
    return `
      <div class="p2pCmdCard">
        <div class="p2pCardTitle">CMPI 寄存器（APN 6.4：CMD0=CM1，CMD1=CM2）</div>
        <div class="formGrid">
          <label><span>TP1 脉宽字节 CMD0[15:8] (Dec) ${cellBadge(cmd0?.cell)}</span>
            <input type="number" min="0" max="255" data-p2p-cmd-byte="0:1" value="${tpByte}" />
          </label>
          <label><span>Packet 同步补偿 (+pkt)</span>
            <input type="number" min="0" max="32" data-p2p-opt="cmpiOverheadPkts" value="${overhead}" />
          </label>
          <label><span>CH${refHex}_CMD0 (CM1 Hex) ${cellBadge(cmd0?.cell)}</span>
            <input data-p2p-cmd-word="0" value="${htmlAttr(hexVal(v0))}" />
          </label>
          <label><span>CH${refHex}_CMD1 (CM2 Hex) ${cellBadge(cmd1?.cell)}</span>
            <input data-p2p-cmd-word="1" value="${htmlAttr(hexVal(v1))}" />
          </label>
        </div>
        <div class="p2pByteCaption">CH${refHex}_CMD0 拆解：通道模式[7:0]=0x${lowByte.toString(16).toUpperCase().padStart(2, '0')}(${lowByte}) · TP1[15:8]=0x${tpByte.toString(16).toUpperCase().padStart(2, '0')}(${tpByte})</div>
      </div>`;
  }

  if (protocol === 'ceds' || protocol === 'epi') {
    const cmd1 = p2p ? findCmdRegister(p2p, 1, refCh) : undefined;
    const cmd2 = p2p ? findCmdRegister(p2p, 2, refCh) : undefined;
    const v1 = cmd1?.value ?? 0;
    const v2 = cmd2?.value ?? 0;
    const soeStart = v2 & 0x3ff;
    const soeEnd = (v2 >>> 10) & 0xff;
    const stepPcnt = p2p?.cedsStepPcnt ?? 6;
    return `
      <div class="p2pCmdCard">
        <div class="p2pCardTitle">${protocol.toUpperCase()} 寄存器（APN 6.1：CMD1=CTRS，CMD2=CTRE[bit2→bit0]）</div>
        <div class="formGrid">
          <label><span>SOE_Start [9:0] (0~1023) ${cellBadge(cmd2?.cell)}</span>
            <input type="number" min="0" max="1023" data-p2p-ceds="soeStart" value="${soeStart}" />
          </label>
          <label><span>SOE_End 脉宽 [17:10] (0~255) ${cellBadge(cmd2?.cell)}</span>
            <input type="number" min="0" max="255" data-p2p-ceds="soeEnd" value="${soeEnd}" />
          </label>
          <label><span>步进单位 (PCNT / step)</span>
            <input type="number" min="1" max="64" data-p2p-opt="cedsStepPcnt" value="${stepPcnt}" />
          </label>
          <label><span>CH${refHex}_CMD2 (CTRE Hex) ${cellBadge(cmd2?.cell)}</span>
            <input data-p2p-cmd-word="2" value="${htmlAttr(hexVal(v2))}" />
          </label>
          <label><span>CH${refHex}_CMD1 (CTRS Hex) ${cellBadge(cmd1?.cell)}</span>
            <input data-p2p-cmd-word="1" value="${htmlAttr(hexVal(v1))}" />
          </label>
        </div>
        <div class="p2pByteCaption">CTRE 位域：SOE_Start=0x${soeStart.toString(16).toUpperCase()}(${soeStart}) · SOE_End=0x${soeEnd.toString(16).toUpperCase()}(${soeEnd}) · 1 step = ${(stepPcnt * (timing?.pcntSeconds ?? 3.367e-9) * 1e9).toFixed(2)}ns</div>
      </div>`;
  }

  // CHPI / USI-T (APN 6.2 Table 6-1)
  const slot: ChpiTpByteSlot = p2p?.chpiTpByteSlot ?? 'ctrl_l_b1';
  const meta = CHPI_SLOT_META[slot];
  const slotCh = meta.channelOverride ?? refCh;
  const cmd0 = p2p ? findCmdRegister(p2p, 0, 0) : undefined;
  const cmd3 = p2p ? findCmdRegister(p2p, 3, refCh) : undefined;
  const cmd5 = p2p ? findCmdRegister(p2p, 5, refCh) : undefined;
  const cmd6 = p2p ? findCmdRegister(p2p, 6, 0) : undefined;
  const cmd7 = p2p ? findCmdRegister(p2p, 7, refCh) : undefined;
  const activeReg = p2p ? findCmdRegister(p2p, meta.cmdSlot, slotCh) : undefined;
  const activeByteVal = ((activeReg?.value ?? 0) >>> (meta.byteIndex * 8)) & 0xff;
  const stepNs = p2p?.chpiStepNs ?? 20.202;

  return `
    <div class="p2pCmdCard">
      <div class="p2pCardTitle">CHPI 寄存器（APN 6.2 表 6-1：CTRL_L / CTRL_F）</div>
      <div class="formGrid">
        <label><span>TP 映射字节槽位</span>
          <select data-p2p-opt="chpiTpByteSlot">
            ${(Object.keys(CHPI_SLOT_META) as ChpiTpByteSlot[]).map((k) => selectOption(k, CHPI_SLOT_META[k].label, slot)).join('')}
          </select>
        </label>
        <label><span>TP 字节值 (Dec 0~255) ${cellBadge(activeReg?.cell)}</span>
          <input type="number" min="0" max="255" data-p2p-cmd-byte="${meta.cmdSlot}:${meta.byteIndex}" ${meta.channelOverride !== undefined ? `data-p2p-ch-override="${meta.channelOverride}"` : ''} value="${activeByteVal}" />
        </label>
        <label><span>步进时间 (ns / step)</span>
          <input type="number" min="0.1" step="0.1" data-p2p-opt="chpiStepNs" value="${stepNs}" />
        </label>
        <label><span>CH0_CMD0 (CTRL_L B0~2) ${cellBadge(cmd0?.cell)}</span>
          <input data-p2p-cmd-word="0" data-p2p-ch-override="0" value="${htmlAttr(hexVal(cmd0?.value ?? 0))}" />
        </label>
        <label><span>CH${refHex}_CMD3 (CTRL_L B3) ${cellBadge(cmd3?.cell)}</span>
          <input data-p2p-cmd-word="3" value="${htmlAttr(hexVal(cmd3?.value ?? 0))}" />
        </label>
        <label><span>CH${refHex}_CMD5 (CTRL_F B2~5) ${cellBadge(cmd5?.cell)}</span>
          <input data-p2p-cmd-word="5" value="${htmlAttr(hexVal(cmd5?.value ?? 0))}" />
        </label>
        <label><span>CH0_CMD6 (CTRL_F B7,9~11) ${cellBadge(cmd6?.cell)}</span>
          <input data-p2p-cmd-word="6" data-p2p-ch-override="0" value="${htmlAttr(hexVal(cmd6?.value ?? 0))}" />
        </label>
        <label><span>CH${refHex}_CMD7 (CTRL_F B8) ${cellBadge(cmd7?.cell)}</span>
          <input data-p2p-cmd-word="7" value="${htmlAttr(hexVal(cmd7?.value ?? 0))}" />
        </label>
      </div>
      <div class="p2pByteCaption">按屏厂 CHPI 规格书选择 CTRL_L / CTRL_F 对应 TP/CS 字节槽位与步进，修改任意 Hex/Dec 立即生效。</div>
    </div>`;
}

function iml7272bPanel(store: AppStore, ls: Iml7272bConfig): string {
  return `
    <section class="panelSection">
      <h3>iML7272B 寄存器</h3>
      <div class="formGrid">
        <label>Reg01h <input data-iml-reg="reg01" value="${hexByte(ls.reg01)}" /></label>
        <label>Reg02h <input data-iml-reg="reg02" value="${hexByte(ls.reg02)}" /></label>
        <label>Reg03h <input data-iml-reg="reg03" value="${hexByte(ls.reg03)}" /></label>
        <label>Reg04h <input data-iml-reg="reg04" value="${hexByte(ls.reg04)}" /></label>
        <label>LC Power ON <select data-iml-field="lcPower">${imlOptions([[0, 'LC1/2 VGH'], [1, 'LC1/2 LVGL'], [2, 'LC1 VGH / LC2 LVGL'], [3, 'LC1 LVGL / LC2 VGH']], ls.reg01 & 0x03)}</select></label>
        <label>Power-off POR <select data-iml-field="powerOffPor">${imlOptions([[0, '0 / disable'], [1, '1 / enable']], (ls.reg01 >> 2) & 1)}</select></label>
        <label>2-Line Mode <select data-iml-field="twoLineMode">${imlOptions([[0, 'mode1'], [1, 'mode2']], (ls.reg01 >> 3) & 1)}</select></label>
        <label>HSR Mode <select data-iml-field="hsrMode">${imlOptions([[0, 'Normal'], [1, 'HSR1'], [2, 'HSR2'], [3, 'HSR2']], (ls.reg01 >> 4) & 0x03)}</select></label>
        <label>CLK Phase <select data-iml-field="clkPhase">${imlOptions([[0, '4 phase'], [1, '6 phase'], [2, '8 phase'], [3, '10 phase']], ls.reg04 & 0x03)}</select></label>
        <label>CLK Mode <select data-iml-field="clkMode">${imlOptions([[0, '1-Line'], [1, '2-Line']], (ls.reg04 >> 7) & 1)}</select></label>
        <label>CLK Slew <select data-iml-field="clkSlew">${imlOptions([[0, '1000V/us'], [1, '700V/us'], [2, '400V/us'], [3, '100V/us']], (ls.reg03 >> 6) & 0x03)}</select></label>
        <label>OCP Blank <select data-iml-field="ocpBlank">${imlOptions([[0, '2us'], [1, '4us'], [2, '6us'], [3, '8us'], [4, '10us'], [5, '12us'], [6, '14us'], [7, '16us']], ls.reg03 & 0x07)}</select></label>
      </div>
    </section>
    <section class="panelSection">
      <div class="sectionHead">
        <h3>iML7272B 输入映射</h3>
        <div class="sectionActions">
          <button id="autoDetectImlInputsBtn" type="button">自动识别空位</button>
          <button id="resetImlInputLocksBtn" type="button">重置自动</button>
        </div>
      </div>
      <div class="mappingGrid">
        ${levelInputSelect(store, 'iml', 'stvIn1', 'STV_IN1', ls.inputs.stvIn1)}
        ${levelInputSelect(store, 'iml', 'stvIn2', 'STV_IN2', ls.inputs.stvIn2)}
        ${levelInputSelect(store, 'iml', 'clkIn1', 'CLK_IN1', ls.inputs.clkIn1)}
        ${levelInputSelect(store, 'iml', 'clkIn2', 'CLK_IN2', ls.inputs.clkIn2)}
        ${levelInputSelect(store, 'iml', 'lcIn', 'LC_IN', ls.inputs.lcIn)}
        ${levelInputSelect(store, 'iml', 'terminate', 'Terminate', ls.inputs.terminate)}
      </div>
    </section>`;
}

function ek86752bPanel(store: AppStore, ls: Ek86752bConfig): string {
  const mode = ek52IsFourInput(ls) ? '4CPV' : '2CPV';
  const hsr = ek52Hsr(ls);
  return `
    <section class="panelSection">
      <div class="sectionHead"><h3>EK86752B I2C Hex</h3><span class="sectionMeta">${mode} · ${ek52PhaseCount(ls)}ph</span></div>
      <div class="ekParamGrid">
        ${ek52RegInput('reg00', 'Reg00h OCP Time', ls.reg00)}
        ${ek52RegInput('reg01', 'Reg01h OCP Level', ls.reg01)}
        ${ek52RegInput('reg02', 'Reg02h STV OCP', ls.reg02)}
        ${ek52RegInput('reg03', 'Reg03h F2X', ls.reg03)}
        ${ek52RegInput('reg04', 'Reg04h CK Mode', ls.reg04)}
        ${ek52RegInput('reg05', 'Reg05h DISCH', ls.reg05)}
        ${ek52RegInput('reg06', 'Reg06h CPVX/Fall', ls.reg06)}
        ${ek52RegInput('reg07', 'Reg07h Term/STV12', ls.reg07)}
        ${ek52RegInput('reg08', 'Reg08h LS/HSR', ls.reg08)}
        ${ek52RegInput('reg09', 'Reg09h Out DIS', ls.reg09)}
        ${ek52RegInput('reg0a', 'Reg0Ah LC/CLK DIS', ls.reg0a)}
        ${ek52RegInput('reg0b', 'Reg0Bh CH_MODE', ls.reg0b)}
      </div>
    </section>
    <section class="panelSection">
      <div class="sectionHead"><h3>EK86752B 调试参数</h3><span class="sectionMeta">HSR=${hsr.toString(2).padStart(3, '0')}</span></div>
      <div class="formGrid">
        ${ek52Select('cpv12F2x', 'CPV12_F2X', ls.reg03 & 1, [[0, '0 / 单沿'], [1, '1 / 双沿 F2X']])}
        ${ek52Select('chMode', 'CH_MODE', (ls.reg0b >> 3) & 0x07, [[0, '4ph'], [1, '6ph'], [2, '8ph'], [3, '10ph'], [4, '12ph'], [5, '12ph'], [6, '12ph'], [7, '12ph']])}
        ${ek52Select('cpvxSel', 'CPVX_SEL', ls.reg06 & 1, [[0, '0 / 2-in'], [1, '1 / 4-in']])}
        ${ek52Select('hsr', 'HSR', hsr, [[0, '000 2CPV 1in2out'], [1, '001 2CPV 2in2out'], [2, '010 4CPV'], [3, '011 4CPV'], [4, '100 4CPV'], [5, '101 4CPV'], [6, '110 4CPV'], [7, '111 4CPV']])}
        ${ek52Select('double', 'DOUBLE', (ls.reg04 >> 2) & 1, [[0, '0 seq'], [1, '1 pair']])}
        ${ek52Select('en120hz', 'EN_120HZ', (ls.reg04 >> 7) & 1, [[0, '0 normal'], [1, '1 120Hz']])}
        ${ek52Select('reverse', 'REVERSE', (ls.reg04 >> 3) & 1, [[0, '0 fwd'], [1, '1 rev']])}
        ${ek52Select('dummyClk', 'DUMMY_CLK', (ls.reg04 >> 5) & 1, [[0, '0 off'], [1, '1 on']])}
        ${ek52Select('clkFallEdge', 'CLK_FALL_EDGE', (ls.reg06 >> 7) & 1, [[0, '0 falling'], [1, '1 rising']])}
        ${ek52Select('stv12ClkCtrl', 'STV12_CLK_CTRL', (ls.reg07 >> 6) & 1, [[0, '0 global'], [1, '1 odd/even']])}
        ${ek52Select('termMode', 'TERM_MODE', (ls.reg07 >> 7) & 1, [[0, '0 clear'], [1, '1 hold']])}
        ${ek52Select('lsEnable', 'LS_EN', (ls.reg08 >> 7) & 1, [[0, '0 disable'], [1, '1 enable']])}
        ${ek52Select('stv1Reset', 'STV1_RESET', (ls.reg0b >> 6) & 1, [[0, '0 off'], [1, '1 on']])}
        ${ek52Select('stv2Reset', 'STV2_RESET', (ls.reg06 >> 1) & 1, [[0, '0 off'], [1, '1 on']])}
        ${ek52Select('resetOutReset', 'RESETO_RESET', (ls.reg06 >> 2) & 1, [[0, '0 off'], [1, '1 on']])}
      </div>
      <p class="hint">${htmlText(ek52HumanSummary(ls))}</p>
    </section>
    <section class="panelSection">
      <div class="sectionHead">
        <h3>EK86752B 输入映射</h3>
        <div class="sectionActions">
          <button id="autoDetectEk52InputsBtn" type="button">自动识别空位</button>
          <button id="resetEk52InputLocksBtn" type="button">重置自动</button>
        </div>
      </div>
      <div class="mappingGrid">
        ${levelInputSelect(store, 'ek52', 'stv1', 'STV1', ls.inputs.stv1)}
        ${levelInputSelect(store, 'ek52', 'stv2', 'STV2', ls.inputs.stv2)}
        ${levelInputSelect(store, 'ek52', 'reset', 'RESET', ls.inputs.reset)}
        ${levelInputSelect(store, 'ek52', 'cpv1', 'CPV1', ls.inputs.cpv1)}
        ${levelInputSelect(store, 'ek52', 'cpv2', 'CPV2', ls.inputs.cpv2)}
        ${ek52IsFourInput(ls) ? levelInputSelect(store, 'ek52', 'cpv3', 'CPV3', ls.inputs.cpv3) : levelInputSelect(store, 'ek52', 'lcIn2', 'LCIN2', ls.inputs.lcIn2)}
        ${ek52IsFourInput(ls) ? levelInputSelect(store, 'ek52', 'cpv4', 'CPV4', ls.inputs.cpv4) : levelInputSelect(store, 'ek52', 'terminate', 'Terminate', ls.inputs.terminate)}
        ${levelInputSelect(store, 'ek52', 'lcIn1', 'LCIN1', ls.inputs.lcIn1)}
      </div>
    </section>`;
}

function levelInputSelect(store: AppStore, model: LevelInputModel, key: LevelInputKey, label: string, value?: string): string {
  const signals = store.levelShifterInputCandidates();
  const manual = store.isManualLevelInput(model, key);
  const suggestion = store.suggestLevelInput(model, key);
  const selectedValue = value ?? (!manual ? suggestion?.id : undefined);
  const savedButMissing = value && !signals.some((s) => s.id === value)
    ? [`<option value="${htmlAttr(value)}" selected>缺失：${htmlText(value)}</option>`]
    : [];
  const options = [
    `<option value="" ${!selectedValue ? 'selected' : ''}>未映射</option>`,
    ...savedButMissing,
    ...signals.map((s) => `<option value="${htmlAttr(s.id)}" ${selectedValue === s.id ? 'selected' : ''}>${htmlText(s.name)}</option>`),
  ];
  const displaySignal = store.signalById(value ?? suggestion?.id);
  const hint = value
    ? `${manual ? '手动' : '自动'}：${displaySignal?.name ?? value}`
    : manual ? '手动锁定：空' : suggestion ? `建议：${suggestion.name}` : '未识别';
  return `<div class="mappingField ${manual ? 'manual' : 'auto'}">
    <label>${htmlText(label)}<select data-ls-input="${model}:${key}">${options.join('')}</select></label>
    <div class="mappingHint">${htmlText(hint)}</div>
  </div>`;
}

function ekParamSelect(key: keyof Ek86707aConfig, label: string, value: string, options: Array<[string, string]>, meta: string): string {
  return `<label class="ekParamCard"><span>${htmlText(label)}</span><select data-ls="${htmlAttr(String(key))}">${options.map(([v, t]) => `<option value="${htmlAttr(v)}" ${String(value) === v ? 'selected' : ''}>${htmlText(t)}</option>`).join('')}</select><small>${htmlText(meta)}</small></label>`;
}

function ekParamMeta(key: keyof Ek86707aConfig, ls: Ek86707aConfig | DualEk86707aConfig, isDual: boolean): string {
  const twoIn = ls.ocpSel === '1';
  if (key === 'set1') return `${ek86707aSet1OutputCount(ls.set1) * (isDual ? 2 : 1)}路 CK`;
  if (key === 'set2') return twoIn ? '二输入模式忽略' : ls.set2 ? '有间隔' : '无间隔';
  if (key === 'set3') return ls.mode2 === '0' ? '1-line' : ls.set3 ? '2-line' : '4-line';
  if (key === 'dualSto') return ls.dualSto ? 'STO2=VGL1' : 'STO2跟STI2';
  if (key === 'ocpEnabled') return ls.ocpEnabled ? 'OCP关' : 'OCP开';
  if (key === 'ocpSel') return ls.ocpSel === '1' ? 'CKI1+2' : ls.ocpSel === '0' ? '180mA' : '110mA';
  if (key === 'mode1') return twoIn ? '二输入忽略' : ls.mode1;
  return ls.mode2 === '0' ? '1-line normal' : '随SET3';
}

function ek52RegInput(key: Ek52RegKey, label: string, value: number): string {
  return `<label class="ekParamCard"><span>${htmlText(label)}</span><input data-ek52-reg="${htmlAttr(key)}" value="${hexByte(value)}" /></label>`;
}

function ek52Select(field: string, label: string, selected: number, options: Array<[number, string]>): string {
  return `<label>${htmlText(label)}<select data-ek52-field="${htmlAttr(field)}">${options.map(([v, t]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${htmlText(t)}</option>`).join('')}</select></label>`;
}

function imlOptions(options: Array<[number, string]>, selected: number): string {
  return options.map(([v, t]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${htmlText(t)}</option>`).join('');
}

function selectOption(value: string, label: string, selected: string): string {
  return `<option value="${htmlAttr(value)}" ${value === selected ? 'selected' : ''}>${htmlText(label)}</option>`;
}

function boolOptions(lowLabel: string, highLabel: string): Array<[string, string]> {
  return [['false', lowLabel], ['true', highLabel]];
}
