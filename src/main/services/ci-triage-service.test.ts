import { describe, expect, test } from "bun:test";
import { CiTriageService } from "./ci-triage-service";
import type { WorkflowRun, WorkflowRunJob } from "../../shared/types";

const run: WorkflowRun = {
  id: 42,
  name: "CI",
  head_branch: "main",
  head_sha: "abcdef1234567890",
  status: "completed",
  conclusion: "failure",
  html_url: "https://github.com/acme/widgets/actions/runs/42",
  created_at: "2026-12-29T10:00:00Z",
  updated_at: "2026-12-29T10:02:00Z",
  run_number: 12,
  event: "push",
  display_title: "Fix build",
  actor: { login: "alice" },
};

function job(overrides: Partial<WorkflowRunJob> = {}): WorkflowRunJob {
  return {
    id: 71,
    run_id: 42,
    name: "build",
    status: "completed",
    conclusion: "failure",
    html_url: "https://github.com/acme/widgets/actions/runs/42/job/71",
    steps: [
      {
        name: "Checkout",
        status: "completed",
        conclusion: "success",
        number: 1,
      },
      {
        name: "Run tests",
        status: "completed",
        conclusion: "failure",
        number: 2,
      },
    ],
    ...overrides,
  };
}

describe("CiTriageService", () => {
  test("collects failed jobs and their logs, then returns analysis", async () => {
    const logRequests: number[] = [];
    const contexts: any[] = [];
    const service = new CiTriageService(
      {
        getWorkflowRunJobs: async () => [
          job(),
          job({ id: 72, name: "lint", conclusion: "success" }),
          job({
            id: 73,
            name: "e2e",
            conclusion: "timed_out",
            html_url: "https://github.com/acme/widgets/actions/runs/42/job/73",
            steps: [],
          }),
        ],
        getWorkflowJobLogs: async (_repo, jobId) => {
          logRequests.push(jobId);
          if (jobId === 73) throw new Error("logs expired");
          return "test failed: expected 1 got 2";
        },
      } as any,
      {
        analyzeCiFailure: async (context: any) => {
          contexts.push(context);
          return "## Likely root cause\nAssertion mismatch.";
        },
      } as any,
    );

    const result = await service.analyzeFailure(
      "/repo",
      run,
      "key",
      "openai",
      "gpt-6.2-sol",
    );

    expect(logRequests).toEqual([71, 73]);
    expect(contexts).toHaveLength(1);
    expect(contexts[0].run).toMatchObject({
      id: 42,
      name: "CI",
      runNumber: 12,
      branch: "main",
      commitSha: "abcdef1234567890",
      title: "Fix build",
    });
    expect(contexts[0].jobs.map((j: any) => j.name)).toEqual(["build", "e2e"]);
    expect(contexts[0].jobs[0].failedSteps).toEqual(["Run tests"]);
    expect(contexts[0].jobs[0].logExcerpt).toContain("expected 1 got 2");
    expect(contexts[0].jobs[1].logExcerpt).toBeUndefined();
    expect(contexts[0].jobs[1].logNote).toBe("logs expired");

    expect(result.analysis).toContain("Assertion mismatch");
    expect(result.jobs).toEqual([
      {
        id: 71,
        name: "build",
        html_url: "https://github.com/acme/widgets/actions/runs/42/job/71",
        failedSteps: ["Run tests"],
        logsIncluded: true,
      },
      {
        id: 73,
        name: "e2e",
        html_url: "https://github.com/acme/widgets/actions/runs/42/job/73",
        failedSteps: [],
        logsIncluded: false,
        logNote: "logs expired",
      },
    ]);
  });

  test("rejects runs with no failed jobs and does not call the AI", async () => {
    let aiCalls = 0;
    const service = new CiTriageService(
      {
        getWorkflowRunJobs: async () => [
          job({ conclusion: "success" }),
          job({ id: 72, name: "pending", status: "in_progress", conclusion: null }),
        ],
        getWorkflowJobLogs: async () => "",
      } as any,
      {
        analyzeCiFailure: async () => {
          aiCalls += 1;
          return "should not run";
        },
      } as any,
    );

    await expect(
      service.analyzeFailure("/repo", run, "key", "gemini"),
    ).rejects.toThrow("no failed or timed-out jobs");
    expect(aiCalls).toBe(0);
  });

  test("caps analyzed jobs at three and notes empty logs", async () => {
    let analyzedJobs = 0;
    const service = new CiTriageService(
      {
        getWorkflowRunJobs: async () =>
          [1, 2, 3, 4].map((id) => job({ id, name: `job-${id}` })),
        getWorkflowJobLogs: async () => "   ",
      } as any,
      {
        analyzeCiFailure: async (context: any) => {
          analyzedJobs = context.jobs.length;
          return "done";
        },
      } as any,
    );

    const result = await service.analyzeFailure("/repo", run, "key", "claude");
    expect(analyzedJobs).toBe(3);
    expect(result.jobs).toHaveLength(3);
    expect(result.jobs.every((j) => !j.logsIncluded)).toBe(true);
    expect(result.jobs[0].logNote).toBe("The job log was empty.");
  });
});
