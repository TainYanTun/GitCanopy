import fetch from "node-fetch";
import { GitService } from "./git-service";
import { SettingsService } from "./settings-service";
import { logError } from "./logger-service";
import {
  WorkflowConclusion,
  WorkflowJobStatus,
  WorkflowRun,
  WorkflowRunJob,
  WorkflowRunStep,
} from "../../shared/types";

export type FetchLike = (url: string, init?: any) => Promise<any>;

const MAX_LOG_CHARS = 200_000;

const JOB_STATUSES: ReadonlyArray<WorkflowJobStatus> = [
  "queued",
  "in_progress",
  "completed",
  "waiting",
  "pending",
  "requested",
];

const CONCLUSIONS: ReadonlyArray<string> = [
  "success",
  "failure",
  "cancelled",
  "skipped",
  "timed_out",
  "action_required",
  "neutral",
  "stale",
];

function normalizeJobStatus(value: unknown): WorkflowJobStatus {
  return typeof value === "string" && (JOB_STATUSES as readonly string[]).includes(value)
    ? (value as WorkflowJobStatus)
    : "queued";
}

function normalizeConclusion(value: unknown): WorkflowConclusion {
  return typeof value === "string" && CONCLUSIONS.includes(value)
    ? (value as WorkflowConclusion)
    : null;
}

export class GitHubService {
  private remoteUrlCache: Map<string, string | null> = new Map();
  private nonGitHubRepos: Set<string> = new Set();

  constructor(
    private gitService: GitService,
    private settingsService: SettingsService,
    private fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {
    // Services are initialized via parameter properties
  }

  async validateGitHubToken(token: string): Promise<boolean> {
    try {
      await this.fetchWithAuth("https://api.github.com/user", token);
      // Clear negative caches when a token is validated to allow recovery
      this.nonGitHubRepos.clear();
      this.remoteUrlCache.clear();
      return true;
    } catch (error) {
      logError("GitHubService", `Token validation failed: ${error}`);
      return false;
    }
  }

  async getWorkflowRuns(repoPath: string, branchName?: string): Promise<WorkflowRun[]> {
    const settings = await this.settingsService.getSettings();
    if (!settings.githubToken) {
      return [];
    }

    try {
      const repoInfo = await this.resolveRepo(repoPath);
      if (!repoInfo) return [];

      // Construct API URL with branch filtering for accuracy
      let apiUrl = `https://api.github.com/repos/${repoInfo.owner}/${repoInfo.repo}/actions/runs?per_page=50`;
      if (branchName) {
        apiUrl += `&branch=${encodeURIComponent(branchName)}`;
      }

      const response = await this.fetchWithAuth(apiUrl, settings.githubToken);
      if (!response || !response.workflow_runs) return [];

      return response.workflow_runs.map((run: any) => {
        // High-fidelity title resolution: Prefer commit message for build/release workflows
        const isGenericTitle = !run.display_title || run.display_title === run.name || run.display_title.includes('.yml');
        const commitMessage = run.head_commit?.message;
        const displayTitle = (isGenericTitle && commitMessage) ? commitMessage.split('\n')[0] : (run.display_title || run.name);

        return {
          id: run.id,
          name: run.name,
          head_branch: run.head_branch,
          head_sha: run.head_sha,
          status: run.status,
          conclusion: run.conclusion,
          html_url: run.html_url,
          created_at: run.created_at,
          updated_at: run.updated_at,
          run_number: run.run_number,
          event: run.event,
          display_title: displayTitle,
          head_commit: run.head_commit ? {
            id: run.head_commit.id,
            message: run.head_commit.message,
            timestamp: run.head_commit.timestamp,
            author: {
              name: run.head_commit.author?.name || "Unknown",
              email: run.head_commit.author?.email || ""
            }
          } : undefined,
          actor: {
            login: run.actor?.login || "github-actions"
          }
        };
      });

    } catch (error: any) {
      const status = error.message?.match(/\((\d+)\)/)?.[1];

      if (status === "401" || status === "403") {
        // Auth issues should be reported to the user, not blacklisted as "non-github"
        throw error;
      }

      if (status === "404") {
        // Only blacklist on 404 if we're sure the token is valid (token validation happens elsewhere)
        this.nonGitHubRepos.add(repoPath);
      }

      console.error("GitHub API Error:", error);
      return [];
    }
  }

  async getWorkflowRunJobs(repoPath: string, runId: number): Promise<WorkflowRunJob[]> {
    if (!Number.isInteger(runId) || runId <= 0) {
      throw new Error("Invalid workflow run ID.");
    }

    const { token, owner, repo } = await this.requireRepoContext(repoPath);
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=100`;
    const data = await this.fetchWithAuth(apiUrl, token);
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];

    return jobs
      .filter((job: any) => Number.isFinite(Number(job?.id)))
      .map((job: any) => this.mapJob(job, runId));
  }

  /**
   * Fetches the plain-text log for one job. GitHub redirects the API request
   * to a short-lived signed URL; the token is only sent to api.github.com.
   */
  async getWorkflowJobLogs(repoPath: string, jobId: number): Promise<string> {
    if (!Number.isInteger(jobId) || jobId <= 0) {
      throw new Error("Invalid workflow job ID.");
    }

    const { token, owner, repo } = await this.requireRepoContext(repoPath);
    const logsUrl = `https://api.github.com/repos/${owner}/${repo}/actions/jobs/${jobId}/logs`;

    const initialResponse = await this.fetchImpl(logsUrl, {
      method: "GET",
      redirect: "manual",
      headers: this.authHeaders(token),
    });

    let logResponse = initialResponse;
    if (initialResponse.status >= 300 && initialResponse.status < 400) {
      const location =
        initialResponse.headers?.get?.("location") ?? initialResponse.headers?.location;
      if (!location || typeof location !== "string") {
        throw new Error(
          `GitHub Actions logs redirect (${initialResponse.status}) did not include a download location.`,
        );
      }

      let downloadUrl: URL;
      try {
        downloadUrl = new URL(location, logsUrl);
      } catch {
        throw new Error("GitHub Actions logs redirect returned an invalid URL.");
      }
      if (downloadUrl.protocol !== "https:") {
        throw new Error("Refusing to download GitHub Actions logs over an insecure connection.");
      }

      // Signed download URL: do not forward the GitHub token.
      logResponse = await this.fetchImpl(downloadUrl.toString(), {
        method: "GET",
        headers: {
          "User-Agent": "GitCanopy",
          "Accept": "text/plain, */*",
          "Accept-Encoding": "identity",
        },
      });
    }

    if (!logResponse.ok) {
      if (logResponse.status === 410) {
        throw new Error("GitHub Actions logs have expired or are not ready yet.");
      }
      if (logResponse.status === 404) {
        throw new Error("GitHub Actions logs were not found for this job.");
      }
      throw new Error(`GitHub Actions logs unavailable (${logResponse.status}).`);
    }

    const raw = await logResponse.text();
    return this.prepareLogText(typeof raw === "string" ? raw : "");
  }

  private async requireRepoContext(
    repoPath: string,
  ): Promise<{ token: string; owner: string; repo: string }> {
    const settings = await this.settingsService.getSettings();
    if (!settings.githubToken) {
      throw new Error("GitHub Personal Access Token not configured.");
    }

    const repoInfo = await this.resolveRepo(repoPath);
    if (!repoInfo) {
      throw new Error("This repository is not connected to a GitHub remote.");
    }

    return { token: settings.githubToken, ...repoInfo };
  }

  private async resolveRepo(
    repoPath: string,
  ): Promise<{ owner: string; repo: string } | null> {
    let remoteUrl = this.remoteUrlCache.get(repoPath);

    if (remoteUrl === undefined) {
      const fetchedUrl = await this.getRemoteUrl(repoPath);

      if (!fetchedUrl || !this.isGitHubUrl(fetchedUrl)) {
        this.remoteUrlCache.set(repoPath, null);
        this.nonGitHubRepos.add(repoPath);
        return null;
      }

      remoteUrl = fetchedUrl;
      this.remoteUrlCache.set(repoPath, fetchedUrl);
      this.nonGitHubRepos.delete(repoPath);
    }

    if (!remoteUrl) return null;
    return this.parseRepoInfo(remoteUrl);
  }

  private mapJob(job: any, fallbackRunId: number): WorkflowRunJob {
    const steps: WorkflowRunStep[] = Array.isArray(job?.steps)
      ? job.steps.map((step: any, index: number) => ({
          name: typeof step?.name === "string" ? step.name : `Step ${index + 1}`,
          status: normalizeJobStatus(step?.status),
          conclusion: normalizeConclusion(step?.conclusion),
          number:
            typeof step?.number === "number" && Number.isFinite(step.number)
              ? step.number
              : index + 1,
          ...(typeof step?.started_at === "string" ? { started_at: step.started_at } : {}),
          ...(typeof step?.completed_at === "string" ? { completed_at: step.completed_at } : {}),
        }))
      : [];

    const runId = Number(job?.run_id);

    return {
      id: Number(job.id),
      run_id: Number.isFinite(runId) ? runId : fallbackRunId,
      name: typeof job?.name === "string" ? job.name : "Unnamed job",
      status: normalizeJobStatus(job?.status),
      conclusion: normalizeConclusion(job?.conclusion),
      ...(typeof job?.started_at === "string" ? { started_at: job.started_at } : {}),
      ...(typeof job?.completed_at === "string" ? { completed_at: job.completed_at } : {}),
      html_url: typeof job?.html_url === "string" ? job.html_url : "",
      steps,
    };
  }

  private prepareLogText(raw: string): string {
    const cleaned = raw
      // Strip OSC hyperlinks and ANSI color/control sequences from CI output.
      // eslint-disable-next-line no-control-regex
      .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, "")
      // eslint-disable-next-line no-control-regex
      .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")
      .split(String.fromCharCode(0))
      .join("")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .trim();

    if (cleaned.length <= MAX_LOG_CHARS) return cleaned;
    return `[earlier log output truncated]\n${cleaned.slice(-MAX_LOG_CHARS)}`;
  }

  private isGitHubUrl(url: string): boolean {
    try {
      const lower = url.toLowerCase().trim();

      // Handle SSH format: git@github.com:owner/repo
      if (lower.startsWith("git@github.com:")) {
        return true;
      }

      // Handle standard URL formats
      const parsed = new URL(url);
      return parsed.hostname === "github.com";
    } catch {
      // If URL parsing fails, check if it's a valid git SSH short-format manually
      return /^git@github\.com:[\w.-]+\/[\w.-]+(?:\.git)?$/.test(url.trim());
    }
  }

  private async getRemoteUrl(repoPath: string): Promise<string | null> {
    try {
      return await this.gitService.getRemoteUrl(repoPath);
    } catch {
      return null;
    }
  }

  private parseRepoInfo(remoteUrl: string): { owner: string; repo: string } | null {
    try {
      const url = remoteUrl.trim();

      // 1. Handle HTTPS/Standard URLs
      if (url.startsWith("http") || url.startsWith("git://") || url.startsWith("ssh://")) {
        const urlObj = new URL(url.startsWith("git@") ? `ssh://${url}` : url);
        if (urlObj.hostname !== "github.com") return null;

        const parts = urlObj.pathname.split("/").filter(Boolean);
        if (parts.length >= 2) {
          const owner = parts[parts.length - 2];
          const repo = parts[parts.length - 1].replace(/\.git$/, "");
          return { owner, repo };
        }
      }

      // 2. Handle SSH short format: git@github.com:owner/repo.git
      if (url.startsWith("git@github.com:")) {
        const pathPart = url.substring("git@github.com:".length);
        const [owner, repoWithGit] = pathPart.split("/");
        if (owner && repoWithGit) {
          const repo = repoWithGit.replace(/\.git$/, "");
          return { owner, repo };
        }
      }
    } catch (e) {
      logError("GitHubService", `Failed to parse remote URL: ${remoteUrl}`);
    }
    return null;
  }

  private authHeaders(token: string): Record<string, string> {
    return {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/vnd.github+json",
      "User-Agent": "GitCanopy",
      // Disable compression to prevent ERR_STREAM_PREMATURE_CLOSE from node-fetch Gunzip
      "Accept-Encoding": "identity",
    };
  }

  private async fetchWithAuth(url: string, token: string, retries = 3): Promise<any> {
    const delay = (ms: number) => new Promise((res) => setTimeout(res, ms));

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await this.fetchImpl(url, {
          method: "GET",
          headers: this.authHeaders(token),
        });

        if (!response.ok) {
          throw new Error(`GitHub API error (${response.status})`);
        }

        return await response.json();
      } catch (err: any) {
        const isStreamError =
          err?.code === "ERR_STREAM_PREMATURE_CLOSE" ||
          err?.type === "system" ||
          err?.message?.includes("Premature close");

        if (isStreamError && attempt < retries) {
          // Exponential backoff: 500ms, 1000ms, ...
          await delay(500 * attempt);
          continue;
        }

        throw err;
      }
    }
  }
}
