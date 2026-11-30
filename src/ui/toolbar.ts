import type { SocProfileSelection } from '../core/xlsxParser';
import { parseLevelShifterPayload, serializeLevelShifterPayload } from '../state/levelShifterHelpers';
import type { AppStore, RowHeightMode, ViewMode } from '../state/store';
import { downloadBlob, edgeLabel, htmlAttr, htmlText } from './domUtils';
import { exportPatches } from './inspector/patchDrawer';

export type ToolbarController = {
  update(): void;
  closePopovers(): void;
};

export function mountToolbar(root: HTMLElement, store: AppStore): ToolbarController {
  const fileInput = root.querySelector<HTMLInputElement>('#fileInput')!;
  const lsBinInput = root.querySelector<HTMLInputElement>('#lsBinInput')!;
  const socSelect = root.querySelector<HTMLSelectElement>('#socProfile')!;
  const fileBadge = root.querySelector<HTMLElement>('#fileBadge')!;
  const timebaseChip = root.querySelector<HTMLButtonElement>('#timebaseChip')!;
  const timebasePopover = root.querySelector<HTMLElement>('#timebasePopover')!;
  const fileMenuBtn = root.querySelector<HTMLButtonElement>('#fileMenuBtn')!;
  const fileMenuPopover = root.querySelector<HTMLElement>('#fileMenuPopover')!;
  const channelsBtn = root.querySelector<HTMLButtonElement>('#channelsBtn')!;
  const channelsPopover = root.querySelector<HTMLElement>('#channelsPopover')!;
  const undoBtn = root.querySelector<HTMLButtonElement>('#undoBtn')!;
  const redoBtn = root.querySelector<HTMLButtonElement>('#redoBtn')!;
  const patchBtn = root.querySelector<HTMLButtonElement>('#patchBadgeBtn')!;
  const snapBtn = root.querySelector<HTMLButtonElement>('#snapBtn')!;
  const densityBtn = root.querySelector<HTMLButtonElement>('#densityBtn')!;
  const jumpInput = root.querySelector<HTMLInputElement>('#jumpInput')!;

  const scopeStrip = root.querySelector<HTMLElement>('.scopeStrip');
  const popoverBindings: Array<{ pop: HTMLElement; trigger: HTMLElement; align: 'right' | 'center' }> = [
    { pop: timebasePopover, trigger: timebaseChip, align: 'center' },
    { pop: fileMenuPopover, trigger: fileMenuBtn, align: 'right' },
    { pop: channelsPopover, trigger: channelsBtn, align: 'right' },
  ];
  const popovers = popoverBindings.map((b) => b.pop);

  function positionPopover(pop: HTMLElement): void {
    const binding = popoverBindings.find((b) => b.pop === pop);
    if (!binding || pop.hidden) return;
    const rect = binding.trigger.getBoundingClientRect();
    const margin = 12;
    const gap = 7;
    // Measure actual dimensions once visible
    const popRect = pop.getBoundingClientRect();
    const popW = Math.min(popRect.width || 320, window.innerWidth - margin * 2);
    let left = binding.align === 'center'
      ? rect.left + rect.width / 2 - popW / 2
      : rect.right - popW;
    left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));
    const top = Math.max(margin, Math.min(window.innerHeight - 160, rect.bottom + gap));
    const maxHeight = Math.max(160, window.innerHeight - top - margin);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.style.maxHeight = `${Math.round(maxHeight)}px`;
  }

  function syncPopoverTriggerStates(): void {
    for (const { pop, trigger } of popoverBindings) {
      const open = !pop.hidden;
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (trigger === channelsBtn || trigger === fileMenuBtn) {
        trigger.classList.toggle('active', open);
      }
    }
  }

  function closePopovers(except?: HTMLElement): void {
    for (const p of popovers) {
      if (p !== except) p.hidden = true;
    }
    syncPopoverTriggerStates();
  }

  function togglePopover(pop: HTMLElement): void {
    const willOpen = pop.hidden;
    closePopovers(pop);
    pop.hidden = !willOpen;
    if (willOpen && pop === channelsPopover) renderChannelsPopover();
    if (willOpen && pop === timebasePopover) syncTimebaseInputs();
    if (willOpen && pop === fileMenuPopover) syncFileMenuState();
    if (willOpen) positionPopover(pop);
    syncPopoverTriggerStates();
  }

  function repositionOpenPopovers(): void {
    for (const p of popovers) {
      if (!p.hidden) positionPopover(p);
    }
  }
  window.addEventListener('resize', repositionOpenPopovers);
  scopeStrip?.addEventListener('scroll', repositionOpenPopovers, { passive: true });

  // ---------- File Import ----------
  async function importFile(file: File): Promise<void> {
    const frameRate = store.state.project.timing?.frameRate ?? 60;
    try {
      const buf = await file.arrayBuffer();
      store.loadWorkbook(buf, file.name, frameRate, false);
    } catch (error) {
      store.notify('error', `解析失败：${error instanceof Error ? error.message : String(error)}`, 6000);
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    closePopovers();
    await importFile(file);
  });

  lsBinInput.addEventListener('change', async () => {
    const file = lsBinInput.files?.[0];
    lsBinInput.value = '';
    if (!file) return;
    closePopovers();
    try {
      const { levelShifter, tpGenerator } = parseLevelShifterPayload(await file.text());
      if (!levelShifter) throw new Error('LS BIN 格式不支持。');
      store.pushUndo('导入 LS BIN');
      store.state.project.levelShifter = levelShifter;
      store.state.project.tpGenerator = tpGenerator;
      store.clearReference();
      store.clearManualLevelInputLocks();
      store.recalc({ preserveView: true, clearTransientCursors: true, silent: true });
      store.notify('ok', `已导入 LS BIN：${file.name}`);
    } catch (error) {
      store.notify('error', error instanceof Error ? error.message : String(error));
    }
  });

  socSelect.addEventListener('change', () => {
    store.state.socProfileChoice = socSelect.value as SocProfileSelection;
    if (!store.state.sourceFileBuffer || !store.state.sourceFileName) {
      update();
      return;
    }
    try {
      const fps = store.state.project.timing?.frameRate ?? 60;
      store.loadWorkbook(store.state.sourceFileBuffer, store.state.sourceFileName, fps, true);
    } catch (error) {
      store.notify('error', error instanceof Error ? error.message : String(error));
    }
  });

  // ---------- Popover Toggles ----------
  fileMenuBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePopover(fileMenuPopover); });
  timebaseChip.addEventListener('click', (e) => { e.stopPropagation(); togglePopover(timebasePopover); });
  channelsBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePopover(channelsPopover); });
  document.addEventListener('click', (ev) => {
    const target = ev.target as Node;
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    if (popovers.some((p) => !p.hidden && (p.contains(target) || path.includes(p)))) return;
    closePopovers();
  });

  // ---------- File Menu Actions ----------
  root.querySelector<HTMLButtonElement>('#menuExportXlsx')?.addEventListener('click', () => { closePopovers(); exportPatches(store, 'xlsx'); });
  root.querySelector<HTMLButtonElement>('#menuExportXls')?.addEventListener('click', () => { closePopovers(); exportPatches(store, 'biff8'); });
  root.querySelector<HTMLButtonElement>('#menuExportLsBin')?.addEventListener('click', () => {
    closePopovers();
    downloadBlob(
      `goa-level-shifter-${Date.now()}.bin`,
      serializeLevelShifterPayload(store.state.project.levelShifter, store.state.project.tpGenerator),
      'application/octet-stream',
    );
    store.notify('ok', '已导出 LS BIN');
  });
  root.querySelector<HTMLButtonElement>('#menuStoreMem')?.addEventListener('click', () => { closePopovers(); store.storeMemory(); });
  root.querySelector<HTMLInputElement>('#menuCompareToggle')?.addEventListener('change', (ev) => {
    store.state.compareEnabled = (ev.currentTarget as HTMLInputElement).checked;
    store.emit('toolbar', 'inspector');
  });

  // ---------- Timebase Popover ----------
  root.querySelector<HTMLButtonElement>('#applyTimebaseBtn')?.addEventListener('click', () => {
    const h = Number(root.querySelector<HTMLInputElement>('#htotalInput')?.value);
    const v = Number(root.querySelector<HTMLInputElement>('#vtotalInput')?.value);
    const fps = Number(root.querySelector<HTMLInputElement>('#frameRate')?.value);
    if (store.updateTiming(h, v, fps)) closePopovers();
    else store.notify('warn', '请输入有效的正整数 Htotal / Vtotal 和正数 FPS');
  });

  // ---------- Undo / Redo / Patch Badge ----------
  undoBtn.addEventListener('click', () => store.undo());
  redoBtn.addEventListener('click', () => store.redo());
  patchBtn.addEventListener('click', () => {
    store.state.activeTab = 'patches';
    store.state.dockCollapsed = false;
    store.emit('inspector', 'toolbar', 'patches');
  });

  // ---------- Scope Control Strip ----------
  root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.state.interactionMode = btn.dataset.mode === 'edit' ? 'edit' : 'inspect';
      if (store.state.interactionMode === 'inspect') store.state.selectedEditEdge = undefined;
      store.emit('toolbar', 'canvas');
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.setDefaultView((btn.dataset.view as ViewMode | undefined) ?? 'debug');
      store.emit('toolbar', 'canvas');
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const z = btn.dataset.zoom;
      if (z === 'fit') {
        store.setDefaultView(store.state.viewMode);
        store.emit('toolbar', 'canvas');
      } else {
        store.zoomView(z === 'in' ? 0.5 : 2, 0.5);
      }
    });
  });

  snapBtn.addEventListener('click', () => {
    store.state.snapEnabled = !store.state.snapEnabled;
    store.state.hoverEdge = undefined;
    store.state.cursorPoint = undefined;
    store.emit('toolbar', 'canvas');
  });

  const ROW_MODES: RowHeightMode[] = ['auto', 'compact', 'normal', 'tall'];
  densityBtn.addEventListener('click', () => {
    const idx = ROW_MODES.indexOf(store.state.rowHeightMode);
    store.state.rowHeightMode = ROW_MODES[(idx + 1) % ROW_MODES.length];
    store.state.scrollY = 0;
    store.emit('toolbar', 'canvas');
  });

  jumpInput.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    const ok = store.jumpToPosition(jumpInput.value);
    if (!ok) store.notify('warn', '格式示例：2165 / L12.P722 / 12.722 / 150us / F2');
    else jumpInput.blur();
  });

  // ---------- Channels Popover Renderer ----------
  function renderChannelsPopover(): void {
    const baseSignals = store.modeBaseSignals();
    const gpoSignals = store.state.project.simulation?.gpoSignals ?? [];
    const refSignals = store.allSignals();
    const refSig = store.signalById(store.state.referenceSignalId);
    const refEdges = refSig ? refSig.edges.slice(0, 200) : [];

    channelsPopover.innerHTML = `
      <div class="popSection">
        <div class="popTitle">
          <span>通道显示 / 隐藏（画布左侧也可拖拽排序）</span>
          <div class="popMiniBtns">
            <button type="button" id="popShowAllCh">全显</button>
            <button type="button" id="popResetOrder">重置顺序</button>
          </div>
        </div>
        <div class="channelChecklist">
          ${baseSignals.map((s) => `
            <label class="chItem">
              <input type="checkbox" data-ch-vis="${htmlAttr(s.id)}" ${store.state.hiddenSignalIds.has(s.id) ? '' : 'checked'} />
              <span class="chDot" style="background:${htmlAttr(s.color ?? '#7fa6bd')}"></span>
              <span>${htmlText(s.name)}</span>
            </label>`).join('') || '<span class="mutedText">暂无信号</span>'}
        </div>
      </div>
      <div class="popSection">
        <div class="popTitle"><span>加入额外 GPO 波形</span></div>
        <div class="popRow">
          <select id="extraSignalSelect">
            <option value="">选择任意 GPO raw/out…</option>
            ${gpoSignals.map((s) => `<option value="${htmlAttr(s.id)}">${htmlText(s.name)}</option>`).join('')}
          </select>
          <button type="button" id="addExtraSignalBtn">加入</button>
          <button type="button" id="clearExtraSignalsBtn" ${store.state.extraSignalIds.length === 0 ? 'disabled' : ''}>清空</button>
        </div>
        ${store.state.extraSignalIds.length > 0 ? `<div class="chipList">${store.state.extraSignalIds.map((id) => `<button type="button" class="chip" data-remove-extra="${htmlAttr(id)}">${htmlText(store.signalById(id)?.name ?? id)} ×</button>`).join('')}</div>` : ''}
      </div>
      <div class="popSection">
        <div class="popTitle"><span>参考边沿跳转</span></div>
        <div class="popRow">
          <select id="referenceSignal">
            <option value="">参考波形…</option>
            ${refSignals.map((s) => `<option value="${htmlAttr(s.id)}" ${s.id === store.state.referenceSignalId ? 'selected' : ''}>${htmlText(s.name)}</option>`).join('')}
          </select>
          <select id="referenceEdge">
            <option value="">参考边沿…</option>
            ${refEdges.map((e) => `<option value="${htmlAttr(e.id)}" ${e.id === store.state.referenceEdgeId ? 'selected' : ''}>${htmlText(edgeLabel(e, store.state.project.timing))}</option>`).join('')}
          </select>
          <button type="button" id="jumpReferenceBtn">跳转</button>
        </div>
      </div>`;

    channelsPopover.querySelectorAll<HTMLInputElement>('[data-ch-vis]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.chVis!;
        if (cb.checked) store.state.hiddenSignalIds.delete(id);
        else store.state.hiddenSignalIds.add(id);
        store.emit('canvas', 'toolbar');
      });
    });
    channelsPopover.querySelector<HTMLButtonElement>('#popShowAllCh')?.addEventListener('click', () => {
      store.showAllChannels();
      renderChannelsPopover();
    });
    channelsPopover.querySelector<HTMLButtonElement>('#popResetOrder')?.addEventListener('click', () => {
      store.resetChannelOrder();
      renderChannelsPopover();
    });
    channelsPopover.querySelector<HTMLButtonElement>('#addExtraSignalBtn')?.addEventListener('click', () => {
      const id = channelsPopover.querySelector<HTMLSelectElement>('#extraSignalSelect')?.value;
      if (!id) return;
      if (!store.state.extraSignalIds.includes(id)) store.state.extraSignalIds.push(id);
      store.emit('canvas', 'toolbar');
      renderChannelsPopover();
    });
    channelsPopover.querySelector<HTMLButtonElement>('#clearExtraSignalsBtn')?.addEventListener('click', () => {
      store.state.extraSignalIds = [];
      store.emit('canvas', 'toolbar');
      renderChannelsPopover();
    });
    channelsPopover.querySelectorAll<HTMLButtonElement>('[data-remove-extra]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.removeExtra!;
        store.state.extraSignalIds = store.state.extraSignalIds.filter((x) => x !== id);
        store.emit('canvas', 'toolbar');
        renderChannelsPopover();
      });
    });
    channelsPopover.querySelector<HTMLSelectElement>('#referenceSignal')?.addEventListener('change', (ev) => {
      const val = (ev.currentTarget as HTMLSelectElement).value || undefined;
      store.state.referenceSignalId = val;
      store.state.referenceEdgeId = store.signalById(val)?.edges[0]?.id;
      store.state.referenceSource = val ? 'user' : undefined;
      store.centerOnReference();
      store.emit('canvas');
      renderChannelsPopover();
    });
    channelsPopover.querySelector<HTMLSelectElement>('#referenceEdge')?.addEventListener('change', (ev) => {
      const val = (ev.currentTarget as HTMLSelectElement).value || undefined;
      store.state.referenceEdgeId = val;
      store.state.referenceSource = val ? 'user' : undefined;
      store.centerOnReference();
      store.emit('canvas');
    });
    channelsPopover.querySelector<HTMLButtonElement>('#jumpReferenceBtn')?.addEventListener('click', () => {
      if (store.centerOnReference()) {
        store.emit('canvas');
        closePopovers();
      } else {
        store.notify('warn', '请先选择参考波形与边沿');
      }
    });
    if (!channelsPopover.hidden) positionPopover(channelsPopover);
  }

  function syncTimebaseInputs(): void {
    const t = store.state.project.timing;
    const h = root.querySelector<HTMLInputElement>('#htotalInput');
    const v = root.querySelector<HTMLInputElement>('#vtotalInput');
    const fps = root.querySelector<HTMLInputElement>('#frameRate');
    if (h) { h.disabled = !t; h.value = t ? String(t.panelHtotal) : ''; }
    if (v) { v.disabled = !t; v.value = t ? String(t.vtotal) : ''; }
    if (fps) { fps.value = t ? String(t.frameRate) : '60'; }
  }

  function syncFileMenuState(): void {
    const compareCb = root.querySelector<HTMLInputElement>('#menuCompareToggle');
    const memMeta = root.querySelector<HTMLElement>('#menuMemMeta');
    const hasPatches = store.effectivePatches().length > 0;
    const isXls = store.state.project.parsed?.sourceFormat === 'xls';
    const exXlsx = root.querySelector<HTMLButtonElement>('#menuExportXlsx');
    const exXls = root.querySelector<HTMLButtonElement>('#menuExportXls');
    if (exXlsx) {
      exXlsx.disabled = !store.state.project.parsed || !hasPatches;
      exXlsx.textContent = isXls ? '另存 .xlsx（纯数据转换）' : '导出 Patched .xlsx（原格式无损）';
    }
    if (exXls) {
      exXls.disabled = !store.state.project.parsed || !hasPatches;
      exXls.textContent = isXls ? '导出 Patched .xls（原格式无损）' : '另存 .xls（纯数据转换）';
    }
    if (compareCb) {
      compareCb.checked = store.state.compareEnabled;
      compareCb.disabled = !store.state.memoryGpos;
    }
    if (memMeta) {
      memMeta.textContent = store.state.memoryGpos
        ? `${store.countMemoryDiffs()} 处差异`
        : '未存快照';
    }
  }

  function update(): void {
    const parsed = store.state.project.parsed;
    const t = store.state.project.timing;
    const patchCount = store.effectivePatches().length;

    socSelect.value = store.state.socProfileChoice;

    if (parsed) {
      const enc = parsed.wasEncrypted ? ' 🔓' : '';
      fileBadge.textContent = `${parsed.fileName}${enc}`;
      fileBadge.title = `${parsed.fileName} (${parsed.soc.toUpperCase()}${parsed.panelInterface ? ` · ${parsed.panelInterface}` : ''})`;
    } else {
      fileBadge.textContent = '未加载文件';
      fileBadge.title = '拖入或点击导入 .xlsx / .xls';
    }

    if (t) {
      timebaseChip.textContent = `${t.soc.toUpperCase()} · H${t.panelHtotal} V${t.vtotal} ${t.frameRate}Hz · 1P=${(t.pcntSeconds * 1e9).toFixed(2)}ns · Pmax=${t.pcntMax}`;
      timebaseChip.disabled = false;
    } else {
      timebaseChip.textContent = '时基未就绪';
      timebaseChip.disabled = true;
    }

    undoBtn.disabled = !store.canUndo();
    undoBtn.title = store.canUndo() ? `撤销 (Ctrl+Z)：${store.state.undoStack[store.state.undoStack.length - 1]?.label ?? ''}` : '无可撤销操作';
    redoBtn.disabled = !store.canRedo();
    redoBtn.title = store.canRedo() ? `重做 (Ctrl+Y)：${store.state.redoStack[store.state.redoStack.length - 1]?.label ?? ''}` : '无可重做操作';

    patchBtn.textContent = patchCount > 0 ? `修改 (${patchCount})` : '修改 (0)';
    patchBtn.classList.toggle('hasPatches', patchCount > 0);

    root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === store.state.interactionMode);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === store.state.viewMode);
    });

    snapBtn.classList.toggle('active', store.state.snapEnabled);
    snapBtn.textContent = store.state.snapEnabled ? '吸附:开' : '吸附:关';
    const densityLabels: Record<RowHeightMode, string> = {
      auto: '行高:自适应',
      compact: '行高:紧',
      normal: '行高:中',
      tall: '行高:宽',
    };
    densityBtn.textContent = densityLabels[store.state.rowHeightMode];
    densityBtn.classList.toggle('active', store.state.rowHeightMode === 'auto');

    const hiddenCount = store.state.hiddenSignalIds.size;
    const extraCount = store.state.extraSignalIds.length;
    channelsBtn.textContent = hiddenCount > 0 || extraCount > 0
      ? `通道 (+${extraCount}/-${hiddenCount})`
      : '通道';
  }

  return { update, closePopovers };
}
