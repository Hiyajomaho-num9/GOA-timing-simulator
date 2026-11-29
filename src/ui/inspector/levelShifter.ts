import {
  defaultTpGeneratorConfig,
  ek86707aSet1OutputCount,
  type DualEk86707aConfig,
  type Ek86707aConfig,
  type Ek86752bConfig,
  type EkSet1Level,
  type Iml7272bConfig,
  type LevelShifterConfig,
  type TpGeneratorConfig,
} from '../../core/types';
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

function mt9603DriverTpPanel(store: AppStore): string {
  const tp = store.state.project.tpGenerator ?? defaultTpGeneratorConfig();
  const timing = store.state.project.timing;
  const oneLineUs = timing ? timing.lcntSeconds * 1e6 : 0;
  const linePcnt = timing?.pcntPerLine ?? 0;
  const periodMode = tp.driverTpPeriodMode ?? 'line';
  const periodInput = periodMode === 'line'
    ? `<label>周期 <input value="1L = ${oneLineUs.toFixed(3)}us / ${linePcnt}p" disabled /></label>`
    : periodMode === 'pcnt'
      ? `<label>周期 PCNT <input data-tp-generator="driverTpPeriod" value="${htmlAttr(normalizeTpPcntInput(tp.driverTpPeriod, linePcnt))}" /></label>`
      : `<label>周期时间 <input data-tp-generator="driverTpPeriod" value="${htmlAttr(normalizeTpDurationInput(tp.driverTpPeriod, true))}" placeholder="7.4us" /></label>`;
  return `
    <section class="panelSection">
      <div class="sectionHead"><h3>MT9603 Driver_TP (data_cmd)</h3><span class="sectionMeta">起点 L0.P2</span></div>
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
    </section>`;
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
