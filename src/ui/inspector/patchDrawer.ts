import { patchBiff8Xls } from '../../core/biff8Patch';
import { isOle2Buffer } from '../../core/mtkXlsDecrypt';
import type { AppStore } from '../../state/store';
import { downloadBlob, htmlAttr, htmlText } from '../domUtils';
import { buildPatchedFileName, exportPatchedWorkbook, patchXlsxZip } from '../xlsxPatch';

export function renderPatchDrawerHtml(store: AppStore): string {
  const patches = store.effectivePatches();
  const parsed = store.state.project.parsed;
  const isXlsSource = parsed?.sourceFormat === 'xls';
  const disabled = !parsed || patches.length === 0 ? 'disabled' : '';

  const exportButtons = isXlsSource
    ? `
          <button id="exportPatchedXlsBtn" type="button" class="primaryBtn" ${disabled} title="BIFF8 二进制单元格级无损回写，100% 保留原表格颜色、边框、字体、列宽与 History 页">
            导出 .xls（原格式无损）
          </button>
          <button id="exportPatchedXlsxBtn" type="button" ${disabled} title="跨格式转换为纯数据 .xlsx（不保留原 .xls 样式；如需带样式 .xlsx 请先导出 .xls 再用 Excel 另存）">
            另存 .xlsx（纯数据）
          </button>`
    : `
          <button id="exportPatchedXlsxBtn" type="button" class="primaryBtn" ${disabled} title="cell 级 ZIP/XML 无损回写，100% 保留原表格样式、列宽与公式">
            导出 .xlsx（原格式无损）
          </button>
          <button id="exportPatchedXlsBtn" type="button" ${disabled} title="跨格式转换为纯数据 .xls（不保留原 .xlsx 样式）">
            另存 .xls（纯数据）
          </button>`;

  return `
    <section class="panelSection">
      <div class="sectionHead">
        <h3>修改记录 & 导出 (${patches.length})</h3>
        <div class="sectionActions">${exportButtons}
          <button id="revertAllPatchesBtn" type="button" class="dangerBtn" ${patches.length === 0 ? 'disabled' : ''}>
            全部回退
          </button>
        </div>
      </div>
      <p class="hint">
        ${isXlsSource
          ? '当前源文件为 .xls：点击「导出 .xls（原格式无损）」采用 BIFF8 二进制单元格级原地回写，100% 保留原表格样式、颜色、边框、列宽、合并单元格、History 页与原加密；仅跨格式「另存 .xlsx」为纯数据转换。'
          : '当前源文件为 .xlsx：点击「导出 .xlsx（原格式无损）」采用 cell 级无损 XML 回写，完整保留原样式与公式；仅跨格式「另存 .xls」为纯数据转换。'}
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
    const srcName = store.state.sourceFileName ?? parsed.fileName;
    const srcBuf = store.state.sourceFileBuffer;
    const now = new Date();
    if (format === 'biff8' && parsed.sourceFormat === 'xls' && srcBuf && isOle2Buffer(srcBuf)) {
      const outName = buildPatchedFileName(parsed.fileName, 'xls', now);
      const out = patchBiff8Xls(srcBuf, patches);
      downloadBlob(outName, out, 'application/vnd.ms-excel');
      store.state.lastExportedPatchCount = patches.length;
      store.notify('ok', `已原格式无损导出 ${outName}（${patches.length} 处修改，保留全部原样式与结构）`);
    } else if (format === 'xlsx' && parsed.sourceFormat !== 'xls' && srcBuf && /\.(xlsx|xlsm)$/i.test(srcName)) {
      const ext = /\.xlsm$/i.test(srcName) ? 'xlsm' : 'xlsx';
      const outName = buildPatchedFileName(parsed.fileName, ext, now);
      const out = patchXlsxZip(srcBuf, patches);
      downloadBlob(outName, out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      store.state.lastExportedPatchCount = patches.length;
      store.notify('ok', `已原格式无损导出 ${outName}（${patches.length} 处修改，保留全部原样式与公式）`);
    } else {
      const out = exportPatchedWorkbook(parsed.workbook, patches, format);
      const ext = format === 'biff8' ? 'xls' : 'xlsx';
      const outName = buildPatchedFileName(parsed.fileName, ext, now);
      const mime = format === 'biff8'
        ? 'application/vnd.ms-excel'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      downloadBlob(outName, out, mime);
      store.state.lastExportedPatchCount = patches.length;
      store.notify('warn', `已跨格式另存 ${outName}（${patches.length} 处修改，纯数据不含原样式；如需保留原格式请导出原扩展名）`, 5500);
    }
    store.emit('toolbar', 'patches');
  } catch (error) {
    store.notify('error', `导出失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
