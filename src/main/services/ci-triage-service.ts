import {
  WorkflowFailureAnalysis,
  WorkflowRun,
} from "../../shared/types";
import {
  AiProvider,
  AiService,
  CiFailureContext,
} from "./ai-service";
import { GitHubService } from "./github-service";

const FAILED_JOB_CONCLUSIONS = new Set([
  "failure",
  "timed_out",
  "action_required",
]);
const FAILED_STEP_CONCLUSIONS = new Set(["failure", "timed_out"]);
const MAX_ANALYZED_JOBS = 3;

type GitHubActionsReader = Pick<
  GitHubService,
  "getWorkflowRunJobs" | "getWorkflowJobLogs"
>;

type AiFailureAnalyzer = Pick<AiService, "analyzeCiFailure">;

/**
 * Collects failed GitHub Actions jobs/logs and asks Mycelia for a triage
 * report. Log retrieval failures are reported per job so one expired log does
 * not block analysis of the remaining jobs.
 */
export class CiTriageService {
  constructor(
    private readonly githubService: GitHubActionsReader,
    private readonly aiService: AiFailureAnalyzer,
  ) {}

  async analyzeFailure(
    repoPath: string,
    run: WorkflowRun,
    apiKey: string,
    provider: AiProvider = "gemini",
    model?: string,
  ): Promise<WorkflowFailureAnalysis> {
    if (!run || !Number.isInteger(run.id) || run.id <= 0) {
      throw new Error("Invalid workflow run.");
    }

    const jobs = await this.githubService.getWorkflowRunJobs(repoPath, run.id);
    const failedJobs = jobs
      .filter(
        (job) =>
          job.conclusion !== null &&
          FAILED_JOB_CONCLUSIONS.has(job.conclusion),
      )
      .slice(0, MAX_ANALYZED_JOBS);

    if (failedJobs.length === 0) {
      throw new Error(
        "This workflow run has no failed or timed-out jobs to analyze.",
      );
    }

    const analyzed = await Promise.all(
      failedJobs.map(async (job) => {
        const failedSteps = job.steps
          .filter(
            (step) =>
              step.conclusion !== null &&
              FAILED_STEP_CONCLUSIONS.has(step.conclusion),
          )
          .map((step) => step.name);

        let logExcerpt: string | undefined;
        let logNote: string | undefined;

        try {
          const logs = await this.githubService.getWorkflowJobLogs(
            repoPath,
            job.id,
          );
          if (logs.trim()) {
            logExcerpt = logs;
          } else {
            logNote = "The job log was empty.";
          }
        } catch (error) {
          logNote =
            error instanceof Error ? error.message : "Logs unavailable.";
        }

        return { job, failedSteps, logExcerpt, logNote };
      }),
    );

    const context: CiFailureContext = {
      run: {
        id: run.id,
        name: run.name,
        runNumber: run.run_number,
        branch: run.head_branch,
        commitSha: run.head_sha,
        title: run.display_title,
        url: run.html_url,
      },
      jobs: analyzed.map(({ job, failedSteps, logExcerpt, logNote }) => ({
        id: job.id,
        name: job.name,
        conclusion: job.conclusion,
        failedSteps,
        ...(logExcerpt !== undefined ? { logExcerpt } : {}),
        ...(logNote ? { logNote } : {}),
      })),
    };

    const analysis = await this.aiService.analyzeCiFailure(
      context,
      apiKey,
      provider,
      model,
    );

    return {
      analysis,
      jobs: analyzed.map(({ job, failedSteps, logExcerpt, logNote }) => ({
        id: job.id,
        name: job.name,
        html_url: job.html_url,
        failedSteps,
        logsIncluded: Boolean(logExcerpt),
        ...(logNote ? { logNote } : {}),
      })),
    };
  }
}
