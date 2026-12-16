# StarArk · Next-Gen Agent Workbench

[简体中文](README.md) | **English**

A **cross-platform, natural-language autonomous coding workbench** for developers (Web + Tauri 2 Desktop). Built around multi-turn natural language conversations, StarArk combines an autonomous tool loop, on-demand file diff review, Git Worktree concurrency isolation, automatic context compaction, checkpoint resume, and local state persistence to cover the full engineering lifecycle—from requirement alignment and code search to patch generation and verification.

## UI Preview

![StarArk Workbench UI Preview](docs/starark-preview.gif)

---

## Key Features

### 1. Autonomous Natural-Language Coding Agent
- **Autonomous Tool Loop**: The Agent invokes `list_files`, `search_text`, `read_files`, `fetch_url`, `edit_file`, `create_file`, and `run_command` on demand, with collapsible step-by-step execution traces and timing in the chat stream.
- **Context Shortcuts**: Supports `@` to mention repository files, `/` to invoke reusable skill templates, **Prompt Polish** (turning casual descriptions into precise engineering prompts), and **Align First** (restating the goal and asking one clarifying question before editing).
- **Evidence-Based Verification**: Supports requiring real verification commands (e.g. `npx tsc --noEmit`, test suites) after edits, attaching exit codes and output snippets as proof.

### 2. Safe Write Policies & On-Demand `Changed` Review
- **Dual Write Modes**:
  - **Review Before Write**: Edits are staged into an in-thread `Changed` file list, supporting isolated Git Worktree sandbox checks before applying to the workspace.
  - **Auto-Apply**: Non-destructive edits are written directly with automatic file backups for one-click rollback; protected path guardrails block unauthorized reads/writes.
- **On-Demand Review**: The chat stream embeds a compact `Changed` summary (`+add / -del` line counts); the right-side **Changes Inspector** opens only when you click **`Review`**, supporting per-file partial apply, rollback, and Git commit.

### 3. Multi-Project Parallelism & Task Isolation
- **Multi-Project Grouping**: The sidebar groups threads by local repository (toggleable between Project and Timeline views), with quick `+` creation per repo and multi-repo switching (Git or plain folder mode).
- **Task-Level Git Worktree Isolation**: With **`Worktree Isolation`** enabled, tasks read, edit, and run checks in an isolated temporary Git Worktree without triggering main-workspace HMR reloads.
- **Baseline Conflict Protection**: Checks whether target files on disk have diverged from read baselines before writing, preventing concurrent task overwrites and supporting 3-way auto-merge or AI semantic merge.

### 4. Auto Context Compaction & Checkpoint Resume
- **Context Window Gauge & Auto-Compact**: Tracks context usage in real time (System & Skills / History / Draft & `@` Mentions) and automatically folds earlier tool outputs when usage reaches **72%**, alongside manual **Compact Now** and **Handover to New Chat** actions.
- **Checkpoint Persistence & Error Isolation**: Persists execution progress to disk at every step for seamless resume after reloads or interruptions; each pane is wrapped in an independent `ErrorBoundary` so UI faults never interrupt background Agent loops.

### 5. Multi-Provider Routing & Upstream Fault Tolerance
- **Multi-Provider & Stage Routing**: Supports OpenAI-compatible APIs, Anthropic, Google Gemini, and local Ollama with remote model fetching and connection testing. Configure separate providers, models, and reasoning effort (`Low` / `Medium` / `High` / `Max`) for Triage, Coding, and Review stages, plus Fallback and AI Merge routes.
- **Rate-Limit & Error Handling**: Classifies upstream errors (`429` rate limit, `quota_exceeded`, `401/403` auth failure, `context_overflow`, `5xx`), with `Retry-After` exponential backoff and automatic context-compaction retries.

### 6. Desktop Experience & Multilingual UI
- Supports **Pin, Rename, Archive/Restore, Delete**, **Markdown / `.md` / `.starark.json` export**, global command palette (`⌘K / Ctrl+K`), adaptive right-click context menus, and **built-in `System` / `简体中文` / `English` interface switching**.

---

## Tech Stack

- **Frontend**: React 18 + TypeScript + Vite 5
- **Styling & Icons**: Tailwind CSS + `lucide-react`
- **Desktop Shell & Local Bridge**: Tauri 2 (Rust) + Vite dev local middleware (sharing the same desktop API contract)

---

## Quick Start

### Prerequisites
- **Node.js** >= 18 (20+ recommended) and npm
- **Git** (for repo inspection, diff, commits, and Worktree isolation; non-Git folders also support read-only search and patch apply)
- **Rust / Cargo** (optional, required only for running or building the Tauri desktop app)

### Install & Run

```bash
# 1. Install frontend dependencies
npm install

# 2. Start Web dev mode (includes local FS, Git, and model proxy middleware on port 5173)
npm run dev

# 3. Type-check and build for production
npm run build

# 4. Start Tauri desktop dev mode (optional, requires Rust toolchain)
npm run desktop:dev

# 5. Build cross-platform desktop installer (optional)
npm run desktop:build
```

Open `http://localhost:5173/` (or the desktop window), configure a model provider and API key in **Settings → Models & Engines**, and connect a local folder via **Connect Local Project** in the bottom-left sidebar.

---

## Project Structure

```text
StarArk/
├── src/
│   ├── components/
│   │   ├── TopBar.tsx              # Header, global ⌘K command palette, and status indicators
│   │   ├── ThreadSidebar.tsx       # Project-grouped/timeline threads, filters, and skill templates
│   │   ├── ChatThreadView.tsx      # Main chat canvas, Changed summary, context gauge, and composer
│   │   ├── ChangesInspector.tsx    # Right-side Review, Files, Git, and built-in Browser inspector
│   │   ├── DiffViewer.tsx          # Git-style diff viewer with context folding and anchor navigation
│   │   ├── SkillView.tsx           # Reusable skill templates, guardrails, and AI refinement
│   │   ├── SettingsView.tsx        # Providers, stage routing, security rules, i18n, and shortcuts
│   │   ├── OnboardingModal.tsx     # Local project onboarding and Git initialization wizard
│   │   ├── NotificationsDrawer.tsx # Real-time notifications and audit log export drawer
│   │   ├── ShareThreadModal.tsx    # Thread Markdown/JSON preview and export modal
│   │   ├── ContextMenu.tsx         # Adaptive desktop-style context menu
│   │   └── ErrorBoundary.tsx       # Pane-level render error isolation boundary
│   ├── i18n/
│   │   └── index.tsx               # zh-CN / en-US / system localization provider & dictionaries
│   ├── utils/
│   │   ├── agentLoop.ts            # Multi-step autonomous Agent loop, checkpoints, and Worktree runner
│   │   ├── contextManager.ts       # Token estimation, 72% auto-compaction, and handover summaries
│   │   ├── providerErrors.ts       # Upstream error classification, backoff retry, and recovery
│   │   ├── desktopApi.ts           # Unified Web middleware & Tauri IPC bridge
│   │   ├── diff.ts                 # Line-level diff and context folding
│   │   ├── threadShare.ts          # Thread Markdown / JSON formatting & export
│   │   ├── ruleAudit.ts            # Skill prompt hygiene & rule cleanup audit
│   │   └── auditReport.ts          # Global audit report export
│   ├── data/
│   │   └── mockTasks.ts            # Built-in skill templates and default settings
│   ├── types/
│   │   └── agent.ts                # Core domain types
│   ├── App.tsx                     # Global state orchestration and cross-pane coordination
│   └── main.tsx                    # React entry point
├── src-tauri/                      # Tauri 2 Rust native commands and window configuration
├── docs/                           # Documentation assets (starark-preview.gif)
├── vite.config.ts                  # Vite config and dev local FS/Git/model proxy middleware
└── package.json
```

---

## Local Persistence

Both Web dev mode (`npm run dev`) and the Tauri desktop app persist workbench state and file backups in your home directory:
- **State file**: `~/.starark-workbench/state.json` (connected repos, provider configs, thread history, skills, and checkpoints)
- **Rollback backups**: `~/.starark-workbench/backups/<taskId>/manifest.json` (used for one-click lossless rollback after workspace writes)

---

## License

This project is licensed under the [MIT License](LICENSE).
