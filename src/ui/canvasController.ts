import {
  draggedEntryPosition,
  offsetEntryPosition,
  snapEntryPositionToValidPcnt,
} from '../core/entryEdits';
import { parseTargetSeconds } from '../core/measurements';
import { formatCount4, formatDuration, formatPcnt } from '../core/time';
import type { Edge, SignalTrace } from '../core/types';
import type { AppStore, DraggableEdgeTarget } from '../state/store';
import { edgeLabel, htmlAttr, htmlText } from './domUtils';
import {
  drawMinimap,
  drawWaveform,
  type DeltaOverlay,
  type MinimapHit,
  type WaveformHitMap,
} from './waveformCanvas';

type CanvasDragState =
  | { mode: 'pan'; x: number; start: number; end: number }
  | { mode: 'box-zoom'; startX: number; currentX: number }
  | { mode: 'edge'; x: number; edge: Edge; target: DraggableEdgeTarget; originAt: number; previewAt: number; snapped: boolean }
  | { mode: 'reorder'; signalId: string; startY: number; dropIndex: number }
  | { mode: 'scrollbar'; startY: number; originScrollY: number };

type MinimapDragState =
  | { mode: 'pan'; startX: number; originStart: number; originEnd: number }
  | { mode: 'resize-left'; originEnd: number }
  | { mode: 'resize-right'; originStart: number };

export type CanvasController = {
  draw(): void;
  nudgeSelectedEdge(deltaPcnt: number): boolean;
  getHitMap(): WaveformHitMap | undefined;
};

export function mountCanvasController(root: HTMLElement, store: AppStore): CanvasController {
  const canvas = root.querySelector<HTMLCanvasElement>('#waveCanvas')!;
  const minimapCanvas = root.querySelector<HTMLCanvasElement>('#minimapCanvas')!;
  const frameStatsBar = root.querySelector<HTMLElement>('#frameStatsBar')!;
  const quickDeltaBar = root.querySelector<HTMLElement>('#quickDeltaBar')!;
  const cursorStrip = root.querySelector<HTMLElement>('#edgeCursor')!;

  let hitMap: WaveformHitMap | undefined;
  let minimapHit: MinimapHit | undefined;
  let hoverRowSignalId: string | undefined;
  let drag: CanvasDragState | undefined;
  let dragMoved = false;
  let minimapDrag: MinimapDragState | undefined;

  function resolvePair(): { startEdge?: Edge; endEdge?: Edge; delta?: DeltaOverlay } {
    const active = store.activeMeasurement();
    const startEdge = active?.startEdge ?? store.edgeById(store.state.selectedStartEdge);
    const endEdge = active?.endEdge ?? store.edgeById(store.state.selectedEndEdge);
    const timing = store.state.project.timing;
    if (!startEdge || !endEdge || !timing) return { startEdge, endEdge };
    const deltaPcnt = endEdge.at - startEdge.at;
    const seconds = deltaPcnt * timing.pcntSeconds;

    let errorSeconds: number | undefined = active?.errorSeconds;
    let errorPcnt: number | undefined = active?.errorPcnt;
    if (!active && store.state.quickTargetInput.trim()) {
      const targetSec = parseTargetSeconds(store.state.quickTargetInput, timing);
      if (targetSec !== undefined) {
        errorSeconds = seconds - targetSec;
        errorPcnt = Math.round(errorSeconds / timing.pcntSeconds);
      }
    }
    return {
      startEdge,
      endEdge,
      delta: {
        startAt: startEdge.at,
        endAt: endEdge.at,
        deltaPcnt,
        seconds,
        errorSeconds,
        errorPcnt,
        label: active?.id,
      },
    };
  }

  function draw(): void {
    // Update 1F stats bar BEFORE measuring canvas rect so layout height is exact on the very first frame.
    renderFrameStatsBar();
    const pixelWidth = Math.max(1, Math.floor(canvas.getBoundingClientRect().width || 1));
    if (store.state.viewMode === 'frame120') {
      store.requestFrame120Signals(pixelWidth);
    }
    const { startEdge, endEdge, delta } = resolvePair();
    const timing = store.state.project.timing;
    const signals = store.visibleSignalsForMode();

    hitMap = drawWaveform(canvas, signals, timing, store.state.view, {
      rowHeightMode: store.state.rowHeightMode,
      scrollY: store.state.scrollY,
      hoverEdgeId: store.state.hoverEdge?.id,
      hoverRowSignalId,
      highlightedSignalId: store.state.highlightedSignalId,
      selectedEditEdgeId: store.state.selectedEditEdge?.id,
      cursorAt: store.state.snapEnabled ? undefined : store.state.cursorPoint?.at,
      cursorSignalName: store.state.cursorPoint?.signalName,
      dragPreviewAt: drag?.mode === 'edge' ? drag.previewAt : undefined,
      dragPreviewSnapped: drag?.mode === 'edge' ? drag.snapped : false,
      dragPreviewLabel:
        drag?.mode === 'edge' && timing
          ? `${drag.target.gpo.group} e${drag.target.entry.index} ${formatPcnt(drag.previewAt, timing.pcntPerLine)}${drag.snapped ? ' (避让盲区)' : ''}`
          : undefined,
      showPulseCount: store.state.viewMode === 'frame1' || store.state.viewMode === 'frame120',
      selectedStartEdge: startEdge,
      selectedEndEdge: endEdge,
      deltaOverlay: delta,
      boxZoom: drag?.mode === 'box-zoom' ? { startX: drag.startX, currentX: drag.currentX } : undefined,
      reorderDropIndex: drag?.mode === 'reorder' ? drag.dropIndex : undefined,
      isEditMode: store.state.interactionMode === 'edit',
    });

    if (hitMap) store.state.scrollY = hitMap.scrollY;

    minimapHit = drawMinimap(minimapCanvas, store.state.view, store.viewTotalPcnt(), timing, {
      startAt: startEdge?.at,
      endAt: endEdge?.at,
      isFrame120: store.state.viewMode === 'frame120',
    });

    updateCursorStyle();
    renderCursorStrip();
    renderQuickDeltaBar(startEdge, endEdge, delta);
  }

  function updateCursorStyle(): void {
    if (drag?.mode === 'pan') { canvas.style.cursor = 'grabbing'; return; }
    if (drag?.mode === 'edge') { canvas.style.cursor = 'ew-resize'; return; }
    if (drag?.mode === 'box-zoom') { canvas.style.cursor = 'zoom-in'; return; }
    if (drag?.mode === 'reorder') { canvas.style.cursor = 'ns-resize'; return; }
    if (store.state.interactionMode === 'edit' && store.state.hoverEdge && store.draggableEdgeTarget(store.state.hoverEdge)) {
      canvas.style.cursor = 'ew-resize';
      return;
    }
    canvas.style.cursor = store.state.snapEnabled ? 'crosshair' : 'cell';
  }

  function renderCursorStrip(): void {
    const t = store.state.project.timing;
    if (!t) {
      cursorStrip.textContent = '导入 .xlsx / .xls 后：左键拖平移 · 点击设 A/B 测 ΔT · Shift+拖框选放大 · Alt+拖或切「微调」改边沿';
      cursorStrip.className = 'cursorStrip';
      return;
    }
    if (drag?.mode === 'edge') {
      const next = computeDraggedPosition(drag);
      const e = drag.target.entry;
      const delta = drag.previewAt - drag.originAt;
      cursorStrip.textContent = `改写 ${drag.target.gpo.group} entry${e.index}：L${formatCount4(e.lcnt)}.P${formatCount4(e.pcnt)} → L${formatCount4(next.lcnt)}.P${formatCount4(next.pcnt)} (${delta >= 0 ? '+' : ''}${delta}p)${drag.snapped ? ' [已自动避开 MT9603 PCNT 盲区]' : ''}`;
      cursorStrip.className = 'cursorStrip editing';
      return;
    }
    if (store.state.hoverEdge) {
      const editable = store.draggableEdgeTarget(store.state.hoverEdge);
      const roleHint = store.state.interactionMode === 'edit'
        ? editable ? '左键拖动改值 / 点击后 ←→ 微调' : '此边沿非 GPO entry（只读）'
        : editable ? '点击设 A/B 游标 · 按住 Alt 可直接拖动改值' : '点击设 A/B 游标';
      cursorStrip.textContent = `吸附 ${edgeLabel(store.state.hoverEdge, t)}  ·  ${roleHint}`;
      cursorStrip.className = `cursorStrip ${editable ? 'editable' : 'active'}`;
      return;
    }
    if (store.state.cursorPoint && !store.state.snapEnabled) {
      cursorStrip.textContent = `自由点 ${edgeLabel(store.state.cursorPoint, t)}  ·  点击设 A/B 游标`;
      cursorStrip.className = 'cursorStrip active';
      return;
    }
    cursorStrip.textContent = store.state.interactionMode === 'edit'
      ? '微调模式 (E)：拖动边沿直接改寄存器 · 点击边沿后 ←→ (±1p) / Shift+←→ (±10p) 微调 · Ctrl+Z 撤销'
      : '浏览/测量模式 (V)：左键拖平移 · 点击波形放 A/B 游标直接浮出 ΔT 修正条 · Shift+拖框选放大 · 滚轮缩放';
    cursorStrip.className = 'cursorStrip';
  }

  // ---------- 1F Frame TP & STV↓ → RST↑/↓ (L1 / L2) Telemetry Bar ----------
  frameStatsBar.innerHTML = `
    <div class="fStatGroup">
      <button type="button" id="fStatTpBtn" class="fStatChip" title="点击高亮 Driver_TP 信号">
        <span class="fStatKey">1F TP</span>
        <strong id="fStatTpVal" class="fStatVal">—</strong>
        <span id="fStatTpSub" class="fStatSub"></span>
      </button>
      <button type="button" id="fStatL1Btn" class="fStatChip accent" title="STV 下降沿到 RST 上升沿的 TP 脉冲数（点击跳转到 RST↑）">
        <span class="fStatKey">L1 (STV↓→RST↑)</span>
        <strong id="fStatL1Val" class="fStatVal">—</strong>
        <span id="fStatL1Sub" class="fStatSub"></span>
      </button>
      <button type="button" id="fStatL2Btn" class="fStatChip accent" title="STV 下降沿到 RST 下降沿的 TP 脉冲数（点击跳转到 RST↓）">
        <span class="fStatKey">L2 (STV↓→RST↓)</span>
        <strong id="fStatL2Val" class="fStatVal">—</strong>
        <span id="fStatL2Sub" class="fStatSub"></span>
      </button>
      <span id="fStatRstW" class="fStatChip static" title="RST 脉宽跨越的 TP 脉冲数 (L2 - L1)">
        <span class="fStatKey">RST 宽</span>
        <strong id="fStatRstWVal" class="fStatVal">—</strong>
        <span id="fStatRstWSub" class="fStatSub"></span>
      </span>
    </div>
    <label class="fStatRstPick" title="选择用于计算 L1 / L2 的 RST / BLNK 信号">
      <span>RST 源</span>
      <select id="fStatRstSelect"></select>
    </label>`;

  const fStatTpBtn = frameStatsBar.querySelector<HTMLButtonElement>('#fStatTpBtn')!;
  const fStatTpVal = frameStatsBar.querySelector<HTMLElement>('#fStatTpVal')!;
  const fStatTpSub = frameStatsBar.querySelector<HTMLElement>('#fStatTpSub')!;
  const fStatL1Btn = frameStatsBar.querySelector<HTMLButtonElement>('#fStatL1Btn')!;
  const fStatL1Val = frameStatsBar.querySelector<HTMLElement>('#fStatL1Val')!;
  const fStatL1Sub = frameStatsBar.querySelector<HTMLElement>('#fStatL1Sub')!;
  const fStatL2Btn = frameStatsBar.querySelector<HTMLButtonElement>('#fStatL2Btn')!;
  const fStatL2Val = frameStatsBar.querySelector<HTMLElement>('#fStatL2Val')!;
  const fStatL2Sub = frameStatsBar.querySelector<HTMLElement>('#fStatL2Sub')!;
  const fStatRstWVal = frameStatsBar.querySelector<HTMLElement>('#fStatRstWVal')!;
  const fStatRstWSub = frameStatsBar.querySelector<HTMLElement>('#fStatRstWSub')!;
  const fStatRstSelect = frameStatsBar.querySelector<HTMLSelectElement>('#fStatRstSelect')!;

  let lastFrameRstOptionsSig = '';
  let cachedMetrics: ReturnType<AppStore['frameTpRstMetrics']> | undefined;

  function jumpToPcntZoomed(at: number | undefined, signalId?: string): void {
    const t = store.state.project.timing;
    if (at === undefined || !t) return;
    if (signalId) store.state.highlightedSignalId = signalId;
    const half = Math.max(t.pcntPerLine * 3, Math.round(t.pcntPerLine * 5));
    store.setView(at - half, at + half);
    store.emit('canvas');
  }

  fStatTpBtn.addEventListener('click', () => {
    if (!cachedMetrics?.tpSignalId) return;
    store.state.highlightedSignalId =
      store.state.highlightedSignalId === cachedMetrics.tpSignalId ? undefined : cachedMetrics.tpSignalId;
    store.emit('canvas');
  });
  fStatL1Btn.addEventListener('click', () => jumpToPcntZoomed(cachedMetrics?.rstRiseAt, cachedMetrics?.rstSignalId));
  fStatL2Btn.addEventListener('click', () => jumpToPcntZoomed(cachedMetrics?.rstFallAt, cachedMetrics?.rstSignalId));
  fStatRstSelect.addEventListener('change', () => {
    store.setFrameRstSignal(fStatRstSelect.value || undefined);
  });

  function renderFrameStatsBar(): void {
    const t = store.state.project.timing;
    if (store.state.viewMode !== 'frame1' || !t) {
      frameStatsBar.hidden = true;
      cachedMetrics = undefined;
      return;
    }
    const m = store.frameTpRstMetrics();
    cachedMetrics = m;
    if (!m) {
      frameStatsBar.hidden = true;
      return;
    }
    frameStatsBar.hidden = false;

    // Populate RST source options only when available signals change (keeps <select> focus rock-solid)
    const sim = store.state.project.simulation;
    const allCands = [
      ...(sim?.signals ?? []).filter((s) => s.id === 'ls:resetout' || s.id === 'rst:manual'),
      ...(sim?.gpoSignals ?? []).filter((s) => s.edges.length > 0),
    ];
    const seenIds = new Set<string>();
    const uniqueCands = allCands.filter((s) => {
      if (seenIds.has(s.id)) return false;
      seenIds.add(s.id);
      return true;
    });
    const autoLabel = m.rstAutoDetected && m.rstSignalName ? `自动 (${m.rstSignalName})` : '自动识别';
    const optSig = `${autoLabel}|${uniqueCands.map((s) => `${s.id}:${s.name}`).join(',')}`;
    if (optSig !== lastFrameRstOptionsSig) {
      lastFrameRstOptionsSig = optSig;
      fStatRstSelect.innerHTML =
        `<option value="">${htmlText(autoLabel)}</option>` +
        uniqueCands
          .map((s) => `<option value="${htmlAttr(s.id)}">${htmlText(s.name)}</option>`)
          .join('');
    }
    const desiredVal = store.state.frameRstSignalId ?? '';
    if (fStatRstSelect.value !== desiredVal) fStatRstSelect.value = desiredVal;

    // 1. TP total
    fStatTpVal.textContent = m.tpCount > 0 ? `${m.tpCount}` : '0';
    fStatTpSub.textContent = m.tpPulsesPerLine !== undefined ? `${m.tpPulsesPerLine}/L` : '';
    fStatTpBtn.title = m.tpSignalName
      ? `${m.tpSignalName} 单帧共 ${m.tpCount} 个 TP 脉冲（Vtotal=${t.vtotal}）`
      : '未检测到 Driver_TP 信号';

    // 2. L1 (STV↓ → RST↑)
    if (m.l1 !== undefined) {
      fStatL1Val.textContent = `${m.l1} TP`;
      fStatL1Sub.textContent = m.rstRiseAt !== undefined ? formatPcnt(m.rstRiseAt, t.pcntPerLine) : '';
      const riseHint = m.l1ByRise !== undefined && m.l1ByRise !== m.l1 ? `（TP上升沿口径: ${m.l1ByRise}）` : '';
      fStatL1Btn.title = `STV↓ ${m.stvFallAt !== undefined ? formatPcnt(m.stvFallAt, t.pcntPerLine) : '-'} → RST↑ ${m.rstRiseAt !== undefined ? formatPcnt(m.rstRiseAt, t.pcntPerLine) : '-'} · ${formatDuration(m.l1Seconds)} ${riseHint}（点击跳转查看 RST↑）`;
      fStatL1Btn.disabled = false;
    } else {
      fStatL1Val.textContent = '—';
      fStatL1Sub.textContent = !m.rstSignalId ? '未选RST' : m.stvFallAt === undefined ? '无STV↓' : '无RST↑';
      fStatL1Btn.title = '需同时具备 STV 下降沿、RST 上升沿与 TP 信号才能计算 L1';
      fStatL1Btn.disabled = true;
    }

    // 3. L2 (STV↓ → RST↓)
    if (m.l2 !== undefined) {
      fStatL2Val.textContent = `${m.l2} TP`;
      fStatL2Sub.textContent = m.rstFallAt !== undefined ? formatPcnt(m.rstFallAt, t.pcntPerLine) : '';
      const riseHint = m.l2ByRise !== undefined && m.l2ByRise !== m.l2 ? `（TP上升沿口径: ${m.l2ByRise}）` : '';
      fStatL2Btn.title = `STV↓ ${m.stvFallAt !== undefined ? formatPcnt(m.stvFallAt, t.pcntPerLine) : '-'} → RST↓ ${m.rstFallAt !== undefined ? formatPcnt(m.rstFallAt, t.pcntPerLine) : '-'} · ${formatDuration(m.l2Seconds)} ${riseHint}（点击跳转查看 RST↓）`;
      fStatL2Btn.disabled = false;
    } else {
      fStatL2Val.textContent = '—';
      fStatL2Sub.textContent = !m.rstSignalId ? '未选RST' : m.stvFallAt === undefined ? '无STV↓' : '无RST↓';
      fStatL2Btn.title = '需同时具备 STV 下降沿、RST 下降沿与 TP 信号才能计算 L2';
      fStatL2Btn.disabled = true;
    }

    // 4. RST pulse width (L2 - L1)
    if (m.rstWidthTp !== undefined) {
      fStatRstWVal.textContent = `${m.rstWidthTp} TP`;
      fStatRstWSub.textContent = formatDuration(m.rstWidthSeconds);
    } else if (m.rstWidthSeconds !== undefined) {
      fStatRstWVal.textContent = formatDuration(m.rstWidthSeconds);
      fStatRstWSub.textContent = '';
    } else {
      fStatRstWVal.textContent = '—';
      fStatRstWSub.textContent = '';
    }
  }

  // Mount #quickDeltaBar DOM once so #quickTargetInput NEVER loses focus or becomes stale.
  quickDeltaBar.innerHTML = `
    <div class="qDeltaSummary">
      <span class="qTagA">A</span><span id="qPosA" class="qPos"></span>
      <span class="qArrow">→</span>
      <span class="qTagB">B</span><span id="qPosB" class="qPos"></span>
      <strong id="qDeltaVal" class="qDeltaVal"></strong>
    </div>
    <div class="qDeltaActions">
      <input id="quickTargetInput" type="text" placeholder="目标 如 3us / 445pcnt" />
      <span id="quickErrBadge" class="qErrBadge"></span>
      <button id="quickFixEndBtn" class="qFixBtn" type="button"></button>
      <button id="quickFixStartBtn" class="qFixBtn" type="button"></button>
      <button id="quickSaveBtn" type="button" title="保存到右侧测量表">存为 Tn</button>
      <button id="quickClearBtn" type="button" title="清除 A/B 游标 (Esc)">×</button>
    </div>`;
  const qPosA = quickDeltaBar.querySelector<HTMLElement>('#qPosA')!;
  const qPosB = quickDeltaBar.querySelector<HTMLElement>('#qPosB')!;
  const qDeltaVal = quickDeltaBar.querySelector<HTMLElement>('#qDeltaVal')!;
  const qTargetInput = quickDeltaBar.querySelector<HTMLInputElement>('#quickTargetInput')!;
  const qErrBadge = quickDeltaBar.querySelector<HTMLElement>('#quickErrBadge')!;
  const qFixEndBtn = quickDeltaBar.querySelector<HTMLButtonElement>('#quickFixEndBtn')!;
  const qFixStartBtn = quickDeltaBar.querySelector<HTMLButtonElement>('#quickFixStartBtn')!;
  const qSaveBtn = quickDeltaBar.querySelector<HTMLButtonElement>('#quickSaveBtn')!;
  const qClearBtn = quickDeltaBar.querySelector<HTMLButtonElement>('#quickClearBtn')!;

  qTargetInput.addEventListener('input', () => {
    const active = store.activeMeasurement();
    if (active) {
      const idx = store.state.project.measurements.findIndex((m) => m.id === active.id);
      if (idx >= 0) store.updateMeasurementTarget(idx, qTargetInput.value);
    } else {
      store.state.quickTargetInput = qTargetInput.value;
      draw();
    }
  });
  qTargetInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !qFixEndBtn.disabled && !qFixEndBtn.hidden) {
      qFixEndBtn.click();
    }
  });
  qFixEndBtn.addEventListener('click', () => applyQuickFix('end'));
  qFixStartBtn.addEventListener('click', () => applyQuickFix('start'));
  qSaveBtn.addEventListener('click', () => {
    store.saveCursorPairAsMeasurement(store.state.quickTargetInput);
  });
  qClearBtn.addEventListener('click', () => {
    store.state.activeMeasurementId = undefined;
    store.clearTransientCursors();
    store.emit('measurements', 'canvas');
  });

  function renderQuickDeltaBar(startEdge?: Edge, endEdge?: Edge, delta?: DeltaOverlay): void {
    const t = store.state.project.timing;
    if (!startEdge || !endEdge || !delta || !t) {
      quickDeltaBar.hidden = true;
      return;
    }
    quickDeltaBar.hidden = false;
    const active = store.activeMeasurement();
    const targetInputVal = active
      ? (store.state.project.measurements.find((m) => m.id === active.id)?.targetInput ?? '')
      : store.state.quickTargetInput;
    const startTarget = store.draggableEdgeTarget(startEdge);
    const endTarget = store.draggableEdgeTarget(endEdge);
    const sameEntry = Boolean(
      startTarget && endTarget && startTarget.gpo.index === endTarget.gpo.index && startTarget.entry.index === endTarget.entry.index,
    );
    const canFix = delta.errorPcnt !== undefined && delta.errorPcnt !== 0 && !sameEntry;
    const fixEndDelta = delta.errorPcnt !== undefined ? -delta.errorPcnt : 0;
    const fixStartDelta = delta.errorPcnt ?? 0;

    qPosA.textContent = formatPcnt(startEdge.at, t.pcntPerLine);
    qPosB.textContent = formatPcnt(endEdge.at, t.pcntPerLine);
    qDeltaVal.textContent = `ΔT = ${formatDuration(delta.seconds)} (${delta.deltaPcnt}p)`;
    if (document.activeElement !== qTargetInput && qTargetInput.value !== targetInputVal) {
      qTargetInput.value = targetInputVal;
    }
    qSaveBtn.hidden = Boolean(active);

    if (delta.errorPcnt === undefined) {
      qErrBadge.textContent = '';
      qErrBadge.className = 'qErrBadge';
    } else if (delta.errorPcnt === 0) {
      qErrBadge.textContent = '✓ 已命中';
      qErrBadge.className = 'qErrBadge ok';
    } else {
      qErrBadge.textContent = `差 ${formatDuration(Math.abs(delta.errorSeconds ?? 0))} (${delta.errorPcnt > 0 ? '+' : ''}${delta.errorPcnt}p)`;
      qErrBadge.className = 'qErrBadge warn';
    }

    qFixEndBtn.hidden = !endTarget;
    qFixEndBtn.disabled = !canFix;
    if (endTarget) {
      qFixEndBtn.textContent = `修终点 ${endTarget.gpo.code}.e${endTarget.entry.index} (${fixEndDelta >= 0 ? '+' : ''}${fixEndDelta}p)`;
    }

    qFixStartBtn.hidden = !startTarget;
    qFixStartBtn.disabled = !canFix;
    if (startTarget) {
      qFixStartBtn.textContent = `修起点 ${startTarget.gpo.code}.e${startTarget.entry.index} (${fixStartDelta >= 0 ? '+' : ''}${fixStartDelta}p)`;
    }
  }

  function applyQuickFix(endpoint: 'start' | 'end'): void {
    const t = store.state.project.timing;
    const { startEdge, endEdge, delta } = resolvePair();
    if (!t || !startEdge || !endEdge || !delta || delta.errorPcnt === undefined || delta.errorPcnt === 0) return;
    const edge = endpoint === 'end' ? endEdge : startEdge;
    const target = store.draggableEdgeTarget(edge);
    if (!target) {
      store.notify('warn', '该边沿不是可写的 GPO entry');
      return;
    }
    const deltaPcnt = endpoint === 'end' ? -delta.errorPcnt : delta.errorPcnt;
    const next = offsetEntryPosition(target.entry, deltaPcnt, t);
    try {
      const before = { lcnt: target.entry.lcnt, pcnt: target.entry.pcnt };
      const label = `${target.gpo.group} e${target.entry.index} 快速修正 ${deltaPcnt >= 0 ? '+' : ''}${deltaPcnt}p`;
      if (store.mutateEntry(target.gpo.index, target.entry.index, next, label)) {
        store.state.selectedGpo = target.gpo.index;
        // Re-anchor cursor to the moved edge so user immediately sees ΔT hit Target!
        const newAt = edge.at + deltaPcnt;
        const movedEdge = store.signalById(edge.signalId)?.edges.find((e) => Math.abs(e.at - newAt) <= 1 && e.level === edge.level);
        if (movedEdge) {
          if (endpoint === 'end') store.state.selectedEndEdge = movedEdge.id;
          else store.state.selectedStartEdge = movedEdge.id;
        }
        store.emit('inspector', 'canvas');
        store.notify(
          'ok',
          `已修正 ${target.gpo.group} e${target.entry.index}：L${before.lcnt}.P${before.pcnt} → L${next.lcnt}.P${next.pcnt} (${deltaPcnt >= 0 ? '+' : ''}${deltaPcnt}p)`,
        );
      }
    } catch (error) {
      store.showModal('无法应用修正（超出硬件限制）', htmlText(error instanceof Error ? error.message : String(error)));
    }
  }

  function nearestEdgeAt(x: number, y: number, radius: number): Edge | undefined {
    if (!hitMap) return undefined;
    let best: { edge: Edge; dist: number } | undefined;
    for (const edge of hitMap.edges) {
      const verticalGap = y < edge.y1 ? edge.y1 - y : y > edge.y2 ? y - edge.y2 : 0;
      if (verticalGap > Math.max(8, radius * 0.8)) continue;
      const dist = Math.hypot(Math.abs(edge.x - x), verticalGap);
      if (dist <= radius && (!best || dist < best.dist)) best = { edge, dist };
    }
    if (best) return best.edge;
    if (store.state.viewMode === 'frame120' && x >= hitMap.plotLeft && x <= hitMap.plotLeft + hitMap.plotWidth) {
      const row = hitMap.rows.find((r) => y >= r.y1 && y <= r.y2);
      if (!row) return undefined;
      const span = hitMap.view.end - hitMap.view.start;
      const at = Math.round(hitMap.view.start + ((x - hitMap.plotLeft) / hitMap.plotWidth) * span);
      const radiusPcnt = Math.max(1, Math.round((radius / hitMap.plotWidth) * span));
      return store.requestWorkerNearestEdge(row.signal.id, at, radiusPcnt);
    }
    return undefined;
  }

  function previewPointAt(x: number, y: number): Edge | undefined {
    const timing = store.state.project.timing;
    if (!hitMap || !timing) return undefined;
    if (x < hitMap.plotLeft || x > hitMap.plotLeft + hitMap.plotWidth) return undefined;
    const row = hitMap.rows.find((item) => y >= item.y1 && y <= item.y2);
    if (!row) return undefined;
    const total = store.viewTotalPcnt();
    const span = hitMap.view.end - hitMap.view.start;
    const at = Math.max(0, Math.min(total, Math.round(hitMap.view.start + ((x - hitMap.plotLeft) / hitMap.plotWidth) * span)));
    const level = levelAt(row.signal, at);
    return {
      id: `preview:${row.signal.id}@${at}`,
      signalId: row.signal.id,
      signalName: row.signal.name,
      at,
      edge: 'point',
      level,
      source: 'manual-point',
      gpoIndex: row.signal.sourceGpo,
    };
  }

  function computeDraggedPosition(d: Extract<CanvasDragState, { mode: 'edge' }>) {
    const t = store.state.project.timing!;
    const raw = draggedEntryPosition(d.target.gpo, d.target.entry, t, d.previewAt, d.target.periodStart);
    const dir: -1 | 0 | 1 = d.previewAt > d.originAt ? 1 : d.previewAt < d.originAt ? -1 : 0;
    const snapped = snapEntryPositionToValidPcnt(raw, t, dir);
    d.snapped = snapped.snapped;
    return snapped.position;
  }

  function nudgeSelectedEdge(deltaPcnt: number): boolean {
    const edge = store.state.selectedEditEdge;
    const t = store.state.project.timing;
    if (!edge || !t) return false;
    const target = store.draggableEdgeTarget(edge);
    if (!target) return false;
    const rawNext = offsetEntryPosition(target.entry, deltaPcnt, t);
    const dir: -1 | 0 | 1 = deltaPcnt > 0 ? 1 : deltaPcnt < 0 ? -1 : 0;
    const snapped = snapEntryPositionToValidPcnt(rawNext, t, dir).position;
    try {
      const label = `微调 ${target.gpo.group} e${target.entry.index} (${deltaPcnt >= 0 ? '+' : ''}${deltaPcnt}p)`;
      if (store.mutateEntry(target.gpo.index, target.entry.index, snapped, label)) {
        const expectedAt = target.periodStart
          + (target.gpo.repeatMode === 1 ? target.entry.frameCount * t.pcntPerLine * t.vtotal : 0)
          + snapped.lcnt * t.pcntPerLine + snapped.pcnt;
        const moved = store.signalById(edge.signalId)?.edges.find((e) => Math.abs(e.at - expectedAt) <= 1 && e.level === edge.level);
        if (moved) store.state.selectedEditEdge = moved;
        store.notify('ok', `${target.gpo.group} e${target.entry.index} → L${snapped.lcnt}.P${snapped.pcnt}`, 1800);
        return true;
      }
    } catch (error) {
      store.notify('warn', error instanceof Error ? error.message : String(error));
    }
    return false;
  }

  // ---------- Main Canvas Events ----------

  canvas.addEventListener('wheel', (event) => {
    if (!hitMap || !store.state.view) return;
    event.preventDefault();
    const inGutter = event.offsetX < hitMap.plotLeft;
    if (inGutter || event.altKey) {
      // Vertical scroll over channel list (or Alt+wheel anywhere)
      store.state.scrollY = Math.max(0, Math.min(hitMap.maxScrollY, store.state.scrollY + event.deltaY * 0.8));
      draw();
      return;
    }
    // Horizontal zoom around cursor — ONLY redraws canvas, ZERO DOM rebuild!
    const anchorRatio = (event.offsetX - hitMap.plotLeft) / hitMap.plotWidth;
    const factor = event.deltaY < 0 ? 0.8 : 1.25;
    store.zoomView(factor, anchorRatio);
  }, { passive: false });

  canvas.addEventListener('mousedown', (event) => {
    if (!hitMap || !store.state.view) return;
    dragMoved = false;

    // 1. Vertical scrollbar click/drag
    if (hitMap.scrollbarTrack && inRect(event.offsetX, event.offsetY, expandRect(hitMap.scrollbarTrack, 5))) {
      if (hitMap.scrollbarThumb && inRect(event.offsetX, event.offsetY, expandRect(hitMap.scrollbarThumb, 5))) {
        drag = { mode: 'scrollbar', startY: event.clientY, originScrollY: store.state.scrollY };
      } else {
        const ratio = (event.offsetY - hitMap.scrollbarTrack.y) / hitMap.scrollbarTrack.h;
        store.state.scrollY = Math.max(0, Math.min(hitMap.maxScrollY, ratio * hitMap.maxScrollY));
        draw();
      }
      return;
    }

    // 2. Left channel gutter interactions (hide button / drag reorder / select)
    if (event.offsetX < hitMap.plotLeft && event.offsetY >= hitMap.top) {
      const row = hitMap.rows.find((r) => event.offsetY >= r.y1 && event.offsetY <= r.y2);
      if (!row) return;
      if (inRect(event.offsetX, event.offsetY, row.hideRect)) {
        store.toggleChannelHidden(row.signal.id);
        store.notify('info', `已隐藏通道 ${row.signal.name}（可在「通道」中恢复）`, 2200);
        return;
      }
      drag = { mode: 'reorder', signalId: row.signal.id, startY: event.clientY, dropIndex: row.index };
      return;
    }

    // 3. Middle click or Shift+Left drag = Box Zoom
    if (event.button === 1 || (event.button === 0 && event.shiftKey)) {
      event.preventDefault();
      drag = { mode: 'box-zoom', startX: event.offsetX, currentX: event.offsetX };
      return;
    }

    if (event.button !== 0) return;

    // 4. Edit mode OR Alt+Left drag = Edge Drag on editable edge
    const allowEdgeDrag = store.state.interactionMode === 'edit' || event.altKey;
    if (allowEdgeDrag) {
      const edge = nearestEdgeAt(event.offsetX, event.offsetY, store.state.snapRadius);
      const target = edge ? store.draggableEdgeTarget(edge) : undefined;
      if (edge && target) {
        drag = { mode: 'edge', x: event.clientX, edge, target, originAt: edge.at, previewAt: edge.at, snapped: false };
        return;
      }
    }

    // 5. Default: Smooth pan!
    drag = { mode: 'pan', x: event.clientX, start: store.state.view.start, end: store.state.view.end };
  });

  window.addEventListener('mousemove', (event) => {
    if (!drag || !hitMap || !store.state.project.timing) return;
    if (drag.mode === 'scrollbar') {
      const dy = event.clientY - drag.startY;
      const trackSpan = Math.max(1, (hitMap.scrollbarTrack?.h ?? 100) - (hitMap.scrollbarThumb?.h ?? 24));
      store.state.scrollY = Math.max(0, Math.min(hitMap.maxScrollY, drag.originScrollY + (dy / trackSpan) * hitMap.maxScrollY));
      draw();
      return;
    }
    if (drag.mode === 'reorder') {
      if (Math.abs(event.clientY - drag.startY) > 5) dragMoved = true;
      const rect = canvas.getBoundingClientRect();
      const relY = event.clientY - rect.top - hitMap.top + store.state.scrollY;
      const totalRows = store.visibleSignalsForMode().length;
      drag.dropIndex = Math.max(0, Math.min(totalRows - 1, Math.floor(relY / hitMap.rowH)));
      draw();
      return;
    }
    if (drag.mode === 'box-zoom') {
      const rect = canvas.getBoundingClientRect();
      drag.currentX = event.clientX - rect.left;
      if (Math.abs(drag.currentX - drag.startX) > 4) dragMoved = true;
      draw();
      return;
    }

    const span = hitMap.view.end - hitMap.view.start;
    const dx = event.clientX - drag.x;
    if (Math.abs(dx) > 3) dragMoved = true;
    const delta = Math.round((dx / hitMap.plotWidth) * span);
    if (drag.mode === 'edge') {
      drag.previewAt = store.clampAbsPcnt(drag.originAt + delta);
      computeDraggedPosition(drag);
      draw();
    } else if (drag.mode === 'pan') {
      store.setView(drag.start - delta, drag.end - delta);
      draw();
    }
  });

  window.addEventListener('mouseup', () => {
    if (!drag) return;
    const finished = drag;
    drag = undefined;

    if (finished.mode === 'box-zoom' && dragMoved && hitMap) {
      const x1 = Math.max(hitMap.plotLeft, Math.min(hitMap.plotLeft + hitMap.plotWidth, Math.min(finished.startX, finished.currentX)));
      const x2 = Math.max(hitMap.plotLeft, Math.min(hitMap.plotLeft + hitMap.plotWidth, Math.max(finished.startX, finished.currentX)));
      if (x2 - x1 > 6) {
        const span = hitMap.view.end - hitMap.view.start;
        const nextStart = hitMap.view.start + ((x1 - hitMap.plotLeft) / hitMap.plotWidth) * span;
        const nextEnd = hitMap.view.start + ((x2 - hitMap.plotLeft) / hitMap.plotWidth) * span;
        store.setView(nextStart, nextEnd);
      }
      draw();
      return;
    }

    if (finished.mode === 'reorder') {
      const visible = store.visibleSignalsForMode();
      if (dragMoved) {
        const target = visible[finished.dropIndex];
        if (target && target.id !== finished.signalId) {
          store.reorderChannel(finished.signalId, target.id);
        }
      } else {
        // Click on channel gutter: highlight channel & locate GPO (never hijacks tab!)
        const sig = visible.find((s) => s.id === finished.signalId);
        if (sig) {
          store.state.highlightedSignalId = sig.id;
          if (sig.sourceGpo !== undefined) {
            store.state.selectedGpo = sig.sourceGpo;
            store.emit('inspector', 'canvas');
          } else {
            draw();
          }
        }
      }
      return;
    }

    if (finished.mode === 'edge' && dragMoved && store.state.project.timing) {
      const next = computeDraggedPosition(finished);
      const { gpo, entry } = finished.target;
      const before = { lcnt: entry.lcnt, pcnt: entry.pcnt };
      try {
        const label = `拖动 ${gpo.group} e${entry.index} L${before.lcnt}.P${before.pcnt}→L${next.lcnt}.P${next.pcnt}`;
        if (store.mutateEntry(gpo.index, entry.index, next, label)) {
          store.state.selectedGpo = gpo.index;
          store.notify('ok', `已更新 ${gpo.group} e${entry.index} → L${next.lcnt}.P${next.pcnt}${finished.snapped ? '（已避让盲区）' : ''}`);
        } else {
          draw();
        }
      } catch (error) {
        store.notify('error', error instanceof Error ? error.message : String(error));
        draw();
      }
      return;
    }

    draw();
  });

  canvas.addEventListener('mousemove', (event) => {
    if (drag || !hitMap) return;
    const row = hitMap.rows.find((r) => event.offsetY >= r.y1 && event.offsetY <= r.y2);
    const nextHoverRow = row?.signal.id;
    const inPlot = event.offsetX >= hitMap.plotLeft && event.offsetY >= hitMap.top;
    const edge = inPlot && store.state.snapEnabled ? nearestEdgeAt(event.offsetX, event.offsetY, store.state.snapRadius) : undefined;
    const point = inPlot && !store.state.snapEnabled ? previewPointAt(event.offsetX, event.offsetY) : undefined;
    if (
      hoverRowSignalId === nextHoverRow
      && store.state.hoverEdge?.id === edge?.id
      && store.state.cursorPoint?.at === point?.at
      && store.state.cursorPoint?.signalId === point?.signalId
    ) return;
    hoverRowSignalId = nextHoverRow;
    store.state.hoverEdge = edge;
    store.state.cursorPoint = point;
    draw();
  });

  canvas.addEventListener('mouseleave', () => {
    hoverRowSignalId = undefined;
    store.state.hoverEdge = undefined;
    store.state.cursorPoint = undefined;
    draw();
  });

  canvas.addEventListener('click', (event) => {
    if (dragMoved) {
      dragMoved = false;
      return;
    }
    if (!hitMap || event.offsetX < hitMap.plotLeft || event.offsetY < hitMap.top) return;

    const edge = store.state.snapEnabled
      ? nearestEdgeAt(event.offsetX, event.offsetY, store.state.snapRadius)
      : commitManualPoint(event.offsetX, event.offsetY);
    if (!edge) return;

    // In Edit mode, clicking an editable edge selects it for ←/→ fine nudging!
    if (store.state.interactionMode === 'edit') {
      const target = store.draggableEdgeTarget(edge);
      if (target) {
        store.state.selectedEditEdge = edge;
        store.state.selectedGpo = target.gpo.index;
        store.state.highlightedSignalId = edge.signalId;
        store.emit('inspector', 'canvas');
        store.notify('info', `已选中 ${target.gpo.group} e${target.entry.index}：按 ←/→ 微调 ±1p，Shift+←/→ ±10p`, 2600);
        return;
      }
    }

    // Place A / B measurement cursor WITHOUT forcibly switching activeTab!
    store.state.activeMeasurementId = undefined;
    if (!store.state.selectedStartEdge || (store.state.selectedStartEdge && store.state.selectedEndEdge)) {
      store.state.selectedStartEdge = edge.id;
      store.state.selectedEndEdge = undefined;
      store.state.quickTargetInput = '';
    } else {
      store.state.selectedEndEdge = edge.id;
    }
    draw();
  });

  function commitManualPoint(x: number, y: number): Edge | undefined {
    const preview = previewPointAt(x, y);
    if (!preview) return undefined;
    const edge: Edge = { ...preview, id: `manual:${preview.signalId}@${preview.at}:${Date.now()}` };
    store.state.project.manualEdges = [...(store.state.project.manualEdges ?? []), edge].slice(-200);
    return edge;
  }

  // ---------- Minimap Drag / Pan / Resize Events ----------

  minimapCanvas.addEventListener('mousedown', (event) => {
    if (!minimapHit || !store.state.view) return;
    const x = event.offsetX;
    const { thumbLeft, thumbRight, width, totalPcnt } = minimapHit;
    if (Math.abs(x - thumbLeft) <= 7) {
      minimapDrag = { mode: 'resize-left', originEnd: store.state.view.end };
    } else if (Math.abs(x - thumbRight) <= 7) {
      minimapDrag = { mode: 'resize-right', originStart: store.state.view.start };
    } else if (x >= thumbLeft && x <= thumbRight) {
      minimapDrag = { mode: 'pan', startX: event.clientX, originStart: store.state.view.start, originEnd: store.state.view.end };
    } else {
      const targetCenter = (x / width) * totalPcnt;
      const half = (store.state.view.end - store.state.view.start) / 2;
      store.setView(targetCenter - half, targetCenter + half);
      draw();
      minimapDrag = { mode: 'pan', startX: event.clientX, originStart: store.state.view.start, originEnd: store.state.view.end };
    }
  });

  window.addEventListener('mousemove', (event) => {
    if (!minimapDrag || !minimapHit) return;
    const rect = minimapCanvas.getBoundingClientRect();
    const { width, totalPcnt } = minimapHit;
    if (minimapDrag.mode === 'pan') {
      const deltaPcnt = Math.round(((event.clientX - minimapDrag.startX) / width) * totalPcnt);
      store.setView(minimapDrag.originStart + deltaPcnt, minimapDrag.originEnd + deltaPcnt);
    } else if (minimapDrag.mode === 'resize-left') {
      const nextStart = Math.round(((event.clientX - rect.left) / width) * totalPcnt);
      store.setView(Math.min(nextStart, minimapDrag.originEnd - 20), minimapDrag.originEnd);
    } else {
      const nextEnd = Math.round(((event.clientX - rect.left) / width) * totalPcnt);
      store.setView(minimapDrag.originStart, Math.max(nextEnd, minimapDrag.originStart + 20));
    }
    draw();
  });

  window.addEventListener('mouseup', () => {
    minimapDrag = undefined;
  });

  window.addEventListener('resize', () => draw());

  return {
    draw,
    nudgeSelectedEdge,
    getHitMap: () => hitMap,
  };
}

function levelAt(signal: SignalTrace, at: number): 0 | 1 {
  return signal.segments.find((s) => s.start <= at && s.end > at)?.level ?? 0;
}

function inRect(x: number, y: number, r: { x: number; y: number; w: number; h: number }): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

function expandRect(r: { x: number; y: number; w: number; h: number }, pad: number) {
  return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
}
