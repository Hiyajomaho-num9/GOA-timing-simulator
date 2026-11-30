import { AppStore, type InspectorTab } from '../state/store';
import { mountCanvasController } from './canvasController';
import { htmlText } from './domUtils';
import { bindCombinPanelEvents, renderCombinPanelHtml } from './inspector/combinMask';
import { bindGpioPanelEvents, refreshMeasurementSection, renderGpioPanelHtml } from './inspector/gpioTable';
import { bindLevelShifterEvents, renderLevelShifterHtml } from './inspector/levelShifter';
import { bindPatchDrawerEvents, renderPatchDrawerHtml } from './inspector/patchDrawer';
import { mountToolbar } from './toolbar';

const INSPECTOR_WIDTH_KEY = 'goa_sim_inspector_width_v2';

function loadSavedInspectorWidth(): number {
  try {
    const raw = window.localStorage.getItem(INSPECTOR_WIDTH_KEY);
    const num = Number(raw);
    if (Number.isFinite(num) && num >= 380 && num <= 960) return num;
  } catch {
    // ignore storage errors
  }
  return 580;
}

export function mountApp(root: HTMLElement): void {
  const store = new AppStore({ initialInspectorWidth: loadSavedInspectorWidth() });
  root.innerHTML = appShellHtml();

  const workspace = root.querySelector<HTMLElement>('.workspace')!;
  const splitter = root.querySelector<HTMLElement>('#paneSplitter')!;
  const tabsHost = root.querySelector<HTMLElement>('#tabs')!;
  const tabPanel = root.querySelector<HTMLElement>('#tabPanel')!;
  const warningsHost = root.querySelector<HTMLElement>('#warnings')!;
  const modalHost = root.querySelector<HTMLElement>('#modalHost')!;
  const toastHost = root.querySelector<HTMLElement>('#toastHost')!;
  const dockToggleBtn = root.querySelector<HTMLButtonElement>('#dockToggleBtn')!;
  const dropOverlay = root.querySelector<HTMLElement>('#dropOverlay')!;

  const toolbar = mountToolbar(root, store);
  const canvasCtrl = mountCanvasController(root, store);

  function applyWorkspaceLayout(): void {
    workspace.classList.toggle('dockCollapsed', store.state.dockCollapsed);
    workspace.style.setProperty('--inspector-w', `${store.state.inspectorWidth}px`);
    dockToggleBtn.textContent = store.state.dockCollapsed ? '展开' : '收起';
  }

  function renderTabs(): void {
    const patchCount = store.effectivePatches().length;
    const isMt9603 = store.state.project.timing?.soc === 'mt9603';
    const tabs: Array<[InspectorTab, string]> = [
      ['gpio', 'GPIO / 测量'],
      ['combin', 'Combin / Mask'],
      ['level', isMt9603 ? 'TP / Level Shifter' : 'Level Shifter'],
      ['patches', patchCount > 0 ? `修改 (${patchCount})` : '修改'],
    ];
    tabsHost.innerHTML = tabs
      .map(([id, label]) => `<button type="button" class="${store.state.activeTab === id ? 'active' : ''}${id === 'patches' && patchCount > 0 ? ' hasBadge' : ''}" data-tab="${id}">${htmlText(label)}</button>`)
      .join('');
    tabsHost.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.state.activeTab = (btn.dataset.tab as InspectorTab | undefined) ?? 'gpio';
        renderTabs();
        renderInspectorBody();
      });
    });
  }

  function renderInspectorBody(): void {
    // Preserve inspector scroll position across updates!
    const prevScroll = tabPanel.scrollTop;
    const tab = store.state.activeTab;
    if (tab === 'gpio') {
      tabPanel.innerHTML = renderGpioPanelHtml(store);
      bindGpioPanelEvents(tabPanel, store);
    } else if (tab === 'combin') {
      tabPanel.innerHTML = renderCombinPanelHtml(store);
      bindCombinPanelEvents(tabPanel, store);
    } else if (tab === 'level') {
      tabPanel.innerHTML = renderLevelShifterHtml(store);
      bindLevelShifterEvents(tabPanel, store);
    } else {
      tabPanel.innerHTML = renderPatchDrawerHtml(store);
      bindPatchDrawerEvents(tabPanel, store);
    }
    tabPanel.scrollTop = prevScroll;
  }

  function renderWarnings(): void {
    const warnings = store.state.project.simulation?.warnings ?? [];
    if (warnings.length === 0) {
      warningsHost.hidden = true;
      warningsHost.innerHTML = '';
      return;
    }
    warningsHost.hidden = false;
    warningsHost.innerHTML = warnings.slice(0, 4).map((w) => `<div>⚠ ${htmlText(w)}</div>`).join('');
  }

  function renderModal(): void {
    const modal = store.state.modal;
    if (!modal) {
      modalHost.innerHTML = '';
      return;
    }
    modalHost.innerHTML = `
      <div class="modalBackdrop">
        <div class="modalCard" role="alertdialog" aria-live="assertive">
          <h3>${htmlText(modal.title)}</h3>
          <p>${modal.body}</p>
          <div class="modalActions"><button id="modalCloseBtn" type="button">知道了</button></div>
        </div>
      </div>`;
    modalHost.querySelector('#modalCloseBtn')?.addEventListener('click', () => store.closeModal());
    modalHost.querySelector('.modalBackdrop')?.addEventListener('click', (ev) => {
      if (ev.target === ev.currentTarget) store.closeModal();
    });
  }

  function renderToasts(): void {
    toastHost.innerHTML = store.state.toasts
      .map((t) => `<div class="toast toast-${t.kind}"><span>${htmlText(t.text)}</span><button type="button" data-dismiss-toast="${t.id}">×</button></div>`)
      .join('');
    toastHost.querySelectorAll<HTMLButtonElement>('[data-dismiss-toast]').forEach((btn) => {
      btn.addEventListener('click', () => store.dismissToast(Number(btn.dataset.dismissToast)));
    });
  }

  // ---------- Granular Reactive Subscriptions (ZERO unnecessary DOM rebuilds!) ----------
  store.subscribe((topics) => {
    if (topics.has('toolbar')) {
      applyWorkspaceLayout();
      toolbar.update();
    }
    if (topics.has('inspector')) {
      applyWorkspaceLayout();
      renderTabs();
      renderInspectorBody();
      renderWarnings();
    } else if (topics.has('measurements') && store.state.activeTab === 'gpio') {
      // Surgical measurement update — NEVER touches entryTable or focused inputs!
      refreshMeasurementSection(tabPanel, store);
    } else if (topics.has('patches')) {
      renderTabs();
      if (store.state.activeTab === 'patches') renderInspectorBody();
    }
    if (topics.has('canvas')) {
      canvasCtrl.draw();
    }
    if (topics.has('modal')) renderModal();
    if (topics.has('toast')) renderToasts();
  });

  // ---------- Dock Collapse & Draggable Vertical Splitter ----------
  dockToggleBtn.addEventListener('click', () => {
    store.state.dockCollapsed = !store.state.dockCollapsed;
    applyWorkspaceLayout();
    canvasCtrl.draw();
  });

  let splitDrag = false;
  splitter.addEventListener('mousedown', (ev) => {
    if (store.state.dockCollapsed) return;
    ev.preventDefault();
    splitDrag = true;
    splitter.classList.add('dragging');
  });
  window.addEventListener('mousemove', (ev) => {
    if (!splitDrag) return;
    const rect = workspace.getBoundingClientRect();
    const nextW = Math.max(380, Math.min(Math.min(960, rect.width - 380), Math.round(rect.right - ev.clientX)));
    store.state.inspectorWidth = nextW;
    workspace.style.setProperty('--inspector-w', `${nextW}px`);
    canvasCtrl.draw();
  });
  window.addEventListener('mouseup', () => {
    if (!splitDrag) return;
    splitDrag = false;
    splitter.classList.remove('dragging');
    try { window.localStorage.setItem(INSPECTOR_WIDTH_KEY, String(store.state.inspectorWidth)); } catch { /* ignore */ }
  });

  // ---------- Drag-and-drop .xlsx / .xls Import ----------
  let dragDepth = 0;
  window.addEventListener('dragenter', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    dragDepth += 1;
    dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.hidden = true;
  });
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    dropOverlay.hidden = true;
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    if (!/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
      store.notify('warn', '请拖入 .xlsx / .xlsm / .xls 文件');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      store.loadWorkbook(buf, file.name, store.state.project.timing?.frameRate ?? 60, false);
    } catch (error) {
      store.notify('error', `解析失败：${error instanceof Error ? error.message : String(error)}`, 6000);
    }
  });

  // ---------- Global Keyboard Shortcuts (Saleae / PulseView muscle memory) ----------
  window.addEventListener('keydown', (ev) => {
    const target = ev.target as HTMLElement | null;
    const isTyping = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));

    if (ev.key === 'Escape') {
      if (store.state.modal) { store.closeModal(); return; }
      toolbar.closePopovers();
      if (store.state.selectedStartEdge || store.state.selectedEndEdge || store.state.activeMeasurementId || store.state.selectedEditEdge) {
        store.state.activeMeasurementId = undefined;
        store.state.selectedEditEdge = undefined;
        store.clearTransientCursors();
        store.emit('measurements', 'canvas');
      }
      return;
    }

    // Undo / Redo works even when an input isn't actively holding text selection
    if ((ev.ctrlKey || ev.metaKey) && !isTyping) {
      if (ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
        ev.preventDefault();
        store.undo();
        return;
      }
      if (ev.key.toLowerCase() === 'y' || (ev.key.toLowerCase() === 'z' && ev.shiftKey)) {
        ev.preventDefault();
        store.redo();
        return;
      }
    }

    if (isTyping) return;

    const k = ev.key.toLowerCase();
    if (k === 'v') {
      store.state.interactionMode = 'inspect';
      store.state.selectedEditEdge = undefined;
      store.emit('toolbar', 'canvas');
    } else if (k === 'e') {
      store.state.interactionMode = 'edit';
      store.emit('toolbar', 'canvas');
    } else if (k === 's') {
      store.state.snapEnabled = !store.state.snapEnabled;
      store.emit('toolbar', 'canvas');
    } else if (ev.key === ' ' || ev.key === '0') {
      ev.preventDefault();
      store.setDefaultView(store.state.viewMode);
      store.emit('toolbar', 'canvas');
    } else if (ev.key === '+' || ev.key === '=') {
      store.zoomView(0.65, 0.5);
    } else if (ev.key === '-') {
      store.zoomView(1.5, 0.5);
    } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      const dir = ev.key === 'ArrowRight' ? 1 : -1;
      if (store.state.selectedEditEdge && store.state.interactionMode === 'edit') {
        ev.preventDefault();
        const step = ev.ctrlKey || ev.metaKey ? 100 : ev.shiftKey ? 10 : 1;
        canvasCtrl.nudgeSelectedEdge(dir * step);
      } else if (store.state.view) {
        ev.preventDefault();
        const span = store.state.view.end - store.state.view.start;
        const pan = Math.max(1, Math.round(span * (ev.shiftKey ? 0.45 : 0.15))) * dir;
        store.setView(store.state.view.start + pan, store.state.view.end + pan);
        canvasCtrl.draw();
      }
    }
  });

  // Initial mount render
  applyWorkspaceLayout();
  toolbar.update();
  renderTabs();
  renderInspectorBody();
  renderWarnings();
  canvasCtrl.draw();
}

function appShellHtml(): string {
  return `
    <div class="shell">
      <header class="topbar">
        <div class="topLeft">
          <span class="brandMark">GOA</span>
          <label class="importBtn" title="导入 .xlsx / .xlsm / .xls（原生自动解密 MTK 加密 XLS）">
            打开文件
            <input id="fileInput" type="file" accept=".xlsx,.xlsm,.xls" />
          </label>
          <span id="fileBadge" class="fileBadge">未加载文件</span>
          <select id="socProfile" class="socSelect" aria-label="SoC Profile">
            <option value="auto">Auto</option>
            <option value="mt9216">MT9216</option>
            <option value="mt9603">MT9603</option>
          </select>
        </div>
        <div class="topCenter">
          <div class="popoverAnchor">
            <button id="timebaseChip" type="button" class="timebaseChip" disabled>时基未就绪</button>
            <div id="timebasePopover" class="popoverCard" hidden>
              <div class="popTitle"><span>时基覆盖（不影响原表导出）</span></div>
              <div class="popGrid">
                <label>Htotal <input id="htotalInput" type="number" min="1" step="1" /></label>
                <label>Vtotal <input id="vtotalInput" type="number" min="1" step="1" /></label>
                <label>FPS <input id="frameRate" type="number" min="1" step="0.01" value="60" /></label>
              </div>
              <div class="popFoot"><button id="applyTimebaseBtn" type="button" class="primaryBtn">应用时基</button></div>
            </div>
          </div>
        </div>
        <div class="topRight">
          <div class="btnGroup">
            <button id="undoBtn" type="button" disabled title="撤销 (Ctrl+Z)">↶ 撤销</button>
            <button id="redoBtn" type="button" disabled title="重做 (Ctrl+Y)">↷ 重做</button>
          </div>
          <button id="patchBadgeBtn" type="button" class="patchBadgeBtn">修改 (0)</button>
          <div class="popoverAnchor">
            <button id="fileMenuBtn" type="button">导出 / 工具 ▾</button>
            <div id="fileMenuPopover" class="popoverCard menuCard" hidden>
              <button id="menuExportXlsx" type="button" disabled>导出 Patched .xlsx</button>
              <button id="menuExportXls" type="button" disabled>导出 Patched .xls (BIFF8)</button>
              <div class="menuDivider"></div>
              <label class="menuFileItem">导入 LS BIN<input id="lsBinInput" type="file" accept=".bin,.json" /></label>
              <button id="menuExportLsBin" type="button">导出 LS BIN</button>
              <div class="menuDivider"></div>
              <button id="menuStoreMem" type="button">存入 Compare Memory 快照</button>
              <label class="menuCheckItem"><input id="menuCompareToggle" type="checkbox" disabled /> 显示 Memory 差异 <small id="menuMemMeta">未存快照</small></label>
            </div>
          </div>
        </div>
      </header>

      <main class="workspace">
        <section class="timelinePane">
          <div class="scopeStrip">
            <div class="segmented" role="group" aria-label="交互模式">
              <button type="button" data-mode="inspect" class="active" title="左键拖动平移，点击放 A/B 测 ΔT，Shift+拖框选放大 (快捷键 V)">浏览/测量</button>
              <button type="button" data-mode="edit" title="左键拖动边沿改寄存器，点击边沿后 ←/→ 微调 (快捷键 E)">微调边沿</button>
            </div>
            <div class="segmented" role="group" aria-label="视图预设">
              <button type="button" data-view="debug" class="active">TP↔CK</button>
              <button type="button" data-view="head">帧头</button>
              <button type="button" data-view="tail">帧尾</button>
              <button type="button" data-view="frame1">1F</button>
              <button type="button" data-view="frame120">120F</button>
            </div>
            <div class="btnGroup">
              <button type="button" data-zoom="in" title="放大 (+)">+</button>
              <button type="button" data-zoom="out" title="缩小 (-)">−</button>
              <button type="button" data-zoom="fit" title="重置视图 (Space)">Fit</button>
            </div>
            <input id="jumpInput" class="jumpInput" type="text" placeholder="跳转 L2165 / 12.722 / 150us" title="输入行号、L.P、时间或 F帧号后按回车跳转" />
            <div class="scopeRight">
              <button id="snapBtn" type="button" class="active" title="边沿吸附开关 (S)">吸附:开</button>
              <button id="densityBtn" type="button" class="active" title="切换波形行高（自适应按窗口高度等比填充，通道过多自动启用滚动）">行高:自适应</button>
              <div class="popoverAnchor">
                <button id="channelsBtn" type="button">通道</button>
                <div id="channelsPopover" class="popoverCard channelsCard" hidden></div>
              </div>
            </div>
          </div>

          <div class="canvasStage">
            <canvas id="waveCanvas"></canvas>
            <div id="quickDeltaBar" class="quickDeltaBar" hidden></div>
          </div>

          <div class="minimapWrap">
            <canvas id="minimapCanvas"></canvas>
          </div>

          <div class="scopeFooter">
            <div id="edgeCursor" class="cursorStrip"></div>
            <div id="warnings" class="warnings" hidden></div>
          </div>
        </section>

        <div id="paneSplitter" class="paneSplitter" title="拖动调整右侧面板宽度"></div>

        <aside class="inspectorPane">
          <div class="inspectorHeader">
            <nav class="tabs" id="tabs"></nav>
            <button id="dockToggleBtn" type="button" class="dockBtn" title="折叠/展开右侧面板">收起</button>
          </div>
          <div id="tabPanel" class="tabPanel"></div>
        </aside>
      </main>
    </div>
    <div id="dropOverlay" class="dropOverlay" hidden>
      <div class="dropCard">松开鼠标导入 .xlsx / .xls（原生支持加密 MTK XLS）</div>
    </div>
    <div id="modalHost"></div>
    <div id="toastHost" class="toastHost"></div>`;
}
