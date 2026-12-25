<div align="center">

<img src="assets/logo.png" width="280" alt="GitCanopy Interface" />

# GitCanopy: The Intelligent Git Client for Professional Engineers

**Stop managing Git. Start engineering.** 
GitCanopy combines high-performance visualization with a cognitive AI engine to automate commit hygiene, resolve complex conflicts, and audit code quality in real-time.

[![Version](https://img.shields.io/badge/version-1.4.2_Stable-1f2937?style=flat&logo=git)](https://github.com/TainYanTun/GitCanopy/releases)
[![AI Engine](https://img.shields.io/badge/AI-Gemini%20%7C%20OpenAI%20%7C%20Claude-7c3aed?style=flat)](documentation.md)
[![Build](https://img.shields.io/badge/build-passing-success?style=flat)](https://github.com/TainYanTun/GitCanopy/actions)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat)](LICENSE)

[Features](#-features) • [Download](#-download) • [Usage](#-usage) • [System Architecture](#-system-architecture)

<img src="src/renderer/public/interface.png" width="850" alt="GitCanopy Interface" />

</div>

---

## 🧠 Why GitCanopy is Smart

GitCanopy isn't just a wrapper around `git`. It is an **active development partner** that understands your code.

### 🛡️ Proactive Quality Control
Most clients let you push bad code. GitCanopy's **Quality Reviewer** analyzes your staged diffs against performance standards and architectural patterns, giving you a **Quality Score (0-100)** before you ever hit commit.

### 🍄 Mycelia: The Agentic Core (New)
Mycelia is an active development agent that bridges the gap between your local repository and external platforms. Powered by the **Model Context Protocol (MCP)**, it can manage GitLab issues, trigger CI/CD pipelines, and automate cross-platform workflows using natural language.

### ✨ AI Command Center (Arc-style CLI)
Stop memorizing complex Git flags. Press `⌘J` to open a centered, immersive command palette. Type your intent in plain English (e.g., *"undo my last commit but keep changes"* or *"delete branches already merged into main"*) and the AI will translate and execute the command safely.

### 🕰️ Git Time Machine
History is a living thing. Use the **Time Machine** scrubber to travel back to any point in your project's life. The graph visualization rebuilds itself dynamically, allowing you to see how your architecture sprouted and merged over years or minutes.

---

## ✨ Features

- **🤖 AI & Automation:**
    - **Mycelia AI Agent:** Native support for MCP to automate repository tasks and integrate with GitLab/external services.
    - **AI Command Center (⌘J):** Centered, Spotlight-style natural language CLI for repository management.
    - **Smart Commit Generator:** Generate semantic messages from diffs using Gemini, OpenAI, or Claude.
    - **Intelligent Conflict Resolver:** Resolve complex merge conflicts with natural language instructions.
    - **Quality Reviewer:** Get a pre-commit quality score (0-100) and catch logical bugs before you push.
- **Visualization Engine:** 
    - **Railway-Style Graph:** Lane-persistent commit graphs with semantic coloring.
    - **Precision Multi-selection (V):** Marquee-style bulk selection for squashing and hash copying.
    - **Git Time Machine:** Interactive historical scrubber to visualize repo evolution over time.
- **Actions Explorer:** Real-time GitHub Actions monitoring with instant sync and branch filtering.
- **Professional Performance:** 60FPS virtualized rendering and background worker-powered layouts.
- **Seamless Workflow:** Atomic staging, high-fidelity diffs, and integrated remote synchronization.
- **Deep Insights:** Contributor metrics, file hotspots, and a visual stash gallery with file previews.

---

## 📦 Download

GitCanopy is an open-source project. You can find the latest installers for macOS, Windows, and Linux on our **Releases** page or via our download mirror:

👉 **[Download GitCanopy from GitHub](https://github.com/TainYanTun/GitCanopy/releases)**  
🌐 **[Alternative Mirror (Vercel)](https://git-canopy-download.vercel.app)**

> **Note for macOS users:** Since the app is currently unsigned, you will need to **Right-Click > Open** the first time you launch it to bypass the security verification.
>
> If you see a message saying **"GitCanopy is damaged and can't be opened"**:
> 1. Open your Terminal.
> 2. Run the following command:
    ```bash
    sudo xattr -cr /Applications/GitCanopy.app
    ```

### 🛠️ Development Setup
For developers looking to build from source or contribute, please refer to the [Setup Guide](setup.md).

**Verification commands:**

```bash
bun install
bun run type-check   # TypeScript across main, preload, renderer
bun test             # Unit tests (no Electron runtime required)
bun run lint:js      # ESLint
bun run build        # Renderer + preload + main builds
```

The Bun test suite covers settings validation, model selection, AI request/retry/cancellation behaviour, MCP tool registry collisions/timeouts/schema cleaning, the bounded agent loop, command whitelisting, commit/branch classification, and chat-history persistence.

---

## 🏗️ System Architecture

GitCanopy leverages a modern, type-safe stack designed for security, performance, and AI-enhanced productivity.

```mermaid
graph TD
    subgraph "Electron Application"
        Renderer["🖼️ React Renderer<br/>(UI Layer)"]
        Main["⚙️ Main Process<br/>(Node.js Environment)"]
        Preload["🌉 Preload Script<br/>(Secure IPC Bridge)"]
        
        Renderer <--> Preload <--> Main
    end

    subgraph "Core Services (Main)"
        GitService["📂 Git Service"]
        AiService["🧠 AI Service"]
        Mycelia["🍄 Mycelia Agent"]
        McpService["🧩 MCP Service"]
        
        Main --> GitService
        Main --> AiService
        Main --> Mycelia
        Mycelia --> McpService
    end

    subgraph "External Integrations"
        GitCLI["Build-in Git Binary"]
        GeminiAPI["✨ Google Gemini API"]
        OpenAI_API["OpenAI API"]
        Claude_API["Anthropic Claude API"]
        GitHubAPI["GitHub API"]
        GitLabAPI["GitLab API (via MCP)"]
        McpServers["🔌 External MCP Servers"]
        
        GitService <--> GitCLI
        AiService <--> GeminiAPI
        AiService <--> OpenAI_API
        AiService <--> Claude_API
        Main <--> GitHubAPI
        McpService <--> GitLabAPI
        McpService <--> McpServers
    end

    style Renderer fill:#0891b2,stroke:#06b6d4,stroke-width:2px,color:#fff
    style Main fill:#1f2937,stroke:#3b82f6,stroke-width:2px,color:#fff
    style AiService fill:#7c3aed,stroke:#a78bfa,stroke-width:2px,color:#fff
    style Mycelia fill:#10b981,stroke:#059669,stroke-width:2px,color:#fff
    style McpService fill:#f59e0b,stroke:#d97706,stroke-width:2px,color:#fff
```

### 🍄 Mycelia & MCP (Model Context Protocol)

GitCanopy v1.3.0 introduced **Mycelia**, an agentic core built on the [Model Context Protocol](https://modelcontextprotocol.io). v1.4.0 hardened the agent loop and state layer; v1.4.1 made one-shot AI features surface real provider errors and handle multi-part Gemini responses; v1.4.2 updates the default Gemini model, migrates retired saved models, and replays Gemini 3 thought signatures in multi-step tool calls.

- **Native GitLab Integration:** Link your GitLab account to manage issues, merge requests, and pipelines directly from the Mycelia agent pane.
- **Bounded Multi-Step Reasoning:** For natural-language requests, Mycelia runs a bounded tool loop (up to **5 tool steps per turn**). Each tool result is fed back to the model so it can decide the next step, and the run ends with a final answer that cannot call further tools. Works with Gemini, OpenAI, and Claude.
- **Visible Step Trace:** Every tool call appears as a step (`@tool`, arguments, status, duration, error) in the Mycelia pane — both live while running and attached to the finished message.
- **Resilient Tooling:** MCP tool calls time out after 45s (override with `GITCANOPY_MCP_TIMEOUT_MS`), AI requests time out after 120s with retries/backoff on `429`/`503`, tool errors are fed back to the model for recovery, and a **Stop** control cancels an in-flight turn.
- **Persistent Memory:** Chat history (including step traces) is persisted per repository in `chat-history.json` and restored across restarts. `@clear` clears the current repository's history.
- **MCP-Based Architecture:** Mycelia talks to external tools over the Model Context Protocol (stdio transport). GitLab is built in; the MCP service layer is designed so additional stdio servers can be added (only GitLab is configurable from the UI today).

### 🧠 AI Integration Flow

1.  **Renderer** sends a request (e.g., "Generate Commit Message" or an Agent prompt) via IPC.
2.  **Main Process** captures the current context (staged diffs, repository state, MCP tool definitions).
3.  **AI Service** constructs a prompt and selects the provider (Gemini, OpenAI, or Claude).
4.  **Mycelia Agent** (if invoked) reasons about which MCP tools to call, executes them in a bounded loop (max 5 steps), and records a per-step trace.
5.  **External API** processes the request and returns semantic text or tool results; tool results are fed back to the model for the next step.
6.  **Response** is summarized by the AI, persisted with the chat history, and flows back to the UI for user review.

---

## 🗺️ Roadmap

- [ ] **Visual Interactive Rebase:** Drag-and-drop history management and rewriting.
- [x] **Conflict Resolution UI:** Advanced tools for solving complex merges.
- [ ] **Ecosystem Integration:** First-class support for GitHub, GitLab, and Bitbucket. (GitHub Actions and GitLab MCP integrations exist today; Bitbucket is not supported yet.)
- [ ] **Extensibility:** Custom themes and commit classification plugin system.

---

## 🤝 Contributing

Everyone is welcome for contributions from the community! Whether it's bug reports, feature requests, or code contributions, every bit helps make GitCanopy better. Refer to our [Development Guide](setup.md) to get started.

---

## 💖 Support the Project

GitCanopy is a solo developer project built with passion. If you find it useful, please consider supporting its growth:

- ⭐ **Star this repository** to help others discover the project.
- 🚀 **Share GitCanopy** with your team or on social media.
- 🤝 **[Sponsor the Developer](https://github.com/sponsors/TainYanTun)** on GitHub.

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.

```
MIT License - feel free to use GitCanopy in your projects,
modify it, and distribute it as you see fit.
```

---

<div align="center">

{ [Report Bug](https://github.com/TainYanTun/GitCanopy/issues/new?template=bug_report.md) • [Request Feature](https://github.com/TainYanTun/GitCanopy/issues/new?template=feature_request.md) • [Documentation](documentation.md) }

</div>