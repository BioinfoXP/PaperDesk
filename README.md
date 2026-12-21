<div align="center">

<img src="assets/icon.png" alt="PaperDesk Logo" width="88" height="88" />

# PaperDesk · 科研文献与逐图精读工作台

**你的研究，从读懂每一张 Figure 开始。**

[![Version](https://img.shields.io/badge/version-0.8.0-007aff?style=flat-square)](https://github.com/BioinfoXP/PaperDesk)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-515154?style=flat-square)](https://github.com/BioinfoXP/PaperDesk)
[![Stack](https://img.shields.io/badge/Electron%20%2B%20React%20%2B%20PyMuPDF-1c1c1e?style=flat-square)](https://github.com/BioinfoXP/PaperDesk)
[![AI](https://img.shields.io/badge/AI-DeepSeek%20V4%20%7C%20ChatGPT%20%7C%20OpenAI%20API-28a745?style=flat-square)](https://github.com/BioinfoXP/PaperDesk)
[![Tests](https://img.shields.io/badge/tests-118%20passing-34c759?style=flat-square)](https://github.com/BioinfoXP/PaperDesk)

本地优先（Local-First）的科研文献管理、AI 逐图精读、PDF 悬浮翻译/荧光笔标注、多端 WebDAV 同步与学术论文写作一体化桌面工作台。

[核心亮点](#-核心亮点) · [界面实景](#-界面实景) · [AI 精读与写作闭环](#-科研工作流架构) · [快捷键](#-全局快捷键) · [安装与构建](#-快速开始与开发构建)

</div>

---

## ✨ 界面实景

### 浅色模式 · macOS Sonoma 视觉体系与「整篇 AI 速读」
> 左侧三态管理 + 智能视图 + 多级分类树；中间支持期刊徽标、星标、PDF 标注角标、多维排序及主文/补充材料父子缩进；右侧首屏即见结构化 **整篇 AI 速读** 与 Figure 画廊。

![PaperDesk 浅色主工作台](docs/screenshots/hero-light.png)

### 深色模式 · Apple Graphite 与右键快捷菜单
> 原生深色石墨配色（`#141416` / `#1C1C1E` + `#0A84FF`），文献卡片支持原生风格右键菜单（切换三态、标星、加入后台解析队列、DOI 补全、复制引用/BibTeX、导出 RIS）以及 **Obsidian / Markdown / PDF** 一键导出。

![PaperDesk 深色模式与右键菜单](docs/screenshots/hero-dark.png)

---

## 🎯 核心亮点

| 模块 | 核心能力 |
| :--- | :--- |
| **🔬 逐图精读 & 全文速读** | 自动提取 PDF 中的 Figure / Extended Data / Supplementary / Table；结论前置的「核心结论」首屏卡片、自然顺序 `A–Z` 子图导航、`精简速读 / 完整详尽` 切换、单图多轮 AI 追问、整篇 AI 速读卡片与后台多篇顺序解析队列。 |
| **🖍️ PDF 悬浮翻译 & 荧光笔** | PDF 原文窗口划选即唤轻量悬浮条，直连模型流式翻译或渲染真实半透明四色荧光笔高亮（写入独立 `annotated.pdf`，保持 `original.pdf` 不可变）；记住上次阅读页码 + 窗口内标注抽屉（`Ctrl+Shift+A`）。 |
| **📚 现代文献管理逻辑** | `未读 / 在读 / 已读` 三态闭环 + 5 大智能视图（重点星标、未分类、有标注/笔记、待完成解析、最近阅读）+ 6 种排序 + 分类/状态/多标签组合筛选 + 含空格英文科研标签 + 标签管理器 + 拖拽归类 + 重复文献检测与无损合并。 |
| **🤖 DeepSeek V4 & 多模型路由** | 原生接入 DeepSeek 官方 API（自动同步 `/models`，支持 `deepseek-flash` 原生视觉+推理、`deepseek-v4-pro` 深度推理与 `reasoning_content`），支持独立视觉模型、轻量加速模型路由与本机 Token 用量统计。 |
| **✍️ 写作工作台与证据联动** | 独立稿件工作台（五主章节 + Figure Legends + 风格范文 + Crossref/PubMed 真实核验引文 + 原生 Word 学术格式导出），关联本机文献时自动带入你亲自划过的 **PDF 荧光笔标注与整篇速读**。 |
| **☁️ 本地优先 & WebDAV 三方合并** | 数据完全保存在本机 `data/` 目录；可选 WebDAV 多设备同步，支持强 ETag 与无 ETag 兼容日志双协议、三方自动合并非重叠修改、6 路并行上传与 60s 防抖自动推送。 |

---

## 🖼️ 功能深度一览

### 1. 结论前置的左右分栏「逐图精读」
- 左栏常驻 Figure 缩略图导航（支持 `← / →` 键盘切图），中间高分辨率原图自由缩放拖拽，右栏先看 **核心结论 (TL;DR)** 再按自然排序（`A, B, C, D…`）逐子图核对实验对照与原文依据；支持顶部一键跳回 `PDF 原文 ↗` 对应页。

![逐图精读分栏视图](docs/screenshots/figure-reader.png)

### 2. Spotlight 风格快捷命令面板（`Ctrl+K`）
- 随时按下 `Ctrl+K` 秒搜全库文献、切换分类与智能视图、触发查重/标签管理/书目补全/同步/外观切换等高频命令，并内置键盘快捷键速查条。

![Ctrl+K 快捷命令面板](docs/screenshots/command-palette.png)

### 3. 重复文献自动扫描与无损合并
- 自动按 **相同 DOI** 与 **标题高度相似** 分组，综合图解完成度、AI 对话、PDF 标注与笔记字数智能推荐保留主文献；一键无损合并所有图解、对话（含截图）、笔记、荧光笔标注、标签与补充材料关联，其余副本安全移入回收站。

![重复文献检测与无损合并](docs/screenshots/duplicate-manager.png)

### 4. DeepSeek V4 原生接入与多模型分任务路由
- 支持 **ChatGPT 官方授权**、**DeepSeek 官方 API**（同步最新 `deepseek-flash` / `deepseek-v4-pro`、可调思考强度 `high / max / low / disabled`、纯文本主模型读图自动切换 `deepseek-flash`）及任意 **OpenAI 兼容接口 / 本地模型**，密钥由 Windows 账户加密保存在本机。

![DeepSeek V4 与多模型设置](docs/screenshots/settings-deepseek.png)

---

## 🔄 科研工作流架构

```mermaid
flowchart LR
    A["导入 PDF / 监控文件夹<br/>(Watch Folder / 拖拽)"] --> B["PyMuPDF 本地解析<br/>(提取 Figure / 图注 / 正文 / DOI)"]
    B --> C["自动 DOI 补全<br/>(Crossref / PubMed / .bib 反哺)"]
    C --> D["SQLite + FTS5 v2 全文索引<br/>(标题/期刊/正文/图解/速读/PDF标注)"]
    D --> E["阅读与 AI 精读<br/>(整篇速读 · 逐图解析 · PDF悬浮翻译与荧光笔)"]
    E --> F["跨文献多轮对比 & 知识沉淀<br/>(Obsidian YAML / Markdown / PDF / BibTeX·RIS)"]
    E --> G["文章写作工作台<br/>(自动带入荧光笔高亮证据 · 核验引文 · 导出 Word)"]
    D <--> H["可选 WebDAV 多端同步<br/>(三方自动合并 · 离线冲突解决)"]
```

---

## ⌨️ 全局快捷键

| 快捷键 | 作用域 | 功能 |
| :--- | :--- | :--- |
| `Ctrl + K` | 全局 | 打开 / 关闭快捷命令面板 |
| `↑` / `↓` | 文献库 | 切换上一篇 / 下一篇文献 |
| `←` / `→` | 逐图阅读 | 切换上一张 / 下一张 Figure |
| `O` | 文献阅读 | 打开当前文献的 PDF 原文窗口 |
| `S` | 文献阅读 | 切换重点星标 |
| `1` / `2` / `3` | 文献阅读 | 快速标记为 `未读` / `在读` / `已读` |
| `Ctrl + T` | PDF 原文窗口 | 悬浮弹窗 AI 流式翻译所选文字 |
| `Ctrl + H` | PDF 原文窗口 | 黄色荧光笔高亮所选文字并写入标注 |
| `Ctrl + Shift + A` | PDF 原文窗口 | 打开 / 收起窗口内标注与译文抽屉 |
| `Ctrl + F` | PDF 原文窗口 | PDF 原文内查找文字 |
| `Esc` | 全局 | 关闭当前弹窗、命令面板或逐图阅读 |

---

## 🚀 快速开始与开发构建

### 终端用户（便携版）
1. 下载或构建 Windows x64 便携目录，解压至任意具备读写权限的目录（勿在压缩包预览中直接运行）。
2. 双击 `PaperDesk.exe` 即可启动，无需安装 Python 或 Node.js。
3. 拖入 PDF / 文件夹（或在「设置 → 本地数据」配置 **Watch Folder 自动监控目录**）即可入库；所有数据保存在程序旁的 `data/` 目录中。

### 开发者从源码构建
环境要求：**Node.js 24+**、**Python 3.12+**（依赖锁定在 [package-lock.json](package-lock.json) 与 [worker/requirements.txt](worker/requirements.txt)）。

```powershell
# 1. 安装前端与 Electron 依赖
npm.cmd ci

# 2. 安装 Python PDF 工作进程依赖
python -m pip install -r worker/requirements.txt

# 3. 构建前端资源
npm.cmd run build

# 4. 运行全套单元测试（118 项）
npm.cmd test

# 5. 开发模式启动
npm.cmd start

# 6. 打包独立 Python worker 与 Windows x64 便携版
./scripts/package-worker.ps1
npm.cmd run pack
```

---

## 📂 项目目录结构

```text
PaperDesk/
├── electron/                 # Electron 主进程与核心服务
│   ├── core.cjs              # SQLite 存储、迁移、多维筛选排序与统计引擎
│   ├── library-tools.cjs     # FTS5 v2 全文检索、整篇速读、跨文献多轮对话、查重无损合并、标签管理
│   ├── figure-analysis.cjs   # 分段逐图解析、子图自然排序、断点恢复
│   ├── original-reader.cjs   # PDF 原文窗口、悬浮翻译/荧光笔弹窗、窗口内标注抽屉、页码记忆
│   ├── ai.cjs                # DeepSeek V4 / ChatGPT / OpenAI 兼容接入与多模型分任务路由
│   ├── metadata.cjs          # Crossref/PubMed 联网补全、BibTeX/RIS 导入解析与格式化导出
│   ├── webdav.cjs            # WebDAV 双协议同步、三方自动合并与冲突处理
│   └── writing-*.cjs         # 学术写作工作台引擎、引文核验与 Word 导出
├── src/                      # React + Vite 渲染层
│   ├── main.jsx              # 主工作台、智能视图、右键菜单、拖拽归类、状态栏与快捷键
│   ├── ReadingTools.jsx      # 结论前置逐图精读器与笔记工作台
│   ├── ArticleOverviewCard.jsx # 整篇 AI 速读卡片（按需拆包）
│   ├── CommandPalette.jsx    # Ctrl+K Spotlight 快捷命令面板（按需拆包）
│   ├── WorkbenchTools.jsx    # 多轮跨文献问答、查重合并、标签管理、分类管理弹窗
│   ├── WritingWorkbench.jsx  # 独立写作工作台（按需拆包）
│   └── macos-theme.css       # macOS Sonoma/Sequoia 浅色与深色设计系统
├── worker/                   # PyMuPDF 独立常驻 PDF 渲染与荧光笔高亮工作进程
├── tests/                    # 118 项单元测试 + 多场景 Playwright Electron E2E 测试
├── docs/                     # 存储/同步规范、写作模块指南与实景截图
└── licenses/                 # 第三方组件与 PyMuPDF AGPL-3.0 许可声明
```

---

## 💾 数据安全、备份与 WebDAV 同步

- **本地数据目录**：`data/library.sqlite` 为文献与写作主库；`data/library/` 保存不可变的原始 PDF、标注版 PDF、图件与正文；`data/manuscripts/` 保存写作原件；`data/credentials/` 保存 Windows 账户加密凭据（不包含在导出备份与 WebDAV 同步中）。
- **一键完整备份**：在「设置 → 本地数据」点击「备份完整文献库」生成 ZIP；迁移电脑时关闭程序并将备份中的目录还原至 `data/`，重新填写 AI Key / 登录即可。
- **WebDAV 多端同步**：支持强 ETag 条件写入与兼容追加日志双模式（自动探测服务器能力）；支持三方非重叠编辑自动合并、离线冲突解决与 60s 防抖自动推送。详见 [存储与同步规范](docs/storage-and-sync.md)。

---

## 📜 版本历史

<details>
<summary>点击展开完整更新日志（v0.8.0 → v0.2.0）</summary>

### v0.8.0（当前版本）
- **DeepSeek V4 与多模型分任务路由**：原生支持 DeepSeek 官方 `/models` 同步（`deepseek-flash` 原生视觉+推理、`deepseek-v4-pro` 旗舰推理、`reasoning_content` 思考流），独立视觉模型与轻量加速模型路由、本机 Token 用量统计。
- **macOS 风格界面重塑**：无边框窗口 + 右上角窗口控制、Apple System Blue 与中性灰层级、浅色/深色/跟随系统三主题全覆盖。
- **PDF 悬浮翻译、四色荧光笔与标注抽屉**：划选右键或 `Ctrl+T`/`Ctrl+H` 翻译与高亮（独立 `annotated.pdf`），支持断点记住页码与 `Ctrl+Shift+A` 窗口内标注抽屉。
- **阅读与 AI 精读全面增强**：修复跨引用导致的子图顺序错乱（全局自然排序 `A–Z`）、结论前置首屏卡片、`精简速读 / 完整详尽` 切换、新增「整篇 AI 速读」、后台多篇批量解析队列、跨文献多轮对话与导出。
- **文献管理逻辑重构**：补齐「在读文献」与 5 大智能视图、6 种排序、多标签组合筛选（支持含空格英文标签）、标签管理器、拖拽归类、右键菜单、主文/补充材料父子缩进、重复文献检测与无损合并、自动 DOI 补全、BibTeX/RIS 导出与反哺补全、Watch Folder 自动监控导入、Obsidian YAML 笔记导出、`Ctrl+K` 命令面板。
- **写作工作台与同步性能**：写作工作台关联文献自动带入 PDF 荧光笔标注与整篇速读；WebDAV 升级三方自动合并、6 路并行上传与 60s 防抖推送；优化 PyMuPDF 打包体积与 PDF 翻页流畅度。

### v0.7.x 写作工作台与可靠性增强
- 独立稿件写作工作台（五主章节、Figure Legends、风格范文、PubMed/Crossref 引文核验、Word/Markdown/BibTeX/RIS 导出）。
- 子图级证据卡、AI 子图识别、整图结论本地恢复、回收站永久删除、WebDAV 历史批量核对与冲突并排对比。

### v0.6.x – v0.2.x 基础工作台演进
- Figure 独立多轮 AI 对话（支持截图粘贴/拖入）、PDF 原文独立窗口、分段逐图解析与断点恢复、多级分类目录树、本地 FTS5 全文搜索、WebDAV 双协议同步与分栏高清矢量读图。

</details>

---

## 👤 作者与许可

- **作者**：**Peng Xia**（School of Basic Medical Sciences, Lanzhou University · `xp294053@163.com`）
- **第三方许可**：
  - ChatGPT 登录基于 OpenAI Sign-in with ChatGPT DevKit（原许可与修改说明见 `licenses/`）。
  - PDF 解析与高亮渲染使用 PyMuPDF（许可见 [licenses/PyMuPDF-COPYING.txt](licenses/PyMuPDF-COPYING.txt)，源码见 [worker/pdf_worker.py](worker/pdf_worker.py)）。
  - 其余依赖与写作原则声明见 [licenses/THIRD-PARTY.md](licenses/THIRD-PARTY.md) 与 [licenses/WRITING-STYLE-NOTICE.md](licenses/WRITING-STYLE-NOTICE.md)。
