# GitCanopy Documentation

GitCanopy is a hyper-minimalist, high-performance Git visualizer and client designed for professional engineers. It transforms the traditional Git client into an intelligent development partner by deeply integrating **Google Gemini** (with OpenAI and Claude supported) into the core version control lifecycle.

---

## 🧠 The Cognitive Engine

GitCanopy is built around the philosophy that **tools should understand code, not just text**. The configured AI provider (Google Gemini by default, with OpenAI and Claude supported) powers three distinct cognitive services:

### 1. Quality Reviewer (Pre-Commit Audit)
Before you commit code, GitCanopy acts as a virtual Senior Engineer. It scans your staged diffs and generates a comprehensive quality report.

*   **Quality Score (0-100):** A heuristic metric based on logic, stability, and maintainability.
*   **Bug Detection:** Identifies logical fallacies, potential null reference exceptions, and race conditions.
*   **Performance:** Highlights suboptimal loops or heavy computations.
*   **Clean Code:** Checks architectural integrity and style consistency.

### 2. Semantic Context Extraction
GitCanopy parses raw code changes to extract the "intent" behind a delta. It ignores whitespace and trivial changes to focus on the architectural impact, generating semantic commit messages that adhere to the **Conventional Commits** specification.

### 3. Instructional Conflict Resolution
Standard merge tools are "dumb"—they force you to choose between *Line A* or *Line B*. GitCanopy's **Prompted Resolver** allows for semantic merging. You can provide natural language instructions like:
> *"Combine these changes. Keep the error handling from the Incoming branch, but use the async/await pattern from the Current branch."*

The AI synthesizes a new block of code that satisfies both requirements, turning complex logic conflicts into simple prompts.

---

## 🍄 Mycelia: The Agentic Core

**Mycelia** is the next evolution of GitCanopy's AI integration. While previous versions focused on passive assistance (summaries, reviews), Mycelia is an **active agent** capable of executing complex workflows by connecting your local environment to external platforms.

### 1. Model Context Protocol (MCP) Support
Mycelia is built on the **Model Context Protocol**, an open standard that allows AI models to safely and structuredly interact with external tools. 
- **Tool Discovery:** Mycelia automatically discovers available tools from connected MCP servers. Tools are tracked per server; a tool name collision across servers is rejected rather than silently overwriting the first registration.
- **Dynamic Execution:** Using LLM reasoning, Mycelia determines which tools to call, what parameters are needed, and how to sequence them. Natural-language turns run a **bounded multi-step loop** (maximum 5 tool executions): each tool result (or tool error) is fed back to the model for the next decision, and the loop ends with a final no-tools turn so the model must produce an answer.
- **Guardrails:** MCP calls time out after 45 seconds by default (`GITCANOPY_MCP_TIMEOUT_MS` overrides this), AI requests time out after 120 seconds with retries/backoff on `429`/`503`, and the Stop control cancels an in-flight turn between steps or during a request.

### 2. GitLab Agent Integration
Version 1.3.0 introduced native support for **GitLab**; v1.4.0 added the bounded multi-step agent loop, persisted chat history, and resilience guardrails. v1.4.1 improved AI error reporting and response parsing; v1.4.2 updated the Gemini model catalog and Gemini 3 tool-call handling, and hardened renderer, IPC, Git, and credential boundaries. **v1.5.0** adds real MCP refresh, OpenAI Responses API and Claude thinking-block support with retired-model migration, inline GitHub Actions job logs and step details, and Mycelia CI failure triage. By linking your account, Mycelia becomes your personal GitLab operator:
- **Issue Management:** Query, create, and comment on issues without leaving the app.
- **Merge Requests:** Inspect MR status, review changes, and manage approvals.
- **CI/CD Control:** Trigger pipelines and monitor build status via natural language.

### 3. Agentic Chat Interface
Access the Mycelia pane to engage in a context-aware dialogue.
- **Natural Language Intents:** "What's the status of the login-fix issue on GitLab?" or "Create a new issue for the bug I just found."
- **Persistent Per-Repository Memory:** Conversation history (including step traces) is stored in `chat-history.json` under the app data directory, keyed by repository path, and restored when you reopen the repo. The last 10 messages are sent as model context; `@clear` clears the current repository's history.
- **Visible Step Trace:** Every tool execution is shown as a step with tool name, arguments, status (`OK`/`FAILED`), duration, and error message — live while the turn runs and attached to the finished message.
- **Professional Summarization:** Mycelia doesn't just show raw JSON. It uses your configured AI provider to transform tool outputs into structured, beautiful Markdown reports. If summarization fails, the raw tool output is shown with a notice instead of losing the result.
- **Provider Support:** Agent tool-calling works with Gemini, OpenAI, and Claude (selected in Settings → AI Assistant). OpenAI uses the Responses API with stateless reasoning-item replay, and Claude replays adaptive-thinking blocks with tool results.
- **Loading states without flashes:** Short local operations resolve before any skeleton or spinner appears; loading indicators are delayed briefly and existing content stays visible during refreshes.

---

## 🛡️ Error Handling & Resilience

- **Agent loop limits:** At most 5 tool executions per user turn; the final turn disables tools so the model summarizes instead of looping indefinitely.
- **Tool failures:** MCP tool errors are captured in the step trace and returned to the model as tool feedback so it can retry or explain the failure. If the model itself fails mid-turn, the last tool result is summarized (or shown raw) with a notice.
- **Timeouts & retries:** MCP handshake/discovery requests time out after 30s; tool calls after 45s (`GITCANOPY_MCP_TIMEOUT_MS`). The MCP status panel Refresh action re-discovers tools on a live connection or reconnects GitLab with saved credentials, keeps current content visible while working, and reports failures inline. AI HTTP requests time out after 120s, retry on `429`/`503` with exponential backoff, and abort cleanly when the user presses Stop.
- **Actionable AI errors:** One-shot AI features (AI Insight, code review, security audit, commit messages, conflict resolution, Git command translation, error analysis) check HTTP status and throw the provider's error message instead of showing placeholder text. Gemini responses join all non-thought text parts, so reasoning models are handled correctly. Model-not-found errors for Gemini, OpenAI, and Claude include a hint with the current recommended model.
- **Missing context:** If a tool requires a GitLab project identifier and none is configured, Mycelia asks for it instead of calling the tool with incomplete arguments.
- **Persistence safety:** Settings and chat history are validated before saving; chat history is written atomically (temp file + rename) and corrupt files fall back to an empty history rather than crashing.
- **Local security:** API tokens are encrypted with Electron `safeStorage` where available. Raw Git commands are restricted to a subcommand whitelist with dangerous global and per-command flags blocked (config/path overrides, `--upload-pack`, `--receive-pack`, `--exec`, rebase `-x`, `--output`, `--no-index`, `--pathspec-from-file`, `--ext-diff`, and commit/tag `-F`/`--file`). Typed Git IPC methods reject option-like refs, file access uses symlink-resolving containment, repository paths are allow-listed only after validation, clone destinations come from the native picker, external/navigation URLs are validated, and staging known sensitive files is blocked.

## 🧪 Testing

Run the unit suite with Bun (no Electron runtime needed):

```bash
bun install
bun test
bun run type-check
bun run lint:js
bun run build
```

Coverage includes: settings validation (window state, credentials, model/provider, retired-model migration), AI model selection and request retries/timeouts/cancellation, Gemini/OpenAI/Claude agent cycles and empty/malformed responses, OpenAI Responses API tool/reasoning replay, Claude thinking-block/tool-result replay, MCP tool registry collisions, tool-call timeouts, package pinning and live refresh/reconnect, the bounded agent loop and step trace, direct `@tool` parsing, GitHub Actions job/log retrieval (redirect token hygiene, ANSI/OSC stripping, truncation), CI triage orchestration and prompt limits, raw Git command flag blocking, Git ref validation, clone-name sanitization, symlink-safe path containment, commit/branch classification, GitLab API URL normalization, and per-repository chat-history persistence (99 tests). OpenAI and Claude contracts are covered with mocked HTTP responses; live calls require configured provider keys.

## 🏗 Architecture Overview

```mermaid
graph TD
    subgraph "Renderer Process (React)"
        UI[Minimalist UI] --> Hook[Custom Hooks/Context]
        Hook --> Worker[Web Worker: Layout Engine]
        UI --> MyceliaUI[Mycelia Agent Pane]
    end

    subgraph "Main Process (Electron/Node.js)"
        IPC[IPC Bridge] --> GitS[Git Service]
        IPC --> AIS[AI Service]
        IPC --> MCPS[MCP Service]
        GitS --> Binary[Local Git Binary]
        AIS --> Gemini[Google Gemini API]
        MCPS --> MCPServers[External MCP Servers]
        Watcher[chokidar Watcher] --> IPC
    end

    Binary -.-> FS[(Local Filesystem)]
    Watcher -.-> FS
    MCPServers -.-> GitLab[(GitLab API)]
```

---

## 🤖 AI Assistant Guide

GitCanopy supports **Gemini** (Primary), **OpenAI**, and **Claude** as backend providers.

### 1. Configuration
Go to **Settings (⌘,)** and navigate to the **AI Assistant** tab.
- **Provider:** Select Google Gemini (Recommended), OpenAI, or Anthropic Claude.
- **Model:** Pick a current model from the Settings suggestions or type any provider model ID. Defaults are `gemini-3.5-flash-lite` (Gemini), `gpt-6.2-sol` (OpenAI), and `claude-sonnet-5-6` (Claude). Saved settings using retired models such as `gemini-2.5-flash`, `gpt-4o`, or `claude-3-5-sonnet-latest` are migrated automatically.
- **API Key:** Enter your key (it will be encrypted on disk).
- **API details:** Gemini uses `generateContent`; OpenAI uses the Responses API (`/v1/responses`, `store: false`); Claude uses the Messages API with `anthropic-version: 2026-10-21`. The agent loop replays Gemini `thoughtSignature`, OpenAI reasoning/function-call items, and Claude thinking/tool_use blocks so multi-step tool calls work on current models.

### 2. Mycelia & MCP Setup
1. Enable the **Mycelia Agent** in the sidebar.
2. Open **Settings → GitLab** and enter your GitLab Personal Access Token (plus an optional API URL for self-hosted GitLab and your Project ID/Path).
3. GitCanopy launches and handshakes with the GitLab MCP server automatically. Additional stdio MCP servers are supported by the MCP service layer but are not yet configurable from the UI.

### 3. Quality Reviewer
Before you commit, click the purple **"Quality Review"** button in the Source Control header.
- **Score:** You will receive a score from 0-100. Aim for >90.
- **Analysis:** Review the categorized issues.
    - 🐛 **Bugs:** Logic errors or potential crashes.
    - ⚡ **Optimization:** Performance bottlenecks.
    - 🎨 **Style:** Code consistency and clean principles.

### 4. Smart Commit Generation
1. Stage your files.
2. Click the **Robot Icon** next to the commit message input.
3. The AI will generate a Summary and Description based on the *intent* of your changes, not just the file names.

### 5. AI Command Bar (Natural Language CLI)
The flagship feature of GitCanopy. Press `⌘J` to open a centered, Arc-style command palette. Type any Git intent in plain English, and the AI will translate it into a safe Git command for execution.
- **Intent-Based:** "Switch to my work on the header" or "Undo my last commit."
- **Context-Aware:** Understands your current branch and repository state.

### 6. Smart Conflict Resolution
When a merge conflict occurs:
1. Click the conflicted file in the Changes view.
2. You will see a 3-pane view: Current, Incoming, and Result.
3. **The Magic:** In the "AI Instruction" box at the bottom, type naturally.
4. Click **Resolve with AI**.

---

## 🚀 Key Features

### 1. Unified Visual History
- **Railway-Style Graph:** Maps the Directed Acyclic Graph (DAG) of your repository onto a stable, multi-lane grid.
- **Edit Mode & Marquee Selection (V):** Switch to Select mode to draw a marquee box over multiple commits. This activates the bulk action bar for squashing and hash copying.
- **Git Time Machine:** A temporal scrubber that allows you to rebuild the graph visualization at any point in history.
- **Virtualized Rendering:** Optimized to handle enterprise-scale repositories (10,000+ commits) without UI lag.
- **Semantic Coloring:** Instantly distinguish between features, fixes, refactors, and merges based on commit message prefixes.

### 2. Working Tree Management
- **Uncommitted Changes View:** A dedicated tab to view modified, added, and untracked files.
- **Unified Diff Viewer:** Professional-grade diff interface with line numbers, hunk headers, and syntax-aware highlighting.
- **Stage & Commit:** Seamless GUI workflow for staging files and creating new commits.
- **Push to Remote:** One-click synchronization with your remote server when your local branch is ahead.

### 3. CI/CD & Insights
- **GitHub Actions Explorer:** Live monitoring of CI/CD pipelines with real-time status updates and manual refresh capability. Expand any run to inspect jobs, steps, and inline job logs in-app (full log on GitHub), or run **Mycelia CI Triage** on failed runs to get a root-cause report from the failed job logs.
- **Stash Gallery:** A visual interface for managing git stashes, featuring an **Expandable Preview** to inspect affected files before applying.
- **Team Metrics:** Analyze contributor impact, commit frequency, and activity over time.
- **Hotspots:** Identify high-churn files that are frequently modified.

---

## 🛠 Usage Guide

### Opening a Repository
- Launch GitCanopy and click **Open Repository**.
- Select any folder containing a `.git` directory.
- Your most recent repositories will appear on the Welcome Screen for quick access.

### Navigation
- Use the **Status Bar** (bottom) to switch between:
  - **Graph View:** The primary visual DAG.
  - **Commit History:** A searchable, virtualized list of all commits.
  - **Changes:** Your current working directory status.
  - **Actions:** Live GitHub Actions monitoring (requires Personal Access Token).
  - **Insights:** Contributor and file hotspots.
  - **Checkout (Cmd+B):** Safe branch switching with spotlight search.

### Committing Changes
1. Go to the **Changes** tab.
2. Hover over a file in the "Working Directory" and click `+` to stage it.
3. Enter a concise commit message in the text area at the bottom.
4. Click **Commit** (or press `⌘Enter`).

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘ + O` | Open Repository |
| `⌘ + B` | Spotlight Branch Switcher |
| `⌘ + J` | AI Command Center |
| `⌘ + R` | Refresh / Sync Data |
| `V` | Select Mode (Marquee) |
| `H` | Pan Mode (Navigation) |
| `Esc` | Close Panels / Clear Selection |
| `⌘ + C` | Copy Selected Hashes |
| `⌘ + Enter` | Execute Commit (when in Changes view) |

---

## 🛡 Security & Performance

### Security Boundaries
- **Anti-Injection:** Git commands use argument arrays without shell interpolation; paths use `--`, refs/branch/tag/stash values are rejected if they start with `-`, and the raw-command palette blocks execution and out-of-repo file flags after the subcommand as well as globally.
- **Path Containment:** File reads/writes resolve symlinks for existing ancestors inside the repository root and reject escapes; repository paths are allow-listed only after validation, and clone destinations must come from the native directory picker.
- **Encrypted Storage:** GitHub, GitLab, and AI API keys are encrypted using OS-level safe storage (Keychain/DPAPI) where available. The Git askpass socket lives in a private `0700` runtime directory and is removed on quit.
- **Safe Rendering & URLs:** ReactMarkdown runs without raw HTML; diff headers render as plain text; external links and window-open requests allow only `http`/`https`; production navigation is pinned to the app `index.html` under a strict CSP with no remote images or renderer connections.
- **Electron Hardening:** `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, webviews blocked, permissions denied, and a strict production CSP.

### Performance Architecture
- **Web Worker Layout:** Graph layout calculations are performed off-thread to ensure zero-stutter navigation.
- **Memory Safety:** A 20MB safety buffer is applied to all Git output streams to prevent memory exhaustion on massive diffs.
- **Read-Write Locking:** Custom concurrency system that allows parallel read operations while safely serializing writes.
- **List Virtualization:** Uses `react-window` to ensure only visible rows are rendered in the DOM, maintaining 60FPS scrolling.

---

## 🎨 Philosophy
GitCanopy is built on the principle of **"Developer First"** and prioritize speed and data density over decorative UI elements. Every pixel should serve a functional purpose.

**Build Version:** 1.5.0 Stable
**Platform:** macOS / Windows / Linux
