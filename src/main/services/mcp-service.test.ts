import { afterEach, describe, expect, test } from "bun:test";
import { GITLAB_MCP_PACKAGE, McpService, withTimeout } from "./mcp-service";

const originalTimeout = process.env.GITCANOPY_MCP_TIMEOUT_MS;

afterEach(() => {
  if (originalTimeout === undefined) {
    delete process.env.GITCANOPY_MCP_TIMEOUT_MS;
  } else {
    process.env.GITCANOPY_MCP_TIMEOUT_MS = originalTimeout;
  }
});

function addClient(service: McpService, serverId: string, request: (method: string, params: any) => any) {
  (service as any).clients.set(serverId, { request });
}

describe("withTimeout", () => {
  test("resolves when the promise settles in time", async () => {
    await expect(withTimeout(Promise.resolve(7), 50, "test")).resolves.toBe(7);
  });

  test("rejects with a labelled timeout error", async () => {
    const never = new Promise(() => {});
    await expect(withTimeout(never, 10, "MCP tool 'x'")).rejects.toThrow(/MCP tool 'x' timed out/);
  });

  test("propagates rejections", async () => {
    await expect(withTimeout(Promise.reject(new Error("boom")), 50, "test")).rejects.toThrow("boom");
  });
});

describe("McpService GitLab connection", () => {
  test("pins the MCP package version and keeps the token out of process arguments", async () => {
    const service = new McpService();
    let captured: any;
    (service as any).connectServer = async (config: any) => {
      captured = config;
    };

    await service.connectGitLab("secret-token", "https://gitlab.example.com/api/v4");

    expect(captured.command).toBe("npx");
    expect(captured.args).toEqual(["-y", GITLAB_MCP_PACKAGE]);
    expect(GITLAB_MCP_PACKAGE).toMatch(/@zereight\/mcp-gitlab@\d+\.\d+\.\d+$/);
    expect(captured.args.join(" ")).not.toContain("secret-token");
    expect(captured.env.GITLAB_PERSONAL_ACCESS_TOKEN).toBe("secret-token");
    expect(captured.env.GITLAB_API_URL).toBe("https://gitlab.example.com/api/v4");
  });

  test("normalizes web project URLs instead of sending API calls to Cloudflare-protected pages", async () => {
    const service = new McpService();
    let captured: any;
    (service as any).connectServer = async (config: any) => {
      captured = config;
    };

    await service.connectGitLab("secret-token", "https://gitlab.com/TainYanTun/GitCanopy");

    expect(captured.env.GITLAB_API_URL).toBe("https://gitlab.com/api/v4");
  });

  test("rejects an unparseable GitLab API URL before spawning the server", async () => {
    const service = new McpService();
    let spawned = false;
    (service as any).connectServer = async () => {
      spawned = true;
    };

    await expect(service.connectGitLab("secret-token", "ftp://example.com")).rejects.toThrow(
      /Invalid GitLab API URL/,
    );
    expect(spawned).toBe(false);
  });
});

describe("McpService UI refresh", () => {
  test("re-discovers tools on the live connection instead of reconnecting", async () => {
    const service = new McpService();
    (service as any).processes.set("gitlab", { killed: false });
    let requests = 0;
    addClient(service, "gitlab", async (method) => {
      requests += 1;
      expect(method).toBe("tools/list");
      return {
        tools: [{ name: "fresh_tool", inputSchema: { type: "object", properties: {} } }],
      };
    });
    let reconnects = 0;
    (service as any).connectGitLab = async () => {
      reconnects += 1;
    };
    const events: any[] = [];
    service.on("tools-updated", (tools) => events.push(tools));

    await service.refreshGitLabConnection("token");

    expect(requests).toBe(1);
    expect(reconnects).toBe(0);
    expect(((await service.getAllTools()) as any[]).map((t) => t.name)).toEqual(["fresh_tool"]);
    expect(events).toHaveLength(1);
  });

  test("reconnects with saved credentials when the server is not running", async () => {
    const service = new McpService();
    let captured: any;
    (service as any).connectGitLab = async (token: string, apiUrl?: string) => {
      captured = { token, apiUrl };
    };

    await service.refreshGitLabConnection("saved-token", "https://gitlab.example.com/api/v4");

    expect(captured).toEqual({
      token: "saved-token",
      apiUrl: "https://gitlab.example.com/api/v4",
    });
  });

  test("propagates refresh errors so the UI can show a failure", async () => {
    const service = new McpService();
    (service as any).processes.set("gitlab", { killed: false });
    addClient(service, "gitlab", async () => {
      throw new Error("GitLab unreachable");
    });

    await expect(service.refreshGitLabConnection("token")).rejects.toThrow("GitLab unreachable");
  });
});

describe("McpService tool registry", () => {
  test("refreshes tools per server and rejects cross-server name collisions", async () => {
    const service = new McpService();
    addClient(service, "server_a", async (method) => {
      if (method === "tools/list") {
        return {
          tools: [
            { name: "shared", description: "from a", inputSchema: { type: "object", properties: {} } },
            { name: "only_a", inputSchema: { type: "object", properties: {} } },
          ],
        };
      }
      return {};
    });
    addClient(service, "server_b", async (method) => {
      if (method === "tools/list") {
        return {
          tools: [
            { name: "shared", description: "from b", inputSchema: { type: "object", properties: {} } },
            { name: "only_b", inputSchema: { type: "object", properties: {} } },
          ],
        };
      }
      return {};
    });

    await (service as any).refreshTools("server_a");
    await (service as any).refreshTools("server_b");

    const tools = (await service.getAllTools()) as any[];
    expect(tools.map((t) => t.name).sort()).toEqual(["only_a", "only_b", "shared"]);
    const shared = tools.find((t) => t.name === "shared");
    expect(shared.serverId).toBe("server_a");
    expect(shared.description).toBe("from a");
  });

  test("refreshing a server removes its stale tools", async () => {
    const service = new McpService();
    addClient(service, "server_a", async () => ({
      tools: [
        { name: "first", inputSchema: { type: "object", properties: {} } },
        { name: "second", inputSchema: { type: "object", properties: {} } },
      ],
    }));
    await (service as any).refreshTools("server_a");
    expect(((await service.getAllTools()) as any[]).map((t) => t.name).sort()).toEqual(["first", "second"]);

    addClient(service, "server_a", async () => ({
      tools: [{ name: "renamed", inputSchema: { type: "object", properties: {} } }],
    }));
    await (service as any).refreshTools("server_a");
    expect(((await service.getAllTools()) as any[]).map((t) => t.name)).toEqual(["renamed"]);
  });

  test("cleaning up a server removes only its tools", async () => {
    const service = new McpService();
    (service as any).tools.set("a_tool", {
      serverId: "a",
      tool: { name: "a_tool", inputSchema: { type: "object", properties: {} } },
    });
    (service as any).tools.set("b_tool", {
      serverId: "b",
      tool: { name: "b_tool", inputSchema: { type: "object", properties: {} } },
    });
    (service as any).cleanup("a");
    expect(((await service.getAllTools()) as any[]).map((t) => t.name)).toEqual(["b_tool"]);
  });
});

describe("McpService.callTool guardrails", () => {
  test("returns tool results and rejects unknown tools", async () => {
    const service = new McpService();
    (service as any).tools.set("echo", {
      serverId: "a",
      tool: { name: "echo", inputSchema: { type: "object", properties: {} } },
    });
    let received: any;
    addClient(service, "a", async (method, params) => {
      received = { method, params };
      return { content: [{ type: "text", text: "ok" }] };
    });

    const result = await service.callTool("echo", { value: 1 });
    expect(result).toEqual({ content: [{ type: "text", text: "ok" }] });
    expect(received).toEqual({ method: "tools/call", params: { name: "echo", arguments: { value: 1 } } });
    await expect(service.callTool("missing", {})).rejects.toThrow(/not found/);
  });

  test("times out a hung tool call", async () => {
    process.env.GITCANOPY_MCP_TIMEOUT_MS = "15";
    const service = new McpService();
    (service as any).tools.set("hang", {
      serverId: "a",
      tool: { name: "hang", inputSchema: { type: "object", properties: {} } },
    });
    addClient(service, "a", () => new Promise(() => {}));

    await expect(service.callTool("hang", {})).rejects.toThrow(/MCP tool 'hang' timed out/);
  });
});

describe("McpService.getToolDeclarations", () => {
  test("returns provider-appropriate schemas", () => {
    const service = new McpService();
    (service as any).tools.set("inspect", {
      serverId: "a",
      tool: {
        name: "inspect",
        description: "Inspect something",
        inputSchema: {
          type: "OBJECT",
          properties: {
            project_id: { type: ["INTEGER", "NULL"], description: "Project" },
            tags: { type: "ARRAY", items: { type: "STRING" } },
          },
          required: ["project_id"],
        },
      },
    });

    const gemini = service.getToolDeclarations("gemini");
    expect(gemini[0].parameters.type).toBe("OBJECT");
    expect(gemini[0].parameters.properties.project_id.type).toBe("INTEGER");
    expect(gemini[0].parameters.properties.tags.items.type).toBe("STRING");

    for (const provider of ["openai", "claude"] as const) {
      const declarations = service.getToolDeclarations(provider);
      expect(declarations[0].parameters.type).toBe("object");
      expect(declarations[0].parameters.properties.project_id.type).toBe("integer");
      expect(declarations[0].parameters.properties.tags.type).toBe("array");
      expect(declarations[0].parameters.properties.tags.items.type).toBe("string");
      expect(declarations[0].parameters.required).toEqual(["project_id"]);
    }
  });
});
