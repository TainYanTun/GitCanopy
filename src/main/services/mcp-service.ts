import { ChildProcess, spawn } from 'child_process';
import { logError, logInfo } from './logger-service';
import { JSONRPCClient } from 'json-rpc-2.0';
import { getEnvWithFixedPath } from '../utils';
import { normalizeGitLabApiUrl } from '../../shared/gitlab-url';
import { EventEmitter } from 'events';

interface McpTool {
  name: string;
  description?: string;
  inputSchema: any;
}

interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export type ToolSchemaProvider = 'gemini' | 'openai' | 'claude';

const DEFAULT_MCP_REQUEST_TIMEOUT_MS = 45_000;
const MCP_HANDSHAKE_TIMEOUT_MS = 30_000;

/** Pinned so a compromised or breaking upstream release cannot run automatically. */
export const GITLAB_MCP_PACKAGE = '@zereight/mcp-gitlab@3.5.4';

/** Rejects if a promise does not settle within the given timeout. */
export function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class McpService extends EventEmitter {
  private clients = new Map<string, JSONRPCClient>();
  private processes = new Map<string, ChildProcess>();
  private tools = new Map<string, { serverId: string; tool: McpTool }>();

  constructor() {
    super();
  }

  /**
   * Connects to an MCP server via stdio
   */
  async connectServer(config: McpServerConfig): Promise<void> {
    try {
      // Replace any existing server registered under the same id instead of leaking it
      if (this.processes.has(config.id) || this.clients.has(config.id)) {
        this.disconnectServer(config.id);
      }

      logInfo("McpService", `Connecting to ${config.name} with command: ${config.command} ${config.args?.join(' ')}`);
      const serverProcess = spawn(config.command, config.args || [], {
        env: { ...getEnvWithFixedPath(), ...config.env, npm_config_yes: 'true' },
        stdio: ['pipe', 'pipe', 'inherit'],
        // Windows requires a shell to resolve .cmd shims (e.g. npx); elsewhere spawn directly.
        shell: process.platform === 'win32',
      });

      const client: JSONRPCClient = new JSONRPCClient((request) => {
        serverProcess.stdin?.write(JSON.stringify(request) + '\n');
        return Promise.resolve();
      });

      let buffer = '';
      serverProcess.stdout?.on('data', (data: Buffer) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            client.receive(JSON.parse(line));
          } catch (e) {
            console.error(`[MCP:${config.id}] Failed to parse JSON-RPC line`, e);
          }
        }
      });

      serverProcess.on('error', (err: Error) => {
        logError("McpService", `Server ${config.id} process error: ${err}`);
        // Only clean up if this process is still the active one for the server
        if (this.processes.get(config.id) === serverProcess) {
          this.cleanup(config.id);
        }
      });

      serverProcess.on('exit', (code: number | null) => {
        if (code !== 0 && code !== null) {
          logError("McpService", `Server ${config.id} exited with code ${code}`);
        }
        // Ignore late exit events from a process that has already been replaced
        if (this.processes.get(config.id) === serverProcess) {
          this.cleanup(config.id);
        }
      });

      this.clients.set(config.id, client);
      this.processes.set(config.id, serverProcess);

      // 1. Initialize Handshake (Mandatory for MCP)
      try {
        await withTimeout(
          client.request('initialize', {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "GitCanopy", version: "1.4.2" }
          }),
          MCP_HANDSHAKE_TIMEOUT_MS,
          `MCP initialize (${config.id})`,
        );

        // Notify that initialization is complete
        client.notify('notifications/initialized', {});
      } catch (error) {
        logError("McpService", `Failed to initialize server ${config.id}: ${error}`);
        // Do not leave a half-initialized process registered as connected.
        if (this.processes.get(config.id) === serverProcess) {
          this.disconnectServer(config.id);
        }
        throw new Error(`Failed to initialize MCP server '${config.name}'.`);
      }

      // 2. Initial Tool Discovery
      try {
        await this.refreshTools(config.id);
      } catch (error) {
        logError("McpService", `Failed to discover tools for ${config.id}: ${error}`);
        if (this.processes.get(config.id) === serverProcess) {
          this.disconnectServer(config.id);
        }
        throw error;
      }

      console.log(`[MCP] Connected to ${config.name} (${config.id})`);
    } catch (error) {
      logError("McpService", `Failed to connect to server ${config.id}: ${error}`);
      throw error;
    }
  }

  private async refreshTools(serverId: string): Promise<void> {
    const client = this.clients.get(serverId);
    if (!client) throw new Error(`MCP server '${serverId}' is not connected.`);

    try {
      const result: any = await withTimeout(
        client.request('tools/list', {}),
        MCP_HANDSHAKE_TIMEOUT_MS,
        `MCP tools/list (${serverId})`,
      );
      const serverTools: McpTool[] = result?.tools || [];
      
      console.log(`[MCP] Discovered ${serverTools.length} tools from ${serverId}: ${serverTools.map(t => t.name).join(', ')}`);

      // Drop stale tools previously registered by this server before refreshing
      for (const [name, info] of this.tools.entries()) {
        if (info.serverId === serverId) {
          this.tools.delete(name);
        }
      }

      for (const tool of serverTools) {
        const existing = this.tools.get(tool.name);
        if (existing && existing.serverId !== serverId) {
          logError("McpService", `Tool name collision: '${tool.name}' from server '${serverId}' is already registered by '${existing.serverId}'. Skipping.`);
          continue;
        }
        this.tools.set(tool.name, { serverId, tool });
      }

      const allTools = await this.getAllTools();
      this.emit('tools-updated', allTools);
    } catch (error) {
      logError("McpService", `Failed to list tools for ${serverId}: ${error}`);
      throw error;
    }
  }

  /**
   * Connects to the official community GitLab MCP server
   */
  async connectGitLab(token: string, apiUrl?: string): Promise<void> {
    // Pass credentials through the environment so the token never appears in
    // process arguments (visible to other users) or in the spawned shell command.
    const env: Record<string, string> = {
      GITLAB_PERSONAL_ACCESS_TOKEN: token,
    };
    if (apiUrl && apiUrl.trim()) {
      const normalized = normalizeGitLabApiUrl(apiUrl);
      if (!normalized) {
        throw new Error("Invalid GitLab API URL. Use an http(s) instance URL or API v4 URL.");
      }
      env.GITLAB_API_URL = normalized;
    }

    return this.connectServer({
      id: 'gitlab',
      name: 'GitLab',
      command: 'npx',
      args: ['-y', GITLAB_MCP_PACKAGE],
      env,
    });
  }

  /**
   * Refreshes the GitLab MCP connection for the UI Refresh action. If the
   * server process is already alive, re-runs tools/list so new/removed tools
   * are picked up without paying the npx startup cost again. If it is not
   * connected, reconnects with the current saved credentials.
   */
  async refreshGitLabConnection(token: string, apiUrl?: string): Promise<void> {
    const process = this.processes.get('gitlab');
    if (process && !process.killed && this.clients.has('gitlab')) {
      await this.refreshTools('gitlab');
      return;
    }
    await this.connectGitLab(token, apiUrl);
  }

  /**
   * Re-discovers tools from every currently connected server.
   */
  async refreshConnectedTools(): Promise<void> {
    const serverIds = Array.from(this.clients.keys());
    await Promise.all(serverIds.map((serverId) => this.refreshTools(serverId)));
  }

  disconnectServer(serverId: string): void {
    const process = this.processes.get(serverId);
    if (process && !process.killed) {
      process.kill();
    }
    this.cleanup(serverId);
  }

  async getAllTools(): Promise<McpTool[]> {
    return Array.from(this.tools.values()).map(t => ({
      ...t.tool,
      serverId: t.serverId
    } as any));
  }

  async getServers(): Promise<{ id: string; name: string; status: string; toolCount: number }[]> {
    return Array.from(this.processes.keys()).map(id => {
      const toolsCount = Array.from(this.tools.values()).filter(t => t.serverId === id).length;
      const process = this.processes.get(id);
      return {
        id,
        name: id === 'gitlab' ? 'GitLab' : id,
        status: process && !process.killed ? 'connected' : 'disconnected',
        toolCount: toolsCount
      };
    });
  }

  async callTool(toolName: string, args: any): Promise<any> {
    const toolInfo = this.tools.get(toolName);
    if (!toolInfo) throw new Error(`Tool ${toolName} not found.`);

    const client = this.clients.get(toolInfo.serverId);
    if (!client) throw new Error(`Server ${toolInfo.serverId} is not connected.`);

    const configuredTimeout = Number(process.env.GITCANOPY_MCP_TIMEOUT_MS);
    const timeoutMs =
      Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : DEFAULT_MCP_REQUEST_TIMEOUT_MS;

    try {
      return await withTimeout(
        client.request('tools/call', {
          name: toolName,
          arguments: args
        }),
        timeoutMs,
        `MCP tool '${toolName}'`,
      );
    } catch (error) {
      logError("McpService", `Failed to call tool ${toolName}: ${error}`);
      throw error;
    }
  }

  private cleanSchemaForGemini(schema: any): any {
    if (!schema || typeof schema !== 'object') {
      return schema;
    }

    if (Array.isArray(schema)) {
      return schema.map(item => this.cleanSchemaForGemini(item));
    }

    const clean: any = {};

    // Handle anyOf / oneOf / allOf
    if (schema.anyOf && Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
      const firstValid = schema.anyOf.find((s: any) => s && (s.type || s.properties || s.items)) || schema.anyOf[0];
      return this.cleanSchemaForGemini({ ...schema, anyOf: undefined, ...firstValid });
    }
    if (schema.oneOf && Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
      const firstValid = schema.oneOf.find((s: any) => s && (s.type || s.properties || s.items)) || schema.oneOf[0];
      return this.cleanSchemaForGemini({ ...schema, oneOf: undefined, ...firstValid });
    }
    if (schema.allOf && Array.isArray(schema.allOf) && schema.allOf.length > 0) {
      const firstValid = schema.allOf.find((s: any) => s && (s.type || s.properties || s.items)) || schema.allOf[0];
      return this.cleanSchemaForGemini({ ...schema, allOf: undefined, ...firstValid });
    }

    // Handle type
    if ('type' in schema) {
      let typeVal = schema.type;
      if (Array.isArray(typeVal)) {
        const nonNullType = typeVal.find((t: any) => t !== 'null' && t !== 'undefined');
        typeVal = nonNullType || typeVal[0] || 'string';
      }

      if (typeof typeVal === 'string') {
        typeVal = typeVal.toUpperCase();
        if (['OBJECT', 'ARRAY', 'STRING', 'NUMBER', 'INTEGER', 'BOOLEAN'].includes(typeVal)) {
          clean.type = typeVal;
        } else {
          clean.type = 'STRING';
        }
      }
    } else if (schema.properties) {
      clean.type = 'OBJECT';
    }

    // Handle description
    if ('description' in schema && typeof schema.description === 'string') {
      clean.description = schema.description;
    }

    // Handle properties
    if (schema.properties && typeof schema.properties === 'object') {
      clean.properties = {};
      for (const [key, prop] of Object.entries(schema.properties)) {
        clean.properties[key] = this.cleanSchemaForGemini(prop);
      }
    }

    // Handle required
    if (schema.required && Array.isArray(schema.required)) {
      clean.required = schema.required.filter((r: any) => typeof r === 'string');
    }

    // Handle items
    if (schema.items) {
      clean.items = this.cleanSchemaForGemini(schema.items);
    }

    // Handle enum
    if (schema.enum && Array.isArray(schema.enum)) {
      clean.enum = schema.enum;
    }

    return clean;
  }

  /**
   * Returns provider-ready tool declarations: Gemini expects uppercase schema
   * types, while OpenAI and Claude expect standard lowercase JSON Schema.
   */
  getToolDeclarations(provider: ToolSchemaProvider = 'gemini'): any[] {
    return Array.from(this.tools.values()).map(({ tool }) => {
      const rawSchema = tool.inputSchema || { type: 'object', properties: {} };
      const parameters =
        provider === 'gemini'
          ? this.cleanSchemaForGemini(rawSchema)
          : this.cleanSchemaForJsonSchema(rawSchema);
      return {
        name: tool.name,
        description: tool.description,
        parameters
      };
    });
  }

  getGeminiTools(): any[] {
    const functionDeclarations = this.getToolDeclarations('gemini');
    if (functionDeclarations.length === 0) return [];

    return [{
      functionDeclarations: functionDeclarations
    }];
  }

  private cleanSchemaForJsonSchema(schema: any): any {
    if (!schema || typeof schema !== 'object') {
      return schema;
    }
    if (Array.isArray(schema)) {
      return schema.map((item) => this.cleanSchemaForJsonSchema(item));
    }

    // Collapse anyOf/oneOf/allOf to the first usable branch (e.g. optional unions)
    for (const combinator of ['anyOf', 'oneOf', 'allOf'] as const) {
      const branches = schema[combinator];
      if (Array.isArray(branches) && branches.length > 0) {
        const firstValid =
          branches.find((s: any) => s && (s.type || s.properties || s.items)) || branches[0];
        return this.cleanSchemaForJsonSchema({
          ...schema,
          [combinator]: undefined,
          ...firstValid,
        });
      }
    }

    const clean: any = {};
    if ('type' in schema) {
      let typeVal = schema.type;
      if (Array.isArray(typeVal)) {
        typeVal = typeVal.find((t: any) => t !== 'null' && t !== 'undefined') || typeVal[0];
      }
      if (typeof typeVal === 'string') {
        const normalized = typeVal.toLowerCase();
        clean.type = ['object', 'array', 'string', 'number', 'integer', 'boolean'].includes(normalized)
          ? normalized
          : 'string';
      }
    } else if (schema.properties) {
      clean.type = 'object';
    }

    if (typeof schema.description === 'string') {
      clean.description = schema.description;
    }
    if (schema.properties && typeof schema.properties === 'object') {
      clean.properties = {};
      for (const [key, prop] of Object.entries(schema.properties)) {
        clean.properties[key] = this.cleanSchemaForJsonSchema(prop);
      }
    }
    if (schema.required && Array.isArray(schema.required)) {
      clean.required = schema.required.filter((r: any) => typeof r === 'string');
    }
    if (schema.items) {
      clean.items = this.cleanSchemaForJsonSchema(schema.items);
    }
    if (schema.enum && Array.isArray(schema.enum) && schema.enum.length > 0) {
      clean.enum = schema.enum;
    }
    return clean;
  }

  private cleanup(serverId: string): void {
    this.clients.delete(serverId);
    this.processes.delete(serverId);
    // Remove tools associated with this server
    for (const [name, info] of this.tools.entries()) {
      if (info.serverId === serverId) {
        this.tools.delete(name);
      }
    }
    this.getAllTools().then(tools => {
      this.emit('tools-updated', tools);
    });
  }

  shutdown(): void {
    for (const serverId of Array.from(this.processes.keys())) {
      this.disconnectServer(serverId);
    }
  }
}
