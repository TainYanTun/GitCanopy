import fetch from 'node-fetch';
import { logError, logInfo } from './logger-service';
import { McpService } from './mcp-service';
import { AiService, AiProvider, AgentToolExchange } from './ai-service';
import { AgentStep, ChatMessage, MAX_AGENT_STEPS } from '../../shared/types';
import { DEFAULT_GITLAB_API_URL, normalizeGitLabApiUrl } from '../../shared/gitlab-url';

export { MAX_AGENT_STEPS };

export interface AgentChatConfig {
  gitlabToken: string;
  aiProvider: AiProvider;
  aiApiKey?: string;
  aiModel?: string;
  gitlabProjectId?: string;
  gitlabProjectPath?: string;
}

export interface AgentChatOptions {
  history?: ChatMessage[];
  signal?: AbortSignal;
  /** Invoked as each tool step completes, enabling live trace updates in the UI. */
  onStep?: (step: AgentStep) => void;
}

export interface AgentChatResult {
  message: string;
  actions?: Array<{
    type: string;
    payload: any;
  }>;
  steps: AgentStep[];
}

const PROJECT_FIELDS = ['project_id', 'projectId', 'project_path', 'projectPath'];

function isAbortError(error: any, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || error?.name === 'AbortError';
}

function providerLabel(provider: AiProvider): string {
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

export class GitLabAgentService {
  private mcpService: McpService | null = null;

  setMcpService(mcpService: McpService) {
    this.mcpService = mcpService;
  }

  private parseContext(context?: string): any {
    if (!context) return {};
    try {
      const parsed = JSON.parse(context);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private parseDirectCommand(prompt: string): { toolName: string; args: Record<string, any> } {
    const trimmed = prompt.trim().replace(/^@/, '');
    const firstSpace = trimmed.search(/\s/);
    const toolName = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
    const rest = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1);

    const args: Record<string, any> = {};
    const argPattern = /([A-Za-z0-9_.-]+)=("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S+)/g;
    let match: RegExpExecArray | null;
    while ((match = argPattern.exec(rest)) !== null) {
      let value = match[2];
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1).replace(/\\(["'])/g, '$1');
      }
      args[match[1]] = value;
    }
    return { toolName, args };
  }

  private applyProjectDefaults(
    args: Record<string, any>,
    sessionContext: any,
    config: AgentChatConfig,
    toolDef?: any,
  ): Record<string, any> {
    const projectId = config.gitlabProjectId || sessionContext.gitlabProjectId;
    const projectPath = config.gitlabProjectPath || sessionContext.gitlabProjectPath;
    const properties = toolDef?.inputSchema?.properties;
    const propertyNames = properties && typeof properties === 'object' ? Object.keys(properties) : [];

    // When the tool schema is known, only inject the project fields it declares.
    const idFields =
      propertyNames.length > 0
        ? ['project_id', 'projectId'].filter((field) => propertyNames.includes(field))
        : ['project_id', 'projectId'];
    const pathFields =
      propertyNames.length > 0
        ? ['project_path', 'projectPath'].filter((field) => propertyNames.includes(field))
        : ['project_path', 'projectPath'];

    for (const field of idFields) {
      if (!args[field] && projectId) args[field] = projectId;
    }
    for (const field of pathFields) {
      if (!args[field] && projectPath) args[field] = projectPath;
    }
    return args;
  }

  private findMissingProjectField(toolDef: any, args: Record<string, any>): string | undefined {
    const required: string[] = toolDef?.inputSchema?.required || [];
    const requiredProjectField = required.find((field) => PROJECT_FIELDS.includes(field));
    if (requiredProjectField && !args[requiredProjectField]) {
      return requiredProjectField;
    }
    return undefined;
  }

  private projectContextMessage(toolName: string, requiredField: string, direct: boolean): string {
    if (direct) {
      return `### project_context_required\n\nI need a **Project ID** or **Project Path** to execute \`@${toolName}\`. \n\nYou can:\n1. Provide it directly: \`@${toolName} ${requiredField}=YOUR_ID\`\n2. Set it globally in **Settings** (top bar) so I can remember it for this repository.`;
    }
    return `I'm trying to use the \`${toolName}\` tool, but I couldn't find a **Project ID** or **Project Path**. \n\nPlease provide your GitLab Project ID or configure it in **Settings** (top bar) so I can automate this for you.`;
  }

  /**
   * Runs a single tool call with timing/trace recording. Errors are returned
   * rather than thrown so the agent loop can feed them back to the model.
   */
  private async executeToolStep(
    stepNumber: number,
    toolName: string,
    args: Record<string, any>,
    onStep?: (step: AgentStep) => void,
  ): Promise<{ step: AgentStep; result: any }> {
    const startedAt = Date.now();
    let result: any;
    let errorMessage: string | undefined;

    try {
      if (!this.mcpService) throw new Error('MCP service not connected.');
      result = await this.mcpService.callTool(toolName, args);
    } catch (error: any) {
      errorMessage = error?.message || String(error);
      result = { error: errorMessage };
    }

    const step: AgentStep = {
      step: stepNumber,
      tool: toolName,
      args,
      status: errorMessage ? 'error' : 'ok',
      durationMs: Date.now() - startedAt,
      ...(errorMessage ? { error: errorMessage } : {}),
    };
    onStep?.(step);
    return { step, result };
  }

  /**
   * Handles a Mycelia chat turn: explicit `@tool` commands run directly, while
   * natural-language requests run a bounded multi-step tool loop (up to
   * MAX_AGENT_STEPS) with per-step trace and timeout/cancellation guardrails.
   */
  async chat(
    prompt: string,
    context: string,
    config: AgentChatConfig,
    aiService: AiService,
    options: AgentChatOptions = {},
  ): Promise<AgentChatResult> {
    if (!prompt) throw new Error("prompt_required");
    if (!config.gitlabToken) throw new Error("token_required");

    if (!this.mcpService) {
      return { message: "### agent_offline\n\nmcp_server_not_connected", actions: [], steps: [] };
    }

    const { history, signal, onStep } = options;
    const sessionContext = this.parseContext(context);

    // 1. Explicit @ command — direct single tool execution
    if (prompt.trim().startsWith("@")) {
      try {
        const parsed = this.parseDirectCommand(prompt);
        const toolName = parsed.toolName;
        if (!toolName) {
          return { message: "### invalid_command\n\nUsage: `@tool_name key=value`", actions: [], steps: [] };
        }

        const allTools = await this.mcpService.getAllTools();
        const toolDef = allTools.find((t) => t.name === toolName);
        if (!toolDef) {
          return {
            message: `### tool_not_found\n\nNo MCP tool named \`${toolName}\` is available. Check the tool list in the MCP status panel.`,
            actions: [],
            steps: [],
          };
        }
        const args = this.applyProjectDefaults(parsed.args, sessionContext, config, toolDef);

        const missingField = this.findMissingProjectField(toolDef, args);
        if (missingField) {
          return {
            message: this.projectContextMessage(toolName, missingField, true),
            actions: [],
            steps: [],
          };
        }

        logInfo("GitLabAgent", `exec_direct_tool: ${toolName} with args: ${JSON.stringify(args)}`);
        const { step, result } = await this.executeToolStep(1, toolName, args, onStep);
        const steps = [step];
        const actions = [{ type: 'mcp_call', payload: { tool: toolName, args, result } }];

        if (step.status === 'error') {
          return {
            message: `### execution_error\n\n${step.error}`,
            actions,
            steps,
          };
        }

        let finalMessage = `### direct_tool_execution: ${toolName}\n\n${JSON.stringify(result, null, 2)}`;

        if (config.aiApiKey) {
          try {
            logInfo("App", `Attempting AI summarization for: ${prompt}`);
            const formattedMessage = await aiService.summarizeAgentResult(
              prompt,
              toolName,
              result,
              config.aiApiKey,
              config.aiProvider,
              config.aiModel,
              signal,
            );
            finalMessage = formattedMessage;
          } catch (err: any) {
            if (isAbortError(err, signal)) {
              return { message: "Request cancelled.", actions, steps };
            }
            logError("App", `AI summarization failed: ${err}`);
            finalMessage = `${finalMessage}\n\n---\n**Notice**: ${providerLabel(config.aiProvider)} summarization unavailable. ${err.message || "The service may be unreachable or misconfigured."} Showing raw tool output.`;
          }
        } else {
          finalMessage = `${finalMessage}\n\n---\n**Note**: Set up your **${config.aiProvider.toUpperCase()} API Key** in **Settings** to enable AI summarization and formatting for Mycelia tools.`;
        }

        return { message: finalMessage, actions, steps };
      } catch (e: any) {
        logError("GitLabAgent", `agent_failed: ${e.message}`);
        return { message: `### execution_error\n\n${e.message}`, actions: [], steps: [] };
      }
    }

    // 2. Natural language — bounded multi-step agent loop
    if (!config.aiApiKey) {
      throw new Error(`${providerLabel(config.aiProvider)} API Key not configured for Agent usage.`);
    }

    const toolDeclarations = this.mcpService.getToolDeclarations(config.aiProvider);
    if (toolDeclarations.length === 0) {
      return {
        message: "No GitLab tools available. Please ensure MCP server is initialized.",
        actions: [],
        steps: [],
      };
    }

    const allTools = await this.mcpService.getAllTools();
    const toolMap = new Map(allTools.map((tool) => [tool.name, tool]));

    const steps: AgentStep[] = [];
    const actions: AgentChatResult['actions'] = [];
    const exchanges: AgentToolExchange[] = [];
    let finalMessage = '';
    let cancelled = false;
    let missingContext = false;
    let lastExecution: { toolName: string; result: any } | null = null;
    let stepNumber = 0;

    while (stepNumber < MAX_AGENT_STEPS) {
      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      let cycleResult: {
        message: string;
        toolCall?: {
          name: string;
          args: any;
          thoughtSignature?: string;
          openAiCallId?: string;
          openAiOutputItems?: any[];
          claudeContent?: any[];
          claudeToolUseId?: string;
        };
      };
      try {
        cycleResult = await aiService.runAgentCycle(
          prompt,
          toolDeclarations,
          config.aiApiKey,
          config.aiProvider,
          config.aiModel,
          {
            context,
            history,
            toolExchanges: exchanges,
            signal,
          },
        );
      } catch (err: any) {
        if (isAbortError(err, signal)) {
          cancelled = true;
          break;
        }
        const agentError = `### agent_error\n\n${err?.message || err}`;
        if (!lastExecution) {
          return { message: agentError, actions, steps };
        }
        // Try to salvage a useful answer from the last successful tool result
        try {
          finalMessage = await aiService.summarizeAgentResult(
            prompt,
            lastExecution.toolName,
            lastExecution.result,
            config.aiApiKey,
            config.aiProvider,
            config.aiModel,
            signal,
          );
          finalMessage += `\n\n---\n**Notice**: The agent stopped after ${steps.length} step(s): ${err?.message || err}`;
        } catch {
          finalMessage = `### tool_execution_result: ${lastExecution.toolName}\n\n${JSON.stringify(lastExecution.result, null, 2)}\n\n---\n**Notice**: The agent stopped after ${steps.length} step(s): ${err?.message || err}`;
        }
        break;
      }

      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      if (!cycleResult.toolCall) {
        finalMessage = cycleResult.message;
        break;
      }

      const toolName = cycleResult.toolCall.name;
      const toolDef = toolMap.get(toolName);
      const args = this.applyProjectDefaults(
        { ...(cycleResult.toolCall.args || {}) },
        sessionContext,
        config,
        toolDef,
      );

      // Validate required project context before executing the tool
      if (toolDef) {
        const missingField = this.findMissingProjectField(toolDef, args);
        if (missingField) {
          finalMessage = this.projectContextMessage(toolName, missingField, false);
          missingContext = true;
          break;
        }
      }

      stepNumber += 1;
      logInfo("App", `Agent executing tool step ${stepNumber}: ${toolName} with args: ${JSON.stringify(args)}`);
      const { step, result } = await this.executeToolStep(stepNumber, toolName, args, onStep);
      steps.push(step);
      actions.push({ type: 'mcp_call', payload: { tool: toolName, args, result } });
      exchanges.push({
        toolName,
        args,
        result,
        ...(cycleResult.toolCall.thoughtSignature
          ? { thoughtSignature: cycleResult.toolCall.thoughtSignature }
          : {}),
        ...(cycleResult.toolCall.openAiCallId
          ? { openAiCallId: cycleResult.toolCall.openAiCallId }
          : {}),
        ...(cycleResult.toolCall.openAiOutputItems?.length
          ? { openAiOutputItems: cycleResult.toolCall.openAiOutputItems }
          : {}),
        ...(cycleResult.toolCall.claudeToolUseId
          ? { claudeToolUseId: cycleResult.toolCall.claudeToolUseId }
          : {}),
        ...(cycleResult.toolCall.claudeContent?.length
          ? { claudeContent: cycleResult.toolCall.claudeContent }
          : {}),
      });
      lastExecution = { toolName, result };
    }

    if (cancelled) {
      return {
        message:
          steps.length > 0
            ? `Request cancelled after ${steps.length} tool step(s).`
            : "Request cancelled.",
        actions,
        steps,
      };
    }

    // If the loop hit the step limit (or ran tools without a final answer),
    // force one final turn with tools disabled so the model must summarize.
    if (!finalMessage && !missingContext && lastExecution) {
      try {
        const finalCycle = await aiService.runAgentCycle(
          prompt,
          toolDeclarations,
          config.aiApiKey,
          config.aiProvider,
          config.aiModel,
          {
            context,
            history,
            toolExchanges: exchanges,
            allowTools: false,
            signal,
          },
        );
        finalMessage = finalCycle.message;
        if (stepNumber >= MAX_AGENT_STEPS) {
          finalMessage += `\n\n_Stopped after reaching the ${MAX_AGENT_STEPS}-step tool limit._`;
        }
      } catch (err: any) {
        if (isAbortError(err, signal)) {
          return {
            message: `Request cancelled after ${steps.length} tool step(s).`,
            actions,
            steps,
          };
        }
        try {
          finalMessage = await aiService.summarizeAgentResult(
            prompt,
            lastExecution.toolName,
            lastExecution.result,
            config.aiApiKey,
            config.aiProvider,
            config.aiModel,
            signal,
          );
        } catch {
          finalMessage = `### tool_execution_result: ${lastExecution.toolName}\n\n${JSON.stringify(lastExecution.result, null, 2)}\n\n---\n**Notice**: The final ${providerLabel(config.aiProvider)} summary failed (${err?.message || err}). Showing raw data instead.`;
        }
      }
    }

    if (!finalMessage) {
      finalMessage = steps.length > 0 ? "Completed tool steps without a summary." : "No response.";
    }

    return { message: finalMessage, actions, steps };
  }

  async createIssue(
    title: string,
    description: string,
    gitlabToken: string,
    projectId: string,
    apiUrl?: string
  ): Promise<{ webUrl: string }> {
    if (!title || !description) throw new Error("Title and description are required.");
    if (!gitlabToken) throw new Error("GitLab Token is required.");
    if (!projectId) throw new Error("Project ID is required.");

    // Use REST API for Issue Creation (simpler than GraphQL for this specific task)
    // Ensure projectId is numeric or URL-encoded path
    const numericId = projectId.replace('gid://gitlab/Project/', '');

    // Respect self-hosted GitLab API URLs from Settings; default to GitLab.com.
    // Normalize instance/project URLs so requests never hit Cloudflare HTML routes.
    const baseUrl = normalizeGitLabApiUrl(apiUrl) || DEFAULT_GITLAB_API_URL;

    const url = `${baseUrl}/projects/${encodeURIComponent(numericId)}/issues`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${gitlabToken}`
      },
      body: JSON.stringify({
        title: title,
        description: description,
        labels: 'security, automated-audit'
      })
    });

    if (!response.ok) {
      let detail = response.statusText;
      try {
        const body = await response.json() as any;
        if (body?.message) {
          detail = typeof body.message === 'string' ? body.message : JSON.stringify(body.message);
        }
      } catch { /* response body was not JSON */ }
      throw new Error(`Failed to create issue (${response.status}): ${detail}`);
    }

    const data = await response.json() as any;
    return { webUrl: data.web_url };
  }
}
