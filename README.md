# StarArk · Next-Gen Agent Workbench

**简体中文** | [English](README.en.md)

面向开发者的**跨平台自然语言自主编码工作台**（Web + Tauri 2 桌面端）。以多轮自然语言对话为核心，结合自主工具循环、文件 Diff 按需审查、Git Worktree 并发隔离、上下文自动压缩、断点续跑与本地持久化状态，覆盖从需求对齐、源码定位、补丁生成到实证校验的完整研发闭环。

## 界面预览

![StarArk Workbench 界面预览](docs/starark-preview.gif)

---

## 核心特性

### 1. 自然语言多步自主编码 Agent
- **自主工具循环**：Agent 可按需调用 `list_files`、`search_text`、`read_files`、`fetch_url`、`edit_file`、`create_file` 与 `run_command`，并在对话流中实时折叠/展开每一步执行轨迹与耗时。
- **上下文快捷语法**：输入框支持 `@` 快速引用仓库文件、`/` 唤起可复用技能模板，并提供**「术语润色」**（将口语描述转化为工程术语）与**「先对齐」**（动手改码前复述目标并每次只问 1 个澄清问题）。
- **讲实证验收**：支持在修改代码后要求通过真实命令（如 `npx tsc --noEmit`、测试脚本）校验并附带退出码与输出凭证。

### 2. 安全写入策略与 `Changed` 按需审查
- **双写入模式**：
  - **审阅后写入**：修改先汇总至对话内 `Changed` 文件清单，支持在临时 Git Worktree 中运行沙箱校验，确认后再写入工作区。
  - **自动写入**：非灾难性命令与修改直接落盘并保留原文件备份，支持随时一键回滚；命中安全红线路径自动拦截。
- **按需展开 Review**：对话流内嵌 `Changed` 清单（含 `+新增 / -删除` 行数统计），右侧「变更审查台」仅在用户点击 **`Review`** 时展开，不打断阅读心流，并支持按文件部分应用、回滚与 Git Commit。

### 3. 多项目并行与并发任务隔离
- **多项目分组直建**：侧栏支持按本地项目分组管理对话（可切换「按项目 / 时间序」），每个项目旁可直接点击 `+` 新建绑定该仓库的独立对话，支持同时接入与切换多个本地 Git 或普通目录项目。
- **Task 级 Git Worktree 隔离**：开启输入栏 **`Worktree 隔离`** 后，任务在独立的临时 Git Worktree 沙箱目录中读取、修改并执行构建测试，互不干扰且不触发主工作区热重载。
- **基线冲突防覆盖**：应用补丁落盘前自动校验目标文件磁盘内容是否偏离读取基线，拦截多任务并发踩踏或外部编辑器未保存修改导致的盲目覆盖。

### 4. 上下文自动压缩与断点续跑
- **上下文仪表盘与自动压缩**：输入栏实时统计当前上下文占用（系统与技能 / 历史对话 / 草稿与 `@` 引用），执行中达到模型上下文上限 **72%** 时自动折叠压缩早期长工具输出；同时支持**「立即精简历史」**与**「携带摘要开新对话」**。
- **断点持久化与容错隔离**：每步执行状态即时写入本地磁盘，页面刷新或中断后可自动/手动接续任务；各面板配有独立的 `ErrorBoundary` 与全局运行时异常隔离，防止局部渲染报错打断后台运行中的 Agent。

### 5. 多模型供应商路由与上游容错
- **多渠道与多阶段路由**：支持接入 OpenAI 兼容接口、Anthropic、Google Gemini 与本地 Ollama，支持远程拉取模型列表与连通性测试，并可为「日志检索与定位 / 补丁生成与重构 / Diff 审查」分别指定供应商、模型与推理强度。
- **限流与报错处理**：统一解析上游报错分类（`429` 限流、`quota_exceeded` 额度不足、`401/403` 鉴权失败、`context_overflow` 上下文超限、`5xx` 网关异常），支持遵循 `Retry-After` 的指数退避自动重试与超限上下文自动压缩重试。

### 6. 桌面级交互与对话管理
- 支持对话**置顶、重命名、归档/还原、删除**，以及 **Markdown 摘要复制 / `.md` 导出 / `.starark.json` 快照导出**。
- 支持全局自定义右键菜单（按对话卡片、输入框、划词选中与空白区自适应）、`⌘K / Ctrl+K` 全局命令面板与响应式窄屏抽屉布局。

---

## 技术栈

- **前端框架**：React 18 + TypeScript + Vite 5
- **样式与图标**：Tailwind CSS + `lucide-react`
- **桌面端外壳与本地桥接**：Tauri 2（Rust）+ Vite 开发期本地中间件（共享同一套桌面 API 契约）

---

## 快速开始

### 环境要求
- **Node.js** >= 18（推荐 20+）与 npm
- **Git**（用于仓库检测、Diff、提交与 Worktree 隔离；非 Git 普通目录亦可使用只读检索与补丁写入）
- **Rust / Cargo**（仅在本地运行或打包 Tauri 桌面端时需要）

### 安装与运行

```bash
# 1. 安装前端依赖
npm install

# 2. 启动 Web 开发模式（内置本地文件系统、Git 与模型代理中间件，默认端口 5173）
npm run dev

# 3. 类型检查与前端生产构建
npm run build

# 4. 启动 Tauri 桌面端开发模式（可选，需已安装 Rust 工具链）
npm run desktop:dev

# 5. 打包跨平台桌面端安装包（可选）
npm run desktop:build
```

启动后访问 `http://localhost:5173/`（或桌面端窗口），在**「设置中心 → 模型与引擎」**中配置任意可用模型供应商及 API Key，并在左下角**「接入本地项目」**选择要开发的本地仓库即可开始使用。

---

## 目录结构

```text
StarArk/
├── src/
│   ├── components/
│   │   ├── TopBar.tsx              # 顶部导航、全局 ⌘K 命令面板、项目切换与保存即检状态
│   │   ├── ThreadSidebar.tsx       # 左侧按项目分组/时间序对话列表、归档/置顶/重命名与技能模板
│   │   ├── ChatThreadView.tsx      # 中间对话主画布、Changed 清单、上下文用量面板与输入栏
│   │   ├── ChangesInspector.tsx    # 右侧按需展开的 Diff 审查台、Worktree 预演、应用/回滚/提交
│   │   ├── DiffViewer.tsx          # Git 风格代码差异对比与折叠定位组件
│   │   ├── SkillView.tsx           # 可复用技能模板配置、指令校验与 AI 润色
│   │   ├── SettingsView.tsx        # 多模型供应商、分阶段路由、安全红线与桌面端偏好设置
│   │   ├── OnboardingModal.tsx     # 本地项目接入与 Git 环境初始化引导
│   │   ├── NotificationsDrawer.tsx # 实时通知与全局审计日志导出抽屉
│   │   ├── ShareThreadModal.tsx    # 对话 Markdown 预览、复制与导出弹窗
│   │   ├── ContextMenu.tsx         # 全局自定义桌面右键菜单
│   │   └── ErrorBoundary.tsx       # 面板级渲染异常隔离边界
│   ├── utils/
│   │   ├── agentLoop.ts            # 多步自主 Agent 循环、工具执行、断点保存与 Worktree 调度
│   │   ├── contextManager.ts       # Token 估算、72% 阈值自动压缩与交接摘要生成
│   │   ├── providerErrors.ts       # 上游报错归类、退避重试与上下文超限压缩恢复
│   │   ├── desktopApi.ts           # Web 中间件与 Tauri IPC 统一本地能力桥接
│   │   ├── diff.ts                 # 行级 Diff 与上下文折叠计算
│   │   ├── threadShare.ts          # 对话 Markdown / JSON 格式化与导出
│   │   ├── ruleAudit.ts            # 技能与规则精简审计工具
│   │   └── auditReport.ts          # 全局审计报告导出
│   ├── data/
│   │   └── mockTasks.ts            # 内置基础技能模板与默认设置
│   ├── types/
│   │   └── agent.ts                # 核心领域模型与类型定义
│   ├── App.tsx                     # 全局状态编排、断点恢复与跨面板协作
│   └── main.tsx                    # React 入口与全局错误边界
├── src-tauri/                      # Tauri 2 Rust 桌面端原生命令与窗口配置
├── vite.config.ts                  # Vite 配置与开发期本地文件系统/Git/模型代理桥接
└── package.json
```

---

## 本地持久化说明

无论通过浏览器访问 `npm run dev` 还是运行 Tauri 桌面端，工作台状态与文件备份均持久化于用户主目录：
- **状态文件**：`~/.starark-workbench/state.json`（包含已接入仓库、模型供应商配置、对话历史、技能模板与运行断点）
- **回滚备份**：`~/.starark-workbench/backups/<taskId>/manifest.json`（用于工作区写入后的一键无损回滚）

---

## 协议说明

本项目采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 协议发布（`LicenseRef-MITNC-1.0`，Source-Available）。
