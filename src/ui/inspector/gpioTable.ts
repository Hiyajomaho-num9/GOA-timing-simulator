import { offsetEntryPosition, type EntryChanges, type EntryField } from '../../core/entryEdits';
import { measurementCorrection, type MeasurementEndpoint } from '../../core/measurements';
import { formatCount4, formatDuration } from '../../core/time';
import type { GpoConfig, MeasurementResult } from '../../core/types';
import type { AppStore } from '../../state/store';
import {
  edgeLabel,
  formatBool,
  formatHex,
  formatMeasurementPcnt,
  formatTargetDeltaHtml,
  formatTargetInput,
  htmlAttr,
  htmlText,
} from '../domUtils';

export function renderGpioPanelHtml(store: AppStore): string {
  const gpos = store.state.project.gpos;
  if (gpos.length === 0) {
    return '<div class="empty">导入 .xlsx / .xls 后显示 GPO 原生寄存器表与测量工具。</div>';
  }
  const selected = store.selectedGpo();
  return `
    <section class="panelSection compactSection">
      <div class="gpoHeaderRow">
        <select id="gpoSelect" aria-label="选择 GPO">
          ${gpos.map((g) => `<option value="${g.index}" ${selected?.index === g.index ? 'selected' : ''}>${htmlText(g.group)} (${g.repeatMode === 1 ? 'by-frame' : 'by-line'}${g.maskEnabled ? ' · Mask' : ''})</option>`).join('')}
        </select>
        <input id="gpoQuickSearch" type="search" placeholder="快搜 GPO / CPV / STV…" />
      </div>
      ${selected ? renderEntryTableHtml(store, selected) : ''}
    </section>
    <section id="measurementHost" class="panelSection">
      ${renderMeasurementSectionInnerHtml(store)}
    </section>`;
}

function renderEntryTableHtml(store: AppStore, gpo: GpoConfig): string {
  const active = store.activeMeasurement();
  const timing = store.state.project.timing;
  const memGpo = store.state.compareEnabled ? store.state.memoryGpos?.find((g) => g.index === gpo.index) : undefined;
  return `
    <div class="tableWrap">
      <table class="entryTable">
        <thead>
          <tr>
            <th class="colIdx">#</th>
            <th>FCNT</th>
            <th class="colTiny">EN</th>
            <th class="colTiny">LV</th>
            <th>LCNT</th>
            <th>PCNT</th>
            <th class="colAct">定位 / 修正</th>
          </tr>
        </thead>
        <tbody>
          ${gpo.entries.map((e) => {
            const base = memGpo?.entries.find((item) => item.index === e.index);
            const role = active ? measurementEdgeRole(store, active, gpo, e.index) : undefined;
            const deltaPcnt = active ? measurementCorrection(active, role) : undefined;
            const rowCls = role === 'end' ? 'entryDeltaRow entryDeltaEnd' : role === 'start' ? 'entryDeltaRow entryDeltaStart' : '';
            const lcntDisabled = gpo.repeatMode === 0 && gpo.soc !== 'mt9603' ? 'disabled title="MT9216 by-line 模式不可改 LCNT"' : '';
            const quickFixBtn = active && deltaPcnt !== undefined && deltaPcnt !== 0 && timing
              ? `<button type="button" class="miniFixBtn" data-entry-quick-fix="${e.index}" data-delta="${deltaPcnt}" title="按 ${htmlAttr(active.id)} 误差套用 ${deltaPcnt > 0 ? '+' : ''}${deltaPcnt} pcnt">${deltaPcnt > 0 ? '+' : ''}${deltaPcnt}p</button>`
              : '';
            const cellTitle = `cells: en=${e.cells.enable?.address ?? '-'} lv=${e.cells.level?.address ?? '-'} fcnt=${e.cells.fcnt?.address ?? '-'} lcnt=${e.cells.lcnt?.address ?? '-'} pcnt=${e.cells.pcnt?.address ?? '-'}`;
            return `<tr class="${rowCls}" title="${htmlAttr(cellTitle)}">
              <td class="colIdx"><b>${e.index}</b>${role ? `<small class="roleBadge">${role === 'both' ? 'A/B' : role === 'end' ? 'B' : 'A'}</small>` : ''}</td>
              <td class="${diffCls(base?.fcnt, e.fcnt)}"><input data-entry="${e.index}" data-entry-field="fcnt" value="0x${e.fcnt.toString(16).toUpperCase()}" />${diffHint(base?.fcnt, e.fcnt, formatHex)}</td>
              <td class="colTiny ${diffCls(base?.enabled, e.enabled)}">${gpo.entryEncoding === 'split-fields' ? `<input data-entry="${e.index}" data-entry-field="enabled" type="number" min="0" max="1" value="${e.enabled ? 1 : 0}" />` : `<span>${e.enabled ? 1 : 0}</span>`}${diffHint(base?.enabled, e.enabled, formatBool)}</td>
              <td class="colTiny ${diffCls(base?.level, e.level)}">${gpo.entryEncoding === 'split-fields' ? `<input data-entry="${e.index}" data-entry-field="level" type="number" min="0" max="1" value="${e.level}" />` : `<span>${e.level ? 'H' : 'L'}</span>`}${diffHint(base?.level, e.level, String)}</td>
              <td class="${diffCls(base?.lcnt, e.lcnt)}"><input data-entry="${e.index}" data-entry-field="lcnt" type="text" inputmode="numeric" value="${formatCount4(e.lcnt)}" ${lcntDisabled} />${diffHint(base?.lcnt, e.lcnt, formatCount4)}</td>
              <td class="${diffCls(base?.pcnt, e.pcnt)}"><input data-entry="${e.index}" data-entry-field="pcnt" type="text" inputmode="numeric" value="${formatCount4(e.pcnt)}" />${diffHint(base?.pcnt, e.pcnt, formatCount4)}</td>
              <td class="colAct">
                <div class="actStack">
                  <span class="cellAddr">${htmlText(e.cells.pcnt?.address ?? '-')}</span>
                  ${quickFixBtn}
                </div>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

export function renderMeasurementSectionInnerHtml(store: AppStore): string {
  const timing = store.state.project.timing;
  const results = store.state.project.simulation?.measurements ?? [];
  const hasDraftPair = Boolean(store.state.selectedStartEdge && store.state.selectedEndEdge);
  return `
    <div class="sectionHead">
      <h3>测量记录 (Tn)</h3>
      <div class="sectionActions">
        <button id="saveDraftMeasureBtn" type="button" ${hasDraftPair ? '' : 'disabled'} title="把当前画布选中的 A/B 游标存为 Tn">+ 存当前 A↔B</button>
      </div>
    </div>
    ${results.length === 0
      ? '<p class="hint">在左侧波形直接点击两个边沿（A / B），波形底部会立刻浮出 ΔT 修正条；点「存为 Tn」可在此长期追踪多组时间间隔。</p>'
      : `<div class="measureCards">
        ${results.map((m, idx) => renderMeasurementCardHtml(store, m, idx, timing)).join('')}
      </div>`}`;
}

function renderMeasurementCardHtml(
  store: AppStore,
  m: MeasurementResult,
  index: number,
  timing: AppStore['state']['project']['timing'],
): string {
  const source = store.state.project.measurements[index];
  const active = store.state.activeMeasurementId === m.id;
  const startTarget = m.startEdge ? store.draggableEdgeTarget(m.startEdge) : undefined;
  const endTarget = m.endEdge ? store.draggableEdgeTarget(m.endEdge) : undefined;
  const canFix = m.errorPcnt !== undefined && m.errorPcnt !== 0;
  const fixEndDelta = m.errorPcnt !== undefined ? -m.errorPcnt : 0;
  const fixStartDelta = m.errorPcnt ?? 0;

  return `
    <div class="measureCard ${active ? 'measureActive' : ''}" data-measure-card="${htmlAttr(m.id)}">
      <div class="mCardTop">
        <button type="button" class="mIdBtn" data-select-measure="${htmlAttr(m.id)}">${htmlText(m.id)}${active ? ' ●' : ''}</button>
        <span class="mMeasured">${formatDuration(m.seconds)} <small>${formatMeasurementPcnt(m.deltaPcnt, timing)}</small></span>
        <div class="mTopBtns">
          <button type="button" class="iconBtn" data-locate-measure="${index}" title="定位画布到 A↔B">定位</button>
          <button type="button" class="iconBtn danger" data-delete-measure="${index}" title="删除">×</button>
        </div>
      </div>
      <div class="mEndpoints">
        <span><b class="qTagA">A</b> ${htmlText(edgeLabel(m.startEdge, timing))}</span>
        <span><b class="qTagB">B</b> ${htmlText(edgeLabel(m.endEdge, timing))}</span>
      </div>
      <div class="mTargetRow">
        <input data-measure-index="${index}" data-measure-field="targetInput" placeholder="Target 如 3us / 445pcnt" value="${htmlAttr(source?.targetInput ?? formatTargetInput(m.targetSeconds))}" />
        <div class="mDeltaCell" data-measure-delta="${index}">${formatTargetDeltaHtml(m)}</div>
      </div>
      ${(endTarget || startTarget) && canFix ? `
        <div class="mQuickFixes">
          ${endTarget ? `<button type="button" class="miniFixBtn" data-mfix-index="${index}" data-mfix-end="end">修终点 ${htmlText(endTarget.gpo.code)}.e${endTarget.entry.index} (${fixEndDelta > 0 ? '+' : ''}${fixEndDelta}p)</button>` : ''}
          ${startTarget ? `<button type="button" class="miniFixBtn" data-mfix-index="${index}" data-mfix-end="start">修起点 ${htmlText(startTarget.gpo.code)}.e${startTarget.entry.index} (${fixStartDelta > 0 ? '+' : ''}${fixStartDelta}p)</button>` : ''}
        </div>` : ''}
    </div>`;
}

export function bindGpioPanelEvents(panel: HTMLElement, store: AppStore): void {
  panel.querySelector<HTMLSelectElement>('#gpoSelect')?.addEventListener('change', (ev) => {
    store.state.selectedGpo = Number((ev.currentTarget as HTMLSelectElement).value);
    store.emit('inspector');
  });

  panel.querySelector<HTMLInputElement>('#gpoQuickSearch')?.addEventListener('input', (ev) => {
    const q = (ev.currentTarget as HTMLInputElement).value.trim().toLowerCase();
    if (!q) return;
    const numeric = q.match(/^gpo\s*(\d+)$/i)?.[1] ?? q.match(/^(\d+)$/)?.[1];
    const hit = numeric !== undefined
      ? store.state.project.gpos.find((g) => g.index === Number(numeric))
      : store.state.project.gpos.find((g) => g.group.toLowerCase().includes(q));
    if (hit && hit.index !== store.state.selectedGpo) {
      store.state.selectedGpo = hit.index;
      store.emit('inspector');
    }
  });

  // Entry inputs: NO mousedown hijacking! Click once and edit freely!
  panel.querySelectorAll<HTMLInputElement>('[data-entry]').forEach((input) => {
    input.addEventListener('change', () => {
      const gpo = store.selectedGpo();
      const entry = gpo?.entries.find((e) => e.index === Number(input.dataset.entry));
      if (!gpo || !entry) return;
      const field = input.dataset.entryField as EntryField;
      const oldValue = entry[field];
      try {
        const text = input.value.trim();
        const value = text.toLowerCase().startsWith('0x') ? Number.parseInt(text, 16) : Number(text);
        if (!text || !Number.isSafeInteger(value) || value < 0) throw new Error('寄存器值必须是非负整数。');
        if ((field === 'enabled' || field === 'level') && value !== 0 && value !== 1) throw new Error('EN / LV 只能是 0 或 1。');
        const changes: EntryChanges = {};
        if (field === 'enabled') changes.enabled = value === 1;
        else if (field === 'level') changes.level = value as 0 | 1;
        else changes[field] = value;
        if (store.mutateEntry(gpo.index, entry.index, changes, `修改 ${gpo.group} e${entry.index} ${field}`)) {
          store.notify('ok', `${gpo.group} e${entry.index} ${field.toUpperCase()} 已更新`, 1800);
        }
      } catch (error) {
        input.value = field === 'fcnt'
          ? formatHex(Number(oldValue))
          : field === 'lcnt' || field === 'pcnt'
            ? formatCount4(Number(oldValue))
            : String(typeof oldValue === 'boolean' ? Number(oldValue) : oldValue);
        store.notify('error', error instanceof Error ? error.message : String(error));
      }
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-entry-quick-fix]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gpo = store.selectedGpo();
      const t = store.state.project.timing;
      const entryIdx = Number(btn.dataset.entryQuickFix);
      const delta = Number(btn.dataset.delta);
      const entry = gpo?.entries.find((e) => e.index === entryIdx);
      if (!gpo || !entry || !t || !Number.isFinite(delta)) return;
      const next = offsetEntryPosition(entry, delta, t);
      try {
        if (store.mutateEntry(gpo.index, entry.index, next, `套用测量修正 ${gpo.group} e${entry.index} (${delta > 0 ? '+' : ''}${delta}p)`)) {
          store.notify('ok', `已写入 ${gpo.group} e${entry.index} → L${next.lcnt}.P${next.pcnt}`);
        }
      } catch (error) {
        store.showModal('超出硬件范围，未修改', htmlText(error instanceof Error ? error.message : String(error)));
      }
    });
  });

  bindMeasurementHostEvents(panel, store);
}

/**
 * Surgically refresh ONLY the measurement cards without touching focused Target input
 * or rebuilding the entryTable above!
 */
export function refreshMeasurementSection(panel: HTMLElement, store: AppStore): void {
  const host = panel.querySelector<HTMLElement>('#measurementHost');
  if (!host) return;
  const focused = document.activeElement instanceof HTMLInputElement && host.contains(document.activeElement)
    ? document.activeElement
    : undefined;

  if (focused && focused.dataset.measureField === 'targetInput') {
    // Only update delta text cells & fix buttons in-place so the typing cursor never jumps!
    const results = store.state.project.simulation?.measurements ?? [];
    results.forEach((m, idx) => {
      const cell = host.querySelector<HTMLElement>(`[data-measure-delta="${idx}"]`);
      if (cell) cell.innerHTML = formatTargetDeltaHtml(m);
    });
    return;
  }

  host.innerHTML = renderMeasurementSectionInnerHtml(store);
  bindMeasurementHostEvents(panel, store);
}

function bindMeasurementHostEvents(panel: HTMLElement, store: AppStore): void {
  const host = panel.querySelector<HTMLElement>('#measurementHost');
  if (!host) return;

  host.querySelector<HTMLButtonElement>('#saveDraftMeasureBtn')?.addEventListener('click', () => {
    store.saveCursorPairAsMeasurement();
  });

  host.querySelectorAll<HTMLButtonElement>('[data-select-measure]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.selectMeasure;
      store.state.activeMeasurementId = store.state.activeMeasurementId === id ? undefined : id;
      const active = store.activeMeasurement();
      if (active) {
        const landed = (active.endEdge && store.draggableEdgeTarget(active.endEdge))
          || (active.startEdge && store.draggableEdgeTarget(active.startEdge));
        if (landed) store.state.selectedGpo = landed.gpo.index;
      }
      store.emit('inspector', 'canvas');
    });
  });

  host.querySelectorAll<HTMLButtonElement>('[data-locate-measure]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.locateMeasure);
      const m = store.state.project.simulation?.measurements[idx];
      const t = store.state.project.timing;
      if (!m?.startEdge || !m?.endEdge || !t) return;
      const minAt = Math.min(m.startEdge.at, m.endEdge.at);
      const maxAt = Math.max(m.startEdge.at, m.endEdge.at);
      const pad = Math.max(Math.round(t.pcntPerLine * 0.5), Math.round((maxAt - minAt) * 0.8));
      store.state.activeMeasurementId = m.id;
      store.setView(minAt - pad, maxAt + pad);
      store.emit('measurements', 'canvas');
    });
  });

  host.querySelectorAll<HTMLInputElement>('[data-measure-field="targetInput"]').forEach((input) => {
    input.addEventListener('input', () => {
      const idx = Number(input.dataset.measureIndex);
      store.updateMeasurementTarget(idx, input.value);
    });
    input.addEventListener('change', () => {
      const idx = Number(input.dataset.measureIndex);
      store.updateMeasurementTarget(idx, input.value);
      // Full card refresh on blur/Enter so quick-fix buttons appear cleanly
      host.innerHTML = renderMeasurementSectionInnerHtml(store);
      bindMeasurementHostEvents(panel, store);
    });
  });

  host.querySelectorAll<HTMLButtonElement>('[data-delete-measure]').forEach((btn) => {
    btn.addEventListener('click', () => store.deleteMeasurement(Number(btn.dataset.deleteMeasure)));
  });

  host.querySelectorAll<HTMLButtonElement>('[data-mfix-index]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.mfixIndex);
      const endpoint = btn.dataset.mfixEnd as 'start' | 'end';
      const m = store.state.project.simulation?.measurements[idx];
      const t = store.state.project.timing;
      if (!m || !t || m.errorPcnt === undefined || m.errorPcnt === 0) return;
      const edge = endpoint === 'end' ? m.endEdge : m.startEdge;
      const target = edge ? store.draggableEdgeTarget(edge) : undefined;
      if (!target) return;
      const delta = endpoint === 'end' ? -m.errorPcnt : m.errorPcnt;
      const next = offsetEntryPosition(target.entry, delta, t);
      try {
        if (store.mutateEntry(target.gpo.index, target.entry.index, next, `${m.id} 修正 ${target.gpo.group} e${target.entry.index}`)) {
          store.state.selectedGpo = target.gpo.index;
          store.notify('ok', `${m.id} 已修正 ${target.gpo.group} e${target.entry.index} → L${next.lcnt}.P${next.pcnt}`);
        }
      } catch (error) {
        store.showModal('超出硬件范围，未修改', htmlText(error instanceof Error ? error.message : String(error)));
      }
    });
  });
}

function measurementEdgeRole(store: AppStore, active: MeasurementResult, gpo: GpoConfig, entryIndex: number): MeasurementEndpoint {
  const end = active.endEdge ? store.draggableEdgeTarget(active.endEdge) : undefined;
  const start = active.startEdge ? store.draggableEdgeTarget(active.startEdge) : undefined;
  const isEnd = end?.gpo.index === gpo.index && end.entry.index === entryIndex;
  const isStart = start?.gpo.index === gpo.index && start.entry.index === entryIndex;
  return isEnd && isStart ? 'both' : isEnd ? 'end' : isStart ? 'start' : undefined;
}

function diffCls(oldVal: unknown, newVal: unknown): string {
  return oldVal !== undefined && oldVal !== newVal ? 'compareChanged' : '';
}

function diffHint<T>(oldVal: T | undefined, newVal: T, fmt: (v: T) => string): string {
  if (oldVal === undefined || oldVal === newVal) return '';
  return `<small class="memoryOld">old ${htmlText(fmt(oldVal))}</small>`;
}
