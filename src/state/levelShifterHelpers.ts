import {
  defaultDualEk86707aConfig,
  defaultEk86752bConfig,
  defaultIml7272bConfig,
  defaultLevelShifterConfig,
  defaultNoLevelShifterConfig,
  defaultTpGeneratorConfig,
  ek86707aSet1OutputCount,
  type DualEk86707aConfig,
  type Ek86707aConfig,
  type Ek86707aInputs,
  type Ek86752bConfig,
  type Ek86752bInputs,
  type EkSet1Level,
  type Iml7272bConfig,
  type LevelShifterConfig,
  type SignalTrace,
  type SocProfile,
  type TpGeneratorConfig,
} from '../core/types';

export type EkInputKey = keyof Ek86707aInputs;
export type Ek52InputKey = keyof Ek86752bInputs;
export type ImlInputKey = keyof Iml7272bConfig['inputs'];
export type LevelInputKey = EkInputKey | ImlInputKey | Ek52InputKey;
export type LevelInputModel = 'ek' | 'iml' | 'ek52';
export type Ek52RegKey = keyof Pick<
  Ek86752bConfig,
  'reg00' | 'reg01' | 'reg02' | 'reg03' | 'reg04' | 'reg05' | 'reg06' | 'reg07' | 'reg08' | 'reg09' | 'reg0a' | 'reg0b'
>;

export const EK_INPUT_KEYS: EkInputKey[] = ['driverTp', 'initTp', 'stv', 'cpv1', 'cpv2', 'rst', 'pol'];
export const DUAL_EK_INPUT_KEYS: EkInputKey[] = ['driverTp', 'initTp', 'stv', 'cpv1', 'cpv2', 'ter', 'rst', 'pol'];
export const IML_INPUT_KEYS: ImlInputKey[] = ['stvIn1', 'stvIn2', 'clkIn1', 'clkIn2', 'lcIn', 'terminate'];
export const COMBIN_TYPE_LABELS = ['0: ORG', '1: AND', '2: OR', '3: XOR', '4: NOT', '5: Hi', '6: Low', '7: NA'];

type InputRule = { ids?: string[]; patterns?: RegExp[] };

export const EK_INPUT_RULES: Record<EkInputKey, InputRule> = {
  driverTp: { ids: ['driver_tp:merge', 'driver_tp:raw'], patterns: [/\bdriver\s*tp\b/i, /\btp\s*for\s*driver\b/i] },
  initTp: { ids: ['init_tp:merge', 'init_tp:raw'], patterns: [/\binit\s*tp\b/i, /\bint\s*tp\b/i, /\btp\s*for\s*tcon\b/i] },
  stv: { ids: ['stv:merge', 'stv:raw'], patterns: [/\bstv\b/i, /\bvst\b/i] },
  cpv1: { ids: ['cpv1:merge', 'cpv1:raw'], patterns: [/\bcpv\s*1\b/i, /\bcvp\s*1\b/i, /\bckv\s*1\b/i, /\bclk\s*1\b/i] },
  cpv2: { ids: ['cpv2:merge', 'cpv2:raw'], patterns: [/\bcpv\s*2\b/i, /\bcvp\s*2\b/i, /\bckv\s*2\b/i, /\bclk\s*2\b/i, /\bterminate\b/i, /\bter\b/i] },
  ter: { ids: ['ter:manual'], patterns: [/\bterminate\b/i, /\bterm\b/i, /\bter\b/i] },
  rst: { ids: ['rst:manual'], patterns: [/\brst\b/i, /\breset\b/i] },
  pol: { ids: ['pol:merge', 'pol:raw'], patterns: [/\bpol\b/i] },
};

export const IML_INPUT_RULES: Record<ImlInputKey, InputRule> = {
  stvIn1: { ids: ['stv:merge', 'stv:raw'], patterns: [/\bstv\s*(out|merge)?\b/i, /\bstv1\b/i, /\bvst\b/i] },
  stvIn2: { patterns: [/\bstv\s*in\s*2\b/i, /\bstv[_\s-]*2\b/i, /\bstv2\b/i] },
  clkIn1: { ids: ['cpv1:merge', 'cpv1:raw'], patterns: [/\bclk\s*in\s*1\b/i, /\bclk\s*1\b/i, /\bcpv\s*1\b/i, /\bcvp\s*1\b/i, /\bckv\s*1\b/i] },
  clkIn2: { ids: ['cpv2:merge', 'cpv2:raw'], patterns: [/\bclk\s*in\s*2\b/i, /\bclk\s*2\b/i, /\bcpv\s*2\b/i, /\bcvp\s*2\b/i, /\bckv\s*2\b/i] },
  lcIn: { patterns: [/\blc\s*in\b/i, /\bvgpin\b/i, /\blc\b/i] },
  terminate: { patterns: [/\bterminate\b/i, /\bterm\b/i, /\bter\b/i] },
};

export const EK52_INPUT_RULES: Record<Ek52InputKey, InputRule> = {
  stv1: { ids: ['stv:merge', 'stv:raw'], patterns: [/\bstv\s*1\b/i, /\bstv\b/i, /\bvst\b/i] },
  stv2: { patterns: [/\bstv\s*2\b/i, /\bstv[_\s-]*in[_\s-]*2\b/i] },
  reset: { ids: ['rst:manual'], patterns: [/\brst\b/i, /\breset\b/i, /\bresetout\b/i] },
  cpv1: { ids: ['cpv1:merge', 'cpv1:raw'], patterns: [/\bcpv\s*1\b/i, /\bcvp\s*1\b/i, /\bckv\s*1\b/i, /\bcki\s*1\b/i, /\bclk\s*1\b/i] },
  cpv2: { ids: ['cpv2:merge', 'cpv2:raw'], patterns: [/\bcpv\s*2\b/i, /\bcvp\s*2\b/i, /\bckv\s*2\b/i, /\bcki\s*2\b/i, /\bclk\s*2\b/i] },
  cpv3: { patterns: [/\bcpv\s*3\b/i, /\bcvp\s*3\b/i, /\bckv\s*3\b/i, /\bcki\s*3\b/i] },
  cpv4: { patterns: [/\bcpv\s*4\b/i, /\bcvp\s*4\b/i, /\bckv\s*4\b/i, /\bcki\s*4\b/i] },
  terminate: { patterns: [/\bterminate\b/i, /\bterm\b/i, /\bter\b/i] },
  lcIn1: { patterns: [/\blc\s*in\s*1\b/i, /\blcin1\b/i, /\bvgpin\b/i, /\blc\b/i] },
  lcIn2: { patterns: [/\blc\s*in\s*2\b/i, /\blcin2\b/i] },
};

export function isEkModel(model: LevelShifterConfig['model']): model is 'single-ek86707a' | 'dual-ek86707a' {
  return model === 'single-ek86707a' || model === 'dual-ek86707a';
}

export function isEkConfig(config: LevelShifterConfig): config is Ek86707aConfig | DualEk86707aConfig {
  return isEkModel(config.model);
}

export function defaultLevelShifterForSoc(soc: SocProfile, current: LevelShifterConfig): LevelShifterConfig {
  if (soc === 'mt9603') return defaultNoLevelShifterConfig();
  if (current.model === 'none') return defaultLevelShifterConfig();
  return current;
}

export function createLevelShifterConfig(model: LevelShifterConfig['model']): LevelShifterConfig {
  if (model === 'single-iml7272b') return defaultIml7272bConfig();
  if (model === 'single-ek86752b') return defaultEk86752bConfig();
  if (model === 'dual-ek86707a') return defaultDualEk86707aConfig();
  if (model === 'none') return defaultNoLevelShifterConfig();
  return defaultLevelShifterConfig();
}

export function ek52IsFourInput(ls: Ek86752bConfig): boolean {
  return (ls.reg06 & 1) !== 0 || ek52Hsr(ls) >= 2;
}

export function ek52Hsr(ls: Ek86752bConfig): number {
  return (ls.reg08 >> 4) & 7;
}

export function ek52PhaseCount(ls: Ek86752bConfig): 4 | 6 | 8 | 10 | 12 {
  const code = (ls.reg0b >> 3) & 7;
  if (code === 0) return 4;
  if (code === 1) return 6;
  if (code === 2) return 8;
  if (code === 3) return 10;
  return 12;
}

export function ek52InputKeysForConfig(config: Ek86752bConfig): Ek52InputKey[] {
  return ek52IsFourInput(config)
    ? ['stv1', 'stv2', 'reset', 'cpv1', 'cpv2', 'cpv3', 'cpv4', 'lcIn1']
    : ek52Hsr(config) === 1
      ? ['stv1', 'stv2', 'reset', 'cpv1', 'cpv2', 'terminate', 'lcIn1', 'lcIn2']
      : ['stv1', 'stv2', 'reset', 'cpv1', 'cpv2', 'terminate', 'lcIn1'];
}

export function ek52HumanSummary(ls: Ek86752bConfig): string {
  const mode = ek52IsFourInput(ls) ? '4CPV：CPV1/2 控制奇数 CK，CPV3/4 控制偶数 CK' : '2CPV：CPV1 拉高 CK，CPV2 拉低 CK，Terminate 可清输出';
  const lc = ek52Hsr(ls) === 1 ? 'LC 为 2 输入 2 输出' : 'LC 为 1 输入 2 输出，LCOUT2 反相';
  const lowEdge = (ls.reg03 & 1)
    ? 'F2X=1：CPV2 rising/falling 都推进 CK falling'
    : ek52IsFourInput(ls)
      ? (((ls.reg06 >> 7) & 1) ? '4CPV：CPV2/CPV4 rising 触发 CK falling' : '4CPV：CPV2/CPV4 falling 触发 CK falling')
      : (((ls.reg06 >> 7) & 1) ? 'F2X=0 + CLK_FALL_EDGE=1：CPV2 rising only 推进 CK falling' : 'F2X=0 + CLK_FALL_EDGE=0：CPV2 falling only 推进 CK falling');
  return `${mode}；${ek52PhaseCount(ls)} phase；${lowEdge}；${lc}`;
}

export function suggestByRule(
  rule: InputRule,
  signalById: (id: string | undefined) => SignalTrace | undefined,
  candidates: SignalTrace[],
): SignalTrace | undefined {
  const byId = rule.ids?.map((id) => signalById(id)).find(Boolean);
  if (byId) return byId;
  return candidates.find((signal) => {
    const text = `${signal.id} ${signal.name}`.replace(/[_:./-]+/g, ' ');
    return rule.patterns?.some((pattern) => pattern.test(text));
  });
}

export function ekInputLabel(key: EkInputKey): string {
  return {
    driverTp: 'Driver_TP',
    initTp: 'Init_TP',
    stv: 'STV',
    cpv1: 'CPV1',
    cpv2: 'CPV2/CKI2/TER',
    ter: 'TER',
    rst: 'RST',
    pol: 'POL',
  }[key];
}

export function imlInputLabel(key: ImlInputKey): string {
  return {
    stvIn1: 'STV_IN1',
    stvIn2: 'STV_IN2',
    clkIn1: 'CLK_IN1',
    clkIn2: 'CLK_IN2',
    lcIn: 'LC_IN',
    terminate: 'Terminate',
  }[key];
}

export function ek52InputLabel(key: Ek52InputKey): string {
  return {
    stv1: 'STV1',
    stv2: 'STV2',
    reset: 'RESET',
    cpv1: 'CPV1',
    cpv2: 'CPV2',
    cpv3: 'CPV3',
    cpv4: 'CPV4',
    terminate: 'Terminate',
    lcIn1: 'LCIN1',
    lcIn2: 'LCIN2',
  }[key];
}

export function hexByte(value: number): string {
  return `0x${clampByte(value).toString(16).toUpperCase().padStart(2, '0')}`;
}

export function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 0)));
}

export function parseByte(value: string, fallback: number): number {
  const text = value.trim().toLowerCase();
  if (!text) return clampByte(fallback);
  const next = text.startsWith('0x') ? Number.parseInt(text, 16) : Number(text);
  return Number.isFinite(next) ? clampByte(next) : clampByte(fallback);
}

export function setBits(value: number, shift: number, mask: number, bits: number): number {
  return clampByte((value & ~(mask << shift)) | ((bits & mask) << shift));
}

export function normalizeTpDurationInput(value: string, allowBlank: boolean): string {
  const text = value.trim();
  if (!text) return allowBlank ? '' : defaultTpGeneratorConfig().driverTpWidth;
  const match = text.match(/^([+-]?\d+(?:\.\d+)?)\s*(ns|us|µs|μs|ms|s)?$/i);
  if (!match) return text;
  const unit = match[2]?.toLowerCase().replace('μ', 'µ') ?? 'us';
  return `${match[1]}${unit}`;
}

export function normalizeTpPcntInput(value: string, fallbackPcnt: number): string {
  const text = value.trim().toLowerCase().replace(/\s*pcnt$/, '');
  if (!text) return fallbackPcnt > 0 ? String(fallbackPcnt) : '';
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount <= 0) return value.trim();
  return String(Math.round(amount));
}

export function parseTpPeriodMode(value: unknown): TpGeneratorConfig['driverTpPeriodMode'] {
  return value === 'time' || value === 'pcnt' || value === 'line' ? value : 'line';
}

export function parseLevelShifterPayload(text: string): { levelShifter?: LevelShifterConfig; tpGenerator: TpGeneratorConfig } {
  const payload = JSON.parse(text) as { levelShifter?: unknown; tpGenerator?: unknown };
  return {
    levelShifter: parseLevelShifterConfig(payload.levelShifter ?? payload),
    tpGenerator: parseTpGeneratorConfig(payload.tpGenerator),
  };
}

export function serializeLevelShifterPayload(ls: LevelShifterConfig, tp?: TpGeneratorConfig): string {
  return JSON.stringify(
    {
      version: 1,
      levelShifter: levelShifterReportState(ls),
      tpGenerator: tp ?? defaultTpGeneratorConfig(),
    },
    null,
    2,
  );
}

function levelShifterReportState(ls: LevelShifterConfig): unknown {
  if (ls.model === 'single-iml7272b') {
    return { model: ls.model, reg01: hexByte(ls.reg01), reg02: hexByte(ls.reg02), reg03: hexByte(ls.reg03), reg04: hexByte(ls.reg04), inputs: ls.inputs };
  }
  if (ls.model === 'single-ek86752b') {
    return {
      model: ls.model,
      reg00: hexByte(ls.reg00), reg01: hexByte(ls.reg01), reg02: hexByte(ls.reg02), reg03: hexByte(ls.reg03),
      reg04: hexByte(ls.reg04), reg05: hexByte(ls.reg05), reg06: hexByte(ls.reg06), reg07: hexByte(ls.reg07),
      reg08: hexByte(ls.reg08), reg09: hexByte(ls.reg09), reg0a: hexByte(ls.reg0a), reg0b: hexByte(ls.reg0b),
      summary: ek52HumanSummary(ls),
      inputs: ls.inputs,
    };
  }
  if (isEkConfig(ls)) {
    return { ...ls, outputCount: ek86707aSet1OutputCount(ls.set1) * (ls.model === 'dual-ek86707a' ? 2 : 1) };
  }
  return ls;
}

function parseLevelShifterConfig(value: unknown): LevelShifterConfig | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  if (source.model === 'none') return defaultNoLevelShifterConfig();
  if (source.model === 'single-iml7272b') return parseIml7272bConfig(source);
  if (source.model === 'single-ek86707a' || source.model === 'dual-ek86707a') return parseEk86707aConfig(source);
  if (source.model === 'single-ek86752b') return parseEk86752bConfig(source);
  return undefined;
}

function rawInputsOf(source: Record<string, unknown>): Record<string, unknown> {
  return source.inputs && typeof source.inputs === 'object' ? (source.inputs as Record<string, unknown>) : {};
}

function parseIml7272bConfig(source: Record<string, unknown>): Iml7272bConfig {
  const defaults = defaultIml7272bConfig();
  const rawInputs = rawInputsOf(source);
  return {
    model: 'single-iml7272b',
    reg01: parseConfigByte(source.reg01, defaults.reg01),
    reg02: parseConfigByte(source.reg02, defaults.reg02),
    reg03: parseConfigByte(source.reg03, defaults.reg03),
    reg04: parseConfigByte(source.reg04, defaults.reg04),
    inputs: {
      stvIn1: stringOrUndefined(rawInputs.stvIn1),
      stvIn2: stringOrUndefined(rawInputs.stvIn2),
      clkIn1: stringOrUndefined(rawInputs.clkIn1),
      clkIn2: stringOrUndefined(rawInputs.clkIn2),
      lcIn: stringOrUndefined(rawInputs.lcIn),
      terminate: stringOrUndefined(rawInputs.terminate),
    },
  };
}

function parseEk86707aConfig(source: Record<string, unknown>): Ek86707aConfig | DualEk86707aConfig {
  const model = source.model === 'dual-ek86707a' ? 'dual-ek86707a' : 'single-ek86707a';
  const defaults = model === 'dual-ek86707a' ? defaultDualEk86707aConfig() : defaultLevelShifterConfig();
  const rawInputs = rawInputsOf(source);
  const set1 = parseEkSet1Level(source.set1, defaults.set1);
  return {
    model,
    set1,
    set2: Boolean(source.set2 ?? defaults.set2),
    set3: Boolean(source.set3 ?? defaults.set3),
    dualSto: Boolean(source.dualSto ?? defaults.dualSto),
    ocpEnabled: Boolean(source.ocpEnabled ?? defaults.ocpEnabled),
    ocpSel: source.ocpSel === '0' || source.ocpSel === '1' || source.ocpSel === 'float' ? source.ocpSel : defaults.ocpSel,
    mode1: source.mode1 === 'high' || source.mode1 === 'normal' || source.mode1 === 'extra-high' || source.mode1 === 'low' ? source.mode1 : defaults.mode1,
    mode2: source.mode2 === '1' ? '1' : defaults.mode2,
    outputCount: ek86707aSet1OutputCount(set1),
    inputs: {
      driverTp: stringOrUndefined(rawInputs.driverTp),
      initTp: stringOrUndefined(rawInputs.initTp),
      stv: stringOrUndefined(rawInputs.stv),
      cpv1: stringOrUndefined(rawInputs.cpv1),
      cpv2: stringOrUndefined(rawInputs.cpv2),
      ter: stringOrUndefined(rawInputs.ter),
      rst: stringOrUndefined(rawInputs.rst),
      pol: stringOrUndefined(rawInputs.pol),
    },
  };
}

function parseEk86752bConfig(source: Record<string, unknown>): Ek86752bConfig {
  const defaults = defaultEk86752bConfig();
  const rawInputs = rawInputsOf(source);
  return {
    model: 'single-ek86752b',
    reg00: parseConfigByte(source.reg00, defaults.reg00),
    reg01: parseConfigByte(source.reg01, defaults.reg01),
    reg02: parseConfigByte(source.reg02, defaults.reg02),
    reg03: parseConfigByte(source.reg03, defaults.reg03),
    reg04: parseConfigByte(source.reg04, defaults.reg04),
    reg05: parseConfigByte(source.reg05, defaults.reg05),
    reg06: parseConfigByte(source.reg06, defaults.reg06),
    reg07: parseConfigByte(source.reg07, defaults.reg07),
    reg08: parseConfigByte(source.reg08, defaults.reg08),
    reg09: parseConfigByte(source.reg09, defaults.reg09),
    reg0a: parseConfigByte(source.reg0a, defaults.reg0a),
    reg0b: parseConfigByte(source.reg0b, defaults.reg0b),
    inputs: {
      stv1: stringOrUndefined(rawInputs.stv1),
      stv2: stringOrUndefined(rawInputs.stv2),
      reset: stringOrUndefined(rawInputs.reset),
      cpv1: stringOrUndefined(rawInputs.cpv1),
      cpv2: stringOrUndefined(rawInputs.cpv2),
      cpv3: stringOrUndefined(rawInputs.cpv3),
      cpv4: stringOrUndefined(rawInputs.cpv4),
      terminate: stringOrUndefined(rawInputs.terminate),
      lcIn1: stringOrUndefined(rawInputs.lcIn1),
      lcIn2: stringOrUndefined(rawInputs.lcIn2),
    },
  };
}

function parseTpGeneratorConfig(value: unknown): TpGeneratorConfig {
  const defaults = defaultTpGeneratorConfig();
  if (!value || typeof value !== 'object') return defaults;
  const source = value as Record<string, unknown>;
  const storedPeriod = typeof source.driverTpPeriod === 'string' ? source.driverTpPeriod : defaults.driverTpPeriod;
  const periodMode = typeof source.driverTpPeriodMode === 'string'
    ? parseTpPeriodMode(source.driverTpPeriodMode)
    : storedPeriod.trim()
      ? 'time'
      : defaults.driverTpPeriodMode;
  return {
    driverTpWidth: typeof source.driverTpWidth === 'string' ? normalizeTpDurationInput(source.driverTpWidth, false) : defaults.driverTpWidth,
    driverTpPeriod: periodMode === 'pcnt' ? normalizeTpPcntInput(storedPeriod, 0) : normalizeTpDurationInput(storedPeriod, true),
    driverTpPeriodMode: periodMode,
  };
}

function parseEkSet1Level(value: unknown, fallback: EkSet1Level): EkSet1Level {
  if (value === 'high' || value === 'float' || value === 'gnd') return value;
  if (typeof value === 'boolean') return value ? 'high' : 'gnd';
  if (value === 1 || value === '1') return 'high';
  if (value === 0 || value === '0') return 'gnd';
  return fallback;
}

function parseConfigByte(value: unknown, fallback: number): number {
  if (typeof value === 'number') return clampByte(value);
  if (typeof value === 'string') return parseByte(value, fallback);
  return clampByte(fallback);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}
