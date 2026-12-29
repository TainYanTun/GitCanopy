// Shared type definitions for GitCanopy application

export type CommitType =
  | "feat"
  | "fix"
  | "docs"
  | "style"
  | "refactor"
  | "perf"
  | "test"
  | "chore"
  | "revert"
  | "other";

export type BranchType =
  | "main"
  | "develop"
  | "feature"
  | "release"
  | "hotfix"
  | "custom";

export interface Author {
  name: string;
  email: string;
  avatarUrl?: string;
}

export interface FileChange {
  status: "A" | "M" | "D" | "R" | "C" | "U"; // Added, Modified, Deleted, Renamed, Copied, Unmerged
  path: string;
  previousPath?: string; // For renamed/copied files
}

export interface CommitParent {
  hash: string;
  shortHash: string;
  author?: Author; // Optional author details
  shortMessage?: string; // Optional short message
}

export interface CommitStats {
  additions: number;
  deletions: number;
  total: number;
}

export interface Commit {
  hash: string;
  shortHash: string;
  parents: string[];
  message: string;
  shortMessage: string;
  type: CommitType;
  author: Author;
  committer: Author;
  timestamp: number;
  isMerge: boolean;
  isSquash: boolean;
  branchName?: string;

  // New properties for detailed view
  parentsDetails?: CommitParent[]; // Detailed parent info
  fileChanges?: FileChange[];
  branches?: string[]; // Branches that contain this commit
  branchTips?: string[]; // Branches that point exactly to this commit
  tags?: string[]; // Tags that point to this commit
  children?: CommitParent[]; // Direct children of this commit (optional, for graph navigation)
  stats?: CommitStats; // Commit statistics (lines added/deleted)
}

export interface Branch {
  name: string;
  type: BranchType;
  objectName: string;
  isHead: boolean;
  isLocal: boolean;
  isRemote: boolean;
  upstream?: string;
  color: string;
  lane: number;
}

export type StashEntry = string;

export interface Repository {
  path: string;
  name: string;
  isValidGit: boolean;
  currentBranch: string;
  headCommit: string;
  branches: Branch[];
  totalCommits: number;
  isRebasing: boolean;
  isMerging: boolean;
  hasConflicts: boolean;
  isDetached: boolean;
}

export interface CommitGraph {
  commits: Commit[];
  branches: Branch[];
  repository: Repository;
  lanes: LaneInfo[];
}

export interface LaneInfo {
  id: number;
  branchName: string;
  color: string;
  startCommit: string;
  endCommit?: string;
}

export interface LaneSegment {
  lane: number;
  x: number;
  startY: number;
  endY: number;
  color: string;
  branchName: string;
}

export interface GraphNode {
  id: string;
  commit: Commit;
  x: number;
  y: number;
  lane: number;
  color: string;
  shape: "circle" | "diamond" | "square";
  size: number;
  children: string[];
  parents: string[];
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  color: string;
  type: "normal" | "merge" | "branch";
  points: Array<{ x: number; y: number }>;
}

export interface VisualizationData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  laneSegments: LaneSegment[];
  width: number;
  height: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
}

export interface GitCommandLog {
  id: string;
  command: string;
  args: string[];
  timestamp: number;
  duration: number;
  exitCode: number;
  success: boolean;
}

export interface GitCommand {
  command: string;
  args: string[];
  cwd: string;
}

export interface GitCommandResult {
  success: boolean;
  stdout: string;
  stderr: string;
  code: number;
}

export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
}

export interface AppSettings {
  theme: "light" | "dark" | "system";
  recentRepositories?: string[];
  windowState?: WindowState;
  githubToken?: string;
  githubTokenCreated?: number;
  gitlabToken?: string;
  gitlabApiUrl?: string;
  gitlabProjectPath?: string;
  gitlabProjectId?: string;
  lastSeenVersion?: string;
  aiProvider?: "gemini" | "openai" | "claude";
  aiApiKey?: string;
  openaiApiKey?: string;
  claudeApiKey?: string;
  geminiModel?: string;
  openaiModel?: string;
  claudeModel?: string;
}

export type WorkflowJobStatus =
  | "queued"
  | "in_progress"
  | "completed"
  | "waiting"
  | "pending"
  | "requested";

export type WorkflowConclusion =
  | "success"
  | "failure"
  | "cancelled"
  | "skipped"
  | "timed_out"
  | "action_required"
  | "neutral"
  | "stale"
  | null;

export interface WorkflowRunStep {
  name: string;
  status: WorkflowJobStatus;
  conclusion: WorkflowConclusion;
  number: number;
  started_at?: string;
  completed_at?: string;
}

export interface WorkflowRunJob {
  id: number;
  run_id: number;
  name: string;
  status: WorkflowJobStatus;
  conclusion: WorkflowConclusion;
  started_at?: string;
  completed_at?: string;
  html_url: string;
  steps: WorkflowRunStep[];
}

export interface WorkflowAnalyzedJob {
  id: number;
  name: string;
  html_url: string;
  failedSteps: string[];
  logsIncluded: boolean;
  logNote?: string;
}

export interface WorkflowFailureAnalysis {
  analysis: string;
  jobs: WorkflowAnalyzedJob[];
}

export interface WorkflowRun {
  id: number;
  name: string;
  head_branch: string;
  head_sha: string;
  status: "queued" | "in_progress" | "completed";
  conclusion:
    | "success"
    | "failure"
    | "cancelled"
    | "skipped"
    | "timed_out"
    | "action_required"
    | "neutral"
    | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  run_number: number;
  event: string;
  display_title: string;
  head_commit?: {
    id: string;
    message: string;
    timestamp: string;
    author: {
      name: string;
      email: string;
    };
  };
  actor: {
    login: string;
  };
}

export interface TooltipData {
  commit: Commit;
  x: number;
  y: number;
  visible: boolean;
}

export interface ZoomState {
  scale: number;
  translateX: number;
  translateY: number;
}

// Events
export interface RepositoryChangedEvent {
  type: "repository-changed";
  repository: Repository;
}

export interface CommitsUpdatedEvent {
  type: "commits-updated";
  commits: Commit[];
}

export interface BranchesUpdatedEvent {
  type: "branches-updated";
  branches: Branch[];
}

export interface HeadChangedEvent {
  type: "head-changed";
  newHead: string;
  oldHead: string;
}

export type AppEvent =
  | RepositoryChangedEvent
  | CommitsUpdatedEvent
  | BranchesUpdatedEvent
  | HeadChangedEvent;

export interface HotFile {
  path: string;
  count: number;
}

export interface ContributorStats {
  name: string;
  email: string;
  avatarUrl: string;
  commitCount: number;
  additions: number;
  deletions: number;
  firstCommit: number;
  lastCommit: number;
  activity: number[]; // Array of commit counts across time buckets
}

// API interfaces for IPC communication
export interface CommitFilterOptions {
  path?: string;
  author?: string;
  since?: string;
  until?: string;
  query?: string;
}

export interface StatusFile {
  path: string;
  status:
    | "added"
    | "modified"
    | "deleted"
    | "renamed"
    | "untracked"
    | "conflicted";
  staged: boolean;
}

export interface WorkingTreeStatus {
  files: StatusFile[];
  ahead: number;
  behind: number;
  hasRemote?: boolean;
  isDetached?: boolean;
}

export interface ReflogEntry {
  selector: string;
  hash: string;
  shortHash: string;
  action: string;
  subject: string;
  timestamp: number;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema: any;
}

export interface McpServerStatus {
  id: string;
  name: string;
  status: string;
  toolCount: number;
}

export interface McpRefreshResult {
  servers: McpServerStatus[];
  tools: McpTool[];
  error: string | null;
}

/** Maximum number of tool executions Mycelia may perform in a single user turn. */
export const MAX_AGENT_STEPS = 5;

export interface AgentStep {
  step: number;
  tool: string;
  args?: Record<string, any>;
  status: "ok" | "error";
  durationMs: number;
  error?: string;
}

export interface AgentResponse {
  message: string;
  actions?: any[];
  steps?: AgentStep[];
}

export interface ChatMessage {
  role: "user" | "agent";
  content: string;
  timestamp: number;
  steps?: AgentStep[];
}

export interface GitCanopyAPI {
  // Repository operations
  selectRepository: () => Promise<Repository | null>;
  selectDirectory: () => Promise<string | null>;
  getRepository: (path: string) => Promise<Repository>;
  getStatus: (repoPath: string) => Promise<WorkingTreeStatus>;
  cloneToParent: (url: string, parentPath: string) => Promise<string>;
  stageFile: (repoPath: string, filePath: string) => Promise<void>;
  unstageFile: (repoPath: string, filePath: string) => Promise<void>;
  discardChanges: (repoPath: string, filePath: string) => Promise<void>;
  stageAll: (repoPath: string) => Promise<void>;
  unstageAll: (repoPath: string) => Promise<void>;
  commit: (repoPath: string, message: string) => Promise<void>;
  push: (repoPath: string) => Promise<void>;
  forcePush: (repoPath: string) => Promise<void>;
  resetHard: (repoPath: string, target: string) => Promise<void>;

  // Git data operations
  getCommits: (
    repoPath: string,
    limit?: number,
    offset?: number,
    options?: CommitFilterOptions,
  ) => Promise<Commit[]>;
  getRecentCommits: (repoPath: string) => Promise<Commit[]>;
  getBranches: (repoPath: string) => Promise<Branch[]>;
  checkoutBranch: (repoPath: string, branchName: string) => Promise<void>;
  getStashList: (repoPath: string) => Promise<StashEntry[]>;
  getStashFiles: (repoPath: string, index: string) => Promise<string[]>;
  getStashFileDiff: (
    repoPath: string,
    index: string,
    filePath: string,
  ) => Promise<string>;
  stash: (repoPath: string) => Promise<void>;
  applyStash: (repoPath: string, index: string) => Promise<void>;
  dropStash: (repoPath: string, index: string) => Promise<void>;

  // Tag operations
  createTag: (
    repoPath: string,
    tagName: string,
    commitHash?: string,
    message?: string,
  ) => Promise<void>;
  deleteTag: (repoPath: string, tagName: string) => Promise<void>;
  pushTag: (repoPath: string, tagName: string) => Promise<void>;
  getTags: (repoPath: string) => Promise<string[]>;

  getReflog: (repoPath: string, limit?: number) => Promise<ReflogEntry[]>;
  getCommitDetails: (repoPath: string, commitHash: string) => Promise<Commit>;
  getDiff: (
    repoPath: string,
    commitHash: string,
    filePath: string,
  ) => Promise<string>;
  getHotFiles: (
    repoPath: string,
    limit?: number,
    options?: CommitFilterOptions,
  ) => Promise<HotFile[]>;
  getWorkRhythm: (repoPath: string) => Promise<Record<string, { count: number, lastTimestamp: number }>>;
  getTeamPulse: (stats: any[]) => Promise<string>;
  getContributors: (repoPath: string) => Promise<ContributorStats[]>;
  getGitCommandHistory: (
    limit?: number,
    offset?: number,
  ) => Promise<GitCommandLog[]>;
  clearGitCommandHistory: () => Promise<void>;
  getFileDataUrl: (
    repoPath: string,
    filePath: string,
  ) => Promise<string | null>;
  getFileContent: (repoPath: string, filePath: string) => Promise<string>;
  resolveConflict: (
    repoPath: string,
    filePath: string,
    content: string,
  ) => Promise<void>;
  mergeBranch: (repoPath: string, branchName: string) => Promise<void>;
  squash: (repoPath: string, commitHashes: string[]) => Promise<void>;

  // AI
  generateCommitMessage: (repoPath: string) => Promise<{ summary: string; description: string }>;
  resolveConflictWithAi: (current: string, incoming: string, context?: string) => Promise<string>;
  explainDiff: (diff: string) => Promise<string>;
  translateNaturalLanguageToGit: (query: string, context: string) => Promise<string>;
  analyzeGitError: (error: string, context: string) => Promise<string>;
  auditSecurity: (repoPath: string) => Promise<SecurityAuditResult>;
  triggerDuoAgent: (prompt: string, context: string, history?: ChatMessage[]) => Promise<AgentResponse>;
  cancelAgent: () => Promise<void>;
  onAgentStep: (callback: (step: AgentStep) => void) => () => void;
  createGitLabIssue: (title: string, description: string) => Promise<{ webUrl: string }>;

  // Mycelia chat history (persisted per repository)
  getChatHistory: (repoPath: string) => Promise<ChatMessage[]>;
  saveChatHistory: (repoPath: string, messages: ChatMessage[]) => Promise<void>;
  clearChatHistory: (repoPath: string) => Promise<void>;

  // GitHub Integration
  getWorkflowRuns: (
    repoPath: string,
    branchName?: string,
  ) => Promise<WorkflowRun[]>;
  getWorkflowRunJobs: (
    repoPath: string,
    runId: number,
  ) => Promise<WorkflowRunJob[]>;
  getWorkflowJobLogs: (repoPath: string, jobId: number) => Promise<string>;
  analyzeWorkflowFailure: (
    repoPath: string,
    run: WorkflowRun,
  ) => Promise<WorkflowFailureAnalysis>;
  validateGitHubToken: (token: string) => Promise<boolean>;

  // File system operations
  watchRepository: (repoPath: string) => Promise<void>;
  unwatchRepository: (repoPath: string) => Promise<void>;

  // Settings
  getSettings: (repoPath?: string) => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<void>;
  getGlobalConfig: (key: string) => Promise<string>;
  setGlobalConfig: (key: string, value: string) => Promise<void>;
  getLocalConfig: (repoPath: string, key: string) => Promise<string>;
  setLocalConfig: (repoPath: string, key: string, value: string) => Promise<void>;
  executeRawGitCommand: (repoPath: string, command: string) => Promise<{ success: boolean; stdout: string; stderr: string }>;

  getInitialRepo: () => Promise<string | null>;
  getAppVersion: () => Promise<string>;

  // Events
  onRepositoryChanged: (
    callback: (event: RepositoryChangedEvent) => void,
  ) => () => void;
  onCommitsUpdated: (
    callback: (event: CommitsUpdatedEvent) => void,
  ) => () => void;
  onBranchesUpdated: (
    callback: (event: BranchesUpdatedEvent) => void,
  ) => () => void;
  onHeadChanged: (callback: (event: HeadChangedEvent) => void) => () => void;
  onMenuOpenRepository: (callback: () => void) => () => void;
  onMenuOpenBranchSwitcher: (callback: () => void) => () => void;
  onMenuSyncRepository: (callback: () => void) => () => void;
  onPushCompleted: (callback: () => void) => () => void;
  onCloneProgress: (callback: (progress: string) => void) => () => void;
  onMcpToolsUpdated: (callback: (tools: McpTool[]) => void) => () => void;

  // Utility
  showItemInFolder: (path: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  copyToClipboard: (text: string) => Promise<void>;

  // Auth
  submitAuth: (answer: string) => Promise<void>;
  cancelAuth: () => Promise<void>;
  onAuthRequest: (callback: (event: { prompt: string }) => void) => () => void;
  
  reviewCode: (repoPath: string) => Promise<CodeReviewResult>;

  // MCP
  getAllMcpTools: () => Promise<McpTool[]>;
  getMcpServers: () => Promise<McpServerStatus[]>;
  refreshMcp: () => Promise<McpRefreshResult>;
}

export interface CodeReviewResult {
  score: number;
  summary: string;
  issues: Array<{
    type: 'security' | 'bug' | 'optimization' | 'style';
    file: string;
    message: string;
    severity: 'high' | 'medium' | 'low';
  }>;
}

export interface SecurityAuditResult {
  isSafe: boolean;
  findings: Array<{
    type: 'secret' | 'vulnerability' | 'compliance';
    file: string;
    message: string;
    severity: 'critical' | 'high' | 'medium' | 'low';
    snippet?: string;
    remediation?: string;
  }>;
  summary: string;
}

// Extend Window interface for TypeScript
declare global {
  interface Window {
    gitcanopyAPI: GitCanopyAPI;
  }
}

export {};
