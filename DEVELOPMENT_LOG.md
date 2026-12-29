# GitCanopy Development Log

This document tracks the features and fixes implemented in the GitCanopy codebase.

## [2026-12-30] - GitLab MCP 403 Fix

### Root Cause
- The saved `gitlabApiUrl` was a web project URL (`https://gitlab.com/TainYanTun/GitCanopy`). The GitLab MCP server received it as `GITLAB_API_URL` and requested `<project-url>/projects/...`, which resolves to a Cloudflare-protected GitLab web route returning an HTML `403 Forbidden / Just a moment...` challenge. A direct request to the normalized `https://gitlab.com/api/v4/projects/80436201` returned `200` with the project JSON; `/api/v4/user` also returned `200` for the configured token (`TainYanTun`).

### Changes
- Added `src/shared/gitlab-url.ts` (`normalizeGitLabApiUrl`, `DEFAULT_GITLAB_API_URL`) to turn instance roots, web project/subgroup URLs, existing `/api/v4` URLs, and relative install roots into a clean API v4 base, stripping embedded credentials/query/hash.
- Applied normalization in `McpService.connectGitLab` (and reject unparseable non-empty URLs before spawning), `GitLabAgentService.createIssue`, `validateSettings` on save, and `SettingsService.getSettings` on load.
- Updated the Settings helper text to explain that instance or project URLs are normalized to `/api/v4`.

### Verification
- `bun test`: **99 pass / 0 fail / 450 `expect()` calls**.
- `bun run type-check`, `bun run lint:js`, `bun run lint:css`, and `bun run build` pass.
- Live GitLab API check with the saved token via normalized URL: project endpoint `200`, user endpoint `200`.
- End-to-end MCP check through `McpService.connectGitLab`: 40 tools discovered, `get_project` returned project JSON with `isError=false` (no Cloudflare challenge).

## [2026-12-29] - v1.5.0 Release Preparation

### Audit & Polish

- Reviewed the full `v1.4.2..main` diff (Actions triage/inline logs, provider modernization, MCP refresh, model picker) for edge cases.
- GitHub job-log redirects now resolve relative locations against the API endpoint before enforcing `https` and fetching without the token; added a regression test.
- The Settings model picker dismisses itself if the field scrolls out of view rather than leaving the fixed menu detached; inline log preformatted text wraps long tokens and hides horizontal overflow.
- Final verification: **91 tests / 430 `expect()` calls**, `bun run type-check`, `bun run lint:js`, `bun run lint:css`, `bun run build`, and `git diff --check` all pass. Full feature run previously passed on CI (`52514048683` on `main`) and live triage on run `52513712686` (branch `demo/ci-triage-failure`).

### Release Metadata

- Bumped `package.json` to `1.5.0` (minor: new MCP refresh, provider support, inline Actions logs, and CI triage).
- Moved `CHANGE_LOG.md` from Unreleased to `[1.5.0] - 2026-12-29`; aligned `README.md`, `documentation.md`, `SUBMISSION.md`, and `setup.md` to v1.5.0 and 91 tests.
- No tag or GitHub release created yet; publishing remains gated on explicit request.

## [2026-12-29] - CI Verification & Live Triage Trial (post-v1.4.2)

- Added `.github/workflows/ci.yml`: runs `bun install --frozen-lockfile`, `bun test`, `bun run type-check`, `bun run lint:js`, and `bun run build` on pushes to `main` and pull requests. A manual `workflow_dispatch` boolean input `simulate_failure` adds a deliberately failing step at the end so CI failure triage can be demoed on demand without breaking `main`.
- Verified the workflow live on GitHub: CI run `52513543454` on `main` passed all steps in 37s.
- Dispatched a simulated failure on branch `demo/ci-triage-failure` (run `52513712686`). Live verification against the real GitHub API and the app's configured Gemini provider:
  - `GitHubService.getWorkflowRunJobs` returned the job with 12 steps and identified `Simulated failure (workflow_dispatch demo)` as the failed step.
  - `GitHubService.getWorkflowJobLogs` downloaded and cleaned the 33,309-character job log through the signed redirect without forwarding the token.
  - `CiTriageService.analyzeFailure` + real `gemini-3.5-flash-lite` produced a correct root-cause report quoting the simulated-failure log lines.

## [2026-12-29] - GitHub Actions Triage & Picker Scroll (post-v1.4.2)

### Features

- **Run details in the Actions view:** `GitHubService.getWorkflowRunJobs` fetches `/actions/runs/{id}/jobs`; `WorkflowRuns` expands runs inline to show jobs and steps with status, duration, and failed-step highlighting. The row exposes separate buttons for opening the run on GitHub, expanding jobs, and (for failed runs) starting triage. Loading indicators are delayed by 220 ms so fast responses do not flash.
- **Inline job logs fill the expanded card:** new `get-workflow-job-logs` IPC exposes `GitHubService.getWorkflowJobLogs`. Each expanded job card is split into a steps column and a log column (using the previously empty right side), auto-loads completed jobs (up to 6, subsequent jobs via “Load log”), shows the last 24,000 characters inline with a character-count note, and keeps the full log one click away on GitHub. In-progress jobs show a waiting note; log errors show Retry.
- **CI failure triage with Mycelia:** new `CiTriageService` selects up to three failed/timed-out jobs, fetches each job log on demand, tolerates per-job log failures, and passes bounded excerpts (12k chars/job, 30k total) to `AiService.analyzeCiFailure`. Logs are wrapped in `<untrusted_log>` blocks with an explicit instruction to ignore embedded commands; output is rendered as Markdown in an analysis modal that shows per-job failed steps and whether logs were included. New IPC channels: `get-workflow-run-jobs`, `analyze-workflow-failure`.
- **Safe log download:** `GitHubService.getWorkflowJobLogs` requests the API endpoint with `redirect: "manual"`, follows only `https` redirect locations, and never forwards the GitHub token to the signed download URL. Logs are stripped of ANSI/OSC control sequences, NULs, and trimmed to the last 200k chars.
- **Settings model dropdown scroll:** `ModelPicker` now portals its menu to `document.body` with fixed positioning computed from the input rect, flips upward when below-space is tight, grows to fit all options instead of using a fixed 256px scroll box (viewport space remains the only cap), repositions on scroll/resize, and scrolls the selected option into view.

### Testing

- Added `github-service.test.ts` (job/step mapping, invalid run IDs, token/remote requirements, redirect token hygiene, ANSI/OSC stripping, tail truncation, expired/missing/insecure logs), `ci-triage-service.test.ts` (failed-job filtering, per-job log failure fallback, job cap, empty logs, no failed jobs), and an `analyzeCiFailure` prompt-limit/untrusted-wrapper test in `ai-service.test.ts`.
- Suite now has **90 tests / 427 `expect()` calls**; `type-check`, `lint:js`, `build`, and `git diff --check` pass.

## [2026-12-29] - OpenAI & Claude Provider Audit (post-v1.4.2)

### Findings

- **Retired defaults were still wired in:** Settings and `AiService` defaulted to OpenAI `gpt-4o` and Claude `claude-3-5-sonnet-latest`; OpenAI's old select options were `gpt-4o`, `gpt-4o-mini`, and `o1-preview`. GPT-4o is deprecated (shutdown Jan 14, 2027), o1-preview is shut down, and the Claude 3.5 family was retired on Anthropic's API in 2026.
- **OpenAI request path was outdated:** code used Chat Completions (`/v1/chat/completions`). Current OpenAI docs recommend the Responses API and note that starting with GPT-5.4, Chat Completions does not support tool calling with reasoning effort other than `none`. Current GPT-6 models are documented through Responses.
- **Claude API details were stale:** requests still sent `anthropic-version: 2023-06-01` (Anthropic now recommends `2026-10-21`), and the agent loop rebuilt assistant tool turns without the `thinking` blocks that adaptive-thinking models now require when returning `tool_result` blocks.
- **Model errors were only actionable for Gemini:** 404/model errors from OpenAI and Claude had no Settings hint.

### Changes

- **Shared model catalogs (`src/shared/ai-models.ts`):** added `DEFAULT_OPENAI_MODEL = "gpt-6.2-sol"`, `DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-6"`, current option lists, retired-model lists, and `migrate*Model`/`defaultModelForProvider`/`migrateModelForProvider` helpers alongside Gemini.
- **Settings migration:** `validateSettings` and `SettingsService.getSettings` migrate retired OpenAI and Claude IDs to their provider defaults, while preserving current and custom IDs. Default settings now include all three provider defaults.
- **Settings UI:** OpenAI and Claude now use the same input + datalist pattern as Gemini, showing current models and accepting custom IDs.
- **OpenAI Responses API:** one-shot requests post to `/v1/responses` with `store: false`; JSON features send `text.format`. Agent cycles post `instructions`, input items, function tools (`strict: false`), `parallel_tool_calls: false`, and `include: ["reasoning.encrypted_content"]`. Output text is read from `output` message items, tool calls from `function_call` items, and the raw reasoning + function_call items are returned in `toolCall.openAiOutputItems`/`openAiCallId`, forwarded through `GitLabAgentService`, and replayed before each `function_call_output` so stateless multi-step reasoning works.
- **Claude Messages API:** updated `anthropic-version` to `2026-10-21`; agent cycles set `tool_choice` with `disable_parallel_tool_use`, return `claudeContent`/`claudeToolUseId`, and replay the whole assistant content unchanged (thinking + tool_use) with each `tool_result`. Raised `max_tokens` defaults (4096 one-shot, 8192 JSON/agent) to leave room for adaptive thinking.
- **Provider defaults and errors:** `normalizeModel` is provider-aware and trims/migrates IDs; OpenAI/Claude no longer fall back to stale literals. 404 and model-related 400 errors for all providers point to Settings → AI Assistant with the recommended default.

### Testing

- Extended `ai-service.test.ts` for Responses API request shape, `store: false`, encrypted reasoning include, reasoning/function_call replay, malformed tool arguments, final no-tools turn, Responses output_text extraction, JSON mode, Claude thinking-block/tool_result replay and API version, model-not-found hints, and per-provider defaults; extended `gitlab-duo-service.test.ts` to verify OpenAI and Claude replay state survives the agent loop; extended `settings-validation.test.ts` for retired-model migration and custom IDs.
- Suite now has **80 tests / 373 `expect()` calls**. Requests and responses were verified against current OpenAI and Anthropic documentation and exercised with mocked HTTP responses; no OpenAI or Anthropic API keys were configured in this environment, so those providers were not live-called.

## [2026-12-29] - MCP Refresh UX & Connection State

### Fixes

- **Real refresh path:** Added `mcp:refresh` IPC and `McpService.refreshGitLabConnection()`/`refreshConnectedTools()`. A live connection re-runs `tools/list` to pick up added/removed tools without restarting `npx`; a disconnected GitLab server reconnects with the saved token/API URL. Errors propagate to the panel as an inline message.
- **Non-disruptive UI state:** `McpStatusPanel` keeps the last known servers/tools visible while refreshing, shows a spinner/disabled state on Refresh, prevents duplicate clicks, and uses request sequencing so a slow response cannot overwrite a newer one. Reopening the panel refreshes silently instead of flashing skeletons.
- **Connection correctness:** A failed MCP initialize handshake or `tools/list` discovery now disconnects the process and throws instead of leaving a half-started server listed as connected.
- **Tests:** Added coverage for live-connection refresh, disconnected reconnect, and refresh error propagation. Suite now has **73 tests**.

## [2026-12-29] - Security Audit & Hardening (v1.4.2)

### Findings Fixed

- **Stored XSS in the diff viewer:** `DiffModal` used `dangerouslySetInnerHTML` for every diff line, while the worker only escaped code lines. `info`/`hunk` lines are now rendered as plain React text; highlighted additions/deletions/context remain escaped by the worker.
- **Unvalidated external/navigation URLs:** `setWindowOpenHandler` passed any URL to `shell.openExternal`, and production `will-navigate` allowed any `file:` URL. Both now use pure guards (`isSafeExternalUrl`, `isAppNavigationAllowed`), with tests.
- **Raw Git option injection:** The raw command palette accepted flags that execute local commands (`--upload-pack`, `--receive-pack`, `--exec`, `rebase -x`), read arbitrary files (`--no-index`, `-F`/`--file`), write arbitrary files (`--output`), read pathspec files, or invoke external diff drivers. The guard now blocks these after the subcommand as well as globally.
- **Typed Git IPC option injection:** Ref/branch/tag/stash values passed directly to Git could start with `-`. Added `isSafeGitRef`/`assertSafeGitRef` and applied it to commit details/diffs, branch checkout/merge, reset, tag create/delete/push, stash apply/drop/files/diff, and remote lookup. Numeric limits are clamped.
- **Symlink/path escapes:** `validatePath` trusted lexical containment when the destination did not exist, allowing writes through a symlinked directory. Added `resolveContainedPath`, which resolves existing ancestors and rejects broken/escaping links; used by Git file reads/writes and `get-file-data-url`.
- **Repository/clone authorization:** `get-repository` allow-listed paths before validation and never removed failures. Added `openRepository` (allow-list only after validating a work tree). Clone destinations must come from the native directory picker, and `extractRepoNameFromUrl` prevents `..`/separator traversal in URL-derived names.
- **Askpass socket exposure/race:** Replaced the predictable `/tmp/gitcanopy-auth-<pid>.sock` with a private `0700` `mkdtemp` runtime directory, ignore close events from replaced sockets, and clean up on quit.
- **Atomic settings, watcher timers, MCP supply chain:** Settings writes use temp-file + rename with `0600`; debounce timers are cleared on unwatch; GitLab MCP is pinned to `@zereight/mcp-gitlab@3.5.4` with the token still passed only via environment.
- **Provider response robustness:** Empty/blocked/malformed provider payloads now surface descriptive errors in agent cycles and one-shot generation.

### Testing

- Added unit tests for dangerous raw-command flags, safe flags with similar names, ref validation, clone URL sanitization, symlink/traversal containment (including symlinked parent directories), MCP package pinning, and empty/malformed provider responses. Suite now has **70 tests**.

## [2026-12-25] - Gemini Model Catalog & Thought Signatures (v1.4.2)

### Fixes

- **Retired Gemini default:** `gemini-2.5-flash` now returns `404 NOT_FOUND` for new API projects. Added shared `DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"` and `GEMINI_MODEL_OPTIONS` in `src/shared/ai-models.ts`.
- **Settings migration:** `validateSettings` and `SettingsService.getSettings` migrate retired saved models to the current default, while preserving current and custom model IDs.
- **Settings UI:** Replaced the stale Gemini `<select>` with an input + datalist, so users can pick a suggested current model or type any model ID.
- **Gemini 3 thought signatures:** Gemini 3 function-call parts include a `thoughtSignature` that must be replayed on the next turn. `AgentToolExchange`, `runAgentCycle`, and the agent loop now carry it through; without it, multi-step tool calls failed with HTTP 400.
- **404 hint:** Gemini model-not-found errors include a hint pointing to Settings → AI Assistant.

### Testing

- Added tests for the new default, retired-model migration, custom model preservation, and thought-signature round-tripping. Verified live against Gemini 3.5 Flash-Lite: AI Insight returned an explanation, and a two-turn tool call completed with the signature replayed. At this stage the suite had 59 tests.

## [2026-12-25] - AI Insight Error Reporting & Response Parsing (v1.4.1)

### Fixes

- **Root cause of "No explanation.":** `AiService.explainDiff` ignored non-OK HTTP responses and only read the first Gemini content part. Any API error (invalid key, quota, unknown model, safety block) or a leading reasoning part produced a misleading placeholder.
- **Centralized provider text requests:** Added helpers for HTTP error extraction, Gemini/OpenAI/Claude text extraction, empty/blocked response descriptions, and a shared `generateText` request path.
- **Refactored one-shot AI methods:** `explainDiff`, `reviewCode`, `auditSecurity`, `decorateToolOutput`, commit message helpers, `resolveConflictWithAi`, `getTeamPulse`, `translateNaturalLanguageToGit`, `analyzeGitError`, and `summarizeAgentResult` now use the shared path. `runAgentCycle` uses the same extraction and error helpers.
- **AI Insight UI:** Analyze is disabled until full commit details load; provider errors are displayed without Electron's IPC wrapper.
- **Packaging fix:** Corrected `bun-types` in `package.json` back to `^1.3.14`.

### Testing

- Added tests for Gemini thought + multi-part responses, non-OK Gemini/OpenAI/Claude errors, blocked/empty responses, Claude non-text blocks, empty diff handling, review JSON parsing, and summarization through the shared path. Suite now has 56 tests.

## [2026-12-25] - Agent Loop Hardening & Verification (v1.4.0)

### Features

- **Bounded Multi-Step Agent Loop:** `GitLabAgentService.chat` runs up to 5 tool steps per natural-language turn, feeding each result or error back to the model and forcing a final no-tools summary turn when the cap is reached.
- **Live Per-Step Trace:** Tool steps are emitted over IPC (`agent:step`) and rendered live and in the finished message (tool, args, status, duration, error).
- **Cancellation:** Added `git:cancel-agent` / `cancelAgent` and a Stop control in the Mycelia pane; `AbortSignal` propagates through AI requests and is checked between loop steps.
- **Persistent Chat History:** `ChatHistoryService` stores validated per-repository conversations (including step traces) atomically in `chat-history.json`; new IPC methods load/save/clear history per repo.
- **Provider Parity:** Agent tool loops now support Gemini, OpenAI, and Claude with provider-normalized tool schemas (`getToolDeclarations`).
- **Resilience:** MCP handshake/discovery timeouts (30s), tool-call timeout (45s, env-overridable), AI request timeouts/retries, tool-error feedback to the model, and raw-output fallback when summarization fails.

### Fixes & Consistency

- **Window State Persistence:** Window size and position are now preserved by settings validation and restored on launch.
- **Self-Hosted GitLab Issue Creation:** Issue creation now honors the configured GitLab API URL instead of hardcoding `gitlab.com`, and surfaces API error messages.
- **GitLab MCP Lifecycle:** Clearing the GitLab token now disconnects the MCP server; credential updates reconnect cleanly without leaking the previous process. The token is passed via environment variables rather than command-line arguments.
- **MCP Tool Registry:** Tools are refreshed per server and name collisions across servers are rejected instead of silently overwriting.
- **AI Model Selection:** The selected Gemini model is honored as-is; `gemini-3-*` selections are no longer silently downgraded to `gemini-2.5-*`.
- **Cleanup:** Removed dead settings fields, unused bridge/IPC methods, unused service helpers, and the unmounted `StashList` component.

### Testing

- Added a Bun unit suite (48 tests) across `settings-validation`, `ai-service`, `mcp-service`, `gitlab-duo-service`, `git-command-guard`/`git-classifiers`, and `chat-history-service`.
- Pure helper modules (`git-classifiers`, `git-command-guard`, `settings-validation`) and lazy Electron resolution in `logger-service`/`utils` make services testable without an Electron runtime.

## [2026-05-26] - Mycelia AI Agent Integration (v1.3.0)

### Features

- **Mycelia AI Agent:** Introduced a native AI assistant designed to bridge the local Git workspace with external platforms.
  - **Model Context Protocol (MCP):** Implemented full support for MCP, allowing the agent to discover and execute tools from external servers.
  - **GitLab MCP Integration:** Added native support for GitLab operations (Issues, MRs, CI/CD) via the GitLab MCP server.
  - **Agentic Reasoning:** Integrated an LLM-based reasoning loop that determines the optimal tool path for natural language prompts.
  - **Short-term Memory:** Added conversation context management to enable multi-turn dialogues.
- **Agent UI Pane:** Created a dedicated sidebar panel for interacting with Mycelia.
  - **Markdown Rendering:** AI responses are beautifully formatted using professional Markdown.
  - **Loading Feedback:** Integrated high-fidelity spinners and skeleton loaders for asynchronous agent tasks.

### Technical Improvements

- **MCP Service:** Developed a new core service to manage the lifecycle of MCP server connections (stdio/http).
- **AI Service Expansion:** Added `runAgentCycle` and `summarizeAgentResult` to handle complex agentic workflows and tool output summarization.
- **IPC Handlers:** Expanded the bridge with `triggerDuoAgent` and `checkDuoAgentStatus`.

## [2026-01-08] - Integrated Conflict Resolution

### Features

- **Conflict Resolution UI:** Designed and implemented a dedicated modal for resolving merge conflicts.
  - **Visual Markers:** Parses standard git conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`).
  - **3-Pane Interface:** Displays "Current (HEAD)", "Incoming", and the "Result" side-by-side (or stacked).
  - **Action Buttons:** "Accept Current", "Accept Incoming", "Keep Both", and "Undo" for each conflict chunk.
  - **Manual Editing:** Allows users to manually refine the resolved text before saving.
- **Workflow Integration:**
  - Integrated directly into the `ChangesView`. Files with "conflicted" status now open the Resolver instead of the standard Diff view.
  - **Auto-Stage:** Automatically stages the file (`git add`) upon successful resolution.

### Technical Improvements

- **Backend Services:** Added `getFileContent` and `resolveConflict` to `GitService` to handle raw file I/O safely.
- **Race Condition Fix:** Implemented an asynchronous delay in the UI refresh logic to ensure the file system and Git status are synchronized after a resolution operation.

## [2026-01-07] - Feature & UI Overhaul

### Fixes

- **Corrected Commit Count:** Fixed an issue where the history view incorrectly reported the total commit count.
  - Added `getTotalCommits` to `GitService` using `git rev-list --all --count`.
  - Updated `CommitHistory` to display the true total count when no filters are active and match count when filtering.

### Features

- **Tag Management:** Added full support for Git tags.
  - **Create Tag:** New modal for creating annotated or lightweight tags at any commit.
  - **Delete Tag:** Support for removing local tags.
  - **Push Tag:** One-click pushing of specific tags to the remote origin.
  - **List Tags:** Comprehensive list view with search/filtering capabilities.
- **Unified Git Objects View:** Created a new "Objects" gallery that combines **Stashes** and **Tags** into a single, tabbed interface, accessible via the status bar.

### UI/UX Refinements

- **Zed-Minimalist Aesthetic:** Refactored the interface to align with the "Zed" hyper-minimalist style.
  - Focused on monospace typography for technical data.
  - Compact, high-density layouts with zero rounded corners.
  - Subtle, high-contrast indicators and hover states.
  - Reduced visual noise by removing redundant borders and excessive padding.
- **Sidebar Cleanup:** Moved Tag and Stash management out of the primary sidebar and into the unified Objects view to keep the workspace focused on the repository structure.

## [2026-01-07] - Interactive Rebase & Workflow

> **Status: planned, not shipped.** The interactive rebase interface described below is not present in the v1.3.0 source tree — there are no rebase IPC handlers, sequence editor, or rebase UI. Only rebase-in-progress detection and the status badge exist. The README roadmap still tracks this as a future item.

### Planned

- **Visual Interactive Rebase:** A dedicated interface for performing interactive rebases (drag-and-drop reordering, `pick`/`reword`/`edit`/`squash`/`fixup`/`drop`, and a background sequence editor).
- **IPC Expansion:** `startInteractiveRebase`, `continueRebase`, and `abortRebase` bridge methods.
