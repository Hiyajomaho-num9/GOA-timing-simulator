import { cloneModel } from '../core/clone';
import { applyEntryChanges, type EntryChanges } from '../core/entryEdits';
import {
  computeFrameTpRstMetrics,
  resolveFrameRstSignal,
  type FrameTpRstMetrics,
} from '../core/frameMetrics';
import { applyGpoChange } from '../core/gpoEdits';
import { addMeasurement, parseTargetSeconds, resolveMeasurement } from '../core/measurements';
import {
  applyCedsSoeEdit,
  applyP2pCmdByteEdit,
  applyP2pCmdWordEdit,
  applyP2pRegisterEdit,
  restoreP2pRegisterCell,
} from '../core/mt9603P2p';
import { simulateProject } from '../core/simulator';
import { makeTimingBase } from '../core/time';
import {
  defaultLevelShifterConfig,
  defaultTpGeneratorConfig,
  type DraftProject,
  type Edge,
  type Ek86752bConfig,
  type GpoConfig,
  type Iml7272bConfig,
  type LevelShifterConfig,
  type Measurement,
  type MeasurementResult,
  type Mt9603P2pConfig,
  type P2pProtocol,
  type PatchItem,
  type SignalTrace,
  type TimingBase,
  type TpGeneratorConfig,
} from '../core/types';
import type { DrawableSegment, QueryMode, SignalSummary } from '../core/waveformEngine';
import { createWaveformWorkerClient, type WaveformWorkerClient } from '../core/waveformWorkerClient';
import { parseXlsxBuffer, type SocProfileSelection } from '../core/xlsxParser';
import { coalescePatches } from '../ui/xlsxPatch';
import {
  DUAL_EK_INPUT_KEYS,
  EK52_INPUT_RULES,
  EK_INPUT_KEYS,
  EK_INPUT_RULES,
  IML_INPUT_KEYS,
  IML_INPUT_RULES,
  defaultLevelShifterForSoc,
  ek52InputKeysForConfig,
  ek52InputLabel,
  ek52IsFourInput,
  ekInputLabel,
  imlInputLabel,
  isEkConfig,
  suggestByRule,
  type Ek52InputKey,
  type EkInputKey,
  type ImlInputKey,
  type LevelInputKey,
  type LevelInputModel,
} from './levelShifterHelpers';

export type ViewMode = 'debug' | 'head' | 'tail' | 'frame1' | 'frame120';
export type InteractionMode = 'inspect' | 'edit';
export type InspectorTab = 'gpio' | 'combin' | 'level' | 'patches';
export type RowHeightMode = 'auto' | 'compact' | 'normal' | 'tall';
export type StoreTopic = 'canvas' | 'toolbar' | 'inspector' | 'measurements' | 'patches' | 'modal' | 'toast';

export type WaveformView = {
  start: number;
  end: number;
};

export type DraggableEdgeTarget = {
  gpo: GpoConfig;
  entry: GpoConfig['entries'][number];
  periodStart: number;
};

export type ToastItem = {
  id: number;
  kind: 'info' | 'ok' | 'warn' | 'error';
  text: string;
};

type HistorySnapshot = {
  label: string;
  gpos: GpoConfig[];
  patches: PatchItem[];
  levelShifter: LevelShifterConfig;
  tpGenerator?: TpGeneratorConfig;
  p2pConfig?: Mt9603P2pConfig;
  timing?: TimingBase;
  measurements: Measurement[];
  nextMeasurementNumber?: number;
};

const MAX_UNDO_HISTORY = 60;

const TP_CK_DEBUG_IDS = [
  'driver_tp:raw',
  'driver_tp:source',
  'driver_tp:merge',
  'init_tp:raw',
  'init_tp:source',
  'init_tp:merge',
  'cpv1:raw',
  'cpv1:source',
  'cpv1:merge',
  'cpv2:raw',
  'cpv2:source',
  'cpv2:merge',
];

export type AppState = {
  project: DraftProject;
  sourceFileBuffer?: ArrayBuffer;
  sourceFileName?: string;
  activeTab: InspectorTab;
  socProfileChoice: SocProfileSelection;
  viewMode: ViewMode;
  interactionMode: InteractionMode;
  view?: WaveformView;
  rowHeightMode: RowHeightMode;
  scrollY: number;
  inspectorWidth: number;
  dockCollapsed: boolean;
  referenceSignalId?: string;
  referenceEdgeId?: string;
  referenceSource?: 'user' | 'preset';
  selectedStartEdge?: string;
  selectedEndEdge?: string;
  quickTargetInput: string;
  activeMeasurementId?: string;
  selectedEditEdge?: Edge;
  selectedGpo?: number;
  highlightedSignalId?: string;
  message: string;
  hoverEdge?: Edge;
  cursorPoint?: Edge;
  snapEnabled: boolean;
  snapRadius: number;
  extraSignalIds: string[];
  hiddenSignalIds: Set<string>;
  customSignalOrder: string[];
  frameRstSignalId?: string;
  manualEkInputKeys: Set<EkInputKey>;
  manualImlInputKeys: Set<ImlInputKey>;
  manualEk52InputKeys: Set<Ek52InputKey>;
  compareEnabled: boolean;
  memoryGpos?: GpoConfig[];
  lastExportedPatchCount: number;
  modal?: { title: string; body: string };
  toasts: ToastItem[];
  undoStack: HistorySnapshot[];
  redoStack: HistorySnapshot[];
  // Worker state for 120-frame mode
  waveformWorker?: WaveformWorkerClient;
  waveformWorkerInit?: Promise<void>;
  waveformWorkerFailed: boolean;
  waveformVersion: number;
  waveformCache?: { key: string; signals: SignalTrace[] };
  waveformPendingKey?: string;
  waveformNearest?: { key: string; edge?: Edge };
  waveformNearestPendingKey?: string;
};

type Listener = (topics: ReadonlySet<StoreTopic>) => void;

export type CreateStoreOptions = {
  enableWorker?: boolean;
  initialInspectorWidth?: number;
};

export class AppStore {
  readonly state: AppState;
  private listeners = new Set<Listener>();
  private nextToastId = 1;
  private readonly enableWorker: boolean;

  constructor(options: CreateStoreOptions = {}) {
    this.enableWorker = options.enableWorker ?? (typeof Worker !== 'undefined');
    this.state = {
      project: {
        gpos: [],
        levelShifter: defaultLevelShifterConfig(),
        tpGenerator: defaultTpGeneratorConfig(),
        measurements: [],
        patches: [],
        dirty: false,
      },
      socProfileChoice: 'auto',
      activeTab: 'gpio',
      viewMode: 'debug',
      interactionMode: 'inspect',
      rowHeightMode: 'auto',
      scrollY: 0,
      inspectorWidth: options.initialInspectorWidth ?? 460,
      dockCollapsed: false,
      quickTargetInput: '',
      message: '拖入或导入 .xlsx / .xls（原生支持加密 MTK XLS）开始调参',
      snapEnabled: true,
      snapRadius: 14,
      extraSignalIds: [],
      hiddenSignalIds: new Set<string>(),
      customSignalOrder: [],
      manualEkInputKeys: new Set<EkInputKey>(),
      manualImlInputKeys: new Set<ImlInputKey>(),
      manualEk52InputKeys: new Set<Ek52InputKey>(),
      compareEnabled: false,
      lastExportedPatchCount: 0,
      toasts: [],
      undoStack: [],
      redoStack: [],
      waveformWorkerFailed: false,
      waveformVersion: 0,
    };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(...topics: StoreTopic[]): void {
    const set = new Set<StoreTopic>(topics);
    for (const listener of this.listeners) listener(set);
  }

  notify(kind: ToastItem['kind'], text: string, durationMs = 3800): void {
    const id = this.nextToastId;
    this.nextToastId += 1;
    this.state.toasts = [...this.state.toasts.slice(-3), { id, kind, text }];
    this.state.message = text;
    this.emit('toast', 'toolbar');
    if (typeof setTimeout !== 'undefined' && durationMs > 0) {
      setTimeout(() => {
        if (!this.state.toasts.some((t) => t.id === id)) return;
        this.state.toasts = this.state.toasts.filter((t) => t.id !== id);
        this.emit('toast');
      }, durationMs);
    }
  }

  dismissToast(id: number): void {
    this.state.toasts = this.state.toasts.filter((t) => t.id !== id);
    this.emit('toast');
  }

  showModal(title: string, body: string): void {
    this.state.modal = { title, body };
    this.emit('modal');
  }

  closeModal(): void {
    if (!this.state.modal) return;
    this.state.modal = undefined;
    this.emit('modal');
  }

  // ---------- Undo / Redo ----------

  private captureSnapshot(label: string): HistorySnapshot {
    return {
      label,
      gpos: cloneModel(this.state.project.gpos),
      patches: cloneModel(this.state.project.patches),
      levelShifter: cloneModel(this.state.project.levelShifter),
      tpGenerator: this.state.project.tpGenerator ? cloneModel(this.state.project.tpGenerator) : undefined,
      p2pConfig: this.state.project.p2pConfig ? cloneModel(this.state.project.p2pConfig) : undefined,
      timing: this.state.project.timing ? { ...this.state.project.timing } : undefined,
      measurements: cloneModel(this.state.project.measurements),
      nextMeasurementNumber: this.state.project.nextMeasurementNumber,
    };
  }

  pushUndo(label: string): void {
    this.state.undoStack.push(this.captureSnapshot(label));
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) {
      this.state.undoStack.shift();
    }
    this.state.redoStack = [];
  }

  canUndo(): boolean {
    return this.state.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.state.redoStack.length > 0;
  }

  undo(): boolean {
    const snapshot = this.state.undoStack.pop();
    if (!snapshot) return false;
    this.state.redoStack.push(this.captureSnapshot(snapshot.label));
    this.restoreSnapshot(snapshot);
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    this.notify('info', `已撤销：${snapshot.label}`);
    return true;
  }

  redo(): boolean {
    const snapshot = this.state.redoStack.pop();
    if (!snapshot) return false;
    this.state.undoStack.push(this.captureSnapshot(snapshot.label));
    this.restoreSnapshot(snapshot);
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    this.notify('info', `已重做：${snapshot.label}`);
    return true;
  }

  private restoreSnapshot(snapshot: HistorySnapshot): void {
    this.state.project.gpos = cloneModel(snapshot.gpos);
    this.state.project.patches = cloneModel(snapshot.patches);
    this.state.project.levelShifter = cloneModel(snapshot.levelShifter);
    this.state.project.tpGenerator = snapshot.tpGenerator ? cloneModel(snapshot.tpGenerator) : undefined;
    this.state.project.p2pConfig = snapshot.p2pConfig ? cloneModel(snapshot.p2pConfig) : undefined;
    if (snapshot.timing) {
      this.state.project.timing = { ...snapshot.timing };
      if (this.state.project.parsed) this.state.project.parsed.timing = { ...snapshot.timing };
    }
    this.state.project.measurements = cloneModel(snapshot.measurements);
    this.state.project.nextMeasurementNumber = snapshot.nextMeasurementNumber;
    this.state.project.dirty = this.effectivePatches().length > 0;
    this.state.selectedEditEdge = undefined;
  }

  // ---------- Workbook Load & Recalc ----------

  loadWorkbook(buffer: ArrayBuffer, fileName: string, frameRate = 60, preserveLevelShifter = false): void {
    const parsed = parseXlsxBuffer(buffer, fileName, frameRate, this.state.socProfileChoice);
    const currentLs = preserveLevelShifter
      ? this.state.project.levelShifter
      : defaultLevelShifterForSoc(parsed.soc, this.state.project.levelShifter);
    const currentTp = preserveLevelShifter
      ? (this.state.project.tpGenerator ?? defaultTpGeneratorConfig())
      : defaultTpGeneratorConfig();
    this.state.project = {
      parsed,
      timing: parsed.timing,
      gpos: cloneModel(parsed.gpos),
      levelShifter: currentLs,
      tpGenerator: currentTp,
      p2pConfig: parsed.p2pConfig ? cloneModel(parsed.p2pConfig) : undefined,
      manualEdges: [],
      measurements: [],
      patches: [],
      dirty: false,
    };
    this.state.sourceFileBuffer = buffer.slice(0);
    this.state.sourceFileName = fileName;
    this.state.manualEkInputKeys.clear();
    this.state.manualImlInputKeys.clear();
    this.state.manualEk52InputKeys.clear();
    this.state.compareEnabled = false;
    this.state.memoryGpos = undefined;
    this.state.extraSignalIds = [];
    this.state.hiddenSignalIds.clear();
    this.state.customSignalOrder = [];
    this.state.frameRstSignalId = undefined;
    this.state.scrollY = 0;
    this.state.undoStack = [];
    this.state.redoStack = [];
    this.state.lastExportedPatchCount = 0;
    this.clearReference();
    this.state.activeMeasurementId = undefined;
    this.state.selectedStartEdge = undefined;
    this.state.selectedEndEdge = undefined;
    this.state.selectedEditEdge = undefined;
    this.state.highlightedSignalId = undefined;
    this.state.quickTargetInput = '';
    this.state.selectedGpo = parsed.gpos.find((g) => /cpv1/i.test(g.group))?.index ?? parsed.gpos[0]?.index;

    const encTag = parsed.wasEncrypted ? ' · 已自动解密 RC4/Graffito' : '';
    const ifaceTag = parsed.panelInterface ? ` · ${parsed.panelInterface}` : '';
    const p2pTag = parsed.p2pConfig && parsed.p2pConfig.protocol !== 'manual'
      ? ` · TP 自动拟合(${parsed.p2pConfig.protocol.toUpperCase()}/${parsed.p2pConfig.architecture.toUpperCase()})`
      : '';
    this.recalc({
      preserveView: false,
      clearTransientCursors: true,
      silent: true,
    });
    this.notify('ok', `已加载 ${fileName}（${parsed.soc.toUpperCase()}${ifaceTag}${p2pTag}${encTag}，${parsed.gpos.length} 路 GPO）`);
  }

  recalc(options: { preserveView?: boolean; clearTransientCursors?: boolean; silent?: boolean } = {}): void {
    if (!this.state.project.timing) {
      this.emit('toolbar', 'inspector', 'canvas');
      return;
    }
    if (options.clearTransientCursors) this.clearTransientCursors();
    this.state.project.simulation = simulateProject(this.state.project);
    const autoMapped = this.autoFillLevelInputsFromSimulation();
    if (autoMapped.length > 0) {
      this.state.project.simulation = simulateProject(this.state.project);
    }
    this.refreshMeasurementSnapshots();
    this.state.project.dirty = this.effectivePatches().length > 0;
    this.resetWaveformWorker();
    if (!options.preserveView) {
      this.setDefaultView(this.state.viewMode);
    }
    if (!options.silent && autoMapped.length > 0) {
      this.state.message = `自动识别输入：${autoMapped.join('，')}`;
    }
    this.emit('toolbar', 'inspector', 'measurements', 'patches', 'canvas');
  }

  /**
   * Re-resolve measurements ONLY — never re-simulates waveforms, never kills worker, never resets viewport!
   */
  recomputeMeasurementsOnly(): void {
    const timing = this.state.project.timing;
    const sim = this.state.project.simulation;
    if (!timing || !sim) return;
    const allEdges = [
      ...(this.state.project.manualEdges ?? []),
      ...sim.signals.flatMap((s) => s.edges),
      ...sim.gpoSignals.flatMap((s) => s.edges),
    ];
    sim.measurements = this.state.project.measurements.map((m) => resolveMeasurement(m, allEdges, timing));
    this.refreshMeasurementSnapshots();
    this.emit('measurements', 'canvas');
  }

  updateTiming(htotalValue: number, vtotalValue: number, frameRateValue: number): boolean {
    const current = this.state.project.timing;
    if (!current) return false;
    if (!Number.isFinite(htotalValue) || htotalValue < 1) return false;
    if (!Number.isFinite(vtotalValue) || vtotalValue < 1) return false;
    if (!Number.isFinite(frameRateValue) || frameRateValue <= 0) return false;
    this.pushUndo(`修改时基 H=${Math.round(htotalValue)} V=${Math.round(vtotalValue)} FPS=${frameRateValue}`);
    const nextTiming = makeTimingBase(Math.round(htotalValue) - 1, Math.round(vtotalValue), frameRateValue, {
      soc: current.soc,
      panelMinHtotal: current.panelMinHtotal,
      panelMinVtotal: current.panelMinVtotal,
      panelDclk: current.panelDclk,
    });
    this.state.project.timing = nextTiming;
    if (this.state.project.parsed) this.state.project.parsed.timing = nextTiming;
    this.recalc({ preserveView: true, clearTransientCursors: true, silent: true });
    this.notify('info', `时基已更新：H=${nextTiming.panelHtotal}, V=${nextTiming.vtotal}, FPS=${nextTiming.frameRate}`);
    return true;
  }

  // ---------- Register Edits with Undo ----------

  mutateEntry(gpoIndex: number, entryIndex: number, changes: EntryChanges, label?: string): boolean {
    const gpo = this.state.project.gpos.find((g) => g.index === gpoIndex);
    const entry = gpo?.entries.find((e) => e.index === entryIndex);
    if (!gpo || !entry) return false;
    const snap = this.captureSnapshot(label ?? `${gpo.group} entry${entry.index}`);
    const changed = applyEntryChanges(this.state.project, gpo, entry, changes);
    if (!changed) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    return true;
  }

  mutateGpoField(gpoIndex: number, key: string, value: number | boolean): boolean {
    const gpo = this.state.project.gpos.find((g) => g.index === gpoIndex);
    if (!gpo) return false;
    const snap = this.captureSnapshot(`${gpo.group} ${key}`);
    const changed = applyGpoChange(this.state.project, gpo, key, value);
    if (!changed) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    return true;
  }

  effectivePatches(): PatchItem[] {
    return coalescePatches(this.state.project.patches);
  }

  revertPatch(sheet: string, cell: string): boolean {
    const upper = cell.toUpperCase();
    const target = this.effectivePatches().find((p) => p.sheet === sheet && p.cell.toUpperCase() === upper);
    if (!target) return false;
    const snap = this.captureSnapshot(`回退 ${target.group} ${target.name} (${upper})`);
    let restored = false;

    for (const gpo of this.state.project.gpos) {
      // Check entry cells first
      for (const entry of gpo.entries) {
        for (const [k, ref] of Object.entries(entry.cells)) {
          if (!ref || ref.sheet !== sheet || ref.address.toUpperCase() !== upper) continue;
          const oldNum = Number(target.oldValue);
          if (k === 'enable') entry.enabled = Boolean(oldNum);
          else if (k === 'level') entry.level = oldNum ? 1 : 0;
          else if (k === 'fcnt') {
            entry.fcnt = oldNum;
            if (gpo.entryEncoding === 'packed-fcnt') {
              entry.enabled = Boolean(oldNum & 0x8000);
              entry.level = oldNum & 0x4000 ? 1 : 0;
              entry.frameCount = oldNum & 0xff;
            } else {
              entry.frameCount = oldNum;
            }
          } else if (k === 'lcnt') entry.lcnt = oldNum;
          else if (k === 'pcnt') entry.pcnt = oldNum;
          restored = true;
        }
      }
      // Check GPO-level cells
      for (const [cellName, ref] of Object.entries(gpo.cells)) {
        if (!ref || ref.sheet !== sheet || ref.address.toUpperCase() !== upper) continue;
        const norm = cellName.toLowerCase();
        const oldNum = Number(target.oldValue);
        if (norm === 'combin_type_sel' || norm === 'logic_function') gpo.combinType = oldNum as GpoConfig['combinType'];
        else if (norm === 'gpo_combin_sel') gpo.combinSel = oldNum;
        else if (norm === 'repeat_mode_sel') gpo.repeatMode = oldNum === 1 ? 1 : 0;
        else if (norm === 'repeat_count_num') gpo.repeatCount = oldNum;
        else if (norm === 'mask_region_en') gpo.maskEnabled = Boolean(oldNum);
        else if (norm === 'region_vst') gpo.regionVst = oldNum;
        else if (norm === 'region_vend') gpo.regionVend = oldNum;
        else if (norm === 'region_pst') gpo.regionPst = oldNum;
        else if (norm === 'region_pend') gpo.regionPend = oldNum;
        else if (norm === 'region_other_value') gpo.regionOtherValue = oldNum ? 1 : 0;
        restored = true;
      }
    }

    if (!restored) {
      restored = restoreP2pRegisterCell(this.state.project.p2pConfig, sheet, upper, target.oldValue);
    }

    if (!restored) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.state.project.patches = this.state.project.patches.filter(
      (p) => !(p.sheet === sheet && p.cell.toUpperCase() === upper),
    );
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    this.notify('ok', `已回退 ${target.group} ${target.name} → ${target.oldValue}`);
    return true;
  }

  revertAllPatches(): boolean {
    const parsed = this.state.project.parsed;
    if (!parsed || this.effectivePatches().length === 0) return false;
    this.pushUndo('全部回退到原始值');
    this.state.project.gpos = cloneModel(parsed.gpos);
    this.state.project.p2pConfig = parsed.p2pConfig ? cloneModel(parsed.p2pConfig) : undefined;
    this.state.project.patches = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    this.notify('ok', '已回退全部修改');
    return true;
  }

  // ---------- MT9603 P2P CMD & TP Fitting Edits ----------

  ensureP2pConfig(): Mt9603P2pConfig {
    if (!this.state.project.p2pConfig) {
      const timing = this.state.project.timing;
      const dclk = timing?.panelDclk && timing.panelDclk > 0
        ? timing.panelDclk
        : timing ? timing.htotal * timing.vtotal * timing.frameRate : 594e6;
      const wordSec = 12 / Math.max(1, dclk);
      this.state.project.p2pConfig = {
        detectedProtocol: 'manual',
        protocol: 'manual',
        architecture: '1g1d',
        laneCount: 12,
        bankCount: 12,
        refChannel: 0,
        syncAllChannels: true,
        registers: [],
        cmpiOverheadPkts: 3,
        cedsStepPcnt: timing ? Math.max(1, Math.round(wordSec / timing.pcntSeconds)) : 6,
        chpiTpByteSlot: 'ctrl_l_b1',
        chpiStepNs: Number((wordSec * 1e9).toFixed(3)),
        phaseOffsetPcnt: 0,
      };
    }
    return this.state.project.p2pConfig;
  }

  setP2pProtocol(protocol: P2pProtocol): void {
    const p2p = this.ensureP2pConfig();
    if (p2p.protocol === protocol) return;
    this.pushUndo(`切换 P2P 协议 → ${protocol.toUpperCase()}`);
    this.state.project.p2pConfig = { ...p2p, protocol };
    this.recalc({ preserveView: true, clearTransientCursors: false });
  }

  updateP2pOptions(
    patch: Partial<Pick<
      Mt9603P2pConfig,
      | 'refChannel'
      | 'syncAllChannels'
      | 'architecture'
      | 'laneCount'
      | 'cmpiOverheadPkts'
      | 'cedsStepPcnt'
      | 'chpiTpByteSlot'
      | 'chpiStepNs'
      | 'phaseOffsetPcnt'
    >>,
    label = '调整 MT9603 P2P 参数',
  ): void {
    const p2p = this.ensureP2pConfig();
    this.pushUndo(label);
    this.state.project.p2pConfig = { ...p2p, ...patch };
    this.recalc({ preserveView: true, clearTransientCursors: false });
  }

  editP2pRegister(
    spec: {
      id: string;
      group: string;
      name: string;
      cmdSlot?: number;
      channel?: number;
      format: 'hex' | 'dec';
    },
    nextValue: number,
    label?: string,
  ): boolean {
    this.ensureP2pConfig();
    const snap = this.captureSnapshot(label ?? `修改 ${spec.name}`);
    const changed = applyP2pRegisterEdit(this.state.project, spec, nextValue);
    if (!changed) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    return true;
  }

  editP2pCmdWord(cmdSlot: number, nextValue: number, label?: string): boolean {
    const p2p = this.ensureP2pConfig();
    const snap = this.captureSnapshot(label ?? `修改 P2P_CMD${cmdSlot}`);
    const changed = applyP2pCmdWordEdit(this.state.project, cmdSlot, nextValue, p2p.syncAllChannels);
    if (!changed) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    return true;
  }

  editP2pCmdByte(
    cmdSlot: number,
    byteIndex: number,
    byteValue: number,
    label?: string,
    channelOverride?: number,
  ): boolean {
    const p2p = this.ensureP2pConfig();
    const snap = this.captureSnapshot(label ?? `修改 P2P_CMD${cmdSlot} Byte${byteIndex}`);
    const changed = applyP2pCmdByteEdit(
      this.state.project,
      cmdSlot,
      byteIndex,
      byteValue,
      p2p.syncAllChannels,
      channelOverride,
    );
    if (!changed) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    return true;
  }

  editCedsSoe(changes: { soeStart?: number; soeEnd?: number }, label = '修改 CEDS SOE'): boolean {
    const p2p = this.ensureP2pConfig();
    const snap = this.captureSnapshot(label);
    const changed = applyCedsSoeEdit(this.state.project, changes, p2p.syncAllChannels);
    if (!changed) return false;
    this.state.undoStack.push(snap);
    if (this.state.undoStack.length > MAX_UNDO_HISTORY) this.state.undoStack.shift();
    this.state.redoStack = [];
    this.recalc({ preserveView: true, clearTransientCursors: false, silent: true });
    return true;
  }

  // ---------- Measurements ----------

  updateMeasurementTarget(index: number, rawValue: string): void {
    const m = this.state.project.measurements[index];
    if (!m) return;
    m.targetInput = rawValue.trim();
    m.targetSeconds = parseTargetSeconds(m.targetInput, this.state.project.timing);
    this.recomputeMeasurementsOnly();
  }

  saveCursorPairAsMeasurement(targetInput?: string): Measurement | undefined {
    const start = this.edgeById(this.state.selectedStartEdge);
    const end = this.edgeById(this.state.selectedEndEdge);
    if (!start || !end) return undefined;
    this.pushUndo('新增测量 Tn');
    const m = addMeasurement(this.state.project, start, end);
    const trimmed = (targetInput ?? this.state.quickTargetInput).trim();
    if (trimmed) {
      m.targetInput = trimmed;
      m.targetSeconds = parseTargetSeconds(trimmed, this.state.project.timing);
    }
    this.state.activeMeasurementId = m.id;
    this.recomputeMeasurementsOnly();
    this.notify('ok', `已保存测量 ${m.id}`);
    return m;
  }

  deleteMeasurement(index: number): void {
    const removed = this.state.project.measurements[index];
    if (!removed) return;
    this.pushUndo(`删除测量 ${removed.id}`);
    this.state.project.measurements.splice(index, 1);
    if (removed.id === this.state.activeMeasurementId) {
      this.state.activeMeasurementId = undefined;
    }
    this.recomputeMeasurementsOnly();
  }

  activeMeasurement(): MeasurementResult | undefined {
    const id = this.state.activeMeasurementId;
    if (!id) return undefined;
    return (this.state.project.simulation?.measurements ?? []).find((m) => m.id === id);
  }

  clearTransientCursors(): void {
    this.state.selectedStartEdge = undefined;
    this.state.selectedEndEdge = undefined;
    this.state.hoverEdge = undefined;
    this.state.cursorPoint = undefined;
    this.state.quickTargetInput = '';
    this.state.project.manualEdges = [];
  }

  // ---------- Viewport & Navigation ----------

  viewTotalPcnt(): number {
    const t = this.state.project.timing;
    if (!t) return 0;
    return t.pcntPerLine * t.vtotal * (this.state.viewMode === 'frame120' ? 120 : 1);
  }

  clampAbsPcnt(at: number): number {
    return Math.max(0, Math.min(this.viewTotalPcnt(), Math.round(at)));
  }

  setView(start: number, end: number): void {
    const t = this.state.project.timing;
    if (!t) return;
    const total = this.viewTotalPcnt();
    const span = Math.max(20, end - start);
    let s = Math.max(0, Math.min(total - span, start));
    let e = s + span;
    if (e > total) {
      e = total;
      s = Math.max(0, e - span);
    }
    this.state.view = { start: Math.round(s), end: Math.round(e) };
  }

  zoomView(factor: number, anchorRatio = 0.5): void {
    const t = this.state.project.timing;
    if (!t || !this.state.view) return;
    const total = this.viewTotalPcnt();
    const span = this.state.view.end - this.state.view.start;
    const ratio = Math.max(0, Math.min(1, anchorRatio));
    const anchor = this.state.view.start + span * ratio;
    const nextSpan = Math.max(20, Math.min(total, Math.round(span * factor)));
    this.setView(Math.round(anchor - nextSpan * ratio), Math.round(anchor + nextSpan * (1 - ratio)));
    this.emit('canvas');
  }

  jumpToPosition(queryText: string): boolean {
    const t = this.state.project.timing;
    if (!t) return false;
    const text = queryText.trim().toLowerCase();
    if (!text) return false;

    let targetPcnt: number | undefined;
    // Support formats: "L12.P722", "12.722", "12:722", "2165" (line), "f2" (frame), "150us", "1.2ms"
    const lpMatch = text.match(/^l?(\d+)[.:]p?(\d+)$/);
    const frameMatch = text.match(/^f(\d+)$/);
    const timeMatch = text.match(/^(\d+(?:\.\d+)?)\s*(ns|us|µs|ms|s)$/);
    const lineMatch = text.match(/^l?(\d+)$/);
    if (lpMatch) {
      targetPcnt = Number(lpMatch[1]) * t.pcntPerLine + Number(lpMatch[2]);
    } else if (frameMatch) {
      targetPcnt = Number(frameMatch[1]) * t.pcntPerLine * t.vtotal;
    } else if (timeMatch) {
      const secs = parseTargetSeconds(text, t);
      if (secs !== undefined) targetPcnt = Math.round(secs / t.pcntSeconds);
    } else if (lineMatch) {
      targetPcnt = Number(lineMatch[1]) * t.pcntPerLine;
    }

    if (targetPcnt === undefined || !Number.isFinite(targetPcnt)) return false;
    const currentSpan = this.state.view ? Math.min(this.state.view.end - this.state.view.start, t.pcntPerLine * 12) : t.pcntPerLine * 10;
    const half = Math.max(Math.round(t.pcntPerLine * 2), Math.round(currentSpan / 2));
    this.setView(targetPcnt - half, targetPcnt + half);
    this.emit('canvas');
    return true;
  }

  setDefaultView(kind: ViewMode): void {
    const t = this.state.project.timing;
    const sim = this.state.project.simulation;
    if (!t || !sim) return;
    this.state.viewMode = kind;
    this.state.scrollY = 0;
    this.applyDefaultReference(kind);
    const allowReferenceCenter = kind !== 'frame1' && kind !== 'frame120' && kind !== 'head' && kind !== 'tail';
    if (allowReferenceCenter && this.state.referenceSignalId && this.centerOnReference()) return;
    const framePcnt = t.pcntPerLine * t.vtotal;
    if (kind === 'frame1') {
      this.state.view = { start: 0, end: framePcnt };
      return;
    }
    if (kind === 'frame120') {
      this.state.view = { start: 0, end: framePcnt * 120 };
      return;
    }
    const span = t.pcntPerLine * 6;
    const center = this.defaultViewCenter(kind, sim.signals, t.pcntPerLine, t.vtotal);
    this.state.view = { start: Math.max(0, center - span), end: Math.min(framePcnt, center + span) };
  }

  centerOnReference(): boolean {
    const t = this.state.project.timing;
    const edge = this.selectedReferenceEdge();
    if (!t || !edge) return false;
    const span = t.pcntPerLine * 6;
    this.setView(edge.at - span, edge.at + span);
    return true;
  }

  clearReference(): void {
    this.state.referenceSignalId = undefined;
    this.state.referenceEdgeId = undefined;
    this.state.referenceSource = undefined;
  }

  selectedReferenceEdge(): Edge | undefined {
    const signal = this.signalById(this.state.referenceSignalId);
    if (!signal) return undefined;
    let edge = signal.edges.find((item) => item.id === this.state.referenceEdgeId);
    if (!edge) {
      edge = signal.edges[0];
      this.state.referenceEdgeId = edge?.id;
    }
    return edge;
  }

  // ---------- Channel Management ----------

  toggleChannelHidden(signalId: string): void {
    if (this.state.hiddenSignalIds.has(signalId)) {
      this.state.hiddenSignalIds.delete(signalId);
    } else {
      this.state.hiddenSignalIds.add(signalId);
    }
    this.emit('canvas', 'toolbar');
  }

  showAllChannels(): void {
    this.state.hiddenSignalIds.clear();
    this.emit('canvas', 'toolbar');
  }

  reorderChannel(fromId: string, toId: string): void {
    if (fromId === toId) return;
    const currentIds = this.visibleSignalsForMode().map((s) => s.id);
    const fromIdx = currentIds.indexOf(fromId);
    const toIdx = currentIds.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...currentIds];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    this.state.customSignalOrder = next;
    this.emit('canvas', 'toolbar');
  }

  resetChannelOrder(): void {
    this.state.customSignalOrder = [];
    this.emit('canvas', 'toolbar');
  }

  setFrameRstSignal(signalId: string | undefined): void {
    const next = signalId || undefined;
    if (this.state.frameRstSignalId === next) return;
    this.state.frameRstSignalId = next;
    this.emit('canvas', 'toolbar');
  }

  frameTpRstMetrics(): FrameTpRstMetrics | undefined {
    const sim = this.state.project.simulation;
    if (!sim || !this.state.project.timing) return undefined;
    return computeFrameTpRstMetrics(sim.signals, sim.gpoSignals, this.state.project.timing, {
      rstSignalId: this.state.frameRstSignalId,
    });
  }

  // ---------- Signal Queries & Edge Mapping ----------

  allSignals(): SignalTrace[] {
    return [...(this.state.project.simulation?.signals ?? []), ...(this.state.project.simulation?.gpoSignals ?? [])];
  }

  signalById(id: string | undefined): SignalTrace | undefined {
    if (!id) return undefined;
    return this.allSignals().find((signal) => signal.id === id);
  }

  selectedGpo(): GpoConfig | undefined {
    return this.state.project.gpos.find((g) => g.index === this.state.selectedGpo) ?? this.state.project.gpos[0];
  }

  edgeById(id: string | undefined): Edge | undefined {
    if (!id) return undefined;
    const all = [
      ...(this.state.project.manualEdges ?? []),
      ...this.visibleSignalsForMode().flatMap((s) => s.edges),
      ...this.allSignals().flatMap((s) => s.edges),
    ];
    return all.find((edge) => edge.id === id);
  }

  draggableEdgeTarget(edge: Edge | undefined): DraggableEdgeTarget | undefined {
    const t = this.state.project.timing;
    if (!edge || !t || edge.gpoIndex === undefined || edge.edge === 'point') return undefined;
    const gpo = this.state.project.gpos.find((item) => item.index === edge.gpoIndex);
    if (!gpo) return undefined;
    const total = this.viewTotalPcnt();
    const periodTotal = gpo.repeatMode === 1
      ? Math.max(1, gpo.repeatCount + 1) * t.pcntPerLine * t.vtotal
      : Math.max(1, gpo.repeatCount + 1) * t.pcntPerLine;
    const periodStart = Math.floor(edge.at / periodTotal) * periodTotal;
    const edgeInPeriod = edge.at - periodStart;
    let best: { entry: GpoConfig['entries'][number]; distance: number } | undefined;
    for (const entry of gpo.entries.filter((item) => item.enabled && item.level === edge.level)) {
      const entryAt = gpo.repeatMode === 1
        ? entry.frameCount * t.pcntPerLine * t.vtotal + entry.lcnt * t.pcntPerLine + entry.pcnt
        : entry.lcnt * t.pcntPerLine + entry.pcnt;
      const distance = Math.abs(entryAt - edgeInPeriod);
      if (distance <= 1 && (!best || distance < best.distance)) best = { entry, distance };
    }
    if (!best) return undefined;
    if (periodStart + periodTotal > total + periodTotal) return undefined;
    return { gpo, entry: best.entry, periodStart };
  }

  /** All signals that belong to the current viewMode BEFORE user hidden filter. */
  modeBaseSignals(): SignalTrace[] {
    const signals = this.state.project.simulation?.signals ?? [];
    if (signals.length === 0) return [];
    let base: SignalTrace[];
    if (this.state.viewMode === 'frame120') {
      base = this.state.waveformCache?.signals
        ?? this.frame120SignalIds()
          .map((id) => this.frame120LoadingSignal(id))
          .filter((s): s is SignalTrace => Boolean(s));
    } else {
      const c = this.createSignalCollector(signals);
      if (this.state.viewMode === 'debug') base = this.visibleDebugSignals(c);
      else if (this.state.viewMode === 'head') base = this.visibleHeadSignals(c);
      else if (this.state.viewMode === 'tail') base = this.visibleTailSignals(c);
      else base = this.visibleFrameSignals(c);
    }

    if (this.state.customSignalOrder.length > 0) {
      const rank = new Map(this.state.customSignalOrder.map((id, i) => [id, i]));
      base = [...base].sort((a, b) => (rank.get(a.id) ?? 9999) - (rank.get(b.id) ?? 9999));
    }
    return base;
  }

  visibleSignalsForMode(): SignalTrace[] {
    const base = this.modeBaseSignals();
    if (this.state.hiddenSignalIds.size === 0) return base;
    const filtered = base.filter((s) => !this.state.hiddenSignalIds.has(s.id));
    return filtered.length > 0 ? filtered : base;
  }

  // ---------- Level Shifter Auto-detection ----------

  levelShifterInputCandidates(): SignalTrace[] {
    const seen = new Set<string>();
    const baseSignals = (this.state.project.simulation?.signals ?? []).filter(
      (signal) => !signal.id.startsWith('ls:') && !/^ck\d+$/i.test(signal.id),
    );
    const gpoSignals = this.state.project.simulation?.gpoSignals ?? [];
    return [...baseSignals, ...gpoSignals].filter((signal) => {
      if (seen.has(signal.id)) return false;
      seen.add(signal.id);
      return true;
    });
  }

  suggestLevelInput(model: LevelInputModel, key: LevelInputKey): SignalTrace | undefined {
    const candidates = this.levelShifterInputCandidates();
    const byId = (id: string | undefined) => this.signalById(id);
    if (model === 'ek') return suggestByRule(EK_INPUT_RULES[key as EkInputKey], byId, candidates);
    if (model === 'ek52') return suggestByRule(EK52_INPUT_RULES[key as Ek52InputKey], byId, candidates);
    return suggestByRule(IML_INPUT_RULES[key as ImlInputKey], byId, candidates);
  }

  isManualLevelInput(model: LevelInputModel, key: LevelInputKey): boolean {
    if (model === 'ek') return this.state.manualEkInputKeys.has(key as EkInputKey);
    if (model === 'ek52') return this.state.manualEk52InputKeys.has(key as Ek52InputKey);
    return this.state.manualImlInputKeys.has(key as ImlInputKey);
  }

  clearManualLevelInputLocks(): void {
    this.state.manualEkInputKeys.clear();
    this.state.manualImlInputKeys.clear();
    this.state.manualEk52InputKeys.clear();
  }

  autoFillLevelInputsFromSimulation(): string[] {
    const ls = this.state.project.levelShifter;
    if (isEkConfig(ls)) {
      const keys = (ls.model === 'dual-ek86707a' ? DUAL_EK_INPUT_KEYS : EK_INPUT_KEYS).filter(
        (key) => !(this.state.project.timing?.soc === 'mt9603' && key === 'driverTp'),
      );
      const changed: string[] = [];
      for (const key of keys) {
        if (this.state.manualEkInputKeys.has(key)) continue;
        const current = ls.inputs[key];
        if (current && this.signalById(current)) continue;
        const suggested = this.suggestLevelInput('ek', key);
        if (!suggested || suggested.id === current) continue;
        ls.inputs[key] = suggested.id;
        changed.push(`${ekInputLabel(key)}=${suggested.name}`);
      }
      return changed;
    }
    if (ls.model === 'single-iml7272b') {
      const changed: string[] = [];
      for (const key of IML_INPUT_KEYS) {
        if (this.state.manualImlInputKeys.has(key)) continue;
        const current = ls.inputs[key];
        if (current && this.signalById(current)) continue;
        const suggested = this.suggestLevelInput('iml', key);
        if (!suggested || suggested.id === current) continue;
        ls.inputs[key] = suggested.id;
        changed.push(`${imlInputLabel(key)}=${suggested.name}`);
      }
      return changed;
    }
    if (ls.model === 'single-ek86752b') {
      const changed: string[] = [];
      for (const key of ek52InputKeysForConfig(ls)) {
        if (this.state.manualEk52InputKeys.has(key)) continue;
        const current = ls.inputs[key];
        if (current && this.signalById(current)) continue;
        const suggested = this.suggestLevelInput('ek52', key);
        if (!suggested || suggested.id === current) continue;
        ls.inputs[key] = suggested.id;
        changed.push(`${ek52InputLabel(key)}=${suggested.name}`);
      }
      return changed;
    }
    return [];
  }

  // ---------- Compare Memory ----------

  storeMemory(): void {
    this.state.memoryGpos = cloneModel(this.state.project.gpos);
    this.state.compareEnabled = true;
    this.notify('ok', `已存入 Compare Memory（${this.state.memoryGpos.length} 路 GPO）`);
    this.emit('toolbar', 'inspector');
  }

  countMemoryDiffs(): number {
    if (!this.state.compareEnabled || !this.state.memoryGpos) return 0;
    let count = 0;
    for (const gpo of this.state.project.gpos) {
      const old = this.state.memoryGpos.find((item) => item.index === gpo.index);
      if (!old) { count += 1; continue; }
      const fields: Array<keyof GpoConfig> = [
        'combinType', 'combinSel', 'maskEnabled', 'regionVst', 'regionVend',
        'regionPst', 'regionPend', 'regionOtherValue', 'repeatCount', 'repeatMode',
      ];
      count += fields.filter((field) => old[field] !== gpo[field]).length;
      for (const entry of gpo.entries) {
        const oldEntry = old.entries.find((item) => item.index === entry.index);
        if (!oldEntry) { count += 1; continue; }
        if (oldEntry.fcnt !== entry.fcnt) count += 1;
        if (oldEntry.enabled !== entry.enabled) count += 1;
        if (oldEntry.level !== entry.level) count += 1;
        if (oldEntry.lcnt !== entry.lcnt) count += 1;
        if (oldEntry.pcnt !== entry.pcnt) count += 1;
      }
    }
    return count;
  }

  // ---------- 120-Frame Worker ----------

  requestFrame120Signals(pixelWidth: number): void {
    if (!this.enableWorker || this.state.waveformWorkerFailed) return;
    const view = this.state.view;
    const t = this.state.project.timing;
    const worker = this.state.waveformWorker;
    if (!view || !t || !worker) {
      void this.ensureWaveformWorker();
      return;
    }
    const signalIds = this.frame120SignalIds();
    const frameTotal = t.pcntPerLine * t.vtotal;
    const mode: QueryMode = view.end - view.start <= frameTotal ? 'exact' : 'overview';
    const key = [this.state.waveformVersion, view.start, view.end, pixelWidth, mode, signalIds.join(',')].join('|');
    if (this.state.waveformCache?.key === key || this.state.waveformPendingKey === key) return;
    this.state.waveformPendingKey = key;
    const version = this.state.waveformVersion;
    const summaries = Promise.all(signalIds.map((id) => worker.summarizeSignal(id, view.start, view.end).catch(() => undefined)));
    Promise.all([
      worker.querySignals({ signalIds, startPcnt: view.start, endPcnt: view.end, pixelWidth, mode }),
      summaries,
    ]).then(([segments, summaryList]) => {
      if (version !== this.state.waveformVersion || this.state.waveformPendingKey !== key) return;
      this.state.waveformCache = { key, signals: this.frame120SignalsFromQuery(signalIds, segments, summaryList, view.start, mode) };
      this.state.waveformPendingKey = undefined;
      this.emit('canvas');
    }).catch((error) => {
      if (version !== this.state.waveformVersion || this.state.waveformPendingKey !== key) return;
      this.state.waveformWorkerFailed = true;
      worker.dispose();
      this.state.waveformWorker = undefined;
      this.state.waveformWorkerInit = undefined;
      this.state.waveformPendingKey = undefined;
      this.notify('error', `Worker 查询失败：${error instanceof Error ? error.message : String(error)}`);
    });
  }

  requestWorkerNearestEdge(signalId: string, at: number, radiusPcnt: number): Edge | undefined {
    const worker = this.state.waveformWorker;
    if (!this.enableWorker || this.state.waveformWorkerFailed || this.state.viewMode !== 'frame120' || !worker) return undefined;
    const key = [this.state.waveformVersion, signalId, at, radiusPcnt].join('|');
    if (this.state.waveformNearest?.key === key) return this.state.waveformNearest.edge;
    if (this.state.waveformNearestPendingKey !== key) {
      this.state.waveformNearestPendingKey = key;
      const version = this.state.waveformVersion;
      worker.nearestEdge({ signalId, at, radiusPcnt }).then((edge) => {
        if (version !== this.state.waveformVersion || this.state.waveformNearestPendingKey !== key) return;
        this.state.waveformNearest = { key, edge };
        this.state.waveformNearestPendingKey = undefined;
        this.state.hoverEdge = edge;
        this.emit('canvas');
      }).catch(() => {
        if (this.state.waveformNearestPendingKey === key) this.state.waveformNearestPendingKey = undefined;
      });
    }
    return undefined;
  }

  dispose(): void {
    this.state.waveformWorker?.dispose();
    this.state.waveformWorker = undefined;
    this.state.waveformWorkerInit = undefined;
  }

  private resetWaveformWorker(): void {
    this.state.waveformVersion += 1;
    this.state.waveformCache = undefined;
    this.state.waveformPendingKey = undefined;
    this.state.waveformNearest = undefined;
    this.state.waveformNearestPendingKey = undefined;
    this.state.waveformWorkerFailed = false;
    this.state.waveformWorker?.dispose();
    this.state.waveformWorker = undefined;
    this.state.waveformWorkerInit = undefined;
    if (this.enableWorker) void this.ensureWaveformWorker();
  }

  private ensureWaveformWorker(): Promise<void> | undefined {
    if (!this.enableWorker || !this.state.project.timing || this.state.waveformWorkerFailed) return undefined;
    if (this.state.waveformWorkerInit) return this.state.waveformWorkerInit;
    try {
      const worker = createWaveformWorkerClient();
      const version = this.state.waveformVersion;
      this.state.waveformWorker = worker;
      this.state.waveformWorkerInit = worker.init(this.waveformWorkerProject()).then(() => {
        if (version === this.state.waveformVersion) this.emit('canvas');
      }).catch((error) => {
        if (version !== this.state.waveformVersion) return;
        this.state.waveformWorkerFailed = true;
        worker.dispose();
        this.state.waveformWorker = undefined;
        this.state.waveformWorkerInit = undefined;
        this.notify('error', `Worker 初始化失败：${error instanceof Error ? error.message : String(error)}`);
      });
      return this.state.waveformWorkerInit;
    } catch (error) {
      this.state.waveformWorkerFailed = true;
      this.state.waveformWorker?.dispose();
      this.state.waveformWorker = undefined;
      this.state.waveformWorkerInit = undefined;
      this.notify('error', `Worker 初始化失败：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  private waveformWorkerProject(): DraftProject {
    return {
      timing: this.state.project.timing,
      gpos: cloneModel(this.state.project.gpos),
      levelShifter: cloneModel(this.state.project.levelShifter),
      tpGenerator: this.state.project.tpGenerator ? cloneModel(this.state.project.tpGenerator) : undefined,
      p2pConfig: this.state.project.p2pConfig ? cloneModel(this.state.project.p2pConfig) : undefined,
      rstGpo: this.state.project.rstGpo,
      manualEdges: this.state.project.manualEdges ? cloneModel(this.state.project.manualEdges) : undefined,
      measurements: cloneModel(this.state.project.measurements),
      patches: [],
      dirty: this.state.project.dirty,
    };
  }

  private frame120SignalIds(): string[] {
    const ids = ['stv:merge', 'pol:merge'];
    this.state.project.gpos
      .filter((gpo) => /(^|[_\s-])(lc|vgpin)/i.test(gpo.group))
      .forEach((gpo) => ids.push(`gpo:${gpo.index}:merge`));
    ids.push(...this.state.extraSignalIds);
    return ids.filter((id, index) => Boolean(this.signalById(id)) && ids.indexOf(id) === index);
  }

  private frame120LoadingSignal(id: string): SignalTrace | undefined {
    const base = this.signalById(id);
    return base ? { ...base, segments: [], edges: [], summary: this.state.waveformWorkerFailed ? 'Worker failed' : 'loading…' } : undefined;
  }

  private frame120SignalsFromQuery(
    ids: string[],
    segments: DrawableSegment[],
    summaries: Array<SignalSummary | undefined>,
    windowStart: number,
    mode: QueryMode,
  ): SignalTrace[] {
    const result: SignalTrace[] = [];
    ids.forEach((id, index) => {
      const base = this.signalById(id);
      if (!base) return;
      const own: SignalTrace['segments'] = segments
        .filter((segment) => segment.signalId === id)
        .map((segment) => ({ start: segment.start, end: segment.end, level: segment.level, source: mode === 'overview' ? 'worker:overview' : 'worker:exact' }));
      const sum = summaries[index];
      const summaryText = !sum || sum.pulseCount === 0
        ? 'W=0'
        : `W=${formatDurationBrief(sum.firstWidthSeconds)}${sum.periodSeconds ? ` T=${formatDurationBrief(sum.periodSeconds)}` : ''}`;
      result.push({
        ...base,
        segments: own,
        edges: mode === 'exact' ? edgesForSignal(base, own, windowStart) : [],
        summary: summaryText,
        note: mode === 'overview' ? '120F overview' : '120F exact',
      });
    });
    return result;
  }

  // ---------- Internal View / Reference Helpers ----------

  private refreshMeasurementSnapshots(): void {
    const results = this.state.project.simulation?.measurements ?? [];
    for (const result of results) {
      const m = this.state.project.measurements.find((item) => item.id === result.id);
      if (!m) continue;
      m.targetSeconds = result.targetSeconds;
      if (result.startEdge) {
        m.startEdgeId = result.startEdge.id;
        m.startPoint = { ...result.startEdge };
      }
      if (result.endEdge) {
        m.endEdgeId = result.endEdge.id;
        m.endPoint = { ...result.endEdge };
      }
    }
  }

  private defaultViewCenter(kind: ViewMode, signals: SignalTrace[], linePcnt: number, vtotal: number): number {
    const firstEdge = (token: string) => signals.find((signal) => signal.id.includes(token))?.edges[0]?.at;
    const lastEdge = (token: string) => lastItem(signals.filter((signal) => signal.id.includes(token)).flatMap((signal) => signal.edges))?.at;
    const lastEdgeExact = (id: string) => lastItem(signals.find((signal) => signal.id === id)?.edges ?? [])?.at;
    const tailFallback = Math.max(0, linePcnt * (vtotal - 6));
    if (kind === 'tail') {
      return lastEdgeExact('ls:clk1') ?? lastEdgeExact('ck1') ?? lastEdge('ls:clk') ?? lastEdge('ck') ?? lastEdge('cpv1') ?? tailFallback;
    }
    if (kind === 'head') {
      const model = this.state.project.levelShifter.model;
      if (model === 'single-iml7272b') return firstEdge('ls:stv1') ?? this.findImlInputEdge('stvIn1') ?? firstEdge('ls:clk') ?? this.fallbackViewCenter(firstEdge);
      if (model === 'single-ek86752b') return firstEdge('ls:stv1') ?? firstEdge('stv') ?? firstEdge('cpv1') ?? this.fallbackViewCenter(firstEdge);
      return firstEdge('stv') ?? this.fallbackViewCenter(firstEdge);
    }
    return this.fallbackViewCenter(firstEdge);
  }

  private fallbackViewCenter(firstEdge: (token: string) => number | undefined): number {
    const model = this.state.project.levelShifter.model;
    const candidates = model === 'single-iml7272b'
      ? [firstEdge('driver_tp'), firstEdge('init_tp'), this.findImlInputEdge('clkIn1'), this.findImlInputEdge('clkIn2'), firstEdge('ls:clk'), firstEdge('ls:stv1'), 0]
      : model === 'single-ek86752b'
        ? [firstEdge('driver_tp'), firstEdge('cpv1'), firstEdge('ls:clk1'), firstEdge('ls:stv1'), 0]
        : model === 'none'
          ? [firstEdge('cpv1'), firstEdge('cpv2'), firstEdge('stv'), 0]
          : [firstEdge('driver_tp'), firstEdge('init_tp'), firstEdge('cpv1'), 0];
    return candidates.find((v) => v !== undefined) ?? 0;
  }

  private findImlInputEdge(key: keyof Iml7272bConfig['inputs']): number | undefined {
    if (this.state.project.levelShifter.model !== 'single-iml7272b') return undefined;
    return this.signalById(this.state.project.levelShifter.inputs[key])?.edges[0]?.at;
  }

  private applyDefaultReference(kind: ViewMode): void {
    if (kind === 'tail') {
      if (!this.setReferenceIfAvailable(['ls:clk1', 'ck1', 'cpv1:merge'], 'last')) this.dropStalePresetReference();
      return;
    }
    if (kind === 'head') {
      if (!this.setReferenceIfAvailable(['stv:merge', 'stv:raw', 'ls:stv1'])) this.dropStalePresetReference();
      return;
    }
    if (kind === 'debug') {
      // Center TP↔CK on where CPV/CK is actually active (so Driver_TP and CPV/CK are seen together, not in dead V-blank).
      if (!this.setReferenceIfAvailable(['cpv1:merge', 'ck1', 'ls:clk1', 'cpv2:merge', 'driver_tp:merge', 'driver_tp:raw'])) {
        this.dropStalePresetReference();
      }
      return;
    }
    this.dropStalePresetReference();
  }

  private setReferenceIfAvailable(ids: string[], edgePick: 'first' | 'last' = 'first'): boolean {
    const signal = ids.map((id) => this.signalById(id)).find((item): item is SignalTrace => Boolean(item && item.edges.length > 0));
    if (!signal) return false;
    this.state.referenceSignalId = signal.id;
    this.state.referenceEdgeId = edgePick === 'last' ? lastItem(signal.edges)?.id : signal.edges[0]?.id;
    this.state.referenceSource = 'preset';
    return true;
  }

  private dropStalePresetReference(): void {
    if (this.state.referenceSource === 'preset') this.clearReference();
  }

  private createSignalCollector(signals: SignalTrace[]) {
    const ordered = orderedSignals(signals);
    const byId = new Map([...ordered, ...(this.state.project.simulation?.gpoSignals ?? [])].map((signal) => [signal.id, signal]));
    const result: SignalTrace[] = [];
    const push = (id: string | undefined) => {
      const signal = id ? byId.get(id) : undefined;
      if (signal && !result.some((item) => item.id === signal.id)) result.push(signal);
    };
    const pushAll = (ids: Array<string | undefined>) => ids.forEach(push);
    const pushCks = () => ordered.filter((signal) => isClockOutput(signal.id)).forEach((signal) => push(signal.id));
    const finish = (fallback = ordered) => {
      const base = result.length > 0 ? result : fallback;
      const extras = this.state.extraSignalIds
        .map((id) => this.signalById(id))
        .filter((s): s is SignalTrace => Boolean(s));
      return [...base, ...extras.filter((s) => !base.some((item) => item.id === s.id))];
    };
    return { ordered, result, push, pushAll, pushCks, finish };
  }

  private visibleDebugSignals(c: ReturnType<AppStore['createSignalCollector']>): SignalTrace[] {
    const ls = this.state.project.levelShifter;
    if (ls.model === 'none') {
      c.pushAll(TP_CK_DEBUG_IDS);
      return c.finish();
    }
    if (ls.model === 'single-iml7272b') {
      c.pushAll(TP_CK_DEBUG_IDS);
      c.pushAll([ls.inputs.clkIn1, ls.inputs.clkIn2, ls.inputs.terminate, 'ls:clk1']);
      return c.finish();
    }
    if (ls.model === 'single-ek86752b') {
      if (this.state.project.timing?.soc === 'mt9603') c.push('driver_tp:merge');
      c.pushAll([ls.inputs.cpv1, ls.inputs.cpv2, ls.inputs.cpv3, ls.inputs.cpv4, 'ls:clk1']);
      return c.finish();
    }
    c.pushAll([...TP_CK_DEBUG_IDS, 'ck1']);
    return c.finish();
  }

  private visibleHeadSignals(c: ReturnType<AppStore['createSignalCollector']>): SignalTrace[] {
    const ls = this.state.project.levelShifter;
    if (ls.model === 'none') {
      c.pushAll(['stv:merge', 'cpv1:merge', 'cpv2:merge', 'lc:merge', 'pol:merge', 'rst:manual']);
      return c.finish();
    }
    if (ls.model === 'single-iml7272b') {
      c.pushAll([ls.inputs.stvIn1, ls.inputs.stvIn2, ls.inputs.lcIn, ls.inputs.clkIn1, ls.inputs.clkIn2, ls.inputs.terminate]);
      c.pushAll(['ls:stv1', 'ls:stv2', 'ls:lc1', 'ls:lc2']);
      c.pushCks();
      c.pushAll(['rst:manual', 'pol:merge']);
      return c.finish();
    }
    if (ls.model === 'single-ek86752b') {
      if (this.state.project.timing?.soc === 'mt9603') c.push('driver_tp:merge');
      ek52InputKeysForConfig(ls as Ek86752bConfig).forEach((k) => c.push(ls.inputs[k]));
      c.pushAll(['ls:stv1', 'ls:stv2', 'ls:resetout', 'ls:lc1', 'ls:lc2']);
      c.pushCks();
      c.push('pol:merge');
      return c.finish();
    }
    c.pushAll(['driver_tp:merge', 'init_tp:merge', 'stv:merge', 'cpv1:merge', 'cpv2:merge']);
    c.pushCks();
    c.pushAll(['rst:manual', 'pol:merge']);
    return c.finish();
  }

  private visibleTailSignals(c: ReturnType<AppStore['createSignalCollector']>): SignalTrace[] {
    const ls = this.state.project.levelShifter;
    if (ls.model === 'none') {
      c.pushCks();
      c.pushAll(['cpv1:merge', 'cpv2:merge', 'lc:merge', 'pol:merge', 'rst:manual']);
      return c.finish();
    }
    if (ls.model === 'single-iml7272b') {
      c.pushCks();
      c.pushAll([ls.inputs.terminate, 'rst:manual']);
      return c.finish();
    }
    if (ls.model === 'single-ek86752b') {
      c.pushCks();
      if (!ek52IsFourInput(ls)) c.push(ls.inputs.terminate);
      c.push('ls:resetout');
      return c.finish();
    }
    c.pushCks();
    c.push(ls.model === 'dual-ek86707a' ? 'ter:manual' : 'cpv2:merge');
    c.push('rst:manual');
    return c.finish();
  }

  private visibleFrameSignals(c: ReturnType<AppStore['createSignalCollector']>): SignalTrace[] {
    const ls = this.state.project.levelShifter;
    const sim = this.state.project.simulation;
    const resolvedRst = sim
      ? resolveFrameRstSignal(sim.signals, sim.gpoSignals, this.state.frameRstSignalId).signal?.id
      : undefined;
    if (ls.model === 'single-iml7272b') {
      c.pushAll(['driver_tp:merge', 'ls:stv1', 'ls:stv2', 'ls:lc1', 'ls:lc2']);
      c.pushCks();
      c.pushAll([resolvedRst, 'pol:merge']);
      return c.finish(c.ordered.filter((s) => isClockOutput(s.id)));
    }
    if (ls.model === 'single-ek86752b') {
      c.pushAll(['driver_tp:merge', 'ls:stv1', 'ls:stv2', 'ls:resetout', 'ls:lc1', 'ls:lc2']);
      c.pushCks();
      c.pushAll([resolvedRst, 'pol:merge']);
      return c.finish(c.ordered.filter((s) => isClockOutput(s.id)));
    }
    if (ls.model === 'none') {
      c.pushAll(['driver_tp:merge', 'stv:merge', 'cpv1:merge', 'cpv2:merge', 'lc:merge', resolvedRst, 'pol:merge']);
      return c.finish();
    }
    c.pushAll(['driver_tp:merge', 'stv:merge']);
    c.pushCks();
    c.pushAll([resolvedRst, 'pol:merge']);
    return c.finish(c.ordered.filter((s) => isClockOutput(s.id)));
  }
}

function orderedSignals(signals: SignalTrace[]): SignalTrace[] {
  const byId = new Map(signals.map((signal) => [signal.id, signal]));
  const result: SignalTrace[] = [];
  const push = (id: string) => {
    const signal = byId.get(id);
    if (signal && !result.some((item) => item.id === signal.id)) result.push(signal);
  };
  [
    'driver_tp:raw', 'driver_tp:source', 'driver_tp:merge',
    'init_tp:raw', 'init_tp:source', 'init_tp:merge',
    'stv:raw', 'stv:merge',
    'cpv1:raw', 'cpv1:source', 'cpv1:merge',
    'cpv2:raw', 'cpv2:source', 'cpv2:merge',
    'ter:manual', 'lc:raw', 'lc:merge', 'pol:raw', 'pol:merge', 'rst:manual',
    'ls:stv1', 'ls:stv2', 'ls:resetout', 'ls:lc1', 'ls:lc2',
  ].forEach(push);
  signals
    .filter((signal) => isClockOutput(signal.id))
    .sort((a, b) => clockOutputIndex(a.id) - clockOutputIndex(b.id))
    .forEach((signal) => push(signal.id));
  for (const signal of signals) push(signal.id);
  return result;
}

function isClockOutput(id: string): boolean {
  return /^ck\d+$/i.test(id) || /^ls:clk\d+$/i.test(id);
}

function clockOutputIndex(id: string): number {
  const match = id.match(/(\d+)$/);
  return match ? Number(match[1]) : 999;
}

function lastItem<T>(items: T[]): T | undefined {
  return items.length > 0 ? items[items.length - 1] : undefined;
}

function formatDurationBrief(seconds: number | undefined): string {
  if (seconds === undefined || Number.isNaN(seconds)) return '-';
  const abs = Math.abs(seconds);
  if (abs < 1e-6) return `${(seconds * 1e9).toFixed(1)}ns`;
  if (abs < 1e-3) return `${(seconds * 1e6).toFixed(2)}us`;
  return `${(seconds * 1e3).toFixed(2)}ms`;
}

function edgesForSignal(base: SignalTrace, segments: SignalTrace['segments'], windowStart = 0): Edge[] {
  const edges: Edge[] = [];
  let prevLevel: 0 | 1 = segments.find((s) => s.start <= windowStart && s.end > windowStart)?.level ?? 0;
  for (const s of segments) {
    if (s.end <= windowStart) { prevLevel = s.level; continue; }
    if (s.start > windowStart && s.level !== prevLevel) {
      edges.push({
        id: `${base.id}@${s.start}:${s.level}`,
        signalId: base.id,
        signalName: base.name,
        at: s.start,
        edge: s.level ? 'rising' : 'falling',
        level: s.level,
        source: s.source,
        gpoIndex: base.sourceGpo,
      });
    }
    prevLevel = s.level;
  }
  return edges;
}
