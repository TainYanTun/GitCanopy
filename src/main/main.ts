import {
  app,
  BrowserWindow,
  Menu,
  shell,
  ipcMain,
  dialog,
  clipboard,
} from "electron";
import * as path from "path";
import * as fs from "fs";
import { isDev, checkGitInstallation, getAppDataPath } from "./utils";
import { GitService } from "./services/git-service";
import { RepositoryWatcher } from "./services/repository-watcher";
import { SettingsService } from "./services/settings-service";
import { AuthService } from "./services/auth-service";
import { UpdateService } from "./services/update-service";
import { GitHubService } from "./services/github-service";
import { CiTriageService } from "./services/ci-triage-service";
import { AiService } from "./services/ai-service";
import { GitLabAgentService } from "./services/gitlab-duo-service";
import { McpService } from "./services/mcp-service";
import { ChatHistoryService } from "./services/chat-history-service";
import { logInfo, logError, logWarn } from "./services/logger-service";
import {
  isAppNavigationAllowed,
  isSafeExternalUrl,
  resolveContainedPath,
} from "./services/security-guards";
import { AppSettings, CommitFilterOptions } from "../shared/types";

class GitCanopyApp {
  private mainWindow: BrowserWindow | null = null;
  private gitService: GitService;
  private repositoryWatcher: RepositoryWatcher;
  private settingsService: SettingsService;
  private authService: AuthService;
  private updateService: UpdateService;
  private githubService: GitHubService;
  private ciTriageService: CiTriageService;
  private aiService: AiService;
  private gitLabAgentService: GitLabAgentService;
  private mcpService: McpService;
  private chatHistoryService: ChatHistoryService;
  private activeAgentAbort: AbortController | null = null;

  constructor() {
    this.authService = new AuthService();
    this.gitService = new GitService(this.authService);
    this.repositoryWatcher = new RepositoryWatcher();
    this.settingsService = new SettingsService();
    this.updateService = new UpdateService();
    this.githubService = new GitHubService(this.gitService, this.settingsService);
    this.aiService = new AiService();
    this.ciTriageService = new CiTriageService(this.githubService, this.aiService);
    this.gitLabAgentService = new GitLabAgentService();
    this.mcpService = new McpService();
    this.chatHistoryService = new ChatHistoryService(path.join(getAppDataPath(), "chat-history.json"));
    this.gitLabAgentService.setMcpService(this.mcpService);
    
    // Listen for MCP tools updates and forward to renderer
    this.mcpService.on('tools-updated', (tools) => {
      this.mainWindow?.webContents.send('mcp:tools-updated', tools);
    });

    this.initializeApp();
  }

  private initializeApp(): void {
    // Handle app ready
    app.whenReady().then(async () => {
      logInfo("App", "Application starting...");
      try {
        const isGitInstalled = await checkGitInstallation();
        if (!isGitInstalled) {
          logError("App", "Git not found");
          dialog.showErrorBox(
            "Git Not Found",
            "Git is required to run GitCanopy. Please install Git and add it to your PATH, then restart the application.",
          );
          app.quit();
          return;
        }

        const settings = await this.settingsService.getSettings();
        // Recent repositories are only re-authorized by openRepository() after
        // the renderer explicitly opens them and the path validates as a repo.

        if (settings.gitlabToken) {
          logInfo("App", "Connecting to GitLab MCP server...");
          this.mcpService.connectGitLab(settings.gitlabToken, settings.gitlabApiUrl).catch(err => {
            logError("App", `Auto-connect GitLab MCP failed: ${err}`);
          });
        }

        await this.createWindow();
        this.setupIpcHandlers();
        this.setupMenu();

        // Check for updates after window is ready
        setTimeout(() => {
          this.updateService.checkForUpdates();
        }, 3000);
      } catch (error) {
        logError("App", error);
        console.error("Failed to initialize application:", error);
        dialog.showErrorBox(
          "Initialization Error",
          `Failed to start the application: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
      }
    });

    // Quit when all windows are closed (except on macOS)
    app.on("window-all-closed", () => {
      this.mcpService.shutdown();
      if (process.platform !== "darwin") {
        app.quit();
      }
    });

    // On macOS, re-create window when dock icon is clicked
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        this.createWindow();
      }
    });

    app.on("will-quit", () => {
      this.mcpService.shutdown();
      this.authService.stop();
    });

    // Security: Prevent new window creation
    app.on("web-contents-created", (_, contents) => {
      // Disable Node.js integration in every webview
      contents.on("will-attach-webview", (event, webPreferences) => {
        // Strip away preload scripts if unused or verify their location is legitimate
        delete webPreferences.preload;

        // Disable Node.js integration
        webPreferences.nodeIntegration = false;
        webPreferences.contextIsolation = true;
        event.preventDefault();
      });

      // 1. Block navigation away from the app's own renderer document
      contents.on("will-navigate", (event, navigationUrl) => {
        const rendererIndexPath = path.join(__dirname, "../../renderer/index.html");
        if (!isAppNavigationAllowed(navigationUrl, rendererIndexPath, isDev)) {
          event.preventDefault();
        }
      });

      // 2. Prevent the app from opening new windows; only web links open externally
      contents.setWindowOpenHandler(({ url }) => {
        if (isSafeExternalUrl(url)) {
          shell.openExternal(url);
        } else {
          logWarn("Security", `Blocked window open for URL: ${url}`);
        }
        return { action: "deny" };
      });

      // 3. Disable webview tags
      contents.on("will-attach-webview", (event) => {
        event.preventDefault();
      });

      // 4. Deny all permission requests (camera, mic, notifications, etc.)
      contents.session.setPermissionRequestHandler(
        (_webContents, _permission, callback) => {
          callback(false);
        },
      );

      // 5. Set strict CSP
      contents.session.webRequest.onHeadersReceived((details, callback) => {
        const csp = isDev
          ? "default-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:3000 ws://localhost:3000; img-src 'self' data:; connect-src 'self' http://localhost:3000 ws://localhost:3000;"
          : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';";
        
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            'Content-Security-Policy': [csp]
          }
        });
      });
    });
  }

  private async createWindow(): Promise<void> {
    const settings = await this.settingsService.getSettings();
    const windowState = settings.windowState || {
      width: 1400,
      height: 900,
      x: undefined,
      y: undefined,
    };

    const preloadPath = app.isPackaged
      ? path.join(app.getAppPath(), "dist/preload/preload/preload.js")
      : path.join(__dirname, "../../preload/preload/preload.js");
    
    logInfo("App", `Preload path: ${preloadPath}`);
    if (!fs.existsSync(preloadPath)) {
      logError("App", `Preload script not found at: ${preloadPath}`);
    }

    // Create the browser window
    this.mainWindow = new BrowserWindow({
      width: windowState.width,
      height: windowState.height,
      x: windowState.x,
      y: windowState.y,
      minWidth: 800,
      minHeight: 600,
      show: false,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        preload: preloadPath,
        webSecurity: true,
        allowRunningInsecureContent: false,
        // Prevent Chromium from throttling JS timers (including watcher debounce)
        // when the window is moved to the background, but only in Dev.
        backgroundThrottling: !isDev,
      },
    });
    // Load the renderer

    if (isDev) {
      this.mainWindow.loadURL("http://localhost:3000");
      this.mainWindow.webContents.openDevTools();
    } else {
      this.mainWindow.loadFile(
        path.join(__dirname, "../../renderer/index.html"),
      );
    }

    // Show window when ready to prevent visual flash
    this.mainWindow.once("ready-to-show", () => {
      this.mainWindow?.show();
      if (this.mainWindow) {
        this.authService.setMainWindow(this.mainWindow);
        this.updateService.setMainWindow(this.mainWindow);
      }

      if (isDev) {
        this.mainWindow?.webContents.openDevTools();
      }
    });

    // Handle window closed
    this.mainWindow.on("close", async () => {
      if (this.mainWindow) {
        const bounds = this.mainWindow.getBounds();
        const currentSettings = await this.settingsService.getSettings();
        await this.settingsService.saveSettings({
          ...currentSettings,
          windowState: bounds,
        });
      }
    });

    this.mainWindow.on("closed", () => {
      this.mainWindow = null;
    });
  }

  private setupMenu(): void {
    if (process.platform === "darwin") {
      const template: Electron.MenuItemConstructorOptions[] = [
        {
          label: app.getName(),
          submenu: [
            { role: "about" },
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        {
          label: "File",
          submenu: [
            {
              label: "Open Repository...",
              accelerator: "CmdOrCtrl+O",
              click: () => {
                this.mainWindow?.webContents.send("menu:open-repository");
              },
            },
            {
              label: "Branch Switcher...",
              accelerator: "CmdOrCtrl+B",
              click: () => {
                this.mainWindow?.webContents.send("menu:open-branch-switcher");
              },
            },
            {
              label: "Sync Repository",
              accelerator: "CmdOrCtrl+R",
              click: () => {
                this.mainWindow?.webContents.send("menu:sync-repository");
              },
            },
            { type: "separator" },
            { role: "close" },
          ],
        },
        {
          label: "Edit",
          submenu: [
            { role: "undo" },
            { role: "redo" },
            { type: "separator" },
            { role: "cut" },
            { role: "copy" },
            { role: "paste" },
            { role: "selectAll" },
          ],
        },
        {
          label: "View",
          submenu: [
            { role: "reload" },
            { role: "forceReload" },
            { role: "toggleDevTools" },
            { type: "separator" },
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { type: "separator" },
            { role: "togglefullscreen" },
          ],
        },
        {
          label: "Window",
          submenu: [
            { role: "minimize" },
            { role: "zoom" },
            { type: "separator" },
            { role: "front" },
          ],
        },
      ];

      Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    } else {
      // Windows and Linux menu
      const template: Electron.MenuItemConstructorOptions[] = [
        {
          label: "File",
          submenu: [
            {
              label: "Open Repository...",
              accelerator: "CmdOrCtrl+O",
              click: () => {
                this.mainWindow?.webContents.send("menu:open-repository");
              },
            },
            {
              label: "Branch Switcher...",
              accelerator: "CmdOrCtrl+B",
              click: () => {
                this.mainWindow?.webContents.send("menu:open-branch-switcher");
              },
            },
            {
              label: "Sync Repository",
              accelerator: "CmdOrCtrl+R",
              click: () => {
                this.mainWindow?.webContents.send("menu:sync-repository");
              },
            },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        {
          label: "Edit",
          submenu: [
            { role: "undo" },
            { role: "redo" },
            { type: "separator" },
            { role: "cut" },
            { role: "copy" },
            { role: "paste" },
            { role: "selectAll" },
          ],
        },
        {
          label: "View",
          submenu: [
            { role: "reload" },
            { role: "forceReload" },
            { role: "toggleDevTools" },
            { type: "separator" },
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { type: "separator" },
            { role: "togglefullscreen" },
          ],
        },
      ];

      Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    }
  }

  private setupIpcHandlers(): void {
    // Repository operations
    ipcMain.handle("select-repository", () => this.handleSelectRepository());
    ipcMain.handle("select-directory", () => this.handleSelectDirectory());
    ipcMain.handle("get-repository", async (_, path: string) => {
      const repository = await this.gitService.openRepository(path);
      await this.settingsService.addRecentRepository(path);
      return repository;
    });
    ipcMain.handle("get-status", (_, repoPath: string) =>
      this.gitService.getStatus(repoPath),
    );
    ipcMain.handle("clone-to-parent", async (event, url: string, parentPath: string) =>
      this.gitService.cloneToParent(url, parentPath, (progress) => {
        event.sender.send("clone-progress", progress);
      }),
    );
    ipcMain.handle("stage-file", (_, repoPath: string, filePath: string) =>
      this.gitService.stageFile(repoPath, filePath),
    );
    ipcMain.handle("stage-all", (_, repoPath: string) =>
      this.gitService.stageAll(repoPath),
    );
    ipcMain.handle("unstage-file", (_, repoPath: string, filePath: string) =>
      this.gitService.unstageFile(repoPath, filePath),
    );
    ipcMain.handle("unstage-all", (_, repoPath: string) =>
      this.gitService.unstageAll(repoPath),
    );
    ipcMain.handle("discard-changes", (_, repoPath: string, filePath: string) =>
      this.gitService.discardChanges(repoPath, filePath),
    );
    ipcMain.handle("commit", async (_, repoPath: string, message: string) => {
      this.repositoryWatcher.pause();
      try {
        await this.gitService.commit(repoPath, message);
      } finally {
        this.repositoryWatcher.resume();
      }
    });
    ipcMain.handle("push", async (_, repoPath: string) => {
      await this.gitService.push(repoPath);
      this.mainWindow?.webContents.send("push-completed");
    });
    ipcMain.handle("force-push", async (_, repoPath: string) => {
      await this.gitService.forcePush(repoPath);
      this.mainWindow?.webContents.send("push-completed");
    });
    ipcMain.handle("reset-hard", (_, repoPath: string, target: string) =>
      this.gitService.resetHard(repoPath, target),
    );

    // Git data operations
    ipcMain.handle(
      "get-commits",
      (
        _,
        repoPath: string,
        limit?: number,
        offset?: number,
        options?: CommitFilterOptions,
      ) => this.gitService.getCommits(repoPath, limit, offset, options),
    );
    ipcMain.handle("get-recent-commits", async (_, repoPath: string) => {
      const LIMIT = 5; // Display the last 5 commits
      return this.gitService.getCommits(repoPath, LIMIT, 0);
    });
    ipcMain.handle("get-branches", (_, repoPath: string) =>
      this.gitService.getBranches(repoPath),
    );
    ipcMain.handle(
      "checkout-branch",
      async (_, repoPath: string, branchName: string) => {
        this.repositoryWatcher.pause();
        try {
          await this.gitService.checkoutBranch(repoPath, branchName);
        } finally {
          this.repositoryWatcher.resume();
        }
      }
    );
    ipcMain.handle(
      "git:merge-branch",
      async (_, repoPath: string, branchName: string) => {
        this.repositoryWatcher.pause();
        try {
          await this.gitService.mergeBranch(repoPath, branchName);
        } finally {
          this.repositoryWatcher.resume();
        }
      }
    );
    ipcMain.handle("get-stash-list", (_, repoPath: string) =>
      this.gitService.getStashList(repoPath),
    );
    ipcMain.handle("git:get-stash-files", (_, repoPath, index: string) =>
      this.gitService.getStashFiles(repoPath, index),
    );
    ipcMain.handle("git:get-stash-file-diff", (_, repoPath, index: string, filePath: string) =>
      this.gitService.getStashFileDiff(repoPath, index, filePath),
    );
    ipcMain.handle("git:stash", async (_, repoPath: string) => {
      this.repositoryWatcher.pause();
      try {
        await this.gitService.stash(repoPath);
      } finally {
        this.repositoryWatcher.resume();
      }
    });
    ipcMain.handle("git:apply-stash", async (_, repoPath: string, index: string) => {
      this.repositoryWatcher.pause();
      try {
        await this.gitService.applyStash(repoPath, index);
      } finally {
        this.repositoryWatcher.resume();
      }
    });
    ipcMain.handle("git:drop-stash", (_, repoPath: string, index: string) =>
      this.gitService.dropStash(repoPath, index),
    );

    // Tag operations
    ipcMain.handle("git:create-tag", (_, repoPath: string, tagName: string, commitHash?: string, message?: string) =>
      this.gitService.createTag(repoPath, tagName, commitHash, message),
    );
    ipcMain.handle("git:delete-tag", (_, repoPath: string, tagName: string) =>
      this.gitService.deleteTag(repoPath, tagName),
    );
    ipcMain.handle("git:push-tag", (_, repoPath: string, tagName: string) =>
      this.gitService.pushTag(repoPath, tagName),
    );
    ipcMain.handle("git:get-tags", (_, repoPath: string) =>
      this.gitService.getTagsList(repoPath),
    );
    ipcMain.handle("get-reflog", (_, repoPath: string, limit?: number) =>
      this.gitService.getReflog(repoPath, limit),
    );

    // Initial Path Handling
    ipcMain.handle("get-initial-repo", () => {
      const args = isDev ? process.argv.slice(2) : process.argv.slice(1);
      const lastArg = args[args.length - 1];

      if (lastArg && !lastArg.startsWith("-")) {
        const absolutePath = path.resolve(lastArg);

        if (
          fs.existsSync(absolutePath) &&
          fs.statSync(absolutePath).isDirectory()
        ) {
          this.gitService.addAllowedRepository(absolutePath);
          return absolutePath;
        }
      }
      return null;
    });
    ipcMain.handle("get-app-version", () => {
      let version = app.getVersion();
      // If we're in dev mode, sometimes app.getVersion() returns Electron version
      if (isDev) {
        try {
          const pkgPath = path.join(__dirname, "../../../package.json");
          if (fs.existsSync(pkgPath)) {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
            version = pkg.version;
          }
        } catch (e) {
          logError("App", `Failed to read package.json version: ${e}`);
        }
      }
      return version;
    });
    ipcMain.handle(
      "get-commit-details",
      (_, repoPath: string, commitHash: string) =>
        this.gitService.getCommitDetails(repoPath, commitHash),
    );
    ipcMain.handle("git:get-diff", (_, repoPath, commitHash, filePath) =>
      this.gitService.getDiff(repoPath, commitHash, filePath),
    );
    ipcMain.handle("git:get-file-content", (_, repoPath, filePath) =>
      this.gitService.getFileContent(repoPath, filePath),
    );
    ipcMain.handle("git:resolve-conflict", (_, repoPath, filePath, content) =>
      this.gitService.resolveConflict(repoPath, filePath, content),
    );
    ipcMain.handle("squash", (_, repoPath: string, commitHashes: string[]) =>
      this.gitService.squash(repoPath, commitHashes),
    );

    // AI Operations
    ipcMain.handle("generate-commit-message", async (_, repoPath: string) => {
      const diff = await this.gitService.getStagedDiff(repoPath);
      if (!diff || !diff.trim()) {
        throw new Error("No staged changes found. Please stage your changes first.");
      }

      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }

      return this.aiService.generateCommitMessage(diff, apiKey, provider, model);
    });

    ipcMain.handle("resolve-conflict-with-ai", async (_, current: string, incoming: string, instruction?: string) => {
      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.resolveConflictWithAi(current, incoming, apiKey, provider, instruction, model);
    });

    ipcMain.handle("git:explain-diff", async (_, diff: string) => {
      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.explainDiff(diff, apiKey, provider, model);
    });

    ipcMain.handle("git:review-code", async (_, repoPath: string) => {
      const diff = await this.gitService.getStagedDiff(repoPath);
      if (!diff || !diff.trim()) {
        throw new Error("No staged changes found to review.");
      }

      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.reviewCode(diff, apiKey, provider, model);
    });

    ipcMain.handle("git:audit-security", async (_, repoPath: string) => {
      const diff = await this.gitService.getStagedDiff(repoPath);
      if (!diff || !diff.trim()) {
        throw new Error("No staged changes found to audit.");
      }

      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.auditSecurity(diff, apiKey, provider, model);
    });

    ipcMain.handle("git:trigger-duo-agent", async (event, prompt: string, context: string, history?: any[]) => {
      const { settings, provider, apiKey, model } = await this.resolveAiConfig();
      if (!settings.gitlabToken) throw new Error("GitLab Personal Access Token not configured.");

      // Cancel any previous in-flight agent turn and start a fresh cancellation scope
      if (this.activeAgentAbort) {
        this.activeAgentAbort.abort();
      }
      const controller = new AbortController();
      this.activeAgentAbort = controller;

      try {
        return await this.gitLabAgentService.chat(
          prompt,
          context,
          {
            gitlabToken: settings.gitlabToken,
            aiProvider: provider,
            aiApiKey: apiKey,
            aiModel: model,
            gitlabProjectId: settings.gitlabProjectId,
            gitlabProjectPath: settings.gitlabProjectPath,
          },
          this.aiService,
          {
            history,
            signal: controller.signal,
            onStep: (step) => {
              if (!event.sender.isDestroyed()) {
                event.sender.send("agent:step", step);
              }
            },
          },
        );
      } finally {
        if (this.activeAgentAbort === controller) {
          this.activeAgentAbort = null;
        }
      }
    });

    ipcMain.handle("git:cancel-agent", () => {
      if (this.activeAgentAbort) {
        this.activeAgentAbort.abort();
        this.activeAgentAbort = null;
      }
    });

    // Mycelia persisted per-repository chat history
    ipcMain.handle("agent:get-chat-history", (_, repoPath: string) => {
      this.gitService.validateRepoPath(repoPath);
      return this.chatHistoryService.getHistory(repoPath);
    });
    ipcMain.handle("agent:save-chat-history", (_, repoPath: string, messages: any[]) => {
      this.gitService.validateRepoPath(repoPath);
      return this.chatHistoryService.saveHistory(repoPath, messages);
    });
    ipcMain.handle("agent:clear-chat-history", (_, repoPath: string) => {
      this.gitService.validateRepoPath(repoPath);
      return this.chatHistoryService.clearHistory(repoPath);
    });

    ipcMain.handle("git:create-gitlab-issue", async (_, title: string, description: string) => {
      const settings = await this.settingsService.getSettings();
      if (!settings.gitlabToken) throw new Error("GitLab Token not configured.");
      if (!settings.gitlabProjectId) throw new Error("GitLab Project ID not configured.");

      return this.gitLabAgentService.createIssue(
        title,
        description,
        settings.gitlabToken,
        settings.gitlabProjectId,
        settings.gitlabApiUrl
      );
    });

    ipcMain.handle("git:get-team-pulse", async (_, stats: any[]) => {
      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.getTeamPulse(stats, apiKey, provider, model);
    });

    ipcMain.handle("translate-natural-language-to-git", async (_, query: string, context: string) => {
      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.translateNaturalLanguageToGit(query, context, apiKey, provider, model);
    });

    ipcMain.handle("git:analyze-error", async (_, error: string, context: string) => {
      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.aiService.analyzeGitError(error, context, apiKey, provider, model);
    });

    ipcMain.handle("git:get-hot-files", (_, repoPath, limit, options?: CommitFilterOptions) =>
      this.gitService.getHotFiles(repoPath, limit, options),
    );
    ipcMain.handle("git:get-work-rhythm", (_, repoPath: string) =>
      this.gitService.getWorkRhythm(repoPath),
    );
    ipcMain.handle("git:get-contributors", (_, repoPath) =>
      this.gitService.getContributors(repoPath),
    );
    ipcMain.handle(
      "get-git-command-history",
      (_, limit?: number, offset?: number) =>
        this.gitService.getCommandHistory(limit, offset),
    );
    ipcMain.handle("clear-git-command-history", () =>
      this.gitService.clearCommandHistory(),
    );
    ipcMain.handle("get-file-data-url",
      async (_, repoPath: string, filePath: string) => {
        try {
          // Security: Validate authorized repo and prevent path traversal / symlink escape
          this.gitService.validateRepoPath(repoPath);
          const safePath = resolveContainedPath(repoPath, filePath);

          if (!safePath) {
            logWarn("Security", `Blocked path traversal or symlink escape attempt: ${filePath} in ${repoPath}`);
            return null;
          }

          if (!fs.existsSync(safePath)) return null;

          const buffer = await fs.promises.readFile(safePath);
          const ext = path.extname(filePath).toLowerCase();
          let mimeType = "application/octet-stream";

          if (ext === ".png") mimeType = "image/png";
          else if (ext === ".jpg" || ext === ".jpeg") mimeType = "image/jpeg";
          else if (ext === ".gif") mimeType = "image/gif";
          else if (ext === ".svg") mimeType = "image/svg+xml";
          else if (ext === ".ico") mimeType = "image/x-icon";

          return `data:${mimeType};base64,${buffer.toString("base64")}`;
        } catch (error) {
          logError("App", `Failed to get file data URL: ${error}`);
          return null;
        }
      },
    );
    
    // GitHub Integration
    ipcMain.handle("get-workflow-runs", async (_, repoPath: string, branchName?: string) => {
      try {
        return await this.githubService.getWorkflowRuns(repoPath, branchName);
      } catch (err: any) {
        console.error("[get-workflow-runs] IPC error:", err?.message ?? err);
        return [];
      }
    });
    ipcMain.handle("get-workflow-run-jobs", async (_, repoPath: string, runId: number) => {
      this.gitService.validateRepoPath(repoPath);
      return this.githubService.getWorkflowRunJobs(repoPath, runId);
    });
    ipcMain.handle("get-workflow-job-logs", async (_, repoPath: string, jobId: number) => {
      this.gitService.validateRepoPath(repoPath);
      return this.githubService.getWorkflowJobLogs(repoPath, jobId);
    });
    ipcMain.handle("analyze-workflow-failure", async (_, repoPath: string, run: any) => {
      this.gitService.validateRepoPath(repoPath);
      const { provider, apiKey, model } = await this.resolveAiConfig();
      if (!apiKey) {
        throw new Error(`AI API Key for ${provider} not found. Please configure it in Settings.`);
      }
      return this.ciTriageService.analyzeFailure(repoPath, run, apiKey, provider, model);
    });
    ipcMain.handle("validate-github-token", (_, token: string) => 
      this.githubService.validateGitHubToken(token)
    );

    // File system operations
    ipcMain.handle("watch-repository", (_, repoPath: string) => {
      this.gitService.validateRepoPath(repoPath);
      this.repositoryWatcher.watchRepository(repoPath, (event) => {
        // Clear GitService cache for this repository on any change
        this.gitService.clearCache(repoPath);
        
        // Send specific event type to renderer
        this.mainWindow?.webContents.send(event.type, event);
      });
    });
    ipcMain.handle("unwatch-repository", (_, repoPath: string) =>
      this.repositoryWatcher.unwatchRepository(repoPath),
    );

    // Settings
    ipcMain.handle("get-settings", async (_, repoPath?: string) => {
      const settings = await this.settingsService.getSettings();

      if (repoPath) {
        try {
          const [localProjectId, localProjectPath, inferredPath] = await Promise.all([
            this.gitService.getLocalConfig(repoPath, "gitcanopy.gitlabProjectId"),
            this.gitService.getLocalConfig(repoPath, "gitcanopy.gitlabProjectPath"),
            this.gitService.inferGitLabProjectPath(repoPath)
          ]);

          if (localProjectId) settings.gitlabProjectId = localProjectId;
          if (localProjectPath) {
            settings.gitlabProjectPath = localProjectPath;
          } else if (inferredPath && !settings.gitlabProjectPath) {
            // Use inferred path if no local OR global path is set
            settings.gitlabProjectPath = inferredPath;
          }
        } catch (e) {
          logWarn("App", `Failed to load local settings for ${repoPath}: ${e}`);
        }
      }

      return settings;
    });
     ipcMain.handle("save-settings", async (_, settings) => {
       const oldSettings = await this.settingsService.getSettings();
       await this.settingsService.saveSettings(settings);

       // Reconnect (or disconnect) GitLab MCP whenever credentials or API URL change
       const tokenChanged = settings.gitlabToken !== oldSettings.gitlabToken;
       const apiUrlChanged = settings.gitlabApiUrl !== oldSettings.gitlabApiUrl;
       if (tokenChanged || apiUrlChanged) {
         if (settings.gitlabToken) {
           logInfo("App", "GitLab configuration updated, reconnecting MCP...");
           this.mcpService.connectGitLab(settings.gitlabToken, settings.gitlabApiUrl).catch(err => {
             logError("App", `Auto-reconnect GitLab MCP failed: ${err}`);
           });
         } else {
           logInfo("App", "GitLab token cleared, disconnecting MCP...");
           this.mcpService.disconnectServer("gitlab");
         }
       }
     });
    ipcMain.handle("git:get-global-config", (_, key: string) =>
      this.gitService.getGlobalConfig(key),
    );
    ipcMain.handle("git:set-global-config", (_, key: string, value: string) =>
      this.gitService.setGlobalConfig(key, value),
    );
    ipcMain.handle("git:get-local-config", (_, repoPath: string, key: string) =>
      this.gitService.getLocalConfig(repoPath, key),
    );
    ipcMain.handle("git:set-local-config", (_, repoPath: string, key: string, value: string) =>
      this.gitService.setLocalConfig(repoPath, key, value),
    );
    ipcMain.handle("execute-raw-git-command", (_, repoPath: string, command: string) =>
      this.gitService.executeRawCommand(repoPath, command),
    );

    // Utility
    ipcMain.handle("show-item-in-folder", (_, path: string) =>
      shell.showItemInFolder(path),
    );
    ipcMain.handle("copy-to-clipboard", (_, text: string) => {
      clipboard.writeText(text);
    });
    ipcMain.handle("open-external", (_, url: string) => {
      if (isSafeExternalUrl(url)) {
        return shell.openExternal(url);
      }
      logWarn("Security", `Blocked attempt to open invalid URL: ${url}`);
      return Promise.reject(new Error("Invalid URL"));
    });

    // Auth
    ipcMain.handle("auth-submit", (_, answer: string) =>
      this.authService.submitCredentials(answer),
    );
    ipcMain.handle("auth-cancel", () => this.authService.cancelAuth());

    // MCP
    ipcMain.handle("mcp:get-all-tools", () => this.mcpService.getAllTools());
    ipcMain.handle("mcp:get-servers", () => this.mcpService.getServers());
    ipcMain.handle("mcp:refresh", async () => {
      const settings = await this.settingsService.getSettings();
      let refreshError: string | null = null;

      try {
        if (settings.gitlabToken) {
          await this.mcpService.refreshGitLabConnection(
            settings.gitlabToken,
            settings.gitlabApiUrl,
          );
        } else {
          await this.mcpService.refreshConnectedTools();
        }
      } catch (error) {
        refreshError = error instanceof Error ? error.message : String(error);
        logError("App", `MCP refresh failed: ${refreshError}`);
      }

      const [servers, tools] = await Promise.all([
        this.mcpService.getServers(),
        this.mcpService.getAllTools(),
      ]);
      return { servers, tools, error: refreshError };
    });
  }

  /**
   * Resolves the active AI provider, API key and model from settings.
   * All AI IPC handlers go through this single helper.
   */
  private async resolveAiConfig(): Promise<{
    settings: AppSettings;
    provider: "gemini" | "openai" | "claude";
    apiKey?: string;
    model?: string;
  }> {
    const settings = await this.settingsService.getSettings();
    const provider = settings.aiProvider || "gemini";
    const apiKey =
      provider === "gemini"
        ? settings.aiApiKey
        : provider === "openai"
          ? settings.openaiApiKey
          : settings.claudeApiKey;
    const model =
      provider === "gemini"
        ? settings.geminiModel
        : provider === "openai"
          ? settings.openaiModel
          : settings.claudeModel;
    return { settings, provider, apiKey, model };
  }

  private async handleSelectRepository(): Promise<any> {
    const result = await dialog.showOpenDialog(this.mainWindow!, {
      title: "Select Git Repository",
      buttonLabel: "Select Repository",
      properties: ["openDirectory"],
      message: "Select a folder containing a Git repository",
    });

    if (result.canceled || !result.filePaths.length) {
      return null;
    }

    const repoPath = result.filePaths[0];
    try {
      const repository = await this.gitService.openRepository(repoPath);
      await this.settingsService.addRecentRepository(repoPath);
      return repository;
    } catch (error) {
      logError("App", `Failed to load repository: ${error}`);

      dialog.showErrorBox(
        "Invalid Repository",
        `The selected folder does not contain a valid Git repository.\n\nPath: ${repoPath}\n\nError: ${error instanceof Error ? error.message : "Unknown error"}`,
      );

      return null;
    }
  }

  private async handleSelectDirectory(): Promise<string | null> {
    const result = await dialog.showOpenDialog(this.mainWindow!, {
      title: "Select Destination Directory",
      buttonLabel: "Select Directory",
      properties: ["openDirectory", "createDirectory"],
      message: "Select a folder to clone the repository into",
    });

    if (result.canceled || !result.filePaths.length) {
      return null;
    }

    const selectedPath = result.filePaths[0];
    this.gitService.addAllowedCloneParent(selectedPath);
    return selectedPath;
  }
}

// Create app instance
new GitCanopyApp();
