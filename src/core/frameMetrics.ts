import type { SignalTrace, TimingBase } from './types';

export type FrameTpRstMetrics = {
  tpSignalId?: string;
  tpSignalName?: string;
  tpCount: number;
  tpPulsesPerLine?: number;
  stvSignalId?: string;
  stvSignalName?: string;
  stvFallAt?: number;
  rstSignalId?: string;
  rstSignalName?: string;
  rstAutoDetected: boolean;
  rstRiseAt?: number;
  rstFallAt?: number;
  /** Number of TP pulses (by TP falling edge) from STV falling edge to RST rising edge. */
  l1?: number;
  /** Number of TP pulses (by TP falling edge) from STV falling edge to RST falling edge. */
  l2?: number;
  /** Number of TP pulses spanned by the RST high pulse (L2 - L1, wrap-aware). */
  rstWidthTp?: number;
  l1Seconds?: number;
  l2Seconds?: number;
  rstWidthSeconds?: number;
  /** Cross-check counts using TP rising edges (differs by 1 only if STV↓ lands inside a TP high pulse). */
  l1ByRise?: number;
  l2ByRise?: number;
  wrappedAroundFrame?: boolean;
};

const RST_NAME_RE = /(?:^|[^a-z])(rst|reset|blnk|blank)(?:[^a-z]|$)|rst|reset|blnk/i;

/**
 * Count positive pulses of a signal within a single frame [0, framePcnt).
 * Properly counts a pulse that wraps across the frame boundary ([0..a] + [b..framePcnt]) as 1 pulse instead of 2.
 */
export function countFramePulses(signal: SignalTrace, framePcnt?: number): number {
  const segs = framePcnt !== undefined
    ? signal.segments.filter((s) => s.start < framePcnt && s.end > 0)
    : signal.segments;
  const highs = segs.filter((s) => s.level === 1);
  if (highs.length <= 1 || framePcnt === undefined) return highs.length;
  const startsAtZero = highs[0].start <= 0;
  const endsAtFrame = highs[highs.length - 1].end >= framePcnt;
  return startsAtZero && endsAtFrame ? highs.length - 1 : highs.length;
}

/**
 * Resolve the best RST / BLNK signal for 1F L1/L2 analysis.
 * Priority: explicit user override -> LS RESETOUT -> mapped RST -> auto-matched RST/RESET/BLNK GPO.
 */
export function resolveFrameRstSignal(
  signals: SignalTrace[],
  gpoSignals: SignalTrace[],
  preferredRstId?: string,
): { signal?: SignalTrace; autoDetected: boolean } {
  const all = [...signals, ...gpoSignals];
  if (preferredRstId) {
    const manual = all.find((s) => s.id === preferredRstId);
    if (manual) return { signal: manual, autoDetected: false };
  }
  const byId = (id: string) => all.find((s) => s.id === id);
  const lsReset = byId('ls:resetout');
  if (lsReset && lsReset.edges.length > 0) return { signal: lsReset, autoDetected: true };
  const mappedRst = byId('rst:manual');
  if (mappedRst && mappedRst.edges.length > 0) return { signal: mappedRst, autoDetected: true };

  // Auto-detect any GPO named RST / RESET / BLNK (prefer non-flat output/merge over raw)
  const candidates = all.filter(
    (s) =>
      s.edges.length > 0 &&
      !s.id.startsWith('driver_tp:') &&
      !s.id.startsWith('init_tp:') &&
      !s.id.startsWith('stv:') &&
      RST_NAME_RE.test(`${s.id} ${s.name}`),
  );
  if (candidates.length > 0) {
    const preferred =
      candidates.find((s) => /:merge$|:out$/i.test(s.id)) ??
      candidates.find((s) => /:raw$/i.test(s.id)) ??
      candidates[0];
    return { signal: preferred, autoDetected: true };
  }
  // Fall back to flat ls:resetout / rst:manual if present so UI shows it clearly
  if (lsReset) return { signal: lsReset, autoDetected: true };
  if (mappedRst) return { signal: mappedRst, autoDetected: true };
  return { signal: undefined, autoDetected: true };
}

/**
 * Compute 1-frame TP pulse total and STV↓ → RST↑ (L1) / STV↓ → RST↓ (L2) TP counts.
 */
export function computeFrameTpRstMetrics(
  signals: SignalTrace[],
  gpoSignals: SignalTrace[],
  timing: TimingBase | undefined,
  options: { rstSignalId?: string } = {},
): FrameTpRstMetrics | undefined {
  if (!timing) return undefined;
  const framePcnt = timing.pcntPerLine * timing.vtotal;
  if (framePcnt <= 0) return undefined;

  const all = [...signals, ...gpoSignals];
  const byId = (id: string) => all.find((s) => s.id === id);

  // 1. TP signal
  const tpSig =
    byId('driver_tp:merge') ??
    byId('driver_tp:raw') ??
    byId('init_tp:merge') ??
    byId('init_tp:raw');

  // 2. STV signal (prefer LS STVOUT1 when active, else native STV out)
  const stvSig =
    (byId('ls:stv1')?.edges.length ? byId('ls:stv1') : undefined) ??
    byId('stv:merge') ??
    byId('stv:raw');

  // 3. RST / BLNK signal
  const { signal: rstSig, autoDetected: rstAutoDetected } = resolveFrameRstSignal(
    signals,
    gpoSignals,
    options.rstSignalId,
  );

  // Extract 1-frame TP falling & rising edges inside [0, framePcnt)
  const tpFalls = tpSig
    ? tpSig.edges
        .filter((e) => e.edge === 'falling' && e.at >= 0 && e.at < framePcnt)
        .map((e) => e.at)
        .sort((a, b) => a - b)
    : [];
  const tpRises = tpSig
    ? tpSig.edges
        .filter((e) => e.edge === 'rising' && e.at >= 0 && e.at < framePcnt)
        .map((e) => e.at)
        .sort((a, b) => a - b)
    : [];

  const tpCount = tpSig
    ? tpFalls.length > 0
      ? tpFalls.length
      : countFramePulses(tpSig, framePcnt)
    : 0;
  const tpPulsesPerLine =
    timing.vtotal > 0 && tpCount > 0
      ? Math.round((tpCount / timing.vtotal) * 100) / 100
      : undefined;

  // First STV falling edge inside [0, framePcnt)
  const stvFallAt = stvSig?.edges.find(
    (e) => e.edge === 'falling' && e.at >= 0 && e.at < framePcnt,
  )?.at;

  // Pair RST rising -> falling pulse after STV↓ (wrap-aware within [0, framePcnt))
  let rstRiseAt: number | undefined;
  let rstFallAt: number | undefined;
  if (rstSig) {
    const rstRises = rstSig.edges
      .filter((e) => e.edge === 'rising' && e.at >= 0 && e.at < framePcnt)
      .map((e) => e.at)
      .sort((a, b) => a - b);
    const rstFalls = rstSig.edges
      .filter((e) => e.edge === 'falling' && e.at >= 0 && e.at < framePcnt)
      .map((e) => e.at)
      .sort((a, b) => a - b);

    if (rstRises.length > 0) {
      if (stvFallAt !== undefined) {
        rstRiseAt = rstRises.find((at) => at > stvFallAt) ?? rstRises[0];
      } else {
        rstRiseAt = rstRises[0];
      }
    }
    if (rstRiseAt !== undefined && rstFalls.length > 0) {
      rstFallAt = rstFalls.find((at) => at > rstRiseAt!) ?? rstFalls[0];
    } else if (rstFalls.length > 0) {
      rstFallAt = stvFallAt !== undefined
        ? (rstFalls.find((at) => at > stvFallAt) ?? rstFalls[0])
        : rstFalls[0];
    }
  }

  let l1: number | undefined;
  let l2: number | undefined;
  let l1ByRise: number | undefined;
  let l2ByRise: number | undefined;
  let rstWidthTp: number | undefined;
  let l1Seconds: number | undefined;
  let l2Seconds: number | undefined;
  let rstWidthSeconds: number | undefined;
  let wrappedAroundFrame = false;

  if (stvFallAt !== undefined && tpFalls.length > 0) {
    if (rstRiseAt !== undefined) {
      l1 = countEdgesBetween(tpFalls, stvFallAt, rstRiseAt);
      l1ByRise = tpRises.length > 0 ? countEdgesBetween(tpRises, stvFallAt, rstRiseAt) : undefined;
      const d1 = wrappedDelta(stvFallAt, rstRiseAt, framePcnt);
      l1Seconds = d1 * timing.pcntSeconds;
      if (rstRiseAt < stvFallAt) wrappedAroundFrame = true;
    }
    if (rstFallAt !== undefined) {
      l2 = countEdgesBetween(tpFalls, stvFallAt, rstFallAt);
      l2ByRise = tpRises.length > 0 ? countEdgesBetween(tpRises, stvFallAt, rstFallAt) : undefined;
      const d2 = wrappedDelta(stvFallAt, rstFallAt, framePcnt);
      l2Seconds = d2 * timing.pcntSeconds;
      if (rstFallAt < stvFallAt) wrappedAroundFrame = true;
    }
    if (l1 !== undefined && l2 !== undefined) {
      rstWidthTp = l2 >= l1 ? l2 - l1 : l2 + tpCount - l1;
    }
  }
  if (rstRiseAt !== undefined && rstFallAt !== undefined) {
    rstWidthSeconds = wrappedDelta(rstRiseAt, rstFallAt, framePcnt) * timing.pcntSeconds;
  }

  return {
    tpSignalId: tpSig?.id,
    tpSignalName: tpSig?.name,
    tpCount,
    tpPulsesPerLine,
    stvSignalId: stvSig?.id,
    stvSignalName: stvSig?.name,
    stvFallAt,
    rstSignalId: rstSig?.id,
    rstSignalName: rstSig?.name,
    rstAutoDetected,
    rstRiseAt,
    rstFallAt,
    l1,
    l2,
    rstWidthTp,
    l1Seconds,
    l2Seconds,
    rstWidthSeconds,
    l1ByRise,
    l2ByRise,
    wrappedAroundFrame,
  };
}

function countEdgesBetween(sortedEdges: number[], startExclusive: number, endInclusive: number): number {
  let count = 0;
  if (endInclusive >= startExclusive) {
    for (const at of sortedEdges) {
      if (at > startExclusive && at <= endInclusive) count += 1;
    }
  } else {
    // Wraps across the frame boundary: (startExclusive, framePcnt) U [0, endInclusive]
    for (const at of sortedEdges) {
      if (at > startExclusive || at <= endInclusive) count += 1;
    }
  }
  return count;
}

function wrappedDelta(fromAt: number, toAt: number, framePcnt: number): number {
  return toAt >= fromAt ? toAt - fromAt : toAt + framePcnt - fromAt;
}
