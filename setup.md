# GitCanopy Setup Guide

## 🚀 Quick Setup

### Option 1: Using Bun (Recommended - Fastest)

1. **Install Bun** (if not already installed):
   ```bash
   curl -fsSL https://bun.sh/install | bash
   # or
   npm install -g bun
   ```

2. **Install dependencies**:
   ```bash
   cd gitcanopy
   bun install
   ```

3. **Start development**:
   ```bash
   bun run dev
   ```

### Option 2: Using npm

1. **Install dependencies**:
   ```bash
   cd gitcanopy
   npm install --timeout=60000
   ```

2. **Start development**:
   ```bash
   npm run dev
   ```

### Option 3: Using yarn

1. **Install dependencies**:
   ```bash
   cd gitcanopy
   yarn install
   ```

2. **Start development**:
   ```bash
   yarn dev
   ```

## 🏗️ Project Status

### ✅ Completed Structure
- [x] **Complete folder structure** with proper separation of concerns
- [x] **TypeScript configuration** for all processes (main, preload, renderer)
- [x] **Electron main process** with proper security and IPC setup
- [x] **React renderer** with modern hooks and TypeScript
- [x] **Preload scripts** for secure IPC communication
- [x] **Tailwind CSS** with custom Git-themed color palette
- [x] **Vite** for fast development and building
- [x] **ESLint** and TypeScript for code quality
- [x] **Electron Builder** for cross-platform packaging
### 🚧 Core Services (Advanced Implementation)
- [x] **GitService** - Executes git commands and parses output
- [x] **RepositoryWatcher** - Monitors git repository changes  
- [x] **Mycelia Agent** - LLM-powered agentic core with MCP support
- [x] **MCP Service** - Handshakes and executes tools from external servers
- [x] **SettingsService** - Manages app configuration and API keys

### 🎯 Roadmap / Known Gaps

- **Visual Interactive Rebase:** planned, not yet shipped (only rebase-in-progress detection/status exists).
- **Additional MCP servers:** the MCP service layer supports stdio servers, but only the built-in GitLab server is configurable from the UI.
- **Bitbucket integration:** not supported.
- **Multi-agent orchestration:** Mycelia is a single agent with a bounded multi-step tool loop, not a multi-agent system.

## 🤖 Agent & MCP Setup

To enable the **Mycelia Agent**, you need to configure at least one AI provider and optionally an MCP server.

### 1. AI Provider
1. Obtain an API Key from [Google AI Studio](https://aistudio.google.com/) (Gemini), OpenAI, or Anthropic.
2. Open GitCanopy **Settings (⌘,)** -> **AI Assistant**.
3. Select your provider and enter the API Key.

### 2. GitLab MCP Server
GitCanopy launches the GitLab MCP server (`npx -y @zereight/mcp-gitlab`) automatically using the Model Context Protocol over stdio.
1. Open GitCanopy **Settings (⌘,)** -> **GitLab**.
2. Enter your GitLab Personal Access Token, optional API URL (for self-hosted GitLab), and Project ID/Path.
3. Saving settings reconnects the MCP server and discovers its tools; clearing the token disconnects it.

The MCP service layer supports additional stdio servers, but they are not yet configurable from the UI.

## 🛠️ Development Commands

```bash
# Development (hot reload)
bun run dev          # Start both main and renderer in dev mode
bun run dev:renderer # Start only React dev server
bun run dev:main     # Start only Electron main process

# Building
bun run build        # Build both main and renderer for production
bun run build:main   # Build only main process
bun run build:renderer # Build only renderer

# Quality Assurance  
bun run lint         # Run ESLint
bun run lint:fix     # Fix ESLint issues automatically
bun run type-check   # Run TypeScript compiler checks
bun test             # Run unit tests (Bun, no Electron runtime required)

# Packaging
bun run pack         # Create platform-specific package (no installer)
bun run dist         # Create distributable installers
```

## 🔍 Architecture Overview

```
┌─────────────────────────────────────────┐
│                 Electron                │
├─────────────────────────────────────────┤
│           Main Process                  │
│  ┌─────────────┬─────────────────────┐  │
│  │ Git Service │ Repository Watcher  │  │
│  │             │                     │  │
│  │ • Commands  │ • File System      │  │
│  │ • Parsing   │ • Change Events    │  │
│  └─────────────┴─────────────────────┘  │
│                  │                      │
│                  │ IPC                  │
│            ┌─────▼─────┐                │
│            │  Preload  │                │
│            │  Script   │                │
│            └─────┬─────┘                │
├──────────────────┼──────────────────────┤
│                  │                      │
│            Renderer Process             │
│  ┌───────────────▼───────────────┐      │
│  │         React App             │      │
│  │  ┌─────────────────────────┐  │      │
│  │  │    D3.js Visualization  │  │      │
│  │  │                         │  │      │
│  │  │  • Interactive Graph   │  │      │
│  │  │  • Semantic Colors     │  │      │
│  │  │  • Railway-style Lanes │  │      │
│  │  └─────────────────────────┘  │      │
│  └───────────────────────────────┘      │
└─────────────────────────────────────────┘
```

## 📁 Key Files

### Main Process
- `src/main/main.ts` - Electron main entry point
- `src/main/services/git-service.ts` - Git CLI integration
- `src/main/services/repository-watcher.ts` - File system monitoring

### Preload
- `src/preload/preload.ts` - Secure IPC bridge

### Renderer  
- `src/renderer/src/App.tsx` - Main React application
- `src/renderer/src/components/` - UI components
- `src/renderer/index.html` - HTML template

### Shared
- `src/shared/types.ts` - TypeScript interfaces shared across processes

### Configuration
- `package.json` - Dependencies and scripts
- `vite.config.ts` - Vite bundler configuration
- `tailwind.config.js` - CSS framework setup
- `tsconfig.json` - TypeScript configuration

## 🚨 Troubleshooting

### Installation Issues

**Node.js/npm timeout**:
```bash
npm install --timeout=300000 --registry https://registry.npmjs.org/
```

**Electron rebuild issues**:
```bash
npm run postinstall
# or
electron-builder install-app-deps
```

### Development Issues

**Port already in use**:
- Vite dev server uses port 3000
- Change in `vite.config.ts` if needed

**TypeScript errors**:
```bash
bun run type-check
```

**Missing dependencies**:
```bash
rm -rf node_modules bun.lockb package-lock.json
bun install
```

## 🎯 Current State Summary

GitCanopy v1.5.0 is a complete, packaged Electron application featuring:

✅ **Railway commit graph** with lane-persistent layout and virtualized rendering
✅ **Full Git workflow:** staging, commits, branches, stashes, conflict resolution, push/pull, reflog
✅ **AI integration** (Gemini, OpenAI, Claude): commit messages, code review, security audit, conflict resolution, natural-language Git commands
✅ **Mycelia agent:** bounded multi-step MCP tool loop (max 5 steps), visible per-step trace, cancellation and timeouts, persisted per-repository chat history
✅ **GitLab integration:** issues, merge requests, pipelines via the GitLab MCP server, plus self-hosted GitLab support
✅ **GitHub Actions:** inline job logs and step details, plus Mycelia CI failure triage on failed runs
✅ **Security:** encrypted token storage (`safeStorage`), validated repository/clone path handling with symlink containment, hardened raw-command/ref guards, strict CSP and URL checks, sensitive-file staging guard

See [README.md](README.md), [documentation.md](documentation.md), and [CHANGE_LOG.md](CHANGE_LOG.md) for details.
