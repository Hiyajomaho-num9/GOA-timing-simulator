import type { Edge, SignalTrace, TimingBase } from '../core/types';
import { countFramePulses } from '../core/frameMetrics';
import { formatCount4, formatDuration, formatPcnt } from '../core/time';

export type WaveformView = {
  start: number;
  end: number;
};

export type Rect = { x: number; y: number; w: number; h: number };

export type WaveformHitRow = {
  index: number;
  signal: SignalTrace;
  y1: number;
  y2: number;
  highY: number;
  lowY: number;
  gutterRect: Rect;
  hideRect: Rect;
};

export type WaveformHitMap = {
  width: number;
  height: number;
  plotLeft: number;
  plotWidth: number;
  top: number;
  rowH: number;
  scrollY: number;
  maxScrollY: number;
  contentHeight: number;
  viewportHeight: number;
  view: WaveformView;
  timing: TimingBase;
  edges: Array<Edge & { x: number; y1: number; y2: number }>;
  rows: WaveformHitRow[];
  scrollbarTrack?: Rect;
  scrollbarThumb?: Rect;
};

export type DeltaOverlay = {
  startAt: number;
  endAt: number;
  deltaPcnt: number;
  seconds: number;
  errorSeconds?: number;
  errorPcnt?: number;
  label?: string;
};

export type WaveformDrawOptions = {
  rowHeightMode?: 'auto' | 'compact' | 'normal' | 'tall';
  rowHeight?: number;
  scrollY?: number;
  hoverEdgeId?: string;
  hoverRowSignalId?: string;
  highlightedSignalId?: string;
  selectedEditEdgeId?: string;
  cursorAt?: number;
  cursorSignalName?: string;
  dragPreviewAt?: number;
  dragPreviewLabel?: string;
  dragPreviewSnapped?: boolean;
  showPulseCount?: boolean;
  selectedStartEdge?: Edge;
  selectedEndEdge?: Edge;
  deltaOverlay?: DeltaOverlay;
  boxZoom?: { startX: number; currentX: number };
  reorderDropIndex?: number;
  isEditMode?: boolean;
};

type WaveformLayout = {
  width: number;
  height: number;
  left: number;
  top: number;
  plotW: number;
  viewportH: number;
  rowH: number;
  scrollY: number;
  maxScrollY: number;
  contentH: number;
  amp: number;
  span: number;
  xOf: (t: number) => number;
};

type GridStep = {
  stepPcnt: number;
  kind: 'pcnt' | 'line' | 'frame';
};

export function computeAdaptiveGridStep(spanPcnt: number, plotWidth: number, timing: TimingBase): GridStep {
  const targetTicks = Math.max(4, Math.min(20, Math.floor(plotWidth / 108)));
  const minStep = spanPcnt / targetTicks;
  const linePcnt = Math.max(1, timing.pcntPerLine);
  const framePcnt = Math.max(1, linePcnt * timing.vtotal);

  if (minStep < linePcnt) {
    const pcntSteps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    for (const s of pcntSteps) {
      if (s >= minStep && s < linePcnt) return { stepPcnt: s, kind: 'pcnt' };
    }
    return { stepPcnt: linePcnt, kind: 'line' };
  }

  if (minStep < framePcnt) {
    const lineMults = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
    for (const m of lineMults) {
      if (m * linePcnt >= minStep && m * linePcnt < framePcnt) {
        return { stepPcnt: m * linePcnt, kind: 'line' };
      }
    }
    return { stepPcnt: framePcnt, kind: 'frame' };
  }

  const frameMults = [1, 2, 5, 10, 20, 50, 100];
  for (const m of frameMults) {
    if (m * framePcnt >= minStep) return { stepPcnt: m * framePcnt, kind: 'frame' };
  }
  return { stepPcnt: Math.ceil(minStep / framePcnt) * framePcnt, kind: 'frame' };
}

export function drawWaveform(
  canvas: HTMLCanvasElement,
  signals: SignalTrace[],
  timing: TimingBase | undefined,
  view: WaveformView | undefined,
  options: WaveformDrawOptions = {},
): WaveformHitMap | undefined {
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  canvas.width = Math.max(1, Math.floor(width * dpr));
  canvas.height = Math.max(1, Math.floor(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.fillStyle = '#080c11';
  ctx.fillRect(0, 0, width, height);

  if (!timing || !view || signals.length === 0) {
    drawEmpty(ctx, width, height, '拖入或导入 .xlsx / .xls（支持 MTK 加密文件），波形即刻显示');
    return undefined;
  }

  const layout = waveformLayout(width, height, signals.length, view, options);
  const hitEdges: WaveformHitMap['edges'] = [];
  const hitRows: WaveformHitRow[] = [];

  // 1. Draw adaptive vertical grid inside plot area (bounded to <= ~25 strokes even in 120F!)
  drawAdaptiveGrid(ctx, layout, view, timing);

  // 2. Clipped scrollable channel area
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, layout.top, width, layout.viewportH);
  ctx.clip();

  for (let i = 0; i < signals.length; i += 1) {
    const rowY = layout.top + i * layout.rowH - layout.scrollY;
    if (rowY + layout.rowH < layout.top - 4 || rowY > height + 4) continue;
    drawSignalRow(ctx, signals[i], i, rowY, layout, view, timing, options, hitRows, hitEdges);
  }

  // Delta measurement shaded band + A/B vertical guide lines inside plot clip
  drawCursorBandAndLines(ctx, layout, view, options);

  // Free cursor / drag preview / box zoom
  if (options.cursorAt !== undefined) {
    drawVerticalGuide(ctx, layout.xOf(options.cursorAt), layout, '#d9b55c', [2, 5], 1);
  }
  if (options.dragPreviewAt !== undefined) {
    const color = options.dragPreviewSnapped ? '#f59e0b' : '#f0b26a';
    drawVerticalGuide(ctx, layout.xOf(options.dragPreviewAt), layout, color, [6, 3], 1.8);
  }
  if (options.boxZoom) {
    drawBoxZoom(ctx, layout, view, timing, options.boxZoom);
  }

  // Reorder insertion bar
  if (options.reorderDropIndex !== undefined) {
    const dropY = layout.top + options.reorderDropIndex * layout.rowH - layout.scrollY;
    ctx.strokeStyle = '#6cc7e6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(4, dropY);
    ctx.lineTo(layout.left - 4, dropY);
    ctx.stroke();
  }

  ctx.restore();

  // 3. Draw delta dimension arrow + pill badge above signals (clipped to plot X)
  if (options.deltaOverlay) {
    drawDeltaArrowBanner(ctx, layout, options.deltaOverlay);
  }

  // 4. Draw sticky top X-axis time ruler (never obscured by scrolling rows)
  drawRulerHeader(ctx, layout, view, timing, options);

  // 5. Draw vertical scrollbar when scrollable
  const scrollbar = drawScrollbar(ctx, layout);

  return {
    width,
    height,
    plotLeft: layout.left,
    plotWidth: layout.plotW,
    top: layout.top,
    rowH: layout.rowH,
    scrollY: layout.scrollY,
    maxScrollY: layout.maxScrollY,
    contentHeight: layout.contentH,
    viewportHeight: layout.viewportH,
    view,
    timing,
    edges: hitEdges,
    rows: hitRows,
    scrollbarTrack: scrollbar?.track,
    scrollbarThumb: scrollbar?.thumb,
  };
}

function resolveRowHeight(viewportH: number, signalCount: number, options: WaveformDrawOptions): number {
  const mode = options.rowHeightMode ?? (options.rowHeight !== undefined ? 'normal' : 'auto');
  if (mode === 'auto') {
    const minAuto = 38;
    const effectiveSlots = Math.max(3, signalCount);
    const fitted = viewportH / effectiveSlots;
    return Math.max(minAuto, fitted);
  }
  if (mode === 'compact') return 34;
  if (mode === 'tall') return 66;
  return Math.max(26, Math.min(200, options.rowHeight ?? 46));
}

function waveformLayout(
  width: number,
  height: number,
  signalCount: number,
  view: WaveformView,
  options: WaveformDrawOptions,
): WaveformLayout {
  const left = options.showPulseCount ? 286 : 236;
  const top = 46;
  const rightPad = 14;
  const viewportH = Math.max(60, height - top);
  const rowH = resolveRowHeight(viewportH, signalCount, options);
  const contentH = signalCount * rowH;
  const maxScrollY = Math.max(0, contentH - viewportH);
  const scrollY = Math.max(0, Math.min(maxScrollY, options.scrollY ?? 0));
  const plotW = Math.max(100, width - left - rightPad);
  const span = Math.max(1, view.end - view.start);
  return {
    width,
    height,
    left,
    top,
    plotW,
    viewportH,
    rowH,
    scrollY,
    maxScrollY,
    contentH,
    amp: Math.max(8, Math.min(38, rowH * 0.28)),
    span,
    xOf: (t) => left + ((t - view.start) / span) * plotW,
  };
}

function drawAdaptiveGrid(
  ctx: CanvasRenderingContext2D,
  layout: WaveformLayout,
  view: WaveformView,
  timing: TimingBase,
): void {
  // Gutter background
  ctx.fillStyle = '#0c121a';
  ctx.fillRect(0, layout.top, layout.left, layout.viewportH);
  ctx.strokeStyle = '#1f2b38';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(layout.left + 0.5, layout.top);
  ctx.lineTo(layout.left + 0.5, layout.height);
  ctx.stroke();

  const { stepPcnt } = computeAdaptiveGridStep(layout.span, layout.plotW, timing);
  const first = Math.ceil(view.start / stepPcnt) * stepPcnt;
  const framePcnt = timing.pcntPerLine * timing.vtotal;

  ctx.save();
  ctx.beginPath();
  ctx.rect(layout.left, layout.top, layout.plotW, layout.viewportH);
  ctx.clip();

  ctx.strokeStyle = '#17212d';
  ctx.lineWidth = 1;
  ctx.beginPath();
  let count = 0;
  for (let t = first; t <= view.end && count < 64; t += stepPcnt, count += 1) {
    const x = Math.round(layout.xOf(t)) + 0.5;
    ctx.moveTo(x, layout.top);
    ctx.lineTo(x, layout.height);
  }
  ctx.stroke();

  // Frame boundary highlights (VSYNC)
  if (framePcnt > 0) {
    const firstFrame = Math.ceil(view.start / framePcnt) * framePcnt;
    const frameSpanCount = Math.ceil((view.end - firstFrame) / framePcnt);
    if (frameSpanCount <= 40) {
      ctx.strokeStyle = 'rgba(108, 199, 230, 0.24)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (let t = firstFrame; t <= view.end; t += framePcnt) {
        const x = Math.round(layout.xOf(t)) + 0.5;
        ctx.moveTo(x, layout.top);
        ctx.lineTo(x, layout.height);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

function drawRulerHeader(
  ctx: CanvasRenderingContext2D,
  layout: WaveformLayout,
  view: WaveformView,
  timing: TimingBase,
  options: WaveformDrawOptions,
): void {
  // Top ruler bar background
  ctx.fillStyle = '#0d1520';
  ctx.fillRect(0, 0, layout.width, layout.top);
  ctx.strokeStyle = '#253344';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, layout.top - 0.5);
  ctx.lineTo(layout.width, layout.top - 0.5);
  ctx.moveTo(layout.left + 0.5, 0);
  ctx.lineTo(layout.left + 0.5, layout.top);
  ctx.stroke();

  // Left corner header summary
  ctx.fillStyle = '#9bb1c9';
  ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const spanSec = layout.span * timing.pcntSeconds;
  ctx.fillText(`SPAN ${formatDuration(spanSec)}`, 12, 18);
  ctx.fillStyle = '#73889e';
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(options.isEditMode ? 'MODE: 边沿微调 (E)' : 'MODE: 浏览/测量 (V)', 12, 36);

  // Ruler ticks
  const { stepPcnt, kind } = computeAdaptiveGridStep(layout.span, layout.plotW, timing);
  const first = Math.ceil(view.start / stepPcnt) * stepPcnt;
  const framePcnt = timing.pcntPerLine * timing.vtotal;

  ctx.save();
  ctx.beginPath();
  ctx.rect(layout.left, 0, layout.plotW, layout.top);
  ctx.clip();

  let count = 0;
  for (let t = first; t <= view.end && count < 64; t += stepPcnt, count += 1) {
    const x = Math.round(layout.xOf(t)) + 0.5;
    ctx.strokeStyle = '#3c4f66';
    ctx.beginPath();
    ctx.moveTo(x, layout.top - 8);
    ctx.lineTo(x, layout.top);
    ctx.stroke();

    const primary = formatRulerPrimary(t, kind, timing, framePcnt);
    const secondary = formatDuration(t * timing.pcntSeconds);
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = '#d3e3f4';
    ctx.fillText(primary, x + 5, 18);
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = '#788fa8';
    ctx.fillText(secondary, x + 5, 35);
  }

  // Ruler pills for A / B / drag preview
  if (options.selectedStartEdge) {
    drawRulerBadge(ctx, layout.xOf(options.selectedStartEdge.at), layout, 'A', '#e6b84d', '#141920');
  }
  if (options.selectedEndEdge) {
    drawRulerBadge(ctx, layout.xOf(options.selectedEndEdge.at), layout, 'B', '#6cc7e6', '#0a141d');
  }
  if (options.dragPreviewAt !== undefined) {
    const text = options.dragPreviewLabel ?? formatPcnt(options.dragPreviewAt, timing.pcntPerLine);
    drawRulerBadge(ctx, layout.xOf(options.dragPreviewAt), layout, text, options.dragPreviewSnapped ? '#f59e0b' : '#e6a55e', '#10151c');
  }

  ctx.restore();
}

function formatRulerPrimary(t: number, kind: GridStep['kind'], timing: TimingBase, framePcnt: number): string {
  if (kind === 'frame') {
    const f = Math.round(t / framePcnt);
    return `F${f}`;
  }
  if (kind === 'line') {
    if (t >= framePcnt) {
      const f = Math.floor(t / framePcnt);
      const l = Math.floor((t - f * framePcnt) / timing.pcntPerLine);
      return `F${f}.L${l}`;
    }
    return `L${Math.round(t / timing.pcntPerLine)}`;
  }
  const l = Math.floor(t / timing.pcntPerLine);
  const p = Math.round(t - l * timing.pcntPerLine);
  return `L${l}.P${p}`;
}

function drawRulerBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  layout: WaveformLayout,
  label: string,
  bg: string,
  fg: string,
): void {
  if (x < layout.left - 30 || x > layout.left + layout.plotW + 30) return;
  ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const tw = ctx.measureText(label).width;
  const bw = tw + 10;
  const bx = Math.max(layout.left + 2, Math.min(layout.left + layout.plotW - bw - 2, x - bw / 2));
  ctx.fillStyle = bg;
  roundRect(ctx, bx, 2, bw, 16, 4);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.fillText(label, bx + 5, 13);
}

function drawSignalRow(
  ctx: CanvasRenderingContext2D,
  signal: SignalTrace,
  index: number,
  y: number,
  layout: WaveformLayout,
  view: WaveformView,
  timing: TimingBase,
  options: WaveformDrawOptions,
  hitRows: WaveformHitRow[],
  hitEdges: WaveformHitMap['edges'],
): void {
  const centerY = y + layout.rowH / 2;
  const highY = centerY - layout.amp;
  const lowY = centerY + layout.amp;
  const isHighlighted = options.highlightedSignalId === signal.id;
  const isHovered = options.hoverRowSignalId === signal.id;

  // Row background (subtle zebra + highlight)
  if (isHighlighted) {
    ctx.fillStyle = 'rgba(108, 199, 230, 0.11)';
    ctx.fillRect(0, y, layout.width, layout.rowH);
  } else if (isHovered) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    ctx.fillRect(0, y, layout.width, layout.rowH);
  } else if (index % 2 === 1) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.014)';
    ctx.fillRect(0, y, layout.width, layout.rowH);
  }

  // Row divider
  ctx.strokeStyle = '#151e29';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, y + layout.rowH - 0.5);
  ctx.lineTo(layout.width, y + layout.rowH - 0.5);
  ctx.stroke();

  const hideRect: Rect = { x: layout.left - 24, y: y + Math.floor((layout.rowH - 18) / 2), w: 18, h: 18 };
  const gutterRect: Rect = { x: 0, y, w: layout.left, h: layout.rowH };
  hitRows.push({ index, signal, y1: y, y2: y + layout.rowH, highY, lowY, gutterRect, hideRect });

  // Gutter left color bar + drag grip + name
  const color = signal.color ?? '#7fa6bd';
  ctx.fillStyle = color;
  ctx.fillRect(0, y + 4, 3, layout.rowH - 8);

  // Drag grip dots
  ctx.fillStyle = isHovered ? '#7289a3' : '#314153';
  const gx = 8;
  const gy = centerY - 5;
  for (let r = 0; r < 3; r += 1) {
    ctx.fillRect(gx, gy + r * 4, 2, 2);
    ctx.fillRect(gx + 4, gy + r * 4, 2, 2);
  }

  // Channel label
  const fontSize = layout.rowH >= 74 ? 15 : layout.rowH >= 52 ? 14 : layout.rowH <= 32 ? 12 : 13;
  ctx.font = `${isHighlighted ? '700 ' : ''}${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.fillStyle = isHighlighted ? '#f4f8fc' : '#d8e4f2';
  const maxLabelW = layout.left - 48;
  const framePcnt = timing.pcntPerLine * timing.vtotal;
  const rawLabel = options.showPulseCount
    ? `${signal.name} · +${countPositivePulses(signal, framePcnt)}${signal.summary ? ` ${signal.summary}` : ''}`
    : signal.name;
  ctx.fillText(truncateText(ctx, rawLabel, maxLabelW), 20, centerY + Math.round(fontSize * 0.36));

  // Hover hide button (×)
  if (isHovered || isHighlighted) {
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(ctx, hideRect.x, hideRect.y, hideRect.w, hideRect.h, 4);
    ctx.fill();
    ctx.fillStyle = '#8fa4bc';
    ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText('×', hideRect.x + 5, hideRect.y + 13);
  }

  // Plot trace clipped to plot X
  ctx.save();
  ctx.beginPath();
  ctx.rect(layout.left, y, layout.plotW, layout.rowH);
  ctx.clip();

  // Baseline
  ctx.strokeStyle = '#1b2736';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(layout.left, lowY + 0.5);
  ctx.lineTo(layout.left + layout.plotW, lowY + 0.5);
  ctx.stroke();

  // High-level soft fill under pulses for instant readability
  ctx.fillStyle = hexWithAlpha(color, 0.085);
  for (const seg of signal.segments) {
    if (seg.level !== 1 || seg.end < view.start || seg.start > view.end) continue;
    const sx = layout.xOf(Math.max(seg.start, view.start));
    const ex = layout.xOf(Math.min(seg.end, view.end));
    if (ex > sx) ctx.fillRect(sx, highY, ex - sx, lowY - highY);
  }

  // Crisp digital waveform polyline
  ctx.strokeStyle = color;
  ctx.lineWidth = signal.kind === 'ck' ? 1.85 : 1.6;
  ctx.beginPath();
  let started = false;
  for (const seg of signal.segments) {
    if (seg.end < view.start || seg.start > view.end) continue;
    const sx = layout.xOf(Math.max(seg.start, view.start));
    const ex = layout.xOf(Math.min(seg.end, view.end));
    const yy = seg.level ? highY : lowY;
    if (started) ctx.lineTo(sx, yy);
    else {
      ctx.moveTo(sx, yy);
      started = true;
    }
    ctx.lineTo(ex, yy);
  }
  ctx.stroke();
  ctx.lineWidth = 1;

  // Edge hitboxes & highlights
  for (const edge of signal.edges) {
    if (edge.at < view.start || edge.at > view.end) continue;
    const x = layout.xOf(edge.at);
    hitEdges.push({ ...edge, x, y1: y, y2: y + layout.rowH });

    const isHover = edge.id === options.hoverEdgeId;
    const isStart = edge.id === options.selectedStartEdge?.id;
    const isEnd = edge.id === options.selectedEndEdge?.id;
    const isEditSel = edge.id === options.selectedEditEdgeId;

    if (isHover || isStart || isEnd || isEditSel) {
      const markerColor = isEditSel ? '#f59e0b' : isStart ? '#e6b84d' : isEnd ? '#6cc7e6' : '#a8c6d8';
      ctx.fillStyle = markerColor;
      ctx.fillRect(x - 2, highY - 3, 4, lowY - highY + 6);
      ctx.beginPath();
      ctx.arc(x, centerY, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawCursorBandAndLines(
  ctx: CanvasRenderingContext2D,
  layout: WaveformLayout,
  _view: WaveformView,
  options: WaveformDrawOptions,
): void {
  const startEdge = options.selectedStartEdge;
  const endEdge = options.selectedEndEdge;

  if (startEdge && endEdge) {
    const x1 = layout.xOf(startEdge.at);
    const x2 = layout.xOf(endEdge.at);
    const minX = Math.max(layout.left, Math.min(x1, x2));
    const maxX = Math.min(layout.left + layout.plotW, Math.max(x1, x2));
    if (maxX > minX) {
      ctx.fillStyle = 'rgba(108, 199, 230, 0.075)';
      ctx.fillRect(minX, layout.top, maxX - minX, layout.viewportH);
    }
  }
  if (startEdge) drawVerticalGuide(ctx, layout.xOf(startEdge.at), layout, '#e6b84d', [4, 4], 1.25);
  if (endEdge) drawVerticalGuide(ctx, layout.xOf(endEdge.at), layout, '#6cc7e6', [4, 4], 1.25);
}

function drawDeltaArrowBanner(ctx: CanvasRenderingContext2D, layout: WaveformLayout, delta: DeltaOverlay): void {
  const xA = layout.xOf(delta.startAt);
  const xB = layout.xOf(delta.endAt);
  const clampedA = Math.max(layout.left, Math.min(layout.left + layout.plotW, xA));
  const clampedB = Math.max(layout.left, Math.min(layout.left + layout.plotW, xB));
  const y = layout.top + 16;

  ctx.save();
  ctx.beginPath();
  ctx.rect(layout.left, layout.top, layout.plotW, 44);
  ctx.clip();

  // Horizontal double-arrow line
  ctx.strokeStyle = '#6cc7e6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(clampedA, y);
  ctx.lineTo(clampedB, y);
  ctx.stroke();

  // Arrowheads if gap > 16px
  if (Math.abs(clampedB - clampedA) > 16) {
    const leftX = Math.min(clampedA, clampedB);
    const rightX = Math.max(clampedA, clampedB);
    ctx.fillStyle = '#6cc7e6';
    ctx.beginPath();
    ctx.moveTo(leftX, y);
    ctx.lineTo(leftX + 6, y - 3.5);
    ctx.lineTo(leftX + 6, y + 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(rightX, y);
    ctx.lineTo(rightX - 6, y - 3.5);
    ctx.lineTo(rightX - 6, y + 3.5);
    ctx.closePath();
    ctx.fill();
  }

  // Pill readout centered between A and B
  const errStr = delta.errorPcnt !== undefined
    ? `  |  err ${delta.errorPcnt === 0 ? '0' : `${delta.errorPcnt > 0 ? '+' : ''}${delta.errorPcnt}P (${formatDuration(delta.errorSeconds)})`}`
    : '';
  const text = `${delta.label ? `${delta.label} ` : ''}ΔT = ${formatDuration(delta.seconds)} (${delta.deltaPcnt}p)${errStr}`;
  ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const tw = ctx.measureText(text).width;
  const bw = tw + 18;
  const midX = (clampedA + clampedB) / 2;
  const bx = Math.max(layout.left + 8, Math.min(layout.left + layout.plotW - bw - 8, midX - bw / 2));
  ctx.fillStyle = 'rgba(10, 22, 34, 0.94)';
  roundRect(ctx, bx, y - 11, bw, 22, 6);
  ctx.fill();
  ctx.strokeStyle = '#6cc7e6';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#e7f4fb';
  ctx.fillText(text, bx + 9, y + 4);
  ctx.restore();
}

function drawVerticalGuide(
  ctx: CanvasRenderingContext2D,
  x: number,
  layout: WaveformLayout,
  color: string,
  dash: number[],
  lineWidth: number,
): void {
  if (x < layout.left || x > layout.left + layout.plotW) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x + 0.5, layout.top);
  ctx.lineTo(x + 0.5, layout.height);
  ctx.stroke();
  ctx.restore();
}

function drawBoxZoom(
  ctx: CanvasRenderingContext2D,
  layout: WaveformLayout,
  view: WaveformView,
  timing: TimingBase,
  box: { startX: number; currentX: number },
): void {
  const x1 = Math.max(layout.left, Math.min(layout.left + layout.plotW, Math.min(box.startX, box.currentX)));
  const x2 = Math.max(layout.left, Math.min(layout.left + layout.plotW, Math.max(box.startX, box.currentX)));
  if (x2 - x1 < 2) return;
  ctx.save();
  ctx.fillStyle = 'rgba(108, 199, 230, 0.16)';
  ctx.fillRect(x1, layout.top, x2 - x1, layout.viewportH);
  ctx.strokeStyle = '#6cc7e6';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x1 + 0.5, layout.top + 0.5, x2 - x1, layout.viewportH - 1);

  const p1 = Math.round(view.start + ((x1 - layout.left) / layout.plotW) * layout.span);
  const p2 = Math.round(view.start + ((x2 - layout.left) / layout.plotW) * layout.span);
  const label = `框选放大: ${formatDuration((p2 - p1) * timing.pcntSeconds)} (${p2 - p1}p)`;
  ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const tw = ctx.measureText(label).width + 14;
  const bx = Math.max(layout.left + 6, Math.min(layout.left + layout.plotW - tw - 6, (x1 + x2) / 2 - tw / 2));
  ctx.fillStyle = 'rgba(8, 18, 28, 0.92)';
  roundRect(ctx, bx, layout.top + 42, tw, 22, 5);
  ctx.fill();
  ctx.fillStyle = '#9ee2f7';
  ctx.fillText(label, bx + 7, layout.top + 57);
  ctx.restore();
}

function drawScrollbar(ctx: CanvasRenderingContext2D, layout: WaveformLayout): { track: Rect; thumb: Rect } | undefined {
  if (layout.maxScrollY <= 0) return undefined;
  const track: Rect = { x: layout.width - 10, y: layout.top + 4, w: 6, h: Math.max(24, layout.viewportH - 8) };
  const ratio = layout.viewportH / layout.contentH;
  const thumbH = Math.max(26, Math.round(track.h * ratio));
  const thumbY = track.y + Math.round((layout.scrollY / layout.maxScrollY) * (track.h - thumbH));
  const thumb: Rect = { x: track.x, y: thumbY, w: track.w, h: thumbH };

  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  roundRect(ctx, track.x, track.y, track.w, track.h, 3);
  ctx.fill();
  ctx.fillStyle = 'rgba(143, 183, 198, 0.45)';
  roundRect(ctx, thumb.x, thumb.y, thumb.w, thumb.h, 3);
  ctx.fill();
  return { track, thumb };
}

export type MinimapHit = {
  width: number;
  height: number;
  thumbLeft: number;
  thumbRight: number;
  totalPcnt: number;
};

export function drawMinimap(
  canvas: HTMLCanvasElement,
  view: WaveformView | undefined,
  totalPcnt: number,
  timing: TimingBase | undefined,
  options: { startAt?: number; endAt?: number; isFrame120?: boolean } = {},
): MinimapHit | undefined {
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  canvas.width = Math.max(1, Math.floor(width * dpr));
  canvas.height = Math.max(1, Math.floor(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.fillStyle = '#090f17';
  ctx.fillRect(0, 0, width, height);

  if (!view || !timing || totalPcnt <= 0) return undefined;

  // Frame ticks on minimap
  const framePcnt = timing.pcntPerLine * timing.vtotal;
  const frameCount = Math.max(1, Math.round(totalPcnt / framePcnt));
  ctx.strokeStyle = '#1b2837';
  ctx.lineWidth = 1;
  const frameStep = frameCount > 30 ? 10 : frameCount > 10 ? 2 : 1;
  for (let f = frameStep; f < frameCount; f += frameStep) {
    const x = Math.round(((f * framePcnt) / totalPcnt) * width) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 2);
    ctx.lineTo(x, height - 2);
    ctx.stroke();
  }

  // Cursor ticks
  if (options.startAt !== undefined) {
    const x = (options.startAt / totalPcnt) * width;
    ctx.fillStyle = '#e6b84d';
    ctx.fillRect(x - 1, 2, 2, height - 4);
  }
  if (options.endAt !== undefined) {
    const x = (options.endAt / totalPcnt) * width;
    ctx.fillStyle = '#6cc7e6';
    ctx.fillRect(x - 1, 2, 2, height - 4);
  }

  // Viewport thumb
  const rawLeft = (view.start / totalPcnt) * width;
  const rawRight = (view.end / totalPcnt) * width;
  const minW = 14;
  let thumbLeft = rawLeft;
  let thumbRight = rawRight;
  if (thumbRight - thumbLeft < minW) {
    const mid = (rawLeft + rawRight) / 2;
    thumbLeft = Math.max(0, Math.min(width - minW, mid - minW / 2));
    thumbRight = thumbLeft + minW;
  }

  ctx.fillStyle = 'rgba(108, 199, 230, 0.22)';
  roundRect(ctx, thumbLeft, 3, thumbRight - thumbLeft, height - 6, 4);
  ctx.fill();
  ctx.strokeStyle = '#6cc7e6';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Left & right resize grips on thumb
  ctx.fillStyle = '#a8e3f5';
  ctx.fillRect(thumbLeft + 2, 7, 2, height - 14);
  ctx.fillRect(thumbRight - 4, 7, 2, height - 14);

  // Subtle range text on right
  const rangeText = `${formatPcnt(view.start, timing.pcntPerLine)} → ${formatPcnt(view.end, timing.pcntPerLine)} (${formatCount4(Math.round(((view.end - view.start) / totalPcnt) * 100)).replace(/^0+/, '') || '<1'}%)`;
  ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillStyle = '#879cb3';
  const tw = ctx.measureText(rangeText).width;
  ctx.fillText(rangeText, Math.max(8, width - tw - 10), height - 10);

  return { width, height, thumbLeft, thumbRight, totalPcnt };
}

function countPositivePulses(signal: SignalTrace, framePcnt?: number): number {
  return countFramePulses(signal, framePcnt);
}

function drawEmpty(ctx: CanvasRenderingContext2D, width: number, height: number, message: string): void {
  ctx.fillStyle = '#7d92a8';
  ctx.font = '14px system-ui, -apple-system, sans-serif';
  const tw = ctx.measureText(message).width;
  ctx.fillText(message, Math.max(24, (width - tw) / 2), Math.max(60, height / 2));
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let end = text.length;
  while (end > 3 && ctx.measureText(text.slice(0, end) + '…').width > maxW) end -= 1;
  return text.slice(0, end) + '…';
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(127, 166, 189, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
