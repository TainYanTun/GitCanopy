# GitCanopy Development Log

This document tracks the features and fixes implemented in the GitCanopy codebase.

## [2026-12-25] - Gemini Model Catalog & Thought Signatures (v1.4.2)

### Fixes

- **Retired Gemini default:** `gemini-2.5-flash` now returns `404 NOT_FOUND` for new API projects. Added shared `DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"` and `GEMINI_MODEL_OPTIONS` in `src/shared/ai-models.ts`.
- **Settings migration:** `validateSettings` and `SettingsService.getSettings` migrate retired saved models to the current default, while preserving current and custom model IDs.
- **Settings UI:** Replaced the stale Gemini `<select>` with an input + datalist, so users can pick a suggested current model or type any model ID.
- **Gemini 3 thought signatures:** Gemini 3 function-call parts include a `thoughtSignature` that must be replayed on the next turn. `AgentToolExchange`, `runAgentCycle`, and the agent loop now carry it through; without it, multi-step tool calls failed with HTTP 400.
- **404 hint:** Gemini model-not-found errors include a hint pointing to Settings → AI Assistant.

### Testing

- Added tests for the new default, retired-model migration, custom model preservation, and thought-signature round-tripping. Verified live against Gemini 3.5 Flash-Lite: AI Insight returned an explanation, and a two-turn tool call completed with the signature replayed. Suite now has 59 tests.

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
