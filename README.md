<div align="center">

<img src="assets/icon.png" alt="PaperDesk Logo" width="92" height="92" />

# PaperDesk

### 你的研究，从读懂每一张 Figure 开始。

*Local-First 科研文献管理 · 结论前置逐图精读 · PDF 悬浮划词翻译与四色荧光笔 · 单图/跨文献 AI 问答 · 独立学术写作工作台*

<p>
  <a href="https://github.com/BioinfoXP/PaperDesk"><img src="https://img.shields.io/badge/Version-0.8.0-007aff?style=flat-square" alt="Version" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-3a3a3c?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Stack-Electron%20%2B%20React%20%2B%20PyMuPDF-1c1c1e?style=flat-square" alt="Stack" />
  <img src="https://img.shields.io/badge/AI-DeepSeek%20V4%20%7C%20ChatGPT%20%7C%20OpenAI%20API-10b981?style=flat-square" alt="AI" />
  <img src="https://img.shields.io/badge/Tests-123%20Passing-34c759?style=flat-square" alt="Tests" />
  <img src="https://img.shields.io/badge/Privacy-Local--First-6366f1?style=flat-square" alt="Local-First" />
</p>

<p>
  <a href="https://github.com/BioinfoXP/PaperDesk/releases/latest">
    <img src="https://img.shields.io/badge/%E2%AC%87%EF%B8%8F%20%E4%B8%8B%E8%BD%BD%20Windows%20x64%20%E5%85%8D%E5%AE%89%E8%A3%85%E4%BE%BF%E6%90%BA%E7%89%88%20(v0.8.0)-007aff?style=for-the-badge" alt="下载 Windows x64 免安装便携版" />
  </a>
</p>

<p>
  <a href="#-全景功能演示视频">演示视频</a> ·
  <a href="#-六大核心亮点">核心亮点</a> ·
  <a href="#-实景界面画廊">实景画廊</a> ·
  <a href="#-端到端科研工作流">架构流程</a> ·
  <a href="#-全局快捷键">快捷键</a> ·
  <a href="#-快速开始与开发构建">快速开始</a> ·
  <a href="#-author--license">Author</a>
</p>

</div>

---

## 🎬 全景功能演示视频

<div align="center">

<a href="https://github.com/BioinfoXP/PaperDesk/blob/master/docs/media/PaperDesk-v0.8.0-intro-zh.mp4" title="点击观看 PaperDesk v0.8.0 1080p 60fps 全景功能演示视频">
  <img src="docs/media/video-cover.png" alt="PaperDesk v0.8.0 全景功能演示视频封面" width="100%" />
</a>

<p>
  <sub>
    🎬 <a href="https://github.com/BioinfoXP/PaperDesk/blob/master/docs/media/PaperDesk-v0.8.0-intro-zh.mp4"><strong>在线查看演示视频（1080p · 60fps · 中文配音）</strong></a>
    &nbsp;|&nbsp;
    ⬇️ <a href="https://github.com/BioinfoXP/PaperDesk/raw/master/docs/media/PaperDesk-v0.8.0-intro-zh.mp4"><strong>直接下载 MP4 视频</strong></a>
  </sub>
</p>

</div>

<details>
<summary><strong>📑 展开视频章节目录（03:56 全功能导览）</strong></summary>

| 时间段 | 章节 | 演示内容 |
| :---: | :--- | :--- |
| `00:00 – 00:18` | **开场全景导览** | PaperDesk 本地优先定位与 9 大核心模块全景 |
| `00:18 – 00:38` | **01 · 现代文献库管理** | macOS 极简界面、未读/在读/已读三态、智能视图、期刊徽标、多标签筛选、补充材料自动缩进 |
| `00:38 – 00:57` | **02 · 查重合并与自动化** | DOI/标题查重与无损合并、DOI 自动补全、Watch Folder 监控导入、BibTeX/RIS 与 Obsidian 导出 |
| `00:57 – 01:15` | **03 · 整篇 AI 速读与队列** | 首屏五维结构化整篇 AI 速读卡片、多篇论文后台批量解析队列（暂停/继续/跳过） |
| `01:15 – 01:36` | **04 · 结论前置逐图精读** | 自动提取高清 Figure、原图无损缩放与裁切校正、核心结论前置、`A–Z` 自然排序与断点续跑 |
| `01:36 – 01:59` | **05 · PDF 划词翻译与荧光笔** | 页码记忆、`Ctrl+T` 悬浮流式学术翻译、`Ctrl+H` 四色荧光笔护原件、`Ctrl+Shift+A` 标注抽屉与 FTS5 检索 |
| `01:59 – 02:19` | **06 · 单图 AI 深度问答** | 每图独立多轮对话、自动附带原图/图注/正文、支持粘贴局部截图追问、一键追加到本图笔记 |
| `02:19 – 02:39` | **07 · 跨文献多轮综合问答** | 最多勾选 20 篇横向对比、自动引入速读与荧光笔高亮、结论标明 `[文献1]` 出处、导出 Markdown |
| `02:39 – 03:06` | **08 · DeepSeek V4 与多模型** | DeepSeek 官方实时同步（`deepseek-flash` 视觉 + `deepseek-v4-pro` 推理）、思考强度、分任务路由与加密 |
| `03:06 – 03:27` | **09 · 独立学术写作工作台** | 主图/补图驱动分章成稿、荧光笔高亮直通写作论据、Crossref/PubMed 核验引文、一键导出 Word |
| `03:27 – 03:46` | **10 · Ctrl+K · 深色 · WebDAV** | 全局命令面板、Apple Graphite 深色模式横扫切换、WebDAV 三方自动合并与 60s 防抖推送 |
| `03:46 – 03:56` | **尾声 · 本地优先与开源** | 全部数据保存在本机，开源地址与作者信息 |

</details>

---

## ✨ 六大核心亮点

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🔬 结论前置 · 逐图精读 & 整篇速读</h3>
      自动提取论文中的 Figure / Extended Data / Supplementary / Table；首屏展示五维 <strong>整篇 AI 速读</strong> 与后台批量解析队列；点击图表进入左右分栏精读，先看 <strong>核心结论 (TL;DR)</strong>，再按 <code>A–Z</code> 自然顺序逐子图核对实验对照与原文依据，支持裁切校正与断点续跑。
    </td>
    <td width="50%" valign="top">
      <h3>🖍️ PDF 划词翻译 & 四色荧光笔（护原件）</h3>
      内置 PDF 阅读器自动记住上次页码；划选英文即唤极简悬浮条，<code>Ctrl+T</code> 直连大模型流式学术翻译，<code>Ctrl+H</code> 四色荧光笔高亮并同步保存译文。高亮写入独立 <code>annotated.pdf</code>，<strong>绝不改动原始 PDF</strong>；<code>Ctrl+Shift+A</code> 展开窗口内抽屉一键跳页，自动入库 FTS5 全文检索。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>💬 单图深挖 & 跨文献 20 篇多轮问答</h3>
      <strong>单图对话</strong> 自动附带高清原图、完整图注与关联正文，支持直接 <code>Ctrl+V</code> 粘贴局部截图追问、版本重试与一键追加笔记；<strong>跨文献多轮问答</strong> 支持一次勾选最多 20 篇论文，自动引入整篇速读与你的 PDF 荧光笔高亮横向对比，每条结论标明 <code>[文献1]</code> 来源。
    </td>
    <td width="50%" valign="top">
      <h3>🤖 DeepSeek V4 原生同步 & 多模型路由</h3>
      原生对接 <strong>DeepSeek 官方 API</strong>（实时同步 <code>/models</code>，支持 <code>deepseek-flash</code> 原生视觉+推理、<code>deepseek-v4-pro</code> 旗舰推理与思考强度调节），同时兼容 <strong>ChatGPT 官方授权</strong> 及任意 OpenAI 兼容/本地模型；支持独立视觉/轻量加速路由、自定义科研偏好、Token 统计与 Windows 本地加密。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>✍️ 独立学术写作工作台 & 证据联动</h3>
      围绕主图与补充图按五大章节（Results / Methods / Introduction / Discussion / Abstract）与 Figure Legends 组织稿件；关联本机文献时自动带入 <strong>PDF 荧光笔高亮与整篇速读</strong> 作为论据，内置 Crossref/PubMed 真实引文核验、学术符号排版与原生 Word (<code>.docx</code>) 一键导出。
    </td>
    <td width="50%" valign="top">
      <h3>📚 现代文献治理 & WebDAV 三方合并</h3>
      <code>未读 / 在读 / 已读</code> 三态闭环 + 5 大智能视图 + 6 种排序 + 多标签筛选 + 补充材料层级缩进 + 重复文献一键无损合并 + Watch Folder 监控入库 + BibTeX/RIS 与 Obsidian YAML 导出；可选 <strong>WebDAV 多端同步</strong>（强 ETag/日志双协议、三方自动合并、60s 防抖推送）。
    </td>
  </tr>
</table>

---

## 🖼️ 实景界面画廊

### 1. macOS 视觉体系 · 浅色 / Apple Graphite 深色双主题
<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/hero-light.png" alt="PaperDesk 浅色主工作台" /><br />
      <sub><strong>浅色模式</strong> · 三态视图、智能筛选、补充材料缩进与整篇 AI 速读</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/hero-dark.png" alt="PaperDesk 深色模式与右键菜单" /><br />
      <sub><strong>Apple Graphite 深色模式</strong> · 原生右键菜单与 Obsidian / BibTeX 导出</sub>
    </td>
  </tr>
</table>

### 2. 核心阅读闭环 · 逐图精读分栏 & PDF 划词翻译荧光笔
<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/figure-reader.png" alt="逐图精读分栏视图" /><br />
      <sub><strong>逐图精读分栏</strong> · 高清原图缩放、核心结论前置与 A–Z 自然排序子图</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/pdf-popup-translate.png" alt="PDF 划词翻译与四色荧光笔" /><br />
      <sub><strong>PDF 悬浮划词翻译与荧光笔</strong> · 流式学术翻译、四色高亮与右侧标注抽屉</sub>
    </td>
  </tr>
</table>

### 3. 双层 AI 科研问答 · 单图深度追问 & 跨文献多轮对比
<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/figure-chat.png" alt="单图 AI 深度问答" /><br />
      <sub><strong>单图 AI 对话</strong> · 自动带入原图/图注/正文，支持截图追问与追加笔记</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/compare-papers.png" alt="跨文献多轮 AI 综合问答" /><br />
      <sub><strong>跨文献多轮综合问答</strong> · 最多 20 篇横向对比，带 [文献1] 溯源与高亮依据</sub>
    </td>
  </tr>
</table>

### 4. 模型生态与学术写作 · DeepSeek V4、分任务路由 & 写作工作台
<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/settings-deepseek.png" alt="DeepSeek V4 官方接入" /><br />
      <sub><strong>DeepSeek V4 原生接入</strong> · 实时同步模型与思考强度</sub>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/settings-ai-routing.png" alt="多模型分任务路由" /><br />
      <sub><strong>多模型分任务路由</strong> · 视觉/轻量拆分与科研偏好</sub>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/writing-workbench.png" alt="独立学术写作工作台" /><br />
      <sub><strong>独立学术写作工作台</strong> · 图件驱动分章与导出 Word</sub>
    </td>
  </tr>
</table>

### 5. 现代文献治理 · 重复文献无损合并 & `Ctrl+K` 极速命令面板
<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/duplicate-manager.png" alt="重复文献检测与无损合并" /><br />
      <sub><strong>重复文献检测与无损合并</strong> · 零丢失合并笔记、荧光笔与 AI 对话</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/command-palette.png" alt="Ctrl+K 快捷命令面板" /><br />
      <sub><strong>Ctrl+K Spotlight 命令面板</strong> · 全键盘秒搜文献与执行高频命令</sub>
    </td>
  </tr>
</table>

---

## 🔄 端到端科研工作流

```mermaid
flowchart LR
    A["📥 导入 PDF / 监控目录<br/>Watch Folder · 拖拽"] --> B["🧩 PyMuPDF 本地解析<br/>提取 Figure · 图注 · 正文 · DOI"]
    B --> C["🌐 自动元数据补全<br/>Crossref · PubMed · BibTeX/RIS"]
    C --> D["🗄️ SQLite + FTS5 v2 索引<br/>标题 · 期刊 · 正文 · 图解 · 标注"]
    D --> E["🔬 深度阅读闭环<br/>整篇速读 · 逐图精读 · PDF 翻译荧光笔"]
    E --> F["💬 AI 问答与知识沉淀<br/>单图深挖 · 20 篇跨文献对比 · Obsidian"]
    E --> G["✍️ 学术写作工作台<br/>荧光笔论据联动 · 核验引文 · 导出 Word"]
    D <--> H["☁️ 可选 WebDAV 多端同步<br/>双协议 · 三方自动合并 · 60s 防抖"]
```

---

## ⌨️ 全局快捷键

| 快捷键 | 作用域 | 功能 | 快捷键 | 作用域 | 功能 |
| :---: | :---: | :--- | :---: | :---: | :--- |
| `Ctrl + K` | 全局 | 呼出 / 关闭快捷命令面板 | `Ctrl + T` | PDF 窗口 | 悬浮流式学术翻译所选文字 |
| `↑` / `↓` | 文献库 | 切换上一篇 / 下一篇文献 | `Ctrl + H` | PDF 窗口 | 四色荧光笔高亮并保存标注 |
| `←` / `→` | 逐图阅读 | 切换上一张 / 下一张 Figure | `Ctrl + Shift + A` | PDF 窗口 | 展开 / 收起窗口内标注抽屉 |
| `O` | 文献阅读 | 打开当前文献 PDF 原文窗口 | `Ctrl + F` | PDF 窗口 | PDF 原文内查找文字 |
| `S` | 文献阅读 | 切换重点星标 | `1` / `2` / `3` | 文献阅读 | 快捷标记 `未读` / `在读` / `已读` |

---

## 🚀 快速开始与开发构建

### 1. 终端用户（Windows x64 免安装便携版）
1. 前往 [**GitHub Releases**](https://github.com/BioinfoXP/PaperDesk/releases/latest) 下载 `PaperDesk-0.8.0-Windows-x64.zip` 并解压至任意具备读写权限的目录（请勿在压缩包预览中直接运行）。
2. 双击 `PaperDesk.exe` 即可启动，**无需安装 Python 或 Node.js**。
3. 拖入 PDF / 文件夹，或在「设置 → 本地数据」开启 **Watch Folder 自动监控目录**；所有资料保存在程序旁的 `data/` 目录中。
4. **内置无损升级**：在「设置 → 关于」支持自动或手动检查 GitHub 新版本、SHA-256 校验与一键在线升级，**升级过程仅更新程序文件，绝不触碰本机 `data/` 目录中的文献、笔记与密钥**。

### 2. 开发者从源码构建 & 自动发布流水线
环境要求：**Node.js 24+**、**Python 3.12+**（依赖版本锁定于 [package-lock.json](package-lock.json) 与 [worker/requirements.txt](worker/requirements.txt)）。仓库已配置 [GitHub Actions 自动构建流水线](.github/workflows/release.yml)，推送 `v*` 标签即可在云端自动完成测试、打包并发布免安装便携版与 SHA-256 校验文件。

```powershell
# 1. 安装前端与 Electron 依赖
npm.cmd ci

# 2. 安装 Python PDF 工作进程依赖
python -m pip install -r worker/requirements.txt

# 3. 构建前端资源并运行 123 项单元测试
npm.cmd run build
npm.cmd test

# 4. 开发模式启动
npm.cmd start

# 5. 打包独立 Python worker 与 Windows x64 便携版
./scripts/package-worker.ps1
npm.cmd run pack
```

---

## 💾 数据安全、项目结构与更新日志

- **本机数据目录**：`data/library.sqlite`（文献与写作主库）、`data/library/`（不可变原始 PDF、`annotated.pdf` 与图件）、`data/manuscripts/`（写作原件）、`data/credentials/`（Windows 账户加密凭据，不参与同步与备份导出）。
- **备份与同步**：支持「设置 → 本地数据」一键导出 ZIP 完整备份，以及可选 WebDAV 多端同步（详见 [存储与同步规范](docs/storage-and-sync.md)）。

<details>
<summary><strong>📂 查看项目目录结构</strong></summary>

```text
PaperDesk/
├── electron/                   # Electron 主进程与核心引擎
│   ├── core.cjs                # SQLite 存储、多维筛选排序与统计
│   ├── library-tools.cjs       # FTS5 v2 全文检索、整篇速读、跨文献问答、查重合并、标签管理
│   ├── figure-analysis.cjs     # 分段逐图解析、子图自然排序、断点恢复
│   ├── original-reader.cjs     # PDF 原文窗口、悬浮翻译/荧光笔弹窗、标注抽屉、页码记忆
│   ├── ai.cjs                  # DeepSeek V4 / ChatGPT / OpenAI 兼容与多模型分任务路由
│   ├── metadata.cjs            # Crossref/PubMed 联网补全、BibTeX/RIS 导入与导出
│   ├── webdav.cjs              # WebDAV 双协议同步、三方自动合并与冲突处理
│   ├── updater.cjs             # GitHub Releases 版本检查、SHA-256 校验与不伤 data/ 无损升级
│   └── writing-*.cjs           # 学术写作工作台引擎、真实引文核验与 Word 导出
├── src/                        # React + Vite 渲染层
│   ├── main.jsx                # 主工作台、智能视图、右键菜单、拖拽归类与快捷键
│   ├── ReadingTools.jsx        # 结论前置逐图精读器与文章笔记工作台
│   ├── ArticleOverviewCard.jsx # 整篇 AI 速读卡片（按需拆包）
│   ├── CommandPalette.jsx      # Ctrl+K Spotlight 快捷命令面板（按需拆包）
│   ├── WorkbenchTools.jsx      # 跨文献多轮问答、查重合并、标签与分类管理
│   ├── WritingWorkbench.jsx    # 独立学术写作工作台（按需拆包）
│   └── macos-theme.css         # macOS Sonoma/Sequoia 浅色与 Apple Graphite 深色设计系统
├── worker/                     # PyMuPDF 独立常驻 PDF 渲染与荧光笔高亮工作进程
├── tests/                      # 118 项单元测试 + 多场景 Playwright Electron E2E 测试
├── docs/                       # 存储/同步规范、写作模块指南、高清实景截图与演示视频
└── licenses/                   # 第三方组件与 PyMuPDF AGPL-3.0 许可声明
```

</details>

<details>
<summary><strong>📜 查看版本更新日志（v0.8.0 → v0.2.0）</strong></summary>

- **v0.8.0（当前版本）**：DeepSeek V4 官方实时同步与多模型分任务路由；macOS 浅/深双主题重塑；PDF 悬浮划词翻译、四色荧光笔（护原件）、页码记忆与窗口内标注抽屉；结论前置逐图精读、`A–Z` 自然排序、整篇 AI 速读与后台批量解析队列；现代文献管理全面重构（三态/智能视图/多标签/拖拽/补充材料缩进/查重无损合并/DOI 补全/Watch Folder/BibTeX·RIS/Obsidian/`Ctrl+K`）；写作工作台高亮证据联动；WebDAV 三方自动合并与 60s 防抖推送。
- **v0.7.x**：独立学术写作工作台（五主章节、Figure Legends、风格范文、PubMed/Crossref 引文核验、Word 导出）、子图级证据卡与 WebDAV 历史冲突并排对比。
- **v0.6.x – v0.2.x**：Figure 独立多轮 AI 对话（支持截图粘贴）、PDF 原文窗口、分段逐图解析与断点恢复、FTS5 全文搜索、多级分类目录树与 WebDAV 双协议同步。

</details>

---

## 👤 Author & License

<div align="center">

**Peng Xia**  
School of Basic Medical Sciences, Lanzhou University  
📧 `xp294053@163.com` &nbsp;·&nbsp; 🐙 [github.com/BioinfoXP/PaperDesk](https://github.com/BioinfoXP/PaperDesk)

</div>

- ChatGPT 登录基于 OpenAI Sign-in with ChatGPT DevKit（原许可与修改说明见 [licenses/](licenses/)）。
- PDF 解析与高亮渲染使用 PyMuPDF（许可见 [licenses/PyMuPDF-COPYING.txt](licenses/PyMuPDF-COPYING.txt)，源码见 [worker/pdf_worker.py](worker/pdf_worker.py)）。
- 其余依赖与写作原则声明见 [licenses/THIRD-PARTY.md](licenses/THIRD-PARTY.md) 与 [licenses/WRITING-STYLE-NOTICE.md](licenses/WRITING-STYLE-NOTICE.md)。
