import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { dirname } from "path";
import { AgentStep, ChatMessage } from "../../shared/types";

const MAX_MESSAGES_PER_REPO = 100;
const MAX_STEPS_PER_MESSAGE = 20;

/**
 * File-backed per-repository chat history for the Mycelia agent.
 * Stored as a JSON map of repoPath -> ChatMessage[] so conversations survive
 * app restarts without bloating settings.json.
 */
export class ChatHistoryService {
  constructor(
    private readonly filePath: string,
    private readonly maxMessagesPerRepo: number = MAX_MESSAGES_PER_REPO,
  ) {}

  private readAll(): Record<string, ChatMessage[]> {
    try {
      if (!existsSync(this.filePath)) return {};
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return parsed as Record<string, ChatMessage[]>;
    } catch {
      // Corrupt or unreadable history file: start fresh rather than crashing the agent pane
      return {};
    }
  }

  private writeAll(data: Record<string, ChatMessage[]>): void {
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    // Write to a temp file then rename for atomic replacement
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    renameSync(tmpPath, this.filePath);
  }

  private sanitizeMessages(messages: unknown): ChatMessage[] {
    if (!Array.isArray(messages)) return [];
    const sanitized: ChatMessage[] = [];
    for (const raw of messages) {
      if (!raw || typeof raw !== "object") continue;
      const candidate = raw as Partial<ChatMessage>;
      if (candidate.role !== "user" && candidate.role !== "agent") continue;
      if (typeof candidate.content !== "string") continue;
      const message: ChatMessage = {
        role: candidate.role,
        content: candidate.content,
        timestamp:
          typeof candidate.timestamp === "number" && Number.isFinite(candidate.timestamp)
            ? candidate.timestamp
            : Date.now(),
      };
      if (Array.isArray(candidate.steps)) {
        const steps: AgentStep[] = [];
        for (const rawStep of candidate.steps.slice(0, MAX_STEPS_PER_MESSAGE)) {
          if (!rawStep || typeof rawStep !== "object") continue;
          const step = rawStep as Partial<AgentStep>;
          if (typeof step.tool !== "string" || typeof step.step !== "number") continue;
          steps.push({
            step: step.step,
            tool: step.tool,
            args: step.args,
            status: step.status === "error" ? "error" : "ok",
            durationMs:
              typeof step.durationMs === "number" && Number.isFinite(step.durationMs)
                ? step.durationMs
                : 0,
            ...(typeof step.error === "string" ? { error: step.error } : {}),
          });
        }
        if (steps.length > 0) message.steps = steps;
      }
      sanitized.push(message);
    }
    return sanitized.slice(-this.maxMessagesPerRepo);
  }

  async getHistory(repoPath: string): Promise<ChatMessage[]> {
    if (!repoPath) return [];
    const all = this.readAll();
    return this.sanitizeMessages(all[repoPath]);
  }

  async saveHistory(repoPath: string, messages: ChatMessage[]): Promise<void> {
    if (!repoPath) return;
    const all = this.readAll();
    const sanitized = this.sanitizeMessages(messages);
    if (sanitized.length === 0) {
      delete all[repoPath];
    } else {
      all[repoPath] = sanitized;
    }
    this.writeAll(all);
  }

  async clearHistory(repoPath: string): Promise<void> {
    if (!repoPath) return;
    const all = this.readAll();
    if (repoPath in all) {
      delete all[repoPath];
      this.writeAll(all);
    }
  }
}
