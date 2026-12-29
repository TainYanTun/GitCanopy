import { describe, expect, test } from "bun:test";
import { GitHubService, FetchLike } from "./github-service";

function makeService(
  fetchImpl: FetchLike,
  options: {
    remoteUrl?: string;
    settings?: Record<string, any>;
  } = {},
) {
  const git = {
    getRemoteUrl: async () => options.remoteUrl ?? "https://github.com/acme/widgets.git",
  };
  const settings = {
    getSettings: async () => options.settings ?? { githubToken: "ghp_test" },
  };
  return new GitHubService(git as any, settings as any, fetchImpl);
}

function response(
  status: number,
  body: any,
  headers: Record<string, string> = {},
  kind: "json" | "text" = "json",
) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

describe("GitHubService.getWorkflowRunJobs", () => {
  test("maps jobs and steps from the GitHub API", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    const fetchImpl: FetchLike = async (url, init) => {
      capturedUrl = url;
      capturedAuth = init.headers.Authorization;
      return response(200, {
        jobs: [
          {
            id: 71,
            run_id: 42,
            name: "build",
            status: "completed",
            conclusion: "failure",
            started_at: "2026-12-29T10:00:00Z",
            completed_at: "2026-12-29T10:02:00Z",
            html_url: "https://github.com/acme/widgets/actions/runs/42/job/71",
            steps: [
              {
                name: "Checkout",
                status: "completed",
                conclusion: "success",
                number: 1,
                started_at: "2026-12-29T10:00:00Z",
                completed_at: "2026-12-29T10:00:05Z",
              },
              {
                name: "Run tests",
                status: "completed",
                conclusion: "failure",
                number: 2,
              },
              { name: "Unexpected status", status: "weird" },
            ],
          },
        ],
      });
    };

    const service = makeService(fetchImpl);
    const jobs = await service.getWorkflowRunJobs("/repo", 42);

    expect(capturedUrl).toBe(
      "https://api.github.com/repos/acme/widgets/actions/runs/42/jobs?per_page=100",
    );
    expect(capturedAuth).toBe("Bearer ghp_test");
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe(71);
    expect(jobs[0].name).toBe("build");
    expect(jobs[0].conclusion).toBe("failure");
    expect(jobs[0].steps).toHaveLength(3);
    expect(jobs[0].steps[1]).toEqual({
      name: "Run tests",
      status: "completed",
      conclusion: "failure",
      number: 2,
    });
    expect(jobs[0].steps[2].status).toBe("queued");
    expect(jobs[0].steps[2].conclusion).toBeNull();
    expect(jobs[0].steps[2].number).toBe(3);
  });

  test("rejects invalid run IDs without calling the API", async () => {
    let calls = 0;
    const service = makeService(async () => {
      calls += 1;
      return response(200, { jobs: [] });
    });

    await expect(service.getWorkflowRunJobs("/repo", 0)).rejects.toThrow("Invalid workflow run ID");
    await expect(service.getWorkflowRunJobs("/repo", 1.5)).rejects.toThrow(
      "Invalid workflow run ID",
    );
    expect(calls).toBe(0);
  });

  test("requires a configured token and GitHub remote", async () => {
    const noToken = makeService(async () => response(200, { jobs: [] }), {
      settings: { githubToken: undefined },
    });
    await expect(noToken.getWorkflowRunJobs("/repo", 42)).rejects.toThrow(
      "GitHub Personal Access Token not configured",
    );

    const nonGitHub = makeService(async () => response(200, { jobs: [] }), {
      remoteUrl: "https://gitlab.com/acme/widgets.git",
    });
    await expect(nonGitHub.getWorkflowRunJobs("/repo", 42)).rejects.toThrow(
      "not connected to a GitHub remote",
    );
  });
});

describe("GitHubService.getWorkflowJobLogs", () => {
  test("follows the signed redirect without forwarding the GitHub token", async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return response(302, "", {
          location:
            "https://pipelines.actions.githubusercontent.com/logs/abc?token=signed",
        });
      }
      return response(
        200,
        "\u001B[31mFAIL\u001B[0m\u001B]8;;https://example.com\u0007link\u001B]8;;\u0007\nline\0\r\nnext",
        {},
        "text",
      );
    };

    const service = makeService(fetchImpl);
    const logs = await service.getWorkflowJobLogs("/repo", 71);

    expect(logs).toBe("FAILlink\nline\nnext");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(
      "https://api.github.com/repos/acme/widgets/actions/jobs/71/logs",
    );
    expect(calls[0].init.headers.Authorization).toBe("Bearer ghp_test");
    expect(calls[0].init.redirect).toBe("manual");
    expect(calls[1].url).toBe(
      "https://pipelines.actions.githubusercontent.com/logs/abc?token=signed",
    );
    expect(calls[1].init.headers.Authorization).toBeUndefined();
  });

  test("resolves relative redirect locations against the logs API URL", async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push(url);
      if (calls.length === 1) {
        return response(302, "", { location: "/download/logs/71?sig=abc" });
      }
      expect(init.headers.Authorization).toBeUndefined();
      return response(200, "relative redirect log", {}, "text");
    };

    const service = makeService(fetchImpl);
    const logs = await service.getWorkflowJobLogs("/repo", 71);

    expect(logs).toBe("relative redirect log");
    expect(calls[1]).toBe(
      "https://api.github.com/download/logs/71?sig=abc",
    );
  });

  test("keeps the tail of oversized logs", async () => {
    const huge = `start-${"x".repeat(250_000)}-tail`;
    const fetchImpl: FetchLike = async () =>
      response(200, huge, {}, "text");
    const service = makeService(fetchImpl);

    const logs = await service.getWorkflowJobLogs("/repo", 71);
    expect(logs.startsWith("[earlier log output truncated]\n")).toBe(true);
    expect(logs.endsWith("-tail")).toBe(true);
    expect(logs.length).toBeLessThan(210_000);
  });

  test("reports expired, missing, and insecure log responses", async () => {
    const expired = makeService(async () => response(410, "gone", {}, "text"));
    await expect(expired.getWorkflowJobLogs("/repo", 71)).rejects.toThrow(
      "expired or are not ready",
    );

    const missing = makeService(async () => response(404, "missing", {}, "text"));
    await expect(missing.getWorkflowJobLogs("/repo", 71)).rejects.toThrow("were not found");

    const insecure = makeService(async () =>
      response(302, "", { location: "http://example.com/logs" }),
    );
    await expect(insecure.getWorkflowJobLogs("/repo", 71)).rejects.toThrow(
      "insecure connection",
    );
  });
});
