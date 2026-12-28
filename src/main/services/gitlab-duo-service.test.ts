import { describe, expect, test } from "bun:test";
import { GitLabAgentService, MAX_AGENT_STEPS } from "./gitlab-duo-service";
import { AgentStep } from "../../shared/types";

const tools = [
  {
    name: "list_issues",
    description: "List issues",
    inputSchema: {
      type: "object",
      properties: { project_id: { type: "string" }, title: { type: "string" } },
      required: ["project_id"],
    },
  },
  {
    name: "get_issue",
    description: "Get issue",
    inputSchema: {
      type: "object",
      properties: { project_id: { type: "string" }, issue_iid: { type: "integer" } },
      required: ["project_id", "issue_iid"],
    },
  },
];

function createFakeMcp(handler: (name: string, args: any) => any) {
  const calls: Array<{ name: string; args: any }> = [];
  const mcp = {
    getAllTools: async () => tools,
    getToolDeclarations: () => tools.map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema })),
    callTool: async (name: string, args: any) => {
      calls.push({ name, args });
      return handler(name, args);
    },
  };
  return { mcp: mcp as any, calls };
}

function createFakeAi(
  responder: (args: any[]) => any,
) {
  const cycles: any[][] = [];
  const summaries: any[][] = [];
  const ai = {
    runAgentCycle: async (...args: any[]) => {
      // Snapshot mutable option arrays so assertions reflect the state at call time
      cycles.push(
        args.map((arg, index) => {
          if (index !== 5 || !arg || typeof arg !== "object") return arg;
          return {
            ...arg,
            ...(arg.toolExchanges ? { toolExchanges: [...arg.toolExchanges] } : {}),
            ...(arg.history ? { history: [...arg.history] } : {}),
          };
        }),
      );
      return responder(args);
    },
    summarizeAgentResult: async (...args: any[]) => {
      summaries.push(args);
      return "Formatted summary";
    },
  };
  return { ai: ai as any, cycles, summaries };
}

function createAgent(handler: (name: string, args: any) => any) {
  const service = new GitLabAgentService();
  const fake = createFakeMcp(handler);
  service.setMcpService(fake.mcp);
  return { service, ...fake };
}

const baseConfig = {
  gitlabToken: "gl-token",
  aiProvider: "gemini" as const,
  aiApiKey: "ai-key",
  aiModel: "gemini-2.5-flash",
  gitlabProjectId: "42",
};

describe("GitLabAgentService multi-step chat", () => {
  test("runs multiple tool calls, feeds results back, and records a trace", async () => {
    const { service, calls } = createAgent((name, args) => {
      if (name === "list_issues") return { content: [{ type: "text", text: "[]" }] };
      return { content: [{ type: "text", text: JSON.stringify({ iid: args.issue_iid }) }] };
    });
    const responses = [
      { message: "Calling tool...", toolCall: { name: "list_issues", args: {} } },
      { message: "Calling tool...", toolCall: { name: "get_issue", args: { issue_iid: 7 } } },
      { message: "Done inspecting issues." },
    ];
    let index = 0;
    const { ai, cycles } = createFakeAi(() => responses[Math.min(index++, responses.length - 1)]);
    const observedSteps: AgentStep[] = [];

    const result = await service.chat("show me issue 7", "{}", baseConfig, ai, {
      onStep: (step) => observedSteps.push(step),
    });

    expect(result.message).toBe("Done inspecting issues.");
    expect(result.steps).toHaveLength(2);
    expect(result.steps.map((s) => s.tool)).toEqual(["list_issues", "get_issue"]);
    expect(result.steps.every((s) => s.status === "ok")).toBe(true);
    expect(observedSteps).toEqual(result.steps);
    expect(result.actions).toHaveLength(2);
    expect(calls).toEqual([
      { name: "list_issues", args: { project_id: "42" } },
      { name: "get_issue", args: { issue_iid: 7, project_id: "42" } },
    ]);
    expect(cycles).toHaveLength(3);
    // The second cycle must include the first tool's result as feedback
    const secondCycleOptions = cycles[1][5];
    expect(secondCycleOptions.toolExchanges).toHaveLength(1);
    expect(secondCycleOptions.toolExchanges[0].toolName).toBe("list_issues");
  });

  test("forwards OpenAI Responses replay state between tool turns", async () => {
    const { service } = createAgent(() => ({ content: [{ type: "text", text: "[]" }] }));
    const openAiOutputItems = [
      { type: "reasoning", id: "rs_1", encrypted_content: "enc" },
      { type: "function_call", id: "fc_1", call_id: "call_1", name: "list_issues", arguments: "{}" },
    ];
    const responses = [
      {
        message: "Calling tool...",
        toolCall: {
          name: "list_issues",
          args: {},
          openAiCallId: "call_1",
          openAiOutputItems,
        },
      },
      { message: "Done." },
    ];
    let index = 0;
    const { ai, cycles } = createFakeAi(() => responses[Math.min(index++, responses.length - 1)]);

    const result = await service.chat(
      "show issues",
      "{}",
      { ...baseConfig, aiProvider: "openai", aiModel: "gpt-6.2-sol" },
      ai,
    );

    expect(result.message).toBe("Done.");
    const secondCycleOptions = cycles[1][5];
    expect(secondCycleOptions.toolExchanges[0].openAiCallId).toBe("call_1");
    expect(secondCycleOptions.toolExchanges[0].openAiOutputItems).toEqual(openAiOutputItems);
  });

  test("forwards Claude thinking blocks between tool turns", async () => {
    const { service } = createAgent(() => ({ content: [{ type: "text", text: "[]" }] }));
    const claudeContent = [
      { type: "thinking", thinking: "", signature: "sig-1" },
      { type: "tool_use", id: "toolu_1", name: "list_issues", input: {} },
    ];
    const responses = [
      {
        message: "Calling tool...",
        toolCall: {
          name: "list_issues",
          args: {},
          claudeToolUseId: "toolu_1",
          claudeContent,
        },
      },
      { message: "Done." },
    ];
    let index = 0;
    const { ai, cycles } = createFakeAi(() => responses[Math.min(index++, responses.length - 1)]);

    const result = await service.chat(
      "show issues",
      "{}",
      { ...baseConfig, aiProvider: "claude", aiModel: "claude-sonnet-5-6" },
      ai,
    );

    expect(result.message).toBe("Done.");
    const secondCycleOptions = cycles[1][5];
    expect(secondCycleOptions.toolExchanges[0].claudeToolUseId).toBe("toolu_1");
    expect(secondCycleOptions.toolExchanges[0].claudeContent).toEqual(claudeContent);
  });

  test("stops at MAX_AGENT_STEPS and requests a final answer without tools", async () => {
    const { service, calls } = createAgent(() => ({ content: [{ type: "text", text: "ok" }] }));
    const { ai, cycles } = createFakeAi((args) => {
      const options = args[5];
      if (options?.allowTools === false) {
        return { message: "Final answer after steps" };
      }
      return { message: "Calling tool...", toolCall: { name: "list_issues", args: {} } };
    });

    const result = await service.chat("loop forever", "{}", baseConfig, ai);

    expect(calls).toHaveLength(MAX_AGENT_STEPS);
    expect(result.steps).toHaveLength(MAX_AGENT_STEPS);
    expect(cycles).toHaveLength(MAX_AGENT_STEPS + 1);
    expect(cycles[cycles.length - 1][5].allowTools).toBe(false);
    expect(result.message).toContain("Final answer after steps");
    expect(result.message).toContain(`reaching the ${MAX_AGENT_STEPS}-step tool limit`);
  });

  test("feeds tool execution errors back to the model and continues", async () => {
    const { service, calls } = createAgent(() => {
      throw new Error("GitLab 500");
    });
    const responses = [
      { message: "Calling tool...", toolCall: { name: "list_issues", args: {} } },
      { message: "The tool failed, sorry." },
    ];
    let index = 0;
    const { ai, cycles } = createFakeAi(() => responses[Math.min(index++, responses.length - 1)]);

    const result = await service.chat("show issues", "{}", baseConfig, ai);

    expect(calls).toHaveLength(1);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].status).toBe("error");
    expect(result.steps[0].error).toContain("GitLab 500");
    const secondCycleOptions = cycles[1][5];
    expect(secondCycleOptions.toolExchanges[0].result.error).toContain("GitLab 500");
    expect(result.message).toBe("The tool failed, sorry.");
  });

  test("asks for project context when required and missing", async () => {
    const { service, calls } = createAgent(() => ({ content: [] }));
    const { ai } = createFakeAi(() => ({
      message: "Calling tool...",
      toolCall: { name: "list_issues", args: {} },
    }));

    const result = await service.chat("show issues", "{}", { ...baseConfig, gitlabProjectId: undefined }, ai);

    expect(calls).toHaveLength(0);
    expect(result.steps).toHaveLength(0);
    expect(result.message).toContain("Project ID");
  });

  test("supports cancellation before executing a tool", async () => {
    const { service, calls } = createAgent(() => ({ content: [] }));
    const controller = new AbortController();
    const { ai } = createFakeAi(() => {
      controller.abort();
      return { message: "Calling tool...", toolCall: { name: "list_issues", args: {} } };
    });

    const result = await service.chat("show issues", "{}", baseConfig, ai, {
      signal: controller.signal,
    });

    expect(calls).toHaveLength(0);
    expect(result.steps).toHaveLength(0);
    expect(result.message).toBe("Request cancelled.");
  });

  test("falls back to raw output when the final summarization fails", async () => {
    const { service } = createAgent(() => ({ content: [{ type: "text", text: "raw data" }] }));
    let cycleCount = 0;
    const ai = {
      runAgentCycle: async () => {
        cycleCount += 1;
        if (cycleCount === 1) {
          return { message: "Calling tool...", toolCall: { name: "list_issues", args: {} } };
        }
        throw new Error("network down");
      },
      summarizeAgentResult: async () => {
        throw new Error("still down");
      },
    } as any;

    const result = await service.chat("show issues", "{}", baseConfig, ai);

    expect(result.steps).toHaveLength(1);
    expect(result.message).toContain("tool_execution_result: list_issues");
    expect(result.message).toContain("raw data");
    expect(result.message).toContain("network down");
  });
});

describe("GitLabAgentService direct @ commands", () => {
  test("parses quoted arguments, injects project context, and summarizes", async () => {
    const { service, calls } = createAgent(() => ({ content: [{ type: "text", text: "[]" }] }));
    const { ai, summaries } = createFakeAi(() => ({ message: "unused" }));

    const result = await service.chat(
      '@list_issues title="hello world" project_id=7',
      "{}",
      baseConfig,
      ai,
    );

    expect(calls).toEqual([{ name: "list_issues", args: { title: "hello world", project_id: "7" } }]);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].status).toBe("ok");
    expect(result.message).toBe("Formatted summary");
    expect(summaries).toHaveLength(1);
    expect(summaries[0][1]).toBe("list_issues");
  });

  test("returns guidance when the project ID is missing", async () => {
    const { service, calls } = createAgent(() => ({ content: [] }));
    const { ai } = createFakeAi(() => ({ message: "unused" }));

    const result = await service.chat("@list_issues", "{}", { ...baseConfig, gitlabProjectId: undefined }, ai);

    expect(calls).toHaveLength(0);
    expect(result.steps).toHaveLength(0);
    expect(result.message).toContain("project_context_required");
  });

  test("reports unknown tools without calling MCP", async () => {
    const { service, calls } = createAgent(() => ({ content: [] }));
    const { ai } = createFakeAi(() => ({ message: "unused" }));

    const result = await service.chat("@does_not_exist", "{}", baseConfig, ai);

    expect(calls).toHaveLength(0);
    expect(result.message).toContain("tool_not_found");
  });
});
