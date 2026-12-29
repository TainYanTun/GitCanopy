import { describe, expect, test } from "bun:test";
import { AiService, FetchLike } from "./ai-service";
import {
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
} from "../../shared/ai-models";

function jsonResponse(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const declarations = [
  {
    name: "list_issues",
    description: "List issues",
    parameters: {
      type: "OBJECT",
      properties: { project_id: { type: "STRING" } },
      required: ["project_id"],
    },
  },
];

describe("AiService model selection", () => {
  test("honors configured models, migrates retired IDs, and defaults per provider", () => {
    const service = new AiService();
    const normalize = (service as any).normalizeModel.bind(service);
    expect(normalize("gemini-3.5-flash-lite", "gemini")).toBe("gemini-3.5-flash-lite");
    expect(normalize("gemini-3.5-flash", "gemini")).toBe("gemini-3.5-flash");
    expect(normalize("gemini-3-flash-preview", "gemini")).toBe("gemini-3-flash-preview");
    expect(normalize(undefined, "gemini")).toBe(DEFAULT_GEMINI_MODEL);
    expect(normalize("   ", "gemini")).toBe(DEFAULT_GEMINI_MODEL);

    expect(normalize(undefined, "openai")).toBe(DEFAULT_OPENAI_MODEL);
    expect(normalize("gpt-4o", "openai")).toBe(DEFAULT_OPENAI_MODEL);
    expect(normalize("  gpt-6-luna  ", "openai")).toBe("gpt-6-luna");

    expect(normalize(undefined, "claude")).toBe(DEFAULT_CLAUDE_MODEL);
    expect(normalize("claude-3-5-sonnet-latest", "claude")).toBe(DEFAULT_CLAUDE_MODEL);
    expect(normalize("  claude-haiku-5-5  ", "claude")).toBe("claude-haiku-5-5");
  });
});

describe("AiService.runAgentCycle", () => {
  test("Gemini: sends selected model, context, and parses function calls", async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchMock: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { functionCall: { name: "list_issues", args: { project_id: "42" } } },
              ],
            },
          },
        ],
      });
    };
    const service = new AiService(fetchMock);

    const result = await service.runAgentCycle(
      "show issues",
      declarations,
      "gemini-key",
      "gemini",
      "gemini-3.6-flash",
      { context: JSON.stringify({ gitlabProjectId: "42" }), history: [{ role: "user", content: "earlier", timestamp: 1 }] },
    );

    expect(result.toolCall).toEqual({ name: "list_issues", args: { project_id: "42" } });
    expect(calls[0].url).toContain("/models/gemini-3.6-flash:generateContent");
    expect(calls[0].url).toContain("key=gemini-key");
    const body = JSON.parse(calls[0].init.body);
    expect(body.tools[0].functionDeclarations).toHaveLength(1);
    expect(body.systemInstruction.parts[0].text).toContain('GitLab Project ID: "42"');
    expect(body.contents[0]).toEqual({ role: "user", parts: [{ text: "earlier" }] });
  });

  test("Gemini: feeds previous tool results back via functionResponse", async () => {
    let capturedBody: any;
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: "There are no issues." }] } }],
      });
    };
    const service = new AiService(fetchMock);

    const result = await service.runAgentCycle("show issues", declarations, "key", "gemini", "gemini-2.5-flash", {
      toolExchanges: [
        {
          toolName: "list_issues",
          args: { project_id: "42" },
          result: { content: [{ type: "text", text: "[]" }] },
        },
      ],
    });

    expect(result.message).toBe("There are no issues.");
    const functionCallPart = capturedBody.contents.find((c: any) => c.parts?.[0]?.functionCall);
    const functionResponsePart = capturedBody.contents.find((c: any) => c.parts?.[0]?.functionResponse);
    expect(functionCallPart.parts[0].functionCall).toEqual({
      name: "list_issues",
      args: { project_id: "42" },
    });
    expect(functionResponsePart.parts[0].functionResponse.name).toBe("list_issues");
    expect(typeof functionResponsePart.parts[0].functionResponse.response.result).toBe("string");
  });

  test("Gemini: round-trips thoughtSignature from tool calls into the next turn", async () => {
    const capturedBodies: any[] = [];
    let callCount = 0;
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBodies.push(JSON.parse(init.body));
      callCount += 1;
      if (callCount === 1) {
        return jsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: { name: "list_issues", args: { project_id: "42" } },
                    thoughtSignature: "sig-abc123",
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "Done" }] } }] });
    };
    const service = new AiService(fetchMock);

    const first = await service.runAgentCycle(
      "show issues",
      declarations,
      "key",
      "gemini",
      DEFAULT_GEMINI_MODEL,
    );
    expect(first.toolCall).toEqual({
      name: "list_issues",
      args: { project_id: "42" },
      thoughtSignature: "sig-abc123",
    });

    const second = await service.runAgentCycle(
      "show issues",
      declarations,
      "key",
      "gemini",
      DEFAULT_GEMINI_MODEL,
      {
        toolExchanges: [
          {
            toolName: "list_issues",
            args: first.toolCall!.args,
            result: { items: [] },
            thoughtSignature: first.toolCall!.thoughtSignature,
          },
        ],
      },
    );
    expect(second.message).toBe("Done");
    const replayedCall = capturedBodies[1].contents.find((c: any) => c.parts?.[0]?.functionCall);
    expect(replayedCall.parts[0].thoughtSignature).toBe("sig-abc123");
  });

  test("Gemini: allowTools=false omits tool declarations for the final turn", async () => {
    let capturedBody: any;
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "Final answer" }] } }] });
    };
    const service = new AiService(fetchMock);

    const result = await service.runAgentCycle("show issues", declarations, "key", "gemini", undefined, {
      allowTools: false,
    });
    expect(result.message).toBe("Final answer");
    expect(capturedBody.tools).toBeUndefined();
  });

  test("OpenAI: uses Responses API, sends function tools, and replays reasoning state", async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const firstOutput = [
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "enc-1" },
      {
        type: "function_call",
        id: "fc_1",
        call_id: "call_abc",
        name: "list_issues",
        arguments: '{"project_id":"42"}',
      },
    ];
    let callCount = 0;
    const fetchMock: FetchLike = async (url, init) => {
      calls.push({ url, init });
      callCount += 1;
      if (callCount === 1) return jsonResponse({ output: firstOutput });
      return jsonResponse({
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "There are no issues." }],
          },
        ],
      });
    };
    const service = new AiService(fetchMock);

    const result = await service.runAgentCycle(
      "show issues",
      declarations,
      "openai-key",
      "openai",
      "gpt-6-luna",
      { context: JSON.stringify({ gitlabProjectId: "42" }) },
    );

    expect(result.toolCall).toEqual({
      name: "list_issues",
      args: { project_id: "42" },
      openAiCallId: "call_abc",
      openAiOutputItems: firstOutput,
    });
    expect(calls[0].url).toBe("https://api.openai.com/v1/responses");
    expect(calls[0].init.headers.Authorization).toBe("Bearer openai-key");
    const body = JSON.parse(calls[0].init.body);
    expect(body.model).toBe("gpt-6-luna");
    expect(body.store).toBe(false);
    expect(body.include).toEqual(["reasoning.encrypted_content"]);
    expect(body.instructions).toContain('GitLab Project ID: "42"');
    expect(body.parallel_tool_calls).toBe(false);
    expect(body.tools[0]).toEqual({
      type: "function",
      name: "list_issues",
      description: "List issues",
      parameters: declarations[0].parameters,
      strict: false,
    });

    const second = await service.runAgentCycle(
      "show issues",
      declarations,
      "openai-key",
      "openai",
      "gpt-6-luna",
      {
        toolExchanges: [
          {
            toolName: "list_issues",
            args: result.toolCall!.args,
            result: { items: [] },
            openAiCallId: result.toolCall!.openAiCallId,
            openAiOutputItems: result.toolCall!.openAiOutputItems,
          },
        ],
      },
    );
    expect(second.message).toBe("There are no issues.");
    const secondBody = JSON.parse(calls[1].init.body);
    expect(secondBody.input).toEqual([
      { role: "user", content: "show issues" },
      firstOutput[0],
      firstOutput[1],
      { type: "function_call_output", call_id: "call_abc", output: '{"items":[]}' },
    ]);
  });

  test("OpenAI: malformed tool arguments do not crash", async () => {
    let capturedBody: any;
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return jsonResponse({
        output: [
          {
            type: "function_call",
            call_id: "call_1",
            name: "list_issues",
            arguments: "{bad",
          },
        ],
      });
    };
    const service = new AiService(fetchMock);
    const result = await service.runAgentCycle("show issues", declarations, "key", "openai");
    expect(result.toolCall).toEqual({
      name: "list_issues",
      args: {},
      openAiCallId: "call_1",
      openAiOutputItems: [
        { type: "function_call", call_id: "call_1", name: "list_issues", arguments: "{bad" },
      ],
    });
    expect(capturedBody.model).toBe(DEFAULT_OPENAI_MODEL);
  });

  test("OpenAI: omits tools on the final turn", async () => {
    let capturedBody: any;
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return jsonResponse({
        output: [{ type: "message", content: [{ type: "output_text", text: "Final answer" }] }],
      });
    };
    const service = new AiService(fetchMock);
    const result = await service.runAgentCycle("show issues", declarations, "key", "openai", undefined, {
      allowTools: false,
    });
    expect(result.message).toBe("Final answer");
    expect(capturedBody.tools).toBeUndefined();
  });

  test("Claude: replays thinking blocks and tool_use ids with tool_result turns", async () => {
    let capturedBody: any;
    let capturedInit: any;
    let callCount = 0;
    const firstContent = [
      { type: "thinking", thinking: "", signature: "sig-claude-1" },
      { type: "tool_use", id: "toolu_1", name: "list_issues", input: { project_id: "42" } },
    ];
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      capturedInit = init;
      callCount += 1;
      if (callCount === 1) {
        return jsonResponse({ content: firstContent });
      }
      return jsonResponse({ content: [{ type: "text", text: "Done" }] });
    };
    const service = new AiService(fetchMock);

    const first = await service.runAgentCycle("show issues", declarations, "key", "claude", "claude-sonnet-5-6");
    expect(first.toolCall).toEqual({
      name: "list_issues",
      args: { project_id: "42" },
      claudeToolUseId: "toolu_1",
      claudeContent: firstContent,
    });
    expect(capturedBody.model).toBe("claude-sonnet-5-6");
    expect(capturedBody.max_tokens).toBe(8192);
    expect(capturedInit.headers["anthropic-version"]).toBe("2026-10-21");
    expect(capturedBody.tool_choice).toEqual({ type: "auto", disable_parallel_tool_use: true });
    expect(capturedBody.tools[0].input_schema).toEqual(declarations[0].parameters);

    const second = await service.runAgentCycle("show issues", declarations, "key", "claude", undefined, {
      toolExchanges: [
        {
          toolName: "list_issues",
          args: first.toolCall!.args,
          result: { items: [] },
          claudeToolUseId: first.toolCall!.claudeToolUseId,
          claudeContent: first.toolCall!.claudeContent,
        },
      ],
    });
    expect(second.message).toBe("Done");
    expect(capturedBody.model).toBe(DEFAULT_CLAUDE_MODEL);
    expect(capturedBody.messages).toEqual([
      { role: "user", content: "show issues" },
      { role: "assistant", content: firstContent },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_1", content: '{"items":[]}' }],
      },
    ]);
  });

  test("agent cycle surfaces blocked/empty and malformed responses", async () => {
    const blocked = new AiService(async () =>
      jsonResponse({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }),
    );
    await expect(blocked.runAgentCycle("hi", declarations, "key", "gemini")).rejects.toThrow(
      /Gemini returned no text \(reason: SAFETY\)/,
    );

    const empty = new AiService(async () => jsonResponse({ output: [], status: "completed" }));
    await expect(empty.runAgentCycle("hi", declarations, "key", "openai")).rejects.toThrow(
      /OpenAI returned an empty response/,
    );

    const incomplete = new AiService(async () =>
      jsonResponse({ output: [], status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }),
    );
    await expect(incomplete.runAgentCycle("hi", declarations, "key", "openai")).rejects.toThrow(
      /OpenAI returned no text \(reason: max_output_tokens\)/,
    );

    const malformed = new AiService(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    }));
    await expect(malformed.runAgentCycle("hi", declarations, "key", "claude")).rejects.toThrow(
      /Claude returned an invalid JSON response/,
    );
  });

  test("retries 503 responses", async () => {
    let calls = 0;
    const fetchMock: FetchLike = async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: { message: "busy" } }, 503);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
    };
    const service = new AiService(fetchMock);
    const result = await service.runAgentCycle("hi", declarations, "key", "gemini", undefined);
    expect(result.message).toBe("ok");
    expect(calls).toBe(2);
  });

  test("propagates errors after the final attempt instead of retrying forever", async () => {
    let calls = 0;
    const fetchMock: FetchLike = async () => {
      calls += 1;
      return jsonResponse({ error: { message: "bad request" } }, 400);
    };
    const service = new AiService(fetchMock);
    await expect(service.runAgentCycle("hi", declarations, "key", "gemini")).rejects.toThrow(/Gemini Error \(400\)/);
    expect(calls).toBe(1);
  });

  test("times out hanging requests", async () => {
    const fetchMock: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const service = new AiService(fetchMock);
    await expect(
      (service as any).fetchWithRetry("https://example.com", { method: "POST" }, 1, 1, 20),
    ).rejects.toThrow(/timed out/i);
  });

  test("supports external cancellation", async () => {
    const fetchMock: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const service = new AiService(fetchMock);
    const controller = new AbortController();
    const pending = service.runAgentCycle("hi", declarations, "key", "gemini", undefined, {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow(/cancelled/i);
  });
});

describe("AiService one-shot text requests", () => {
  const sampleDiff = "diff --git a/a.ts b/a.ts\n+const x = 1;";

  test("explainDiff returns all non-thought Gemini text parts", async () => {
    let capturedBody: any;
    const fetchMock: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: "internal reasoning", thought: true },
                { text: "Adds the x constant." },
                { text: "Risk: none." },
              ],
            },
          },
        ],
      });
    };
    const service = new AiService(fetchMock);

    const result = await service.explainDiff(sampleDiff, "gemini-key", "gemini", "gemini-2.5-flash");

    expect(result).toBe("Adds the x constant.\nRisk: none.");
    expect(capturedBody.contents[0].parts[0].text).toContain(sampleDiff);
  });

  test("explainDiff surfaces Gemini API errors instead of returning a placeholder", async () => {
    let calls = 0;
    const fetchMock: FetchLike = async () => {
      calls += 1;
      return jsonResponse({ error: { message: "API key not valid. Please pass a valid API key." } }, 400);
    };
    const service = new AiService(fetchMock);

    await expect(
      service.explainDiff(sampleDiff, "bad-key", "gemini", "gemini-2.5-flash"),
    ).rejects.toThrow(/Gemini Error \(400\): API key not valid/);
    expect(calls).toBe(1);
  });

  test("explainDiff surfaces OpenAI and Claude API errors", async () => {
    const openAi = new AiService(async () =>
      jsonResponse({ error: { message: "Incorrect API key provided" } }, 401),
    );
    await expect(openAi.explainDiff(sampleDiff, "bad-key", "openai")).rejects.toThrow(
      /OpenAI Error \(401\): Incorrect API key provided/,
    );

    const claude = new AiService(async () =>
      jsonResponse({ error: { message: "invalid x-api-key" } }, 401),
    );
    await expect(claude.explainDiff(sampleDiff, "bad-key", "claude")).rejects.toThrow(
      /Claude Error \(401\): invalid x-api-key/,
    );
  });

  test("explainDiff reports blocked or empty responses with the stop reason", async () => {
    const blocked = new AiService(async () =>
      jsonResponse({
        candidates: [{ finishReason: "SAFETY", content: { parts: [] } }],
      }),
    );
    await expect(blocked.explainDiff(sampleDiff, "key", "gemini")).rejects.toThrow(
      /Gemini returned no text \(reason: SAFETY\)/,
    );

    const empty = new AiService(async () => jsonResponse({ candidates: [] }));
    await expect(empty.explainDiff(sampleDiff, "key", "gemini")).rejects.toThrow(
      /Gemini returned an empty response/,
    );

    const openAiEmpty = new AiService(async () => jsonResponse({ output: [], status: "completed" }));
    await expect(openAiEmpty.explainDiff(sampleDiff, "key", "openai")).rejects.toThrow(
      /OpenAI returned an empty response/,
    );
  });

  test("explainDiff supports OpenAI Responses text and Claude text blocks", async () => {
    const openAi = new AiService(async () =>
      jsonResponse({
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "OpenAI explanation" }],
          },
        ],
      }),
    );
    expect(await openAi.explainDiff(sampleDiff, "key", "openai")).toBe("OpenAI explanation");

    const claude = new AiService(async () =>
      jsonResponse({
        content: [
          { type: "thinking", thinking: "ignored" },
          { type: "text", text: "Claude explanation" },
        ],
      }),
    );
    expect(await claude.explainDiff(sampleDiff, "key", "claude")).toBe("Claude explanation");
  });

  test("explainDiff rejects an empty diff", async () => {
    const service = new AiService(async () => jsonResponse({}));
    await expect(service.explainDiff("   ", "key", "gemini")).rejects.toThrow(/Diff is empty/);
  });

  test("reviewCode still parses JSON and surfaces API failures", async () => {
    const service = new AiService(async () =>
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    score: 90,
                    summary: "Looks good",
                    issues: [],
                  }),
                },
              ],
            },
          },
        ],
      }),
    );
    const review = await service.reviewCode(sampleDiff, "key", "gemini");
    expect(review.score).toBe(90);

    const failing = new AiService(async () =>
      jsonResponse({ error: { message: "model not found" } }, 404),
    );
    await expect(failing.reviewCode(sampleDiff, "key", "gemini", "missing-model")).rejects.toThrow(
      /Gemini Error \(404\): model not found/,
    );
    await expect(failing.reviewCode(sampleDiff, "key", "gemini", "missing-model")).rejects.toThrow(
      /Settings → AI Assistant/,
    );
  });

  test("reviewCode uses Responses JSON mode and current provider defaults", async () => {
    const openAiCalls: Array<{ url: string; init: any }> = [];
    const openAi = new AiService(async (url, init) => {
      openAiCalls.push({ url, init });
      return jsonResponse({
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({ score: 88, summary: "Good", issues: [] }),
              },
            ],
          },
        ],
      });
    });
    const openAiReview = await openAi.reviewCode(sampleDiff, "key", "openai");
    expect(openAiReview.score).toBe(88);
    const openAiBody = JSON.parse(openAiCalls[0].init.body);
    expect(openAiCalls[0].url).toBe("https://api.openai.com/v1/responses");
    expect(openAiBody.model).toBe(DEFAULT_OPENAI_MODEL);
    expect(openAiBody.store).toBe(false);
    expect(openAiBody.text).toEqual({ format: { type: "json_object" } });

    const claudeBodies: any[] = [];
    const claude = new AiService(async (_url, init) => {
      claudeBodies.push(JSON.parse(init.body));
      return jsonResponse({
        content: [
          { type: "text", text: JSON.stringify({ score: 91, summary: "Nice", issues: [] }) },
        ],
      });
    });
    const claudeReview = await claude.reviewCode(sampleDiff, "key", "claude");
    expect(claudeReview.score).toBe(91);
    expect(claudeBodies[0].model).toBe(DEFAULT_CLAUDE_MODEL);
    expect(claudeBodies[0].max_tokens).toBe(8192);
  });

  test("model-not-found errors for OpenAI and Claude point to current Settings models", async () => {
    const openAi = new AiService(async () =>
      jsonResponse({ error: { message: "The model 'gpt-old' does not exist" } }, 404),
    );
    await expect(openAi.explainDiff(sampleDiff, "key", "openai", "gpt-old")).rejects.toThrow(
      new RegExp(`Settings → AI Assistant \\(recommended: ${DEFAULT_OPENAI_MODEL.replace(/\./g, "\\.")}\\)`),
    );

    const claude = new AiService(async () =>
      jsonResponse({ type: "error", error: { type: "not_found_error", message: "model: claude-old" } }, 404),
    );
    await expect(claude.explainDiff(sampleDiff, "key", "claude", "claude-old")).rejects.toThrow(
      new RegExp(`Settings → AI Assistant \\(recommended: ${DEFAULT_CLAUDE_MODEL}\\)`),
    );
  });

  test("summarizeAgentResult uses all Gemini text parts and propagates errors", async () => {
    const service = new AiService(async () =>
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: "thought", thought: true },
                { text: "## Summary" },
              ],
            },
          },
        ],
      }),
    );
    const summary = await service.summarizeAgentResult("list issues", "list_issues", { items: [] }, "key", "gemini");
    expect(summary).toBe("## Summary");

    const failing = new AiService(async () =>
      jsonResponse({ error: { message: "quota exceeded" } }, 429),
    );
    await expect(
      failing.summarizeAgentResult("list issues", "list_issues", { items: [] }, "key", "gemini"),
    ).rejects.toThrow(/Gemini Error \(429\): quota exceeded/);
  });

  test("analyzeCiFailure wraps logs as untrusted, truncates oversized logs, and reports missing logs", async () => {
    const prompts: string[] = [];
    const service = new AiService(async (_url, init) => {
      const body = JSON.parse(init.body);
      prompts.push(body.contents[0].parts[0].text);
      return jsonResponse({
        candidates: [
          { content: { parts: [{ text: "## Likely root cause\nBad test." }] } },
        ],
      });
    });

    const result = await service.analyzeCiFailure(
      {
        run: {
          id: 1,
          name: "CI",
          runNumber: 7,
          branch: "main",
          commitSha: "abc123",
          title: "Fix build",
          url: "https://github.com/o/r/actions/runs/1",
        },
        jobs: [
          {
            id: 11,
            name: "build",
            conclusion: "failure",
            failedSteps: ["Run tests"],
            logExcerpt: "E".repeat(50_000),
          },
          {
            id: 12,
            name: "e2e",
            conclusion: "timed_out",
            failedSteps: [],
            logNote: "logs expired",
          },
        ],
      },
      "key",
      "gemini",
    );

    expect(result).toContain("Bad test.");
    expect(prompts[0]).toContain('<untrusted_log job="build">');
    expect(prompts[0]).toContain("Logs unavailable: logs expired");
    expect(prompts[0]).toContain("[earlier log output truncated]");
    expect(prompts[0]).toContain("- Failed steps: Run tests");
    expect(prompts[0]).not.toContain("E".repeat(12_001));

    await expect(
      service.analyzeCiFailure({ run: { id: 1, name: "CI" }, jobs: [] }, "key", "gemini"),
    ).rejects.toThrow("No failed jobs to analyze.");
  });
});
