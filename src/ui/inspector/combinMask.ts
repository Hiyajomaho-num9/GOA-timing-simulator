import { formatCount4 } from '../../core/time';
import { COMBIN_TYPE_LABELS } from '../../state/levelShifterHelpers';
import type { AppStore } from '../../state/store';
import { formatBool, htmlAttr, htmlText } from '../domUtils';

export function renderCombinPanelHtml(store: AppStore): string {
  const gpos = store.state.project.gpos;
  const selected = store.selectedGpo();
  if (!selected) return '<div class="empty">导入 .xlsx / .xls 后显示 Combin / Mask 参数。</div>';

  const baseline = store.state.compareEnabled
    ? store.state.memoryGpos?.find((g) => g.index === selected.index)
    : undefined;

  const isWrapMask = selected.maskEnabled
    && (selected.regionVend < selected.regionVst
      || (selected.regionVend === selected.regionVst && selected.regionPend < selected.regionPst));
  const chainText = describeCombinChain(store, selected.index);

  return `
    <section class="panelSection compactSection">
      <div class="gpoHeaderRow">
        <select id="combinGpoSelect" aria-label="选择 GPO">
          ${gpos.map((g) => `<option value="${g.index}" ${selected.index === g.index ? 'selected' : ''}>${htmlText(g.group)}</option>`).join('')}
        </select>
      </div>
      ${chainText ? `<div class="callout ok">拓扑链路：${htmlText(chainText)}</div>` : ''}
      ${isWrapMask ? `<div class="callout warn">跨帧环绕 Mask：放行 [L0..L${selected.regionVend}.P${selected.regionPend}) ∪ [L${selected.regionVst}.P${selected.regionPst}..帧尾)，仅遮蔽中间窗口。</div>` : ''}
      <div class="formGrid">
        ${field('combinType', baseline?.combinType, selected.combinType, selected.soc === 'mt9603' ? 'Logic_function' : 'Combin_Type_SEL',
          `<select data-gpo-field="combinType">${COMBIN_TYPE_LABELS.map((l, i) => `<option value="${i}" ${selected.combinType === i ? 'selected' : ''}>${l}</option>`).join('')}</select>`,
          (v) => COMBIN_TYPE_LABELS[v] ?? String(v))}
        ${field('combinSel', baseline?.combinSel, selected.combinSel, 'GPO_Combin_SEL',
          `<input data-gpo-field="combinSel" type="number" min="0" max="23" value="${selected.combinSel}" />`)}
        ${field('repeatMode', baseline?.repeatMode, selected.repeatMode, 'Repeat_mode_SEL',
          `<select data-gpo-field="repeatMode"><option value="0" ${selected.repeatMode === 0 ? 'selected' : ''}>0: by Line</option><option value="1" ${selected.repeatMode === 1 ? 'selected' : ''}>1: by Frame</option></select>`)}
        ${field('repeatCount', baseline?.repeatCount, selected.repeatCount, 'Repeat_Count_num',
          `<input data-gpo-field="repeatCount" type="text" inputmode="numeric" value="${formatCount4(selected.repeatCount)}" />`, formatCount4)}
        ${field('maskEnabled', baseline?.maskEnabled, selected.maskEnabled, 'Mask_region_EN',
          `<label class="check embeddedCheck"><input data-gpo-field="maskEnabled" type="checkbox" ${selected.maskEnabled ? 'checked' : ''} /> 启用 Mask</label>`, formatBool)}
        ${field('regionOtherValue', baseline?.regionOtherValue, selected.regionOtherValue, 'Region_other_Value',
          `<select data-gpo-field="regionOtherValue"><option value="0" ${selected.regionOtherValue === 0 ? 'selected' : ''}>0: LOW</option><option value="1" ${selected.regionOtherValue === 1 ? 'selected' : ''}>1: HIGH</option></select>`)}
        ${field('regionVst', baseline?.regionVst, selected.regionVst, 'Region_VST',
          `<input data-gpo-field="regionVst" type="text" inputmode="numeric" value="${formatCount4(selected.regionVst)}" />`, formatCount4)}
        ${field('regionVend', baseline?.regionVend, selected.regionVend, 'Region_VEND',
          `<input data-gpo-field="regionVend" type="text" inputmode="numeric" value="${formatCount4(selected.regionVend)}" />`, formatCount4)}
        ${field('regionPst', baseline?.regionPst, selected.regionPst, 'Region_pst',
          `<input data-gpo-field="regionPst" type="text" inputmode="numeric" value="${formatCount4(selected.regionPst)}" />`, formatCount4)}
        ${field('regionPend', baseline?.regionPend, selected.regionPend, 'Region_pend',
          `<input data-gpo-field="regionPend" type="text" inputmode="numeric" value="${formatCount4(selected.regionPend)}" />`, formatCount4)}
      </div>
    </section>`;
}

export function bindCombinPanelEvents(panel: HTMLElement, store: AppStore): void {
  panel.querySelector<HTMLSelectElement>('#combinGpoSelect')?.addEventListener('change', (ev) => {
    store.state.selectedGpo = Number((ev.currentTarget as HTMLSelectElement).value);
    store.emit('inspector');
  });

  panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-gpo-field]').forEach((input) => {
    input.addEventListener('change', () => {
      const gpo = store.selectedGpo();
      if (!gpo) return;
      const key = input.dataset.gpoField ?? '';
      const isCheckbox = input instanceof HTMLInputElement && input.type === 'checkbox';
      const oldValue = (gpo as unknown as Record<string, unknown>)[key];
      try {
        if (!isCheckbox && !input.value.trim()) throw new Error('寄存器值不能为空。');
        const next = isCheckbox ? input.checked : Number(input.value);
        if (store.mutateGpoField(gpo.index, key, next)) {
          store.notify('ok', `${gpo.group} ${key} 已更新`, 1800);
        }
      } catch (error) {
        if (isCheckbox) input.checked = Boolean(oldValue);
        else input.value = String(oldValue);
        store.notify('error', error instanceof Error ? error.message : String(error));
      }
    });
  });
}

function describeCombinChain(store: AppStore, startIndex: number): string {
  const byIdx = new Map(store.state.project.gpos.map((g) => [g.index, g]));
  const parts: string[] = [];
  const visited = new Set<number>();
  let curr = byIdx.get(startIndex);
  while (curr && curr.combinType !== 0) {
    if (visited.has(curr.index)) {
      parts.push(`↻ GPO${curr.index}(循环)`);
      break;
    }
    visited.add(curr.index);
    const op = COMBIN_TYPE_LABELS[curr.combinType]?.split(': ')[1] ?? String(curr.combinType);
    if ([1, 2, 3, 7].includes(curr.combinType)) {
      const target = byIdx.get(curr.combinSel);
      parts.push(`${curr.code} ${op} ${target ? target.group : `GPO${curr.combinSel}(未启用)`}`);
      curr = target;
    } else {
      parts.push(`${curr.code} ${op}`);
      break;
    }
  }
  return parts.join(' → ');
}

function field<T>(
  key: string,
  oldValue: T | undefined,
  newValue: T,
  label: string,
  control: string,
  fmt: (v: T) => string = String,
): string {
  const changed = oldValue !== undefined && oldValue !== newValue;
  return `<label class="${changed ? 'compareChanged' : ''}" data-compare-field="${htmlAttr(key)}">${htmlText(label)}${control}${changed ? `<small class="memoryOld">old ${htmlText(fmt(oldValue))}</small>` : ''}</label>`;
}
