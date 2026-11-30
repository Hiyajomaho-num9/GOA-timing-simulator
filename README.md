# GOA Timing Simulator

面向面板点屏与时序调试工程师的 **GOA Timing 波形仿真与寄存器调参工具**，按原厂 Excel 寄存器结构解析与调试 **MT9216 / MT9219 / MT9603 / MT9633 / MT9016** 的 GPIO Timing、MT9603/9016 多协议 P2P `Driver_TP`、外部 Level Shifter 输出及边沿时序测量，并支持将修改直接回写导出为 `.xlsx` / `.xls`。

- **Windows 免安装正式版（Latest）**：[Releases / Latest](https://github.com/Hiyajomaho-num9/GOA-timing-simulator/releases/latest)
- **最新开发构建（`main` 自动打包）**：[Releases / nightly](https://github.com/Hiyajomaho-num9/GOA-timing-simulator/releases/tag/nightly)

![GOA Timing Simulator 界面预览](docs/assets/goa-timing-simulator-preview.png)

---

## 核心特性

### 1. 原厂表格直读与无损回写
- **直接拖入或打开 `.xlsx` / `.xlsm` / `.xls`**：内置纯 TypeScript 实现的 MTK 加密 `.xls`（BIFF8 / Graffito `**`）透明解密，无需手动转格式。
- **双格式原样无损回写**：
  - 原文件为 `.xls`（含 RC4 加密 MTK `.xls`）时，导出 `.xls` 采用 **BIFF8 二进制单元格级原地回写**，100% 保留原表格颜色、字体、边框、列宽、行高、合并单元格、公式、`History` 页、附加流与原加密；
  - 原文件为 `.xlsx` / `.xlsm` 时，导出采用 **cell 级 ZIP/XML 无损修补**，完整保留原工作簿样式、公式与无关工作表；
  - 另提供跨格式纯数据转换（`.xls ↔ .xlsx`）作为辅助选项。
- **严格校验**：导入时校验 `Panel` / `GPIO` 表、有效 `PanelHTotal` / `PanelVTotal` 及可识别的 GPO entry，拒绝静默回退到假默认值。

### 2. MT9603 / MT9633 多协议 P2P CMD 解析与 `Driver_TP` 实时拟合
- **协议与架构自动识别**：根据 `Version -> Panel Interface`、`PanelLinkExtType` 及 `GENERAL` 寄存器自动识别 **`CSPI` / `ISP` / `CMPI` / `CEDS` / `EPI` / `CHPI`**（支持手动切换或切回 `Manual`），并自动判定 **`1G1D` / `DRD (2G1D)` / `TRD (3G1D)`**、Lane 数与 DRD 双脉冲间距 `rd_2nd_de_dly`。
- **单通道参考 + 全通道同步改参**：可任选一个有效 Driver 通道（默认 `CH0`）作为 `Driver_TP` 参考；实时修改解码字段或 32-bit 十六进制 `P2P_CMD*` 寄存器时，波形即时更新并记录为 `GENERAL!<cell>` 补丁，支持撤销/重做、单格回退和导出回写。
- **各协议拟合规则**：

| 协议 | 解析寄存器（`GENERAL` 表） | `Driver_TP` 拟合方式 |
| --- | --- | --- |
| **CSPI / ISP** | `ISP_Drveir common_Setting`（`set_4..set_15`, `set_cnt`）、`P2P_CMD0` | 脉宽 `set_5 × 2 PCNT`；`1G1D` 位于行尾 `HFDEend + 116p`（支持跨行卷绕），`DRD` 按 `rd_2nd_de_dly × 3 PCNT` 生成双脉冲 |
| **CMPI** | `CHx_CMD0`（`bit[15:8]` TP 字节）、`CHx_CMD1` | 脉宽 `(TP_byte + overhead) × 6 PCNT`；`DRD` 自动生成双脉冲；同步全通道改 TP 字节时保留各通道低字节（如 960ch `0x04` / 边缘 966ch `0x03`） |
| **CEDS / EPI** | `P2P_CMD1 (CTRS)`、`P2P_CMD2 (CTRE)` | 按 APN 6.1 解码 `SOE_Start[9:0]` 与 `SOE_End[7:0]`（`CMD2[17:10]`），支持直接改 Start/End 或整字 hex |
| **CHPI** | `CMD0 (CTRL_L B0-2)`、`CMD3 (B3)`、`CMD5 (CTRL_F B2-5)`、`CMD6 (B7,9-11)`、`CMD7 (B8)` | 按 APN 6.2 Table 6-1 映射，可选屏厂自定义 TP Byte 槽位与步进（ns），支持按字节或整字编辑 |
| **Manual** | 无（用户自定义脉宽与周期） | 兼容手动设定正脉宽与周期模式（跟随 1 line / 时间 / PCNT） |

### 3. 示波器级波形工作台
- **双操作模式**：`浏览/测量 (V)` 与 `拖拽边沿 (E)` 清晰分离，防止测量时误拖寄存器。
- **精准交互**：边沿自动吸附 / 自由选点、框选缩放、滚轮以光标为中心缩放、底部 Minimap 拖拽视口、左侧信号标签拖拽排序、自适应撑满窗口行高、快速跳转（支持 `L100`、`L1.P200`、`200us` 等格式）。
- **多帧与性能**：支持 `TP↔CK` / `帧头` / `帧尾` / `1F` / `120F` 预设视图，`120F` 长时域查询由 Web Worker 后台按需分桶渲染。
- **完整撤销体系**：支持 60 步全局 Undo / Redo（`Ctrl+Z` / `Ctrl+Y`）、右侧「修改」抽屉查看净变更 diff、逐格回退或一键全部回退，以及 Memory 快照前后对比。

### 4. Level Shifter 仿真与 `TER / CPV2` 校验
- 支持 **None（原生 GPO 调试）**、**单 EK86707A**、**双 EK86707A**、**单 iML7272B / iML7272BK**、**单 EK86752B** 输出波形预览，并支持 `LS BIN` 配置导入/导出。
- 单 EK86707A `TER / CPV2` 自动校验规则：
  - `CPV2 Repeat_mode_SEL=0 && OCP_SEL=1` → 判定为 `CPV2`
  - `CPV2 Repeat_mode_SEL=1 && OCP_SEL!=1` → 判定为 `TER`
  - `CPV2 Repeat_mode_SEL=1 && OCP_SEL=1` → 强告警（帧刷新与二进八出逻辑冲突）
  - `CPV2 Repeat_mode_SEL=0 && OCP_SEL!=1` → 提示人工确认，不静默猜测
- `RST` 信号无可靠通用寄存器规则，由用户在界面手动映射。

### 5. 自由测量与一键目标修正
- 不内置写死的厂商 Spec 模板：用户可任选两个边沿或手动点建立 `T1 / T2 / ...` 测量项。
- 输入目标值（支持 `ns` / `us` / `ms` / `pcnt` / `lcnt`）后实时显示误差，支持一键修正起点或终点寄存器值：
  - `pcnt` / `lcnt` 目标随时基自动换算，`ns` / `us` / `ms` 保持物理时间不变；
  - 同一 entry 同时控制测量起终点时不提供间距修正；
  - MT9603 修改/拖拽自动避让行尾 PCNT 盲区。

---

## 快速开始

### 直接使用（Windows 桌面端）
前往 [Releases](https://github.com/Hiyajomaho-num9/GOA-timing-simulator/releases) 下载 `GOA-Timing-Simulator-*-win-x64.exe` 双击运行，将 `.xls` / `.xlsx` 屏参文件直接拖入窗口即可开始调试。

### 本地源码运行与构建
环境要求：Node.js `^20.19.0 || >=22.12.0`（`.nvmrc` 指定 Node 22），npm 10+。

```bash
# 安装锁定依赖（SheetJS 0.20.3 来自 cdn.sheetjs.com）
npm ci

# 启动本地 Web 开发服务
npm run dev

# 类型检查 + 全部单元测试（124 项）+ 生产构建
npm run check

# 打包 Windows 单文件 EXE（Neutralinojs，首次需先拉取固定版本运行时）
npx neu update
npm run dist:win
```

---

## 快捷键与画布操作

| 操作 / 快捷键 | 功能 |
| --- | --- |
| `V` / `E` | 切换 `浏览/测量` 与 `拖拽边沿` 模式 |
| `S` | 开关边沿吸附 |
| `Space` / `0` | 复位当前预设视图 |
| `+` / `-` 或滚轮 | 以鼠标位置为中心放大 / 缩小时间轴 |
| `←` / `→` | 浏览模式平移时间轴；编辑模式选中边沿后微调（`±1` / `Shift ±10` / `Ctrl ±100` PCNT） |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做（含 GPIO、Combin/Mask、P2P CMD、测量与 LS 配置） |
| `Esc` | 清除当前选点、选中边沿或关闭弹窗 |
| 拖拽信号名 / 拖入文件 | 调整波形行显示顺序 / 直接加载 `.xls` `.xlsx` `.xlsm` |

---

## 时基与核心仿真语义

### 时间基准

- **MT9216 / MT9219**（`Htotal = PanelHTotal + 1`，`pcntPerLine = Htotal`）：
  ```text
  1 pcnt  = 1 / (Htotal × Vtotal × frameRate)
  1 lcnt  = Htotal × 1 pcnt
  1 frame = 1 / frameRate
  ```
- **MT9603 / MT9633 / MT9016**（半行 PCNT：`pcntPerLine = floor(Htotal / 2)`，`pcntMax = min(floor(PanelMinHTotal / 2 - 1), floor(Htotal / 2 - 9))`）：
  ```text
  1 pcnt  = 1 / (pcntPerLine × Vtotal × frameRate)
  1 lcnt  = pcntPerLine × 1 pcnt
  1 frame = 1 / frameRate
  ```

### GPO 核心模型
- **Entry** 表示电平切换点而非边沿脉冲。
- **`Repeat_mode_SEL = 0`（by line）**：按行周期重复，行尾电平延续（carry）到下一行行首，禁止修改 LCNT。
- **`Repeat_mode_SEL = 1`（by frame）**：按一维绝对位置 `LCNT × pcntPerLine + PCNT` 触发，拖拽保持原 FCNT 不隐式跨帧。
- **Mask**：按 V/H 区域过滤，区域外输出 `Region_other_Value`。
- **Combin**：严格按真实 `Combin_Type_SEL` 计算融合输出（`raw` 主 GPO + `source` 辅助源 → `merge` 最终输出）。

---

## 自动化 CI 与发布流程

仓库配置了 3 条 GitHub Actions 工作流（`.github/workflows/`）：

- **`ci.yml`**：在 Linux Node 20 / 22 / 24 上执行 `npm run check`（`tsc` 类型检查、全量单元测试、`vite build`）与 `npm audit --audit-level=high`。
- **`windows-auto-release.yml`**：每次推送到 `main` 分支自动在 `windows-latest` 上编译、校验 PE 与内嵌资源，并滚动更新 [`nightly`](https://github.com/Hiyajomaho-num9/GOA-timing-simulator/releases/tag/nightly) Pre-release（含 `.exe`、`.sha256` 和 `build-info.json`）。
- **`windows-release.yml`**：同步版本号到 `package.json`、`package-lock.json` 和 `neutralino.config.json` 后推送 `vX.Y.Z` tag，自动构建并发布对应的正式 GitHub Release（仅正式 tag 标记为 Latest）。

---

## 项目结构与延伸文档

```text
src/
├── core/                  # 纯 TS 核心引擎：XLSX/加密 XLS 解析、MT9603 P2P CMD 拟合与编辑、GPO/LS 仿真、120F Worker 引擎
├── state/                 # 响应式 Store、60 步 Undo/Redo、Level Shifter 辅助与映射
└── ui/                    # Canvas 波形与 Minimap 渲染、工具栏、4 栏 Inspector（GPIO/测量、Combin/Mask、TP/LS、修改导出）
docs/
├── goa-timing-xlsx-parameter-guide.md   # Panel / GPIO / Entry / Mask / Combin / LS / Patch 详细参数指南
├── EK86752B_level_shifter适配审核.md     # EK86752B 适配说明
└── windows-validation.md                # Windows EXE 实机验收清单
```
