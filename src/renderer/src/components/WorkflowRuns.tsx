import React, { useState, useEffect, useRef } from "react";
import {
  WorkflowFailureAnalysis,
  WorkflowRun,
  WorkflowRunJob,
} from "@shared/types";
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloseOutlined,
  WarningOutlined,
  GithubOutlined,
  SyncOutlined,
  ExportOutlined,
  BranchesOutlined,
  DisconnectOutlined,
  StopOutlined,
  SearchOutlined,
  TagOutlined,
  DownOutlined,
  MinusCircleOutlined,
} from "@ant-design/icons";
import { Modal } from "antd";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import moment from "moment";
import { useToast } from "./ToastContext";
import { MyceliaIcon } from "./MyceliaIcon";

interface WorkflowRunsProps {
  repoPath: string;
  currentBranch: string;
}

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "action_required"]);
const LOADING_UI_DELAY_MS = 220;
const MAX_AUTO_LOG_JOBS = 6;
const MAX_INLINE_LOG_CHARS = 24_000;

type JobLogState =
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "error"; message: string };

function isFailedConclusion(conclusion: string | null | undefined): boolean {
  return Boolean(conclusion && FAILED_CONCLUSIONS.has(conclusion));
}

function getErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (!message) return fallback;
  return message
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "")
    .trim();
}

function formatRunDuration(start?: string, end?: string): string {
  if (!start || !end) return "";
  const duration = moment.duration(moment(end).diff(moment(start)));
  const totalSeconds = Math.max(0, Math.floor(duration.asSeconds()));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

const JobLogPanel: React.FC<{
  job: WorkflowRunJob;
  state?: JobLogState;
  onLoad: () => void;
}> = ({ job, state, onLoad }) => {
  const [showLoading, setShowLoading] = useState(false);

  useEffect(() => {
    if (state?.status !== "loading") {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), LOADING_UI_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state?.status]);

  const inProgress = job.status !== "completed";
  const canAutoLoad = !state && !inProgress;

  return (
    <div className="min-w-0 flex flex-col">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-zed-border/30 dark:border-zed-dark-border/30">
        <span className="text-[9px] font-bold uppercase tracking-widest text-zed-muted dark:text-zed-dark-muted">
          Log output
        </span>
        <span className="flex items-center gap-2 text-[9px] font-mono text-zed-muted dark:text-zed-dark-muted opacity-70">
          {state?.status === "ready" && state.text.length > 0
            ? `${state.text.length.toLocaleString()} chars`
            : null}
          {canAutoLoad && (
            <button
              type="button"
              onClick={onLoad}
              className="font-sans font-bold uppercase tracking-wider hover:text-zed-text dark:hover:text-zed-dark-text transition-colors"
            >
              Load log
            </button>
          )}
        </span>
      </div>
      <div className="px-3 py-2 max-h-72 overflow-y-auto overflow-x-hidden">
        {state?.status === "loading" ? (
          showLoading ? (
            <span className="inline-flex items-center gap-2 text-[10px] font-mono text-zed-muted dark:text-zed-dark-muted">
              <SyncOutlined spin className="text-[10px]" />
              Loading job log...
            </span>
          ) : null
        ) : state?.status === "error" ? (
          <span className="text-[10px] text-red-500 break-words">
            {state.message}{" "}
            <button
              type="button"
              onClick={onLoad}
              className="underline hover:opacity-80"
            >
              Retry
            </button>
          </span>
        ) : state?.status === "ready" ? (
          state.text.trim() ? (
            <>
              {state.text.length > MAX_INLINE_LOG_CHARS && (
                <div className="mb-1 text-[9px] font-mono uppercase tracking-wider text-zed-muted dark:text-zed-dark-muted opacity-70">
                  Showing the last {MAX_INLINE_LOG_CHARS.toLocaleString()} of{" "}
                  {state.text.length.toLocaleString()} characters
                </div>
              )}
              <pre className="m-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-[10px] leading-relaxed text-zed-text dark:text-zed-dark-text opacity-80">
                {state.text.length > MAX_INLINE_LOG_CHARS
                  ? state.text.slice(-MAX_INLINE_LOG_CHARS)
                  : state.text}
              </pre>
            </>
          ) : (
            <span className="text-[10px] text-zed-muted dark:text-zed-dark-muted opacity-70">
              No log output was recorded for this job.
            </span>
          )
        ) : inProgress ? (
          <span className="text-[10px] text-zed-muted dark:text-zed-dark-muted opacity-70">
            Log output will appear when this job finishes.
          </span>
        ) : (
          <span className="text-[10px] text-zed-muted dark:text-zed-dark-muted opacity-70">
            Log not loaded. Use “Load log” above or open it on GitHub.
          </span>
        )}
      </div>
    </div>
  );
};

export const WorkflowRuns: React.FC<WorkflowRunsProps> = ({
  repoPath,
  currentBranch,
}) => {
  const { showToast } = useToast();
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [hasToken, setHasToken] = useState(true);
  const [isAuthError, setIsAuthError] = useState(false);
  const [filterByBranch, setFilterByBranch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [tokenInput, setTokenInput] = useState("");
  const [isDisconnectModalVisible, setIsDisconnectModalVisible] =
    useState(false);
  const [isConnectModalVisible, setIsConnectModalVisible] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [jobsByRun, setJobsByRun] = useState<Record<number, WorkflowRunJob[]>>({});
  const [jobsLoadingRunId, setJobsLoadingRunId] = useState<number | null>(null);
  const [showJobsLoading, setShowJobsLoading] = useState(false);
  const [jobsErrors, setJobsErrors] = useState<Record<number, string>>({});
  const [jobLogs, setJobLogs] = useState<Record<number, JobLogState>>({});
  const jobLogRequestsRef = useRef<Set<number>>(new Set());
  const jobLogsLoadedRef = useRef<Set<number>>(new Set());
  const [analyzingRunId, setAnalyzingRunId] = useState<number | null>(null);
  const [showAnalyzeLoading, setShowAnalyzeLoading] = useState(false);
  const [analysisRun, setAnalysisRun] = useState<WorkflowRun | null>(null);
  const [analysisResult, setAnalysisResult] =
    useState<WorkflowFailureAnalysis | null>(null);
  const [isAnalysisModalOpen, setIsAnalysisModalOpen] = useState(false);

  useEffect(() => {
    if (jobsLoadingRunId === null) {
      setShowJobsLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowJobsLoading(true), LOADING_UI_DELAY_MS);
    return () => clearTimeout(timer);
  }, [jobsLoadingRunId]);

  useEffect(() => {
    if (analyzingRunId === null) {
      setShowAnalyzeLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowAnalyzeLoading(true), LOADING_UI_DELAY_MS);
    return () => clearTimeout(timer);
  }, [analyzingRunId]);

  useEffect(() => {
    setExpandedRunId(null);
    setJobsByRun({});
    setJobsErrors({});
    setJobsLoadingRunId(null);
    setJobLogs({});
    jobLogRequestsRef.current.clear();
    jobLogsLoadedRef.current.clear();
    setAnalyzingRunId(null);
    setAnalysisRun(null);
    setAnalysisResult(null);
    setIsAnalysisModalOpen(false);
  }, [repoPath]);

  const fetchRuns = async () => {
    if (isAuthError) return;

    setLoading(true);
    try {
      const settings = await window.gitcanopyAPI.getSettings();
      if (!settings.githubToken) {
        setHasToken(false);
        setLoading(false);
        return;
      }
      setHasToken(true);
      const data = await window.gitcanopyAPI.getWorkflowRuns(
        repoPath,
        filterByBranch ? currentBranch : undefined,
      );
      setRuns(data);
      setIsAuthError(false);
    } catch (err: any) {
      console.error("Failed to fetch runs:", err);
      if (
        err.message?.includes("401") ||
        err.message?.includes("Unauthorized")
      ) {
        setIsAuthError(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSaveToken = async () => {
    const token = tokenInput.trim();
    if (!token) return;

    setIsValidating(true);
    try {
      const isValid = await window.gitcanopyAPI.validateGitHubToken(token);

      if (!isValid) {
        showToast(
          "Invalid GitHub Token. Please check your token and scopes.",
          "error",
        );
        setIsValidating(false);
        return;
      }

      const settings = await window.gitcanopyAPI.getSettings();
      await window.gitcanopyAPI.saveSettings({
        ...settings,
        githubToken: token,
        githubTokenCreated: Date.now(),
      });

      setHasToken(true);
      setIsAuthError(false);
      setIsConnectModalVisible(false);
      setTokenInput("");
      showToast("GitHub connected successfully", "success");
      fetchRuns();
    } catch (e) {
      showToast("Connection failed. Check your internet or token.", "error");
    } finally {
      setIsValidating(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      const settings = await window.gitcanopyAPI.getSettings();
      await window.gitcanopyAPI.saveSettings({
        ...settings,
        githubToken: undefined,
        githubTokenCreated: undefined,
      });
      setHasToken(false);
      setIsAuthError(false);
      setRuns([]);
      setIsDisconnectModalVisible(false);
    } catch (err) {
      console.error("Failed to disconnect:", err);
    }
  };

  useEffect(() => {
    const checkTokenStatus = async () => {
      const settings = await window.gitcanopyAPI.getSettings();
      const tokenExists = !!settings.githubToken;
      if (tokenExists !== hasToken) {
        setHasToken(tokenExists);
        if (tokenExists) {
          setIsAuthError(false);
          fetchRuns();
        }
      }
    };

    fetchRuns();

    const poll = async () => {
      if (!hasToken || isAuthError || loading) return;
      await fetchRuns();
    };

    // Fast polling (3s) if there are active runs, otherwise 10s
    const isRunning = runs.some(
      (r) => r.status === "in_progress" || r.status === "queued",
    );
    const syncInterval = setInterval(poll, isRunning ? 3000 : 10000);
    const tokenInterval = setInterval(checkTokenStatus, 5000);

    const unlistenRepo = window.gitcanopyAPI.onRepositoryChanged(() => fetchRuns());
    const unlistenBranches = window.gitcanopyAPI.onBranchesUpdated(() => fetchRuns());
    const unlistenCommits = window.gitcanopyAPI.onCommitsUpdated(() => fetchRuns());
    const unlistenPush = window.gitcanopyAPI.onPushCompleted(() => {
      showToast("Push detected, syncing GitHub Actions...", "info");
      fetchRuns();
    });

    return () => {
      unlistenRepo();
      unlistenBranches();
      unlistenCommits();
      unlistenPush();
      clearInterval(tokenInterval);
      clearInterval(syncInterval);
    };
  }, [
    repoPath,
    currentBranch,
    hasToken,
    isAuthError,
    filterByBranch,
    runs.some((r) => r.status === "in_progress" || r.status === "queued"),
  ]);

  const getStatusIcon = (status: string, conclusion: string | null) => {
    if (status === "queued" || status === "in_progress")
      return <SyncOutlined spin className="text-blue-500" />;

    if (conclusion === "success")
      return <CheckCircleOutlined className="text-green-500" />;

    if (conclusion === "failure" || conclusion === "timed_out")
      return <CloseCircleOutlined className="text-red-500" />;

    if (conclusion === "cancelled")
      return <StopOutlined className="text-gray-500" />;

    if (conclusion === "skipped" || conclusion === "neutral")
      return <MinusCircleOutlined className="text-gray-400" />;

    return <WarningOutlined className="text-yellow-500" />;
  };

  const loadJobLogs = async (jobId: number) => {
    if (
      jobLogRequestsRef.current.has(jobId) ||
      jobLogsLoadedRef.current.has(jobId)
    ) {
      return;
    }
    jobLogRequestsRef.current.add(jobId);
    setJobLogs((prev) => ({ ...prev, [jobId]: { status: "loading" } }));
    try {
      const text = await window.gitcanopyAPI.getWorkflowJobLogs(
        repoPath,
        jobId,
      );
      jobLogsLoadedRef.current.add(jobId);
      setJobLogs((prev) => ({ ...prev, [jobId]: { status: "ready", text } }));
    } catch (error) {
      const message = getErrorMessage(error, "Failed to load job log.");
      setJobLogs((prev) => ({
        ...prev,
        [jobId]: { status: "error", message },
      }));
      if (message.includes("401") || message.includes("Unauthorized")) {
        setIsAuthError(true);
      }
    } finally {
      jobLogRequestsRef.current.delete(jobId);
    }
  };

  const loadJobs = async (runId: number) => {
    const hasCached = Boolean(jobsByRun[runId]);
    if (!hasCached) setJobsLoadingRunId(runId);
    setJobsErrors((prev) => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });

    try {
      const jobs = await window.gitcanopyAPI.getWorkflowRunJobs(repoPath, runId);
      setJobsByRun((prev) => ({ ...prev, [runId]: jobs }));
      jobs
        .filter((job) => job.status === "completed")
        .slice(0, MAX_AUTO_LOG_JOBS)
        .forEach((job) => {
          void loadJobLogs(job.id);
        });
    } catch (error) {
      const message = getErrorMessage(error, "Failed to load workflow jobs.");
      if (hasCached) {
        showToast(message, "error");
      } else {
        setJobsErrors((prev) => ({ ...prev, [runId]: message }));
      }
      if (message.includes("401") || message.includes("Unauthorized")) {
        setIsAuthError(true);
      }
    } finally {
      setJobsLoadingRunId((current) => (current === runId ? null : current));
    }
  };

  const toggleRun = (run: WorkflowRun) => {
    const nextExpanded = expandedRunId === run.id ? null : run.id;
    setExpandedRunId(nextExpanded);
    if (nextExpanded === run.id) {
      void loadJobs(run.id);
    }
  };

  const handleAnalyzeFailure = async (run: WorkflowRun) => {
    if (analyzingRunId !== null) return;
    setAnalyzingRunId(run.id);
    try {
      const result = await window.gitcanopyAPI.analyzeWorkflowFailure(
        repoPath,
        run,
      );
      setAnalysisRun(run);
      setAnalysisResult(result);
      setIsAnalysisModalOpen(true);
    } catch (error) {
      const message = getErrorMessage(error, "Failed to analyze workflow failure.");
      showToast(message, "error");
      if (message.includes("401") || message.includes("Unauthorized")) {
        setIsAuthError(true);
      }
    } finally {
      setAnalyzingRunId(null);
    }
  };

  const getStatusColor = (status: string, conclusion: string | null) => {
    if (status === "queued" || status === "in_progress") return "bg-blue-500";
    if (conclusion === "success") return "bg-green-500";
    if (conclusion === "failure") return "bg-red-500";
    return "bg-zed-muted/30";
  };

  if (!hasToken || isAuthError) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-zed-bg dark:bg-zed-dark-bg animate-in fade-in">
        <div className="w-12 h-12 rounded-lg bg-zed-element dark:bg-zed-dark-element flex items-center justify-center mb-4">
          {isAuthError ? (
            <WarningOutlined className="text-2xl text-red-500" />
          ) : (
            <GithubOutlined className="text-2xl text-zed-muted opacity-80" />
          )}
        </div>

        <h2 className="text-sm font-semibold mb-2 text-zed-text dark:text-zed-dark-text">
          {isAuthError
            ? "GitHub Connection Failed"
            : "GitHub Connection Required"}
        </h2>

        <p className="text-xs text-zed-muted max-w-sm leading-relaxed mb-6">
          {isAuthError
            ? "Your Personal Access Token is invalid or has expired. Please reconnect to resume CI/CD monitoring."
            : "Link your GitHub account using a Personal Access Token to see live CI/CD status directly in GitCanopy."}
        </p>

        <button
          onClick={() => setIsConnectModalVisible(true)}
          className="px-4 py-2 bg-zed-accent text-white text-[10px] font-bold uppercase tracking-widest rounded-sm hover:opacity-90 transition-all"
        >
          {isAuthError ? "Update Token" : "Connect GitHub"}
        </button>

        {/* Connect Modal */}
        <Modal
          title={null}
          open={isConnectModalVisible}
          onCancel={() => setIsConnectModalVisible(false)}
          footer={null}
          centered
          width={400}
          classNames={{
            content:
              "p-0 overflow-hidden bg-zed-bg dark:bg-zed-dark-surface rounded-lg border border-zed-border dark:border-zed-dark-border shadow-2xl",
          }}
        >
          <div className="p-6">
            <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-zed-text dark:text-zed-dark-text mb-4">
              GitHub Authentication
            </h3>
            <p className="text-xs text-zed-muted dark:text-zed-dark-muted mb-6 leading-relaxed">
              Generate a <strong>Personal Access Token</strong> with{" "}
              <code className="bg-zed-element dark:bg-zed-dark-element px-1 rounded font-mono">
                repo
              </code>{" "}
              scope to monitor CI/CD status.
            </p>

            <div className="space-y-6">
              <input
                type="password"
                placeholder="Paste token (ghp_...)"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSaveToken()}
                className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border px-3 py-2 text-xs font-mono focus:outline-none focus:border-zed-accent text-zed-text dark:text-zed-dark-text placeholder:opacity-30"
              />

              <div className="flex justify-end gap-3 pt-2">
                <button
                  onClick={() => setIsConnectModalVisible(false)}
                  className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-zed-muted hover:text-zed-text transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveToken}
                  disabled={!tokenInput.trim() || isValidating}
                  className="px-4 py-1.5 bg-zed-accent hover:opacity-90 text-white text-[10px] font-bold uppercase tracking-widest rounded-sm transition-all disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {isValidating && <SyncOutlined spin className="text-[8px]" />}
                  {isValidating ? "Checking..." : "Save Token"}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-zed-bg dark:bg-zed-dark-bg font-sans selection:bg-zed-accent/20">
      {/* View Header - Refined Minimalist */}
      <div className="px-6 py-3 border-b border-zed-border dark:border-zed-dark-border bg-zed-bg dark:bg-zed-dark-bg flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 pr-2 border-r border-zed-border/50 dark:border-zed-dark-border/50">
            <div className="text-[11px] font-black uppercase tracking-[0.2em] text-zed-text dark:text-zed-dark-text flex items-center gap-2">
              <GithubOutlined className="opacity-80 text-xs" />
              ACTIONS
            </div>
          </div>

          {/* Context & Toggles Group */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 h-6 text-[10px] leading-none text-zed-muted dark:text-zed-dark-muted font-mono bg-zed-element/30 dark:bg-zed-dark-element/30 px-2 rounded-sm border border-zed-border/30">
              <BranchesOutlined className="text-[9px] leading-none shrink-0" />
              <span className="leading-none">{currentBranch}</span>
            </div>

            <div className="flex bg-zed-element/50 dark:bg-zed-dark-element/50 p-0.5 rounded-sm border border-zed-border dark:border-zed-dark-border">
              <button
                onClick={() => setFilterByBranch(true)}
                className={`px-2 py-0.5 rounded-sm text-[9px] font-bold uppercase transition-all ${filterByBranch ? "bg-zed-bg dark:bg-zed-dark-bg text-zed-text dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10" : "text-zed-muted hover:text-zed-text"}`}
              >
                Branch
              </button>
              <button
                onClick={() => setFilterByBranch(false)}
                className={`px-2 py-0.5 rounded-sm text-[9px] font-bold uppercase transition-all ${!filterByBranch ? "bg-zed-bg dark:bg-zed-dark-bg text-zed-text dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10" : "text-zed-muted hover:text-zed-text"}`}
              >
                All
              </button>
            </div>
          </div>

          <div className="h-4 w-px bg-zed-border dark:border-zed-dark-border mx-1"></div>

          {/* Search Bar */}
          <div className="flex items-center h-6 gap-2 bg-zed-bg dark:bg-zed-dark-bg px-2 rounded-sm border border-zed-border dark:border-zed-dark-border focus-within:border-zed-accent/50 transition-all shadow-inner">
            <SearchOutlined className="text-[10px] text-zed-muted opacity-40 shrink-0" />
            <input
              type="text"
              placeholder="Search history..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-none outline-none text-[10px] font-mono text-zed-text dark:text-zed-dark-text w-28 placeholder:opacity-20 tracking-tight h-full"
            />
          </div>

          <div className="h-4 w-px bg-zed-border dark:border-zed-dark-border mx-1"></div>

          <button
            onClick={fetchRuns}
            disabled={loading}
            className="p-1.5 rounded-sm hover:bg-zed-element dark:hover:bg-zed-dark-element text-zed-muted dark:text-zed-dark-muted hover:text-zed-text dark:hover:text-white transition-all active:scale-95 flex items-center justify-center h-6"
            title="Refresh Actions"
          >
            <SyncOutlined spin={loading} className="text-[11px]" />
          </button>

          <div className="h-4 w-px bg-zed-border dark:border-zed-dark-border mx-1"></div>

          {/* Status Filter Toggles */}
          <div className="flex items-center gap-1.5">
            <div className="flex bg-zed-element/50 dark:bg-zed-dark-element/50 p-0.5 rounded-sm border border-zed-border dark:border-zed-dark-border">
              {["all", "success", "failure", "in_progress"].map((s) => (
                <button
                  key={s}
                  onClick={() => setStatusFilter(s)}
                  className={`px-2.5 py-0.5 rounded-sm text-[9px] font-bold uppercase transition-all ${statusFilter === s ? "bg-zed-bg dark:bg-zed-dark-bg text-zed-text dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10" : "text-zed-muted hover:text-zed-text"}`}
                >
                  {s === "in_progress" ? "Active" : s}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Account Group */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsDisconnectModalVisible(true)}
            className="p-1.5 rounded-sm hover:bg-zed-element dark:hover:bg-zed-dark-element text-zed-muted dark:text-zed-dark-muted hover:text-zed-text dark:hover:text-white transition-all active:scale-95 flex items-center justify-center w-7 h-7"
            title="Disconnect GitHub"
          >
            <DisconnectOutlined className="text-[13px] opacity-80" />
          </button>
        </div>
      </div>

      {/* Runs List */}
      <div className="flex-1 overflow-y-auto">
        <div className="w-full">
          {runs.filter((r) => {
            const matchesBranch =
              !filterByBranch || r.head_branch === currentBranch;
            const matchesSearch =
              searchQuery === "" ||
              r.display_title
                .toLowerCase()
                .includes(searchQuery.toLowerCase()) ||
              r.name.toLowerCase().includes(searchQuery.toLowerCase());
            const matchesStatus =
              statusFilter === "all" ||
              (statusFilter === "in_progress"
                ? r.status === "in_progress"
                : r.conclusion === statusFilter);
            return matchesBranch && matchesSearch && matchesStatus;
          }).length === 0 && !loading ? (
            <div className="py-32 flex flex-col items-center justify-center opacity-40">
              <GithubOutlined className="text-2xl mb-3 text-zed-muted" />
              <span className="text-xs font-medium text-zed-text dark:text-zed-dark-text">
                No workflows found
              </span>
            </div>
          ) : (
            <div className="flex flex-col">
              {runs
                .filter((r) => {
                  const matchesBranch =
                    !filterByBranch || r.head_branch === currentBranch;
                  const matchesSearch =
                    searchQuery === "" ||
                    r.display_title
                      .toLowerCase()
                      .includes(searchQuery.toLowerCase()) ||
                    r.name.toLowerCase().includes(searchQuery.toLowerCase());
                  const matchesStatus =
                    statusFilter === "all" ||
                    (statusFilter === "in_progress"
                      ? r.status === "in_progress"
                      : r.conclusion === statusFilter);
                  return matchesBranch && matchesSearch && matchesStatus;
                })
                .map((run) => {
                  const duration = moment.duration(
                    moment(run.updated_at).diff(moment(run.created_at)),
                  );
                  const durationString =
                    duration.asSeconds() < 60
                      ? `${Math.floor(duration.asSeconds())}s`
                      : `${Math.floor(duration.asMinutes())}m ${duration.seconds()}s`;

                  const isExpanded = expandedRunId === run.id;
                  const jobs = jobsByRun[run.id];
                  const failed = isFailedConclusion(run.conclusion);
                  const isAnalyzingThis = analyzingRunId === run.id;

                  return (
                    <div
                      key={run.id}
                      className="border-b border-zed-border/30 dark:border-zed-dark-border/30"
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={() => toggleRun(run)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleRun(run);
                          }
                        }}
                        className="flex items-center px-6 py-3 hover:bg-zed-element/20 dark:hover:bg-zed-dark-element/20 cursor-pointer group transition-colors relative focus:outline-none focus-visible:ring-1 focus-visible:ring-zed-accent/50"
                      >
                        {/* Status Strip */}
                        <div
                          className={`absolute left-0 top-2 bottom-2 w-0.5 rounded-full ${getStatusColor(run.status, run.conclusion)} opacity-60`}
                        />

                        {/* Status Icon */}
                        <div className="w-8 shrink-0 flex items-center justify-start ml-2">
                          {getStatusIcon(run.status, run.conclusion)}
                        </div>

                        {/* Activity Info */}
                        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                          <div className="text-sm font-medium text-zed-text dark:text-zed-dark-text truncate leading-snug">
                            {run.display_title}
                          </div>
                          <div className="flex items-center gap-2 text-zed-muted dark:text-zed-dark-muted text-[10px] opacity-60">
                            <span className="font-bold uppercase tracking-tight">
                              {run.name} #{run.run_number}:
                            </span>
                            <span>by {run.actor.login}</span>
                            <span>•</span>
                            <span className="flex items-center gap-1">
                              <span className="opacity-50">on</span>
                              {run.head_branch?.startsWith("v") ? (
                                <TagOutlined className="text-[8px] opacity-80" />
                              ) : (
                                <BranchesOutlined className="text-[8px] opacity-80" />
                              )}
                              <span className="text-zed-text dark:text-zed-dark-text font-medium">
                                {run.head_branch}
                              </span>
                            </span>
                            <span>•</span>
                            <span className="flex items-center gap-1">
                              <span className="opacity-50">commit</span>
                              <span className="font-mono text-zed-text dark:text-zed-dark-text opacity-80">
                                {run.head_sha.substring(0, 7)}
                              </span>
                            </span>
                          </div>
                        </div>

                        {/* Timing Content */}
                        <div className="flex items-center gap-4 text-right shrink-0">
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="text-[10px] font-mono text-zed-text dark:text-zed-dark-text opacity-80">
                              {durationString}
                            </div>
                            <div className="text-[10px] text-zed-muted dark:text-zed-dark-muted">
                              {moment(run.created_at).fromNow()}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {failed && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleAnalyzeFailure(run);
                                }}
                                disabled={analyzingRunId !== null}
                                title="Analyze failure with Mycelia"
                                aria-label={`Analyze failure for ${run.display_title} with Mycelia`}
                                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-sm text-[9px] font-bold uppercase tracking-wider text-red-500 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                {isAnalyzingThis && showAnalyzeLoading ? (
                                  <SyncOutlined spin className="text-[10px]" />
                                ) : (
                                  <MyceliaIcon className="w-3 h-3" />
                                )}
                                <span>
                                  {isAnalyzingThis
                                    ? showAnalyzeLoading
                                      ? "Analyzing..."
                                      : "Analyzing"
                                    : "Analyze"}
                                </span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                window.gitcanopyAPI.openExternal(run.html_url);
                              }}
                              title="Open run on GitHub"
                              aria-label={`Open ${run.display_title} on GitHub`}
                              className="p-1.5 rounded-sm text-zed-muted dark:text-zed-dark-muted hover:text-zed-text dark:hover:text-zed-dark-text hover:bg-zed-element dark:hover:bg-zed-dark-element transition-colors"
                            >
                              <ExportOutlined className="text-xs" />
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleRun(run);
                              }}
                              title={isExpanded ? "Hide jobs" : "Show jobs"}
                              aria-label={
                                isExpanded
                                  ? `Hide jobs for ${run.display_title}`
                                  : `Show jobs for ${run.display_title}`
                              }
                              className="p-1.5 rounded-sm text-zed-muted dark:text-zed-dark-muted hover:text-zed-text dark:hover:text-zed-dark-text hover:bg-zed-element dark:hover:bg-zed-dark-element transition-colors"
                            >
                              <DownOutlined
                                className={`text-[10px] transition-transform ${isExpanded ? "rotate-180" : ""}`}
                              />
                            </button>
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="px-6 pt-3 pb-4 bg-zed-element/10 dark:bg-zed-dark-element/10 border-t border-zed-border/20 dark:border-zed-dark-border/20">
                          {jobsLoadingRunId === run.id ? (
                            showJobsLoading ? (
                              <div className="flex items-center gap-2 py-3 text-[10px] font-mono uppercase tracking-wider text-zed-muted dark:text-zed-dark-muted">
                                <SyncOutlined spin className="text-[10px]" />
                                Loading jobs...
                              </div>
                            ) : null
                          ) : jobsErrors[run.id] ? (
                            <div className="flex items-center justify-between gap-3 py-2">
                              <span className="text-[11px] text-red-500">
                                {jobsErrors[run.id]}
                              </span>
                              <button
                                type="button"
                                onClick={() => void loadJobs(run.id)}
                                className="text-[9px] font-bold uppercase tracking-wider text-zed-muted hover:text-zed-text transition-colors"
                              >
                                Retry
                              </button>
                            </div>
                          ) : jobs && jobs.length > 0 ? (
                            <div className="flex flex-col gap-3">
                              {jobs.map((job) => (
                                <div
                                  key={job.id}
                                  className="rounded-sm border border-zed-border/40 dark:border-zed-dark-border/40 bg-zed-bg/60 dark:bg-zed-dark-bg/40"
                                >
                                  <div className="flex items-center gap-2 px-3 py-2">
                                    <span className="shrink-0">
                                      {getStatusIcon(job.status, job.conclusion)}
                                    </span>
                                    <span className="text-[11px] font-medium text-zed-text dark:text-zed-dark-text truncate flex-1">
                                      {job.name}
                                    </span>
                                    <span className="text-[10px] font-mono text-zed-muted dark:text-zed-dark-muted opacity-70 shrink-0">
                                      {formatRunDuration(
                                        job.started_at,
                                        job.completed_at,
                                      )}
                                    </span>
                                    {job.html_url && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          window.gitcanopyAPI.openExternal(
                                            job.html_url,
                                          )
                                        }
                                        title="Open job logs on GitHub"
                                        aria-label={`Open logs for ${job.name} on GitHub`}
                                        className="p-1 rounded-sm text-zed-muted hover:text-zed-text dark:hover:text-zed-dark-text transition-colors shrink-0"
                                      >
                                        <ExportOutlined className="text-[10px]" />
                                      </button>
                                    )}
                                  </div>
                                  <div className="grid grid-cols-1 md:grid-cols-[minmax(190px,260px)_minmax(0,1fr)] border-t border-zed-border/30 dark:border-zed-dark-border/30">
                                    <div className="min-w-0 flex flex-col md:border-r border-zed-border/30 dark:border-zed-dark-border/30">
                                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-zed-border/30 dark:border-zed-dark-border/30">
                                        <span className="text-[9px] font-bold uppercase tracking-widest text-zed-muted dark:text-zed-dark-muted">
                                          Steps
                                        </span>
                                        <span className="text-[9px] font-mono text-zed-muted dark:text-zed-dark-muted opacity-70">
                                          {job.steps.length}
                                        </span>
                                      </div>
                                      <div className="px-3 py-2 flex flex-col gap-1">
                                        {job.steps.length > 0 ? (
                                          job.steps.map((step, stepIndex) => {
                                            const stepFailed =
                                              isFailedConclusion(
                                                step.conclusion,
                                              );
                                            return (
                                              <div
                                                key={`${job.id}-${step.number}-${stepIndex}`}
                                                className={`flex items-center gap-2 text-[10px] ${
                                                  stepFailed
                                                    ? "text-red-500 font-medium"
                                                    : "text-zed-muted dark:text-zed-dark-muted"
                                                }`}
                                              >
                                                <span className="shrink-0 scale-90">
                                                  {getStatusIcon(
                                                    step.status,
                                                    step.conclusion,
                                                  )}
                                                </span>
                                                <span className="truncate flex-1">
                                                  {step.name}
                                                </span>
                                                <span className="font-mono opacity-60 shrink-0">
                                                  {formatRunDuration(
                                                    step.started_at,
                                                    step.completed_at,
                                                  )}
                                                </span>
                                              </div>
                                            );
                                          })
                                        ) : (
                                          <span className="text-[10px] text-zed-muted dark:text-zed-dark-muted opacity-60">
                                            No steps recorded.
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    <JobLogPanel
                                      job={job}
                                      state={jobLogs[job.id]}
                                      onLoad={() => void loadJobLogs(job.id)}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : jobs ? (
                            <div className="py-2 text-[11px] text-zed-muted dark:text-zed-dark-muted opacity-60">
                              No jobs found for this run.
                            </div>
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>

      <Modal
        title={null}
        open={isAnalysisModalOpen}
        onCancel={() => setIsAnalysisModalOpen(false)}
        footer={null}
        centered
        width={720}
        classNames={{
          content:
            "p-0 overflow-hidden bg-zed-bg dark:bg-zed-dark-surface rounded-lg border border-zed-border dark:border-zed-dark-border shadow-2xl",
        }}
      >
        <div className="flex flex-col max-h-[80vh]">
          <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-zed-border dark:border-zed-dark-border shrink-0">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-8 h-8 rounded-sm bg-zed-element dark:bg-zed-dark-element flex items-center justify-center shrink-0">
                <MyceliaIcon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-black uppercase tracking-[0.2em] text-zed-text dark:text-zed-dark-text">
                  Mycelia CI Triage
                </div>
                <div className="text-xs text-zed-muted dark:text-zed-dark-muted truncate mt-1">
                  {analysisRun
                    ? `${analysisRun.name} #${analysisRun.run_number} · ${analysisRun.head_branch}`
                    : "Workflow failure analysis"}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsAnalysisModalOpen(false)}
              aria-label="Close analysis"
              className="p-1.5 rounded-sm text-zed-muted hover:text-zed-text dark:hover:text-zed-dark-text hover:bg-zed-element dark:hover:bg-zed-dark-element transition-colors shrink-0"
            >
              <CloseOutlined className="text-xs" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {analysisResult && (
              <>
                <div className="flex flex-wrap gap-2">
                  {analysisResult.jobs.map((job) => (
                    <div
                      key={job.id}
                      className="rounded-sm border border-zed-border dark:border-zed-dark-border bg-zed-element/30 dark:bg-zed-dark-element/30 px-3 py-2 max-w-full"
                    >
                      <div className="text-[11px] font-medium text-zed-text dark:text-zed-dark-text truncate">
                        {job.name}
                      </div>
                      <div className="text-[10px] text-red-500 mt-0.5 break-words">
                        {job.failedSteps.length > 0
                          ? `Failed: ${job.failedSteps.join(", ")}`
                          : "Failed job"}
                      </div>
                      <div className="text-[10px] text-zed-muted dark:text-zed-dark-muted mt-0.5">
                        {job.logsIncluded
                          ? "Logs included"
                          : job.logNote || "Logs unavailable"}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="markdown-content text-sm leading-relaxed text-zed-text dark:text-zed-dark-text">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {analysisResult.analysis}
                  </ReactMarkdown>
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 px-6 py-3 border-t border-zed-border dark:border-zed-dark-border shrink-0">
            <span className="text-[10px] text-zed-muted dark:text-zed-dark-muted leading-snug">
              CI logs are treated as untrusted evidence. Review suggestions before applying.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {analysisRun && (
                <button
                  type="button"
                  onClick={() =>
                    window.gitcanopyAPI.openExternal(analysisRun.html_url)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-zed-muted hover:text-zed-text dark:hover:text-zed-dark-text transition-colors"
                >
                  <ExportOutlined className="text-[10px]" />
                  GitHub
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsAnalysisModalOpen(false)}
                className="px-4 py-1.5 bg-zed-accent hover:opacity-90 text-white text-[10px] font-bold uppercase tracking-widest rounded-sm transition-all"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        title={null}
        open={isDisconnectModalVisible}
        onCancel={() => setIsDisconnectModalVisible(false)}
        footer={null}
        centered
        width={400}
        classNames={{
          content:
            "p-0 overflow-hidden bg-zed-bg dark:bg-zed-dark-surface rounded-lg border border-zed-border dark:border-zed-dark-border shadow-2xl",
        }}
      >
        <div className="p-6">
          <h3 className="text-[10px] font-bold text-zed-text dark:text-zed-dark-text uppercase tracking-widest mb-4">
            Disconnect GitHub?
          </h3>

          <p className="text-xs text-zed-muted dark:text-zed-dark-muted mb-8 leading-relaxed">
            This will remove your Personal Access Token from local settings. You
            will need to reconnect to view workflow runs.
          </p>

          <div className="flex justify-end gap-2">
            <button
              onClick={() => setIsDisconnectModalVisible(false)}
              className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-zed-muted hover:text-zed-text transition-colors"
            >
              Cancel
            </button>

            <button
              onClick={handleDisconnect}
              className="px-4 py-1.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-500 text-[10px] font-bold uppercase tracking-widest rounded-sm transition-all"
            >
              Disconnect
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
