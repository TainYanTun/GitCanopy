# 🍄 GitCanopy: The Agentic Git Workstation

> **Zyrelyx Global AI Hackathon submission — v1.5.0**
> Repository: https://github.com/TainYanTun/GitCanopy · Releases: https://github.com/TainYanTun/GitCanopy/releases
> Walkthrough video: included in the Devpost submission.

## 🌟 Inspiration
Git is the heartbeat of modern engineering, yet Git clients have remained stuck as simple visual wrappers around terminal commands. Developers suffer from **"Tab-Switching Fatigue"** — jumping between their code, their Git GUI, and the GitLab web interface to manage issues and pipelines.

We built **GitCanopy** as a "Cognitive Workstation" for engineers: a tool that not only shows what changed, but helps you understand **why** and **take action** across your DevOps stack without leaving the workspace.

## ✨ What it does
GitCanopy is a high-performance, minimalist desktop Git client (Electron + React + TypeScript) that turns version control into an AI-enhanced, agentic workflow.

- **Mycelia Agent (Centerpiece):** Powered by the **Model Context Protocol (MCP)**, Mycelia bridges your local repository with **GitLab**. You can ask in natural language: *"List open merge requests,"* *"Show current pipeline status,"* or *"Create an issue for this bug."*
  - **Bounded multi-step tool loop:** up to **5 tool executions per turn**. Each tool result — or tool error — is fed back to the model so it can choose the next step; the final turn disables tools so the model must answer.
  - **Visible step trace:** every tool call is shown with tool name, arguments, status (`OK`/`FAILED`), duration, and error — live while running and attached to the finished message.
  - **Persistent per-repository memory:** chat history (including step traces) is saved to `chat-history.json`, restored on reopen, and cleared per repository with `@clear`.
  - **Resilience guardrails:** MCP calls time out after 45s (`GITCANOPY_MCP_TIMEOUT_MS`), AI requests time out after 120s with retries/backoff on `429`/`503`, and a **Stop** control cancels an in-flight turn.
  - **Direct `@tool` commands:** explicit invocations such as `@list_issues project_id=42` execute immediately, still with AI formatting when a key is configured.
- **The Railway Graph:** a 60 FPS, lane-persistent visualization engine that renders complex commit histories as a navigable "Railway" with virtualized lists.
- **AI Command Center (⌘J):** a Spotlight-style palette where plain-English intents (e.g., *"squash my last three commits"*) are translated into safe Git commands, guarded by a subcommand whitelist.
- **Quality Reviewer & Security Audit:** audits staged diffs for bugs, performance issues, and secrets/vulnerabilities before you push.
- **Instructional Conflict Resolution:** resolve merge conflicts with natural-language instructions instead of line-by-line picks.
- **Git Time Machine & Reflog:** scrub through history to inspect and recover repository states.
- **GitHub Actions view & issue creation:** inspect workflow runs, expand jobs/steps in-app with **inline job logs** filling the card, run Mycelia CI failure triage on failed runs (with a clear link to full logs on GitHub), and create GitLab issues (including self-hosted GitLab via a configurable API URL).

## 🏗️ How we built it

### Architecture
- **Renderer (React + TypeScript + Tailwind + Ant Design):** commit graph, diff/staging UI, conflict resolver, Mycelia pane with live trace, settings.
- **Preload:** typed, context-isolated IPC bridge (`window.gitcanopyAPI`) — no Node access exposed to the renderer.
- **Main process (Electron/Node):**
  - `GitService` — spawns Git with argument arrays (no shell interpolation), a read/write lock, timeouts, repo path allow-list, sensitive-file staging guard, and a raw-command whitelist.
  - `AiService` — provider abstraction for **Gemini, OpenAI, and Claude**; JSON extraction, diff filtering, timeouts, retries with backoff, and cancellation support.
  - `GitLabAgentService` — explicit `@tool` execution plus the bounded multi-step agent loop and step trace.
  - `McpService` — stdio MCP client (`json-rpc-2.0`): handshake, tool discovery per server, cross-server tool-name collision guard, call timeouts. GitLab runs via `@zereight/mcp-gitlab` with the token passed through environment variables (not process arguments).
  - `SettingsService` — validated persistence; encrypts API/tokens with Electron `safeStorage` when available.
  - `ChatHistoryService` — atomic, validated per-repository JSON history.
- **Shared types** define the IPC contract across all processes.

### AI providers & models
- **Google Gemini** is the default (default model `gemini-3.5-flash-lite`; current models are suggested in Settings, any custom model ID can be entered, and retired saved models are migrated automatically).
- **OpenAI** uses the Responses API with default `gpt-6.2-sol`, `store: false`, and replay of reasoning/function-call items across tool steps.
- **Anthropic Claude** uses the Messages API (`anthropic-version: 2026-10-21`) with default `claude-sonnet-5-6` and replays thinking/tool_use blocks with tool results.
- Current models are suggested in Settings for all three providers, custom model IDs are accepted, and retired saved IDs (`gemini-2.5-*`, `gpt-4o`, `claude-3-5-sonnet-latest`, etc.) migrate to the provider default. The selected model is never silently downgraded.

### Error handling & edge cases
- **Agent loop:** capped at 5 tool steps; final no-tools turn guarantees a summary; tool failures are recorded as `FAILED` steps and returned to the model as feedback so it can recover.
- **Model failures:** if the LLM fails mid-turn, the last tool result is summarized or shown raw with a notice — results are never silently lost.
- **Actionable AI errors:** one-shot AI features (AI Insight, review, audit, commit message, conflict resolution) surface the provider's actual HTTP error instead of placeholder text; Gemini text extraction joins all non-thought parts so reasoning models work correctly.
- **Provider tool-call state:** the agent loop preserves and replays Gemini `thoughtSignature` values, OpenAI reasoning/function_call items, and Claude thinking/tool_use blocks across tool steps. Model-unavailable errors for all three providers include a Settings hint pointing to current models.
- **Timeouts & cancellation:** MCP handshake/discovery 30s, tool calls 45s, AI HTTP 120s; `AbortSignal` cancellation propagates through HTTP requests and is checked between loop steps.
- **Missing context:** if a tool requires a GitLab project ID/path and none is configured, Mycelia asks for it instead of calling with incomplete arguments.
- **MCP lifecycle:** saving/clearing GitLab credentials reconnects/disconnects the server; replacing a server terminates the previous process cleanly and ignores stale exit events.
- **Persistence safety:** settings and chat history are validated before writing; chat history uses temp-file + rename and recovers from corrupt files.
- **Security:** tokens encrypted at rest (`safeStorage`), GitLab token passed via env only, GitLab MCP package pinned to `@zereight/mcp-gitlab@3.5.4`, raw-command guard blocks command-execution and file read/write flags (`--upload-pack`, `--receive-pack`, `--exec`, `rebase -x`, `--output`, `--no-index`, `--pathspec-from-file`, commit/tag `-F`/`--file`), typed Git refs are rejected if option-like, file access uses symlink-resolving containment, repository paths are allow-listed only after validation, clone destinations come from the native directory picker, sensitive-file staging is blocked, and external/navigation URLs are protocol-checked with a strict production CSP.

### Setup
```bash
bun install
bun run dev      # development
bun run build    # production build (renderer + preload + main)
bun run dist     # platform installers via electron-builder
```
Configure an AI provider and GitLab token/project in **Settings (⌘,)**. The GitLab MCP server connects automatically. See [setup.md](setup.md) and [documentation.md](documentation.md) for details.

### Testing
```bash
bun test
bun run type-check
bun run lint:js
```
The Bun unit suite (91 tests, 430 assertions) covers settings validation (window state, credentials, models, retired-model migration), AI request retries/timeouts/cancellation and Gemini/OpenAI/Claude agent cycles, OpenAI Responses API and Claude thinking-block replay, JSON output mode, empty/malformed provider responses, model-not-found hints, MCP tool registry collisions/timeouts/schema cleaning, package pinning and live refresh/reconnect, the bounded agent loop and step trace, direct `@tool` parsing, GitHub Actions job/log retrieval and CI triage orchestration, raw Git command flag blocking, Git ref validation, clone-name sanitization, symlink-safe path containment, commit/branch classification, and per-repository chat-history persistence — with no Electron runtime required. OpenAI and Claude request/response contracts are verified with mocked HTTP responses; live calls require provider API keys.

## 🚀 Challenges we ran into
- **Agentic reliability:** getting tool parameters right (e.g., GitLab project IDs vs paths), handling tool errors gracefully, and preventing infinite tool loops without losing the user's answer. We solved this with explicit project-context injection into schema-declared fields, error feedback as tool results, a 5-step cap, and a forced final no-tools turn.
- **Resilient orchestration:** LLM and MCP requests can hang or rate-limit. We added per-request timeouts, retry/backoff for `429`/`503`, cancellation, and an MCP request timeout guard.
- **Provider parity:** Gemini, OpenAI, and Claude use different tool-schema casing, message formats, and reasoning state. We normalize schemas per provider, migrated OpenAI to the Responses API, replay Gemini thought signatures / OpenAI reasoning items / Claude thinking blocks, and migrated retired model defaults.
- **Security:** keeping credentials out of process arguments, encrypting tokens at rest, blocking dangerous raw Git flags (command execution, arbitrary file read/write), preventing symlink/path escapes, and avoiding accidental secret staging.

## 🏆 Accomplishments that we're proud of
- **Beyond the chatbot:** Mycelia executes real GitLab workflows through MCP, shows every step it took, and degrades gracefully when the model or a tool fails.
- **Stateful and inspectable:** persisted per-repository conversations with step traces make the agent's behavior auditable across restarts.
- **A unified aesthetic:** a Zed-inspired, information-dense UI that keeps the commit DAG legible at high frame rates.
- **Honest engineering:** 91 runnable unit tests, strict TypeScript, and documentation aligned with what is actually shipped.

## 🧠 What we learned
The future of developer tools is **agentic integration** rather than "adding AI." MCP makes GitCanopy extensible: today the built-in integration is GitLab, and the same service layer can host additional stdio MCP servers. We also learned that reliability — bounded loops, timeouts, cancellation, persisted state, and visible traces — matters as much as the model's intelligence.

## 🗺️ What's next for GitCanopy
- **Deep GitLab code reviews:** pull MR comments directly into the diff view for a review-to-fix loop.
- **Guided CI fixes:** turn Mycelia's CI triage report into a reviewable local patch or draft PR.
- **Collaborative Mycelia:** share project-specific agent prompts and workflows across a team.
- **UI-configurable MCP servers:** expose the existing stdio MCP service layer for additional servers beyond GitLab.

### Known limitations (v1.5.0)
- Mycelia is a **single agent** with a bounded multi-step tool loop, not a multi-agent system.
- Visual interactive rebase is **planned, not shipped** (only rebase-in-progress detection/status exists).
- Only the built-in GitLab MCP server is configurable from the UI; additional stdio servers are supported by the service layer but not yet exposed in Settings.
- Bitbucket is not supported.

---

**GitCanopy isn't just a Git client. It's the intelligent root system for your entire development workflow.**
