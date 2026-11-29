import type { AppStore } from '../../state/store';
import { downloadBlob, htmlAttr, htmlText } from '../domUtils';
import { exportPatchedWorkbook, patchXlsxZip } from '../xlsxPatch';

export function renderPatchDrawerHtml(store: AppStore): string {
  const patches = store.effectivePatches();
  const parsed = store.state.project.parsed;
  const isXlsSource = parsed?.sourceFormat === 'xls';

  return `
    <section class="panelSection">
      <div class="sectionHead">
        <h3>修改记录 & 导出 (${patches.length})</h3>
        <div class="sectionActions">
          <button id="exportPatchedXlsxBtn" type="button" class="primaryBtn" ${!parsed || patches.length === 0 ? 'disabled' : ''}>
            导出 .xlsx
          </button>
          <button id="exportPatchedXlsBtn" type="button" ${!parsed || patches.length === 0 ? 'disabled' : ''} title="导出 BIFF8 .xls 格式">
            导出 .xls
          </button>
          <button id="revertAllPatchesBtn" type="button" class="dangerBtn" ${patches.length === 0 ? 'disabled' : ''}>
            全部回退
          </button>
        </div>
      </div>
      <p class="hint">
        ${isXlsSource
          ? '当前源文件为 .xls：已透明解密，可直接导出含全部修改的 .xlsx 或 .xls（BIFF8）。导出后不会清空修改记录，方便继续复核与撤回。'
          : '当前源文件为 .xlsx：导出 .xlsx 采用 cell 级无损 XML 回写，完整保留原样式与公式。导出后保留记录以便复核。'}
      </p>
      ${patches.length === 0
        ? '<div class="empty">目前没有任何寄存器修改。拖动波形边沿、应用测量修正或编辑表格后，所有改动都会汇总在这里。</div>'
        : `<div class="tableWrap">
            <table class="patchTable">
              <thead><tr><th>Cell</th><th>Group / Register</th><th>原值 → 新值</th><th class="colAct">操作</th></tr></thead>
              <tbody>
                ${patches.map((p) => `
                  <tr>
                    <td><b>${htmlText(p.sheet)}!${htmlText(p.cell)}</b></td>
                    <td>${htmlText(p.group)}<br><small class="mutedText">${htmlText(p.name)}</small></td>
                    <td class="diffCell"><span class="oldVal">${htmlText(String(p.oldValue ?? '-'))}</span> → <span class="newVal">${htmlText(String(p.newValue ?? '-'))}</span></td>
                    <td class="colAct"><button type="button" class="iconBtn" data-revert-sheet="${htmlAttr(p.sheet)}" data-revert-cell="${htmlAttr(p.cell)}">回退</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>`}
    </section>`;
}

export function bindPatchDrawerEvents(panel: HTMLElement, store: AppStore): void {
  panel.querySelector<HTMLButtonElement>('#exportPatchedXlsxBtn')?.addEventListener('click', () => exportPatches(store, 'xlsx'));
  panel.querySelector<HTMLButtonElement>('#exportPatchedXlsBtn')?.addEventListener('click', () => exportPatches(store, 'biff8'));
  panel.querySelector<HTMLButtonElement>('#revertAllPatchesBtn')?.addEventListener('click', () => store.revertAllPatches());
  panel.querySelectorAll<HTMLButtonElement>('[data-revert-cell]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sheet = btn.dataset.revertSheet ?? '';
      const cell = btn.dataset.revertCell ?? '';
      store.revertPatch(sheet, cell);
    });
  });
}

export function exportPatches(store: AppStore, format: 'xlsx' | 'biff8'): void {
  const parsed = store.state.project.parsed;
  const patches = store.effectivePatches();
  if (!parsed) {
    store.notify('warn', '请先导入工作簿');
    return;
  }
  if (patches.length === 0) {
    store.notify('warn', '当前没有需要导出的寄存器修改');
    return;
  }
  try {
    const baseName = parsed.fileName.replace(/\.(xlsx|xlsm|xls)$/i, '');
    if (format === 'xlsx' && parsed.sourceFormat !== 'xls' && store.state.sourceFileBuffer && /\.xlsx$/i.test(store.state.sourceFileName ?? parsed.fileName)) {
      const out = patchXlsxZip(store.state.sourceFileBuffer, patches);
      downloadBlob(`${baseName}.patched.xlsx`, out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      store.state.lastExportedPatchCount = patches.length;
      store.notify('ok', `已无损导出 ${baseName}.patched.xlsx（${patches.length} 处修改，列表已保留供复核）`);
    } else {
      const out = exportPatchedWorkbook(parsed.workbook, patches, format);
      const ext = format === 'biff8' ? 'xls' : 'xlsx';
      const mime = format === 'biff8'
        ? 'application/vnd.ms-excel'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      downloadBlob(`${baseName}.patched.${ext}`, out, mime);
      store.state.lastExportedPatchCount = patches.length;
      store.notify('ok', `已导出 ${baseName}.patched.${ext}（${patches.length} 处修改，列表已保留供复核）`);
    }
    store.emit('toolbar', 'patches');
  } catch (error) {
    store.notify('error', `导出失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
