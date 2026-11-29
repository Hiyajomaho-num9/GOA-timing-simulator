import { formatCount4, formatDuration, formatPcnt } from '../core/time';
import type { Edge, MeasurementResult, TimingBase } from '../core/types';

export function htmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function htmlAttr(value: string): string {
  return htmlText(value).replace(/"/g, '&quot;');
}

export function edgeLabel(edge: Edge | undefined, timing: TimingBase | undefined): string {
  if (!edge || !timing) return '-';
  const action = edge.edge === 'point' ? 'pt' : edge.edge === 'rising' ? '↑' : '↓';
  return `${edge.signalName} ${action} @ ${formatPcnt(edge.at, timing.pcntPerLine)}`;
}

export function formatMeasurementPcnt(deltaPcnt: number | undefined, timing: TimingBase | undefined): string {
  if (deltaPcnt === undefined) return '-';
  if (!timing) return `${deltaPcnt} pcnt`;
  const sign = deltaPcnt < 0 ? '-' : '';
  const abs = Math.abs(deltaPcnt);
  const lcnt = Math.trunc(abs / timing.pcntPerLine);
  const pcnt = abs % timing.pcntPerLine;
  return `${deltaPcnt}p (${sign}L${formatCount4(lcnt)}.P${formatCount4(pcnt)})`;
}

export function formatTargetInput(seconds: number | undefined): string {
  if (seconds === undefined) return '';
  const abs = Math.abs(seconds);
  if (abs < 1e-6) return `${(seconds * 1e9).toFixed(1)}ns`;
  if (abs < 1e-3) return `${(seconds * 1e6).toFixed(3)}us`;
  return `${(seconds * 1e3).toFixed(3)}ms`;
}

export function formatTargetDeltaHtml(m: MeasurementResult): string {
  if (m.targetSeconds === undefined) return '<span class="mutedText">未设目标</span>';
  if (m.errorSeconds === undefined || m.errorPcnt === undefined) return '-';
  const shortByTarget = m.errorSeconds < 0;
  const applyPcnt = -m.errorPcnt;
  const absPcnt = Math.abs(applyPcnt);
  const raw = `实测 ${formatDuration(m.seconds)} − 目标 ${formatDuration(m.targetSeconds)} = ${formatDuration(m.errorSeconds)} (${m.errorPcnt} pcnt)；终点修正量 = ${applyPcnt >= 0 ? '+' : ''}${applyPcnt} pcnt`;
  const cls = applyPcnt === 0 ? 'deltaZero' : 'deltaApplyAmount';
  return `${applyPcnt === 0 ? '<span class="deltaOk">精确命中</span>' : `${shortByTarget ? '少' : '多'} ${formatDuration(Math.abs(m.errorSeconds))}`}<br><b class="${cls}" title="${htmlAttr(raw)}">${applyPcnt >= 0 ? '+' : '-'}${absPcnt} pcnt</b>`;
}

export function formatHex(value: number): string {
  return `0x${value.toString(16).toUpperCase()}`;
}

export function formatBool(value: boolean): string {
  return value ? '1' : '0';
}

export function downloadBlob(name: string, content: string | Uint8Array, type: string): void {
  const part = typeof content === 'string' ? content : (content.slice().buffer as ArrayBuffer);
  const blob = new Blob([part], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
