## [Unreleased]

### Fixes
- **GitLab MCP 403 Cloudflare challenge fixed:** Settings accepts instance/project URLs such as `https://gitlab.com/owner/project`, but those web URLs were passed directly to the MCP server as `GITLAB_API_URL`, so requests hit Cloudflare-protected HTML pages and returned `403 Forbidden / Just a moment...`. GitLab URLs are now normalized to the `/api/v4` base everywhere (MCP connection, GitLab issue creation, settings load/save), so project and `/user` API requests return JSON again. Invalid URLs fail with a clear message instead of silently spawning a misconfigured server. Settings text clarifies that instance/project URLs are normalized automatically.
- Expanded the unit suite to **99 tests** (450 `expect()` calls), adding GitLab URL normalization coverage (instance roots, existing `/api/v4`, web project/subgroup URLs, relative install roots, credential/query stripping, invalid URLs) plus MCP spawn/reject coverage for normalized and malformed URLs.

## [1.5.0] - 2026-12-29

### GitHub Actions
- **In-app run details and logs:** expand any workflow run to load its jobs, steps, and job logs directly from GitHub. Each job uses the full card width with steps on the left and a monospace log panel on the right (tail of long logs kept inline, full log on GitHub). Status icons, durations, and failed-step highlighting are included; clicking a run no longer redirects straight to the browser.
- **CI failure triage with Mycelia:** failed or timed-out runs now offer an **Analyze** action that fetches failed job logs on demand (up to 3 jobs), wraps them as untrusted evidence with size caps, and returns a Markdown root-cause report with failed steps and log availability shown per job. Raw logs stay on GitHub; the GitHub token is never forwarded to signed log download URLs.
- **Settings model dropdown sizing:** model pickers now render in a portal with fixed positioning that grows to fit every option, flip above the input when space is tight, dismiss if the field scrolls out of view, and scroll only when the viewport itself is too short instead of being clipped by the Settings panel.
- **Log redirect and wrapping polish:** GitHub job-log redirects accept relative or absolute `https` locations (token never forwarded), and inline log output wraps long unbroken lines without horizontal overflow.
- **CI verification workflow:** `.github/workflows/ci.yml` runs frozen install, unit tests, type-check, lint, and build on `main` and pull requests, with a manual `simulate_failure` input for demoing CI triage on demand.

### AI Providers
- **OpenAI now uses the Responses API:** switched from the retired Chat Completions defaults to `/v1/responses` (`store: false`, `include: ["reasoning.encrypted_content"]`). Multi-step tool calls replay the model's reasoning and `function_call` items with each `function_call_output`, and JSON-output features use `text.format`.
- **Current OpenAI and Claude defaults:** new installs and fallbacks use `gpt-6.2-sol` and `claude-sonnet-5-6` instead of the retired `gpt-4o` and `claude-3-5-sonnet-latest`. Settings suggests current models for all three providers and still accepts any custom model ID.
- **Automatic model migration for all providers:** saved retired OpenAI models (`gpt-4o`, `gpt-4o-mini`, `o1-preview`, older GPT-4/5 and o-series IDs) and retired/deprecated Claude models (`claude-3-*`, `claude-3-5-*`, `claude-sonnet-4-5-*`, etc.) are migrated to the current provider defaults on load.
- **Claude API version and thinking replay:** Claude requests use `anthropic-version: 2026-10-21`, replay the whole assistant turn (including `thinking`/`redacted_thinking` blocks and `tool_use` IDs) with tool results so adaptive-thinking models do not reject the next turn, disable parallel tool use in the agent loop, and allow enough `max_tokens` for thinking plus output.
- **Actionable model errors everywhere:** OpenAI and Claude 404/model errors now also include a hint to pick a current model in Settings → AI Assistant.
- **Consistent model dropdowns:** model pickers now use a styled dropdown with a visible chevron and keyboard support instead of browser datalist controls, while still accepting any custom model ID.

### Fixes
- **MCP Refresh now performs a real refresh:** The Refresh button re-runs `tools/list` on a live MCP connection or reconnects GitLab using saved credentials when the server is not running, instead of only re-reading cached state. Refresh failures are shown inline in the panel.
- **MCP refresh UI no longer flashes skeletons:** Existing servers and tools stay visible while refreshing; the button shows a spinner and disables duplicate clicks, reopening the panel refreshes silently, and stale responses cannot overwrite newer results.
- **Failed MCP handshakes no longer look connected:** Initialization or tool-discovery failures now disconnect the half-started process and return an error to the UI.
- Expanded the unit suite to **91 tests** (430 `expect()` calls), including MCP live-refresh/reconnect/error propagation, OpenAI Responses API request/replay shapes, Claude thinking-block replay, provider model defaults, retired-model migration, JSON output mode, model-not-found hints, GitHub Actions job/log retrieval (including signed and relative redirect token hygiene, ANSI/OSC stripping, and truncation), and CI triage orchestration/prompt limits. OpenAI and Claude request/response contracts are covered with mocked HTTP responses; live API calls require configured provider keys.

## [1.4.2] - 2026-12-29

### Fixes
- **Current Gemini default:** New installs default to `gemini-3.5-flash-lite`, which Google currently serves to new API keys. Gemini 2.5 models are retired for new users and return 404.
- **Automatic settings migration:** Saved Gemini models that are no longer available (`gemini-2.5-*`, `gemini-2.0-flash-exp`, `gemini-1.5-*`, `gemini-3-pro`, `gemini-3-flash`) are migrated to `gemini-3.5-flash-lite` on load.
- **Gemini model picker:** Settings now suggests current models and accepts any custom Gemini model ID.
- **Gemini 3 agent tool calls:** The agent loop preserves and replays `thoughtSignature` from Gemini function-call parts, fixing `400 Function call is missing a thought_signature` on multi-step turns.
- **Actionable model errors:** Gemini 404 responses now append a hint to choose a current model in Settings → AI Assistant.
- **Safer AI failures:** Provider responses that are empty, blocked, or malformed now raise a clear, actionable error instead of a generic placeholder in both one-shot calls and agent cycles.

### Security & Reliability
- **Diff rendering XSS fixed:** Non-code diff lines (`info`, `hunk`, `empty`) are rendered as plain text; only escaped, highlighted code lines use HTML. Malicious repository paths or hunk headers can no longer inject markup.
- **Navigation and CSP tightened:** Production `will-navigate` is pinned to the app's own `index.html`; `setWindowOpenHandler` and `open-external` allow only `http`/`https`; production CSP no longer permits remote images or renderer network connections.
- **Raw Git command guard hardened:** Blocks command-execution flags (`--upload-pack`, `--receive-pack`, `--exec`, rebase `-x`), arbitrary file write/read flags (`--output`, `--no-index`, `--pathspec-from-file`, `--ext-diff`, commit/tag `-F`/`--file`), and option-like refs/stash selectors passed to typed Git IPC methods.
- **Path containment hardened:** Repository file reads/writes resolve symlinks for existing components (including parent directories of new files) and reject escapes. Repository paths are allow-listed only after validating a real Git work tree; clone destinations must come from the native directory picker and clone names are derived safely from the URL.
- **Credential/socket hygiene:** The Git askpass socket now lives in a private `0700` runtime directory with an unpredictable name, fixes a socket close race, and is cleaned up on quit.
- **Reliability:** Settings are written atomically with `0600` permissions; repository-watcher debounce timers are cleared on unwatch; the GitLab MCP server is pinned to `@zereight/mcp-gitlab@3.5.4` instead of floating `latest`.
- Expanded the unit suite to **70 tests**, including retired-model migration, thought-signature round-tripping, raw-command flag blocking, ref validation, clone-name sanitization, symlink containment, and MCP package pinning.

## [1.4.1] - 2026-12-25

### Fixes
- **AI Insight no longer shows "No explanation." on failure:** `explainDiff` now checks the provider HTTP status and throws the real Gemini/OpenAI/Claude error instead of silently returning placeholder text.
- **Gemini reasoning responses:** one-shot AI requests join all non-thought text parts, fixing empty responses from models that return reasoning parts first.
- **Actionable errors across AI features:** review, security audit, commit messages, conflict resolution, team pulse, Git command translation, error analysis, and agent summarization now share a single provider request path with consistent error and empty-response handling.
- **AI Insight UI:** the Analyze button stays disabled until commit details load, Electron IPC error prefixes are stripped, and the actual error is displayed in the insight panel.
- Restore the correct `bun-types` range in `package.json`.
- Expanded the unit suite to 56 tests, including AI error propagation and multi-part/thought response extraction.

## [1.4.0] - 2026-12-25

### Mycelia Agent Hardening
- **Bounded Multi-Step Tool Loop:** Natural-language turns now run up to 5 tool executions, feeding each result or error back to the model, and finish with a forced no-tools summary turn.
- **Per-Step Trace:** Each tool call is shown live in the Mycelia pane and attached to the finished message with tool name, arguments, status, duration, and error.
- **Cancellation & Timeouts:** Added a Stop control that aborts in-flight AI requests; MCP handshake/discovery time out after 30s and tool calls after 45s (`GITCANOPY_MCP_TIMEOUT_MS`). AI requests time out after 120s with retry/backoff on `429`/`503`.
- **Persistent Chat History:** Conversations and step traces are stored per repository in `chat-history.json`, restored on reopen, and cleared with `@clear`.
- **Provider Parity:** Agent tool-calling now works with Gemini, OpenAI, and Claude, with provider-appropriate tool schemas.
- **Graceful Failure Handling:** Tool errors are returned to the model for recovery; if the model fails mid-turn, the last tool result is summarized or shown raw with a notice.

### Fixes & Consistency
- Persist window size/position across restarts (previously dropped by settings validation).
- Honor the configured GitLab API URL when creating issues (self-hosted GitLab support).
- Disconnect the GitLab MCP server when the token is cleared, reconnect cleanly on credential changes, and pass tokens via environment variables instead of process arguments.
- Refresh MCP tools per server and guard against tool-name collisions between servers.
- Honor the selected Gemini model instead of silently downgrading Gemini 3 selections to Gemini 2.5.
- Remove dead settings fields, unused IPC/preload methods, unused service helpers, and the unmounted `StashList` component; correct documentation drift (interactive rebase status, MCP extensibility, model defaults).

### Testing
- Added a Bun unit suite (48 tests) covering settings validation, AI retries/timeouts/cancellation, provider agent cycles, MCP registry/timeouts/schemas, the bounded agent loop, direct `@tool` parsing, raw-command whitelisting, classifiers, and chat-history persistence.
- Made main-process services importable in tests without an Electron runtime (lazy Electron resolution; pure helper modules).

## [1.3.0] - 2026-05-26

### Mycelia AI Agent (New Core Feature)
- **Integrated AI Agent:** Introduced Mycelia, a native AI assistant designed to bridge your local Git workspace with external tools and platforms.
- **Model Context Protocol (MCP):** Full support for MCP, allowing Mycelia to automate cross-platform workflows, inspect system states, and execute advanced repository operations.
- **GitLab MCP Integration:** Native support for the official GitLab MCP server. Link your GitLab account to query/create issues, manage merge requests, and trigger CI/CD pipelines directly from the agent pane.
- **Agentic Reasoning:** Mycelia uses LLM-based reasoning to determine the optimal tool path and execute complex tasks in response to natural language prompts.
- **Beautiful Markdown Summaries:** AI-powered formatting that transforms raw JSON tool outputs into elegant, structured reports.
- **Short-term Memory:** Mycelia maintains conversation context to provide relevant assistance throughout your active session.

### Improvements & Fixes
- **Real-time Tool Discovery:** Improved the MCP service to proactively notify the UI when new tools are discovered, ensuring the command autocomplete is always up-to-date.
- **Standardized Loading States:** Unified the visual language for background processing. The GitLab Agent now uses high-fidelity spinners and skeleton loaders that match the primary GitCanopy aesthetic.
- **Production Environment Hardening:** Implemented `PATH` resolution for macOS production environments to ensure system binaries like `npx` and `git` are correctly located.
- **Dynamic Reconnection:** The GitLab MCP server now automatically reconnects whenever Settings are saved, eliminating the need for application restarts.
- **Self-Hosted GitLab Support:** Added configuration for custom GitLab API URLs in Settings.
- **Asset Stability:** Fixed icon loading issues in production and optimized Ant Design bundle initialization for better runtime performance.

## [1.2.2] - 2026-01-27

### Interaction Engine
- **Marquee Selection (Select Mode):** Introduced precision bulk selection in the commit graph. Hold Left-click and drag in Select Mode to group multiple commits.
- **Squash Commits:** Added support for squashing multiple selected commits into a single staged change, enabling a cleaner repository history.
- **Polymorphic Drag-to-Merge:** Merging can now be initiated by dragging either the branch label or the commit node itself.
- **Enhanced Keyboard Shortcuts:** Added `V` (Select Mode), `H` (Pan Mode), `Esc` (Clear Selection), and `Cmd+C` (Copy Hashes).

### Remote Synchronization
- **Safe Force Push:** Added support for `--force-with-lease`. The UI now automatically offers a red "Force Push" option when local history has diverged from remote.
- **Remote Intelligence:** GitCanopy now dynamically identifies the correct upstream (origin, upstream, etc.) instead of assuming 'origin'.
- **Auto-Fetch Integration:** Performing a Force Push now automatically triggers a background fetch to prevent "stale info" errors.
- **Contextual UI Labels:** Synchronize buttons now explicitly name the branch being targeted (e.g., "Publish feature/login").

### Data Clarity & UX
- **Branch Noise Reduction:** Commit Details now intelligently categorizes branches into "Primary" and "Ancestors" (collapsed by default).
- **Origin Tracking:** The Commit History list now displays the inferred branch of origin for every commit.
- **Hyper-Minimalist UI:** Refined with 0.5px borders, invisible scrollbars, and sharp 1px selection rings.
- **Copiable Error Toasts:** All error notifications now feature a "Copy Error" button and selectable text.

### Bug Fixes
- **Hook Order Fix:** Resolved a React error in the Commit Details panel.
- **Performance:** Implemented Set-equality checks in the marquee logic to prevent redundant React re-renders.

## [1.2.1] - 2026-01-25

### AI Command Center (v2)
- **Minimalist Text Interface:** Completely redesigned the command palette (`Cmd+J`) into a sleek, text-first interface using a "Zinc" glassmorphism aesthetic.
- **Hybrid Execution Engine:** Now supports **Direct Execution** for standard Git commands (skipping AI translation for zero latency) while retaining AI capabilities for natural language intents.
- **Smart Context:** The input bar intelligently detects if you are typing a command or a request, adapting its behavior and UI feedback instantly.

### Security Hardening
- **Strict Command Whitelist:** Implemented a rigorous whitelist for the `executeRawGitCommand` interface. Only safe, standard Git subcommands are allowed.
- **Injection Prevention:** Explicitly blocked dangerous configuration flags (e.g., `-c`, `--config`, `--exec-path`) to prevent arbitrary code execution via Git configuration overrides.
- **Input Sanitization:** Enhanced argument parsing to safely handle quotes and spacing, preventing shell injection vectors.

### Performance
- **Zero-Latency Path:** Standard Git commands (e.g., `git status`, `git push`) now bypass the AI service entirely, executing immediately.
- **Optimized Data Fetching:** The Command Center now reuses cached branch data from the main application state, eliminating redundant IPC calls and reducing UI lag.

## [1.2.0] - 2026-01-21

### AI & Automation
- **Quality Review:** Added an intelligent pre-commit reviewer. Gemini analyzes staged changes and provides a quality score (0-100) with categorized feedback on logic, bugs, and performance.
- **AI-Powered Commit Generation:** Introduced `AiService` to automatically generate semantic commit messages based on staged changes using Gemini, OpenAI, or Claude.
- **Smart Conflict Resolution:** Added AI-assisted merge conflict resolution with a dedicated UI. Users can now provide specific instructions to guide the AI's merging decisions.
- **Secure Key Management:** Implemented secure storage for AI API keys (Gemini, OpenAI, Claude) and GitHub Personal Access Tokens in the application settings.

### Performance
- **Virtualized Changes View:** Implemented `react-window` virtualization for unstaged and staged file lists, significantly improving responsiveness for repositories with thousands of changes.
- **Large File Protection:** Added a 1MB limit for untracked file diff previews to prevent UI freezes.
- **Optimized Conflict Parser:** Improved the conflict parser in `ConflictResolver` to correctly handle trailing newlines and complex chunks.

### UI/UX Improvements
- **Markdown Rendering:** Integrated `react-markdown` to properly parse and render Markdown content within the application (e.g., in commit descriptions or help views).
- **Refined Conflict UI:** Comprehensive visual polish across the `ConflictResolver`, `ChangesView`, and `DiffModal` components for a more consistent "Zed-like" aesthetic.
- **GitHub Integration Settings:** Added a dedicated configuration section for GitHub Personal Access Tokens to enable private repository features.

## [1.1.1] - 2026-01-08

### New Features
- **Visual Conflict Resolver:** Added a native, 3-pane conflict resolution interface. Users can now resolve merge conflicts directly within GitCanopy by choosing between "Current", "Incoming", or "Both" changes, with support for manual editing.
- **Git Reflog Explorer:** Implemented a visual "Time Machine" for the repository. View historical actions (commits, checkouts, resets) and perform hard resets to any point in the reflog to recover lost work.
- **Stash Diff Viewer:** You can now inspect exact code changes inside a stash before applying it, with support for both tracked and untracked files.
- **Smart Status Redirection:** Sidebar badges for "Rebase in progress" and "Merge Conflicts" are now clickable, providing a tactical shortcut to the Source Control view.
- **Auto-Expansion & Tactical Highlighting:** Conflicted files are automatically exposed by auto-expanding their parent directories and are highlighted with a pulsing tactical red background.

### Security & Performance
- **Secure Path Resolution:** Hardened the Git service with a strict path validation helper, preventing path traversal attacks in file read/write operations.
- **Memory Safeguards:** Added a 5MB limit for text-based file previews to prevent UI lag or crashes when handling massive data blobs.
- **Optimized Conflict Detection:** Replaced full status polling with a targeted unmerged-file check, significantly improving performance in large repositories.

### Bug Fixes
- **Live Rebase Monitoring:** Fixed a bug where the "Rebase in progress" badge would get stuck. The watcher now explicitly monitors rebase/merge metadata files.
- **Status Refresh Race Condition:** Resolved an issue where the sidebar would briefly show a stale "Conflicted" status after a resolution was completed.

## [1.1.0] - 2026-01-07

### Performance & Engine Optimization
- **Enhanced Concurrency:** Implemented a Read-Write Lock system for Git operations, allowing parallel read commands (diffs/logs) while safely serializing write operations.
- **High-Performance Watcher:** Upgraded to `chokidar` with optimized ignore patterns for `node_modules` and Git internals, drastically reducing CPU usage in large repositories.
- **Large Repo Support:** Doubled the internal Git output buffer to 20MB to prevent crashes when processing large diffs or extensive histories.

### New Features & UX Improvements
- **Stash Content Preview:** Added the ability to inspect files within a stash before applying it, preventing "blind applies."
- **Instant CI/CD Sync:** Successful push operations now trigger an immediate refresh of GitHub Actions, eliminating polling delays.
- **Integrated UI Dialogs:** Replaced native browser popups with themed custom confirmation dialogs for a cohesive "Zed" aesthetic.
- **Spotlight Branch Switcher:** Added a fast, searchable branch switcher accessible via `CmdOrCtrl+B`.
- **Safe-Checkout Flow:** Implemented a robust checkout process that validates working tree state before switching, preventing accidental data loss.
- **Intelligent Redirects:** Added automatic UI redirection to the "Changes" view when stash/pop operations encounter conflicts.

### Bug Fixes
- **GitHub Actions:** Resolved false-negative status reports and improved parsing for non-standard remote Git URLs.
- **Process Stability:** Fixed minor race conditions in the repository watcher during rapid sequential Git operations.

## [1.0.9] - 2026-01-06

### GitHub Actions Intelligence (New Core Feature)
- **Live Monitoring:** Added a dedicated Actions explorer tab with real-time CI/CD status synchronization.
- **Deep History:** Increased fetch depth to 100 runs to prevent builds and releases from being buried.
- **Intelligent UI:** Integrated search, status filtering, and branch-specific toggles.
- **Descriptive Titles:** Automatically resolves actual commit messages for release workflows.
- **Rich Metadata:** Added explicit labels for Authors, Branches, Tags, and Commit SHAs for every run.

### Core Engine & Stability Fixes
- **Live Working-Tree Sync:** Updated the file-watcher to detect local file edits (saves) immediately, keeping the status view live.
- **Initial Commit Visibility:** Fixed a bug where diffs for the repository's very first commit wouldn't display.
- **Production Path Resolution:** Hardened internal pathing for `preload.js` and `askpass.js` to ensure stability in packaged ASAR environments.
- **Auto-Update Fix:** Resolved an issue where the update service would incorrectly skip checks on macOS.

### UX & Visual Overhaul (Zed Aesthetic)
- **High-Fidelity Components:** Replaced generic popups with custom Zed-inspired themed modals and popovers.
- **Minimalist Header:** Redesigned the top toolbar with an icon-only status indicator and a streamlined layout.
- **Typography Polish:** Refined all font weights and tracking for a lighter, professional "IDE" feel.
- **Layout Stability:** Eliminated UI "wobble" during sync animations using fixed-container sizing.

### Security & Privacy Hardening
- **Encrypted Token Storage:** Implemented Electron `safeStorage` to encrypt GitHub Personal Access Tokens on disk.
- **Path Traversal Protection:** Hardened IPC handlers to prevent unauthorized access to files outside the repository.
- **Git Command Hardening:** Updated all Git service calls to use the `--` separator to prevent flag injection.
- **Protocol Validation:** Restricted external links to strict `http:`/`https:` protocols to prevent malicious command execution.
- **Dependency Audit:** Removed unused `crypto-js` library to reduce attack surface and bundle size.