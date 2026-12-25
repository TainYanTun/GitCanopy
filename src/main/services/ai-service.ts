import fetch from 'node-fetch';
import { logError } from './logger-service';
import { LRUCache } from 'lru-cache';
import { ChatMessage } from '../../shared/types';

export type AiProvider = 'gemini' | 'openai' | 'claude';

export interface AgentToolExchange {
  toolName: string;
  args: any;
  result: any;
}

export interface AgentCycleOptions {
  context?: string;
  history?: ChatMessage[];
  /** Tool calls already executed earlier in this turn (results fed back to the model). */
  toolExchanges?: AgentToolExchange[];
  /** Set false for the final turn so the model must answer without calling more tools. */
  allowTools?: boolean;
  signal?: AbortSignal;
}

export type FetchLike = (url: string, init?: any) => Promise<any>;

const MAX_TOOL_RESULT_CHARS = 24_000;

function requestCancelledError(): Error {
  const error = new Error('Request cancelled.');
  error.name = 'AbortError';
  return error;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(requestCancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(requestCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface GeneratedMessage {
  summary: string;
  description: string;
}

interface CodeReviewResult {
  score: number;
  summary: string;
  issues: Array<{
    type: 'security' | 'bug' | 'optimization' | 'style';
    file: string;
    message: string;
    severity: 'high' | 'medium' | 'low';
  }>;
}

export interface SecurityAuditResult {
  isSafe: boolean;
  findings: Array<{
    type: 'secret' | 'vulnerability' | 'compliance';
    file: string;
    message: string;
    severity: 'critical' | 'high' | 'medium' | 'low';
    snippet?: string;
    remediation?: string;
  }>;
  summary: string;
}

export class AiService {
  private cache = new LRUCache<string, any>({ max: 100, ttl: 1000 * 60 * 60 }); // 1 hour cache

  constructor(private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike) {}

  /** Serializes tool output for model consumption, truncating oversized payloads. */
  private stringifyForModel(value: any): string {
    let text: string;
    if (typeof value === 'string') {
      text = value;
    } else {
      try {
        text = JSON.stringify(value ?? null);
      } catch {
        text = String(value);
      }
    }
    if (text.length <= MAX_TOOL_RESULT_CHARS) return text;
    return `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n…[truncated ${text.length - MAX_TOOL_RESULT_CHARS} chars]`;
  }

  private buildSystemPrompt(context?: string): string {
    let systemPrompt = `You are Mycelia, the intelligent developer assistant for GitCanopy. Assist the user by executing external tools using Model Context Protocol (MCP). Use your reasoning ability to decide which tool is best suited for the user's prompt. You may call tools step by step: inspect the result of one call and use it to decide the next call. When you have enough information, answer the user directly without calling another tool.`;
    if (context) {
      try {
        const parsed = JSON.parse(context);
        if (parsed.gitlabProjectId || parsed.gitlabProjectPath) {
          systemPrompt += `\n\nActive GitLab Repository Context:\n`;
          if (parsed.gitlabProjectId) {
            systemPrompt += `- GitLab Project ID: "${parsed.gitlabProjectId}"\n`;
          }
          if (parsed.gitlabProjectPath) {
            systemPrompt += `- GitLab Project Path: "${parsed.gitlabProjectPath}"\n`;
          }
          systemPrompt += `IMPORTANT: When calling any tools that require a project_id, projectId, project_path, or projectPath parameter, use these active context values automatically instead of asking the user for them!`;
        }
      } catch (e) { /* ignore */ }
    }
    return systemPrompt;
  }

  private filterDiff(diff: string): string {
    if (!diff) return "";
    
    // Split into hunks per file
    const sections = diff.split(/^diff --git /m);
    const filteredSections = sections.filter(section => {
      if (!section.trim()) return false;
      
      const firstLine = section.split('\n')[0];
      const fileName = firstLine.split(' ').pop() || "";
      
      // Filter out noisy files
      const noisyExtensions = ['.lock', 'lock.json', '.min.js', '.map', '.pnp.js'];
      const noisyPaths = ['node_modules/', 'dist/', 'build/', '.next/', 'out/'];
      
      if (noisyExtensions.some(ext => fileName.endsWith(ext))) return false;
      if (noisyPaths.some(p => section.includes(p))) return false;
      
      // Skip binary markers
      if (section.includes('Binary files')) return false;
      
      return true;
    });

    return filteredSections.join('diff --git ').substring(0, 40000);
  }

  private extractJson(content: string): any {
    try {
      // First, try to find a JSON object using brace matching
      const startIndex = content.indexOf('{');
      const endIndex = content.lastIndexOf('}');
      
      if (startIndex !== -1 && endIndex !== -1 && endIndex > startIndex) {
        const jsonStr = content.substring(startIndex, endIndex + 1);
        return JSON.parse(jsonStr);
      }

      // Fallback to cleaning markdown tags if braces aren't found or parsing fails
      // Make the regex case insensitive
      const cleanJson = content.replace(/```json/gi, '').replace(/```/g, '').trim();
      return JSON.parse(cleanJson);
    } catch (e) {
      logError("AiService", `Failed to parse JSON from content: ${content.substring(0, 100)}...`);
      throw new Error("Failed to parse AI response as JSON.");
    }
  }

  private normalizeModel(model?: string): string {
    // Honor the model selected in Settings; fall back to the default when unset.
    return model && model.trim() ? model.trim() : 'gemini-2.5-flash';
  }


  async reviewCode(
    diff: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<CodeReviewResult> {
    if (!diff || !diff.trim()) throw new Error("Diff is empty.");
    
    const cleanDiff = this.filterDiff(diff);
    
    const prompt = `
You are a strict Senior Software Engineer performing a quality review.
Analyze the following git diff for architectural integrity, logical bugs, performance bottlenecks, and adherence to clean code principles.

IMPORTANT: Do NOT focus on security vulnerabilities or hardcoded secrets (these are handled by a separate auditor). Focus entirely on "how" the code is written and if it works correctly.

Return ONLY a raw JSON object (no markdown, no backticks) with this structure:
{
  "score": number, // 0-100 (100 is perfect)
  "summary": "Short markdown summary of the architectural and logic quality",
  "issues": [
    {
      "type": "bug" | "optimization" | "style" | "refactor",
      "file": "filename (guess if unknown)",
      "message": "concise explanation of the logical or structural issue",
      "severity": "high" | "medium" | "low"
    }
  ]
}

Diff:
${cleanDiff}
`;

    let content = "";

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" }
        }),
      }, 3, 1000, 120000);
      const data = await response.json();
      content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || 'gpt-4o',
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' }
        }),
      }, 3, 1000, 120000);
      const data = await response.json();
      content = data.choices[0].message.content;
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: model || 'claude-3-5-sonnet-latest',
          max_tokens: 4096,
          messages: [{ role: 'user', content: prompt }]
        }),
      }, 3, 1000, 120000);
      const data = await response.json();
      content = data.content[0].text;
    }

    return this.extractJson(content);
  }

  async decorateToolOutput(
    toolName: string,
    rawData: any,
    userPrompt: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<string> {
    const prompt = `
You are the Mycelia AI Agent for GitCanopy. 
The user asked: "${userPrompt}"
The tool "${toolName}" returned this raw data:
${JSON.stringify(rawData).substring(0, 10000)}

Your task is to "decorate" this output into a spectacular but hyper-minimalist Markdown response.
Rules:
1. NO EMOJIS.
2. Keep it extremely clean and professional.
3. Focus on the most relevant information for the user's prompt.
4. Use minimalist tables or lists if needed.
5. If there is an error in the raw data, explain it simply.
6. Do not use conversational filler (e.g., "Here is what I found"). Just present the data.
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await response.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || "Failed to decorate output.";
    }
    // Fallback for others...
    return "Output decoration only supported for Gemini currently.";
  }

  async auditSecurity(
    diff: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<SecurityAuditResult> {
    if (!diff || !diff.trim()) throw new Error("Diff is empty.");
    
    const cleanDiff = this.filterDiff(diff);
    
    const prompt = `
You are a highly paranoid Security Auditor and Automated Guard Agent.
Analyze the following git diff EXCLUSIVELY for critical security risks and safety violations.

IMPORTANT: Do NOT review general code logic, performance, or style (these are handled by a separate reviewer). Focus entirely on "safety" and preventing data leaks or attacks.

Specifically look for:
1. Hardcoded secrets (API keys, tokens, passwords).
2. Vulnerabilities (SQL injection, XSS, insecure dependencies, buffer overflows).
3. Compliance violations (GDPR, HIPAA, SOC2).

Return ONLY a raw JSON object (no markdown, no backticks) with this structure:
{
  "isSafe": boolean, // false if ANY finding is 'high' or 'critical'
  "summary": "Brief executive summary of security findings",
  "findings": [
    {
      "type": "secret" | "vulnerability" | "compliance",
      "file": "filename",
      "message": "concise explanation of the risk",
      "severity": "critical" | "high" | "medium" | "low",
      "snippet": "the specific line of code that is problematic",
      "remediation": "how to fix this (e.g., 'use environment variables', 'escape user input')"
    }
  ]
}

If no issues are found, return "findings": [].

Diff:
${cleanDiff}
`;

    let content = "";

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" }
        }),
      }, 3, 1000, 120000);
      const data = await response.json();
      content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || 'gpt-4o',
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' }
        }),
      }, 3, 1000, 120000);
      const data = await response.json();
      content = data.choices[0].message.content;
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: model || 'claude-3-5-sonnet-latest',
          max_tokens: 4096,
          messages: [{ role: 'user', content: prompt }]
        }),
      }, 3, 1000, 120000);
      const data = await response.json();
      content = data.content[0].text;
    }

    return this.extractJson(content);
  }

  async generateCommitMessage(
    diff: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<GeneratedMessage> {
    if (!diff || !diff.trim()) throw new Error("Diff is empty.");
    if (!apiKey) throw new Error(`API Key for ${provider} is missing.`);

    const prompt = `
You are an expert software engineer. 
Analyze the following git diff and generate a semantic commit message following the Conventional Commits specification.
Return ONLY a raw JSON object (no markdown formatting, no backticks) with the following structure:
{
  "summary": "type(scope): concise description (max 72 chars)",
  "description": "- bullet point explaining why\\n- another bullet point explaining what changed"
}

Diff:
${this.filterDiff(diff)} 
`;

    if (provider === 'gemini') {
      return this.generateWithGemini(prompt, apiKey, this.normalizeModel(model));
    } else if (provider === 'openai') {
      return this.generateWithOpenAI(prompt, apiKey, model || 'gpt-4o');
    } else if (provider === 'claude') {
      return this.generateWithClaude(prompt, apiKey, model || 'claude-3-5-sonnet-latest');
    }
    throw new Error(`Provider ${provider} not supported.`);
  }

  private async generateWithGemini(prompt: string, apiKey: string, model: string): Promise<GeneratedMessage> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
    try {
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" }
        }),
      });
      if (!response.ok) throw new Error(`Gemini API Error (${response.status}): ${await response.text()}`);
      const data = await response.json();
      const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
      return this.parseJsonMessage(content);
    } catch (error) {
      logError("AiService", `Gemini failed: ${error}`);
      throw error;
    }
  }

  private async generateWithOpenAI(prompt: string, apiKey: string, model: string): Promise<GeneratedMessage> {
    const url = 'https://api.openai.com/v1/chat/completions';
    try {
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' }
        }),
      });
      if (!response.ok) throw new Error(`OpenAI API Error (${response.status}): ${await response.text()}`);
      const data = await response.json();
      return this.parseJsonMessage(data.choices[0].message.content);
    } catch (error) {
      logError("AiService", `OpenAI failed: ${error}`);
      throw error;
    }
  }

  private async generateWithClaude(prompt: string, apiKey: string, model: string): Promise<GeneratedMessage> {
    const url = 'https://api.anthropic.com/v1/messages';
    try {
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          messages: [{ role: 'user', content: prompt }]
        }),
      });
      if (!response.ok) throw new Error(`Claude API Error (${response.status}): ${await response.text()}`);
      const data = await response.json();
      return this.parseJsonMessage(data.content[0].text);
    } catch (error) {
      logError("AiService", `Claude failed: ${error}`);
      throw error;
    }
  }

  private parseJsonMessage(content: string): GeneratedMessage {
    try {
      const parsed = this.extractJson(content);
      return {
        summary: parsed.summary || "chore: update code",
        description: parsed.description || ""
      };
    } catch (e) {
      throw new Error("Failed to parse AI response as JSON.");
    }
  }

  private async fetchWithRetry(
    url: string,
    options: any,
    retries = 3,
    backoff = 1000,
    timeoutMs = 60000,
    externalSignal?: AbortSignal,
  ): Promise<any> {
    const timeoutSec = Math.round(timeoutMs / 1000);
    for (let i = 0; i < retries; i++) {
      if (externalSignal?.aborted) throw requestCancelledError();

      // Create a fresh AbortController per attempt so the timeout resets between retries
      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await this.fetchImpl(url, { ...options, signal: controller.signal });
        clearTimeout(timeout);
        if (externalSignal?.aborted) throw requestCancelledError();
        if (response.status === 503 || response.status === 429) {
          if (i < retries - 1) {
            await wait(backoff, externalSignal);
            backoff *= 2;
            continue;
          }
        }
        return response;
      } catch (err: any) {
        clearTimeout(timeout);
        if (externalSignal?.aborted) throw requestCancelledError();
        if (err.name === 'AbortError') throw new Error(`Request timed out after ${timeoutSec} seconds.`);
        if (i === retries - 1) throw err;
        await wait(backoff, externalSignal);
        backoff *= 2;
      } finally {
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }
    }
    throw new Error('Request failed after retries.');
  }

  async resolveConflictWithAi(
    current: string,
    incoming: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    instruction?: string,
    model?: string
  ): Promise<string> {
    const prompt = `
You are an expert developer resolving a merge conflict.
Below are two versions of a code block. 
Merge them intelligently, preserving logic from both where appropriate. 
If the changes are mutually exclusive, prefer the one that seems more complete or bug-free.
${instruction ? `\nSPECIAL USER INSTRUCTION: ${instruction}\n` : ""}
Return ONLY the resolved code block. No markdown, no backticks, no explanations.

<<< CURRENT (OURS) >>>
${current}

<<< INCOMING (THEIRS) >>>
${incoming}
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await response.json();
      return this.cleanCode(data.candidates?.[0]?.content?.parts?.[0]?.text);
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model || 'gpt-4o', messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return this.cleanCode(data.choices[0].message.content);
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: model || 'claude-3-5-sonnet-latest', max_tokens: 2048, messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return this.cleanCode(data.content[0].text);
    }
    throw new Error("Provider not supported");
  }

  private cleanCode(content: string): string {
    // 1. Try to find content within markdown code blocks ```...```
    const codeBlockRegex = /```(?:[\w\-.]+)?\s*([\s\S]*?)\s*```/i;
    const match = content.match(codeBlockRegex);
    
    if (match && match[1]) {
      return match[1].trim();
    }

    // 2. Fallback: If no code blocks, assume the whole text is code but trim whitespace
    // potentially removing "Here is the code:" prefixes if they don't use markdown is hard 
    // without risking deleting code, so we rely on the prompt being strict.
    // But we can clean common "output only" markers.
    return content.trim();
  }

  async explainDiff(
    diff: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<string> {
    const prompt = `
You are an expert technical lead. 
Analyze the following git diff and provide a high-level explanation of WHAT changed and WHY.
Focus on architectural impact and potential risks. 
Keep it concise but insightful. Use markdown formatting.

Diff:
${diff.substring(0, 30000)}
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      }, 3, 1000, 120000);
      const data = await response.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || "No explanation.";
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model || 'gpt-4o', messages: [{ role: 'user', content: prompt }] }),
      }, 3, 1000, 120000);
      const data = await response.json();
      return data.choices[0].message.content;
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: model || 'claude-3-5-sonnet-latest', max_tokens: 2048, messages: [{ role: 'user', content: prompt }] }),
      }, 3, 1000, 120000);
      const data = await response.json();
      return data.content[0].text;
    }
    throw new Error("Provider not supported");
  }

  async getTeamPulse(
    stats: any[],
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<string> {
    const prompt = `
You are a technical people manager. 
Based on the following team Git statistics, provide a 2-sentence "Team Pulse" summary.
Identify the team's current health, work rhythm, and if there are any risks (like knowledge silos or heavy individual load).
Be insightful and professional.

Team Stats:
${JSON.stringify(stats)}
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await response.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || "No summary available.";
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model || 'gpt-4o', messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return data.choices[0].message.content;
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: model || 'claude-3-5-sonnet-latest', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return data.content[0].text;
    }
    throw new Error("Provider not supported");
  }

  async translateNaturalLanguageToGit(
    query: string,
    context: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<string> {
    const prompt = `
You are a Git expert. Translate the following natural language request into a valid Git command.
The current repository context is: ${context}

Natural Language Request: "${query}"

Rules:
1. Return ONLY the git command (no markdown, no backticks, no explanations).
2. If the request is ambiguous, return the most likely command.
3. If the request is not related to Git, return "NOT_A_GIT_COMMAND".
4. Use standard Git CLI syntax.

Example:
Request: "checkout my last feature branch"
Response: git checkout feature/login

Example:
Request: "undo my last commit but keep changes"
Response: git reset --soft HEAD~1
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await response.json();
      return this.cleanCode(data.candidates?.[0]?.content?.parts?.[0]?.text || "NOT_A_GIT_COMMAND");
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model || 'gpt-4o', messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return this.cleanCode(data.choices[0].message.content);
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: model || 'claude-3-5-sonnet-latest', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return this.cleanCode(data.content[0].text);
    }
    throw new Error("Provider not supported");
  }

  async runAgentCycle(
    userPrompt: string,
    toolDeclarations: any[],
    apiKey: string,
    provider: AiProvider = 'gemini',
    model?: string,
    options: AgentCycleOptions = {},
  ): Promise<{ message: string; toolCall?: { name: string; args: any } }> {
    const { context, history, toolExchanges = [], allowTools = true, signal } = options;
    const systemPrompt = this.buildSystemPrompt(context);
    const usableTools = allowTools ? toolDeclarations || [] : [];

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;

      const contents: any[] = history
        ? history.map((m) => ({
            role: m.role === 'user' ? 'user' : 'model',
            parts: [{ text: m.content }],
          }))
        : [];
      contents.push({ role: 'user', parts: [{ text: userPrompt }] });

      for (const exchange of toolExchanges) {
        contents.push({
          role: 'model',
          parts: [{ functionCall: { name: exchange.toolName, args: exchange.args || {} } }],
        });
        let responseValue: any;
        try {
          const parsed =
            typeof exchange.result === 'string' ? JSON.parse(exchange.result) : exchange.result;
          responseValue = parsed && typeof parsed === 'object' ? parsed : { result: parsed };
        } catch {
          responseValue = { result: this.stringifyForModel(exchange.result) };
        }
        // Guard against oversized payloads being sent back to the model
        const serialized = this.stringifyForModel(responseValue);
        contents.push({
          role: 'user',
          parts: [{ functionResponse: { name: exchange.toolName, response: { result: serialized } } }],
        });
      }

      const body: any = {
        contents,
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
      };
      if (usableTools.length > 0) {
        body.tools = [{ functionDeclarations: usableTools }];
      }

      const response = await this.fetchWithRetry(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        3,
        1000,
        120000,
        signal,
      );

      if (!response.ok) {
        let errorDetail = "";
        try {
          const data = await response.json();
          errorDetail = data.error?.message || JSON.stringify(data);
        } catch {
          errorDetail = await response.text();
        }
        throw new Error(`Gemini Error (${response.status}): ${errorDetail}`);
      }
      const data = await response.json();
      const parts: any[] = data.candidates?.[0]?.content?.parts || [];
      const functionPart = parts.find((part: any) => part?.functionCall);

      if (functionPart?.functionCall) {
        const call = functionPart.functionCall;
        return {
          message: "Calling tool...",
          toolCall: { name: call.name, args: call.args || {} },
        };
      }
      const text = parts
        .map((part: any) => part?.text || "")
        .filter(Boolean)
        .join("\n");
      return { message: text || "No response." };
    }

    if (provider === 'openai') {
      const openAiTools = usableTools.map((declaration: any) => ({
        type: 'function',
        function: declaration,
      }));

      const messages: any[] = [{ role: 'system', content: systemPrompt }];
      if (history) {
        history.forEach((m) => {
          messages.push({
            role: m.role === 'user' ? 'user' : 'assistant',
            content: m.content,
          });
        });
      }
      messages.push({ role: 'user', content: userPrompt });

      toolExchanges.forEach((exchange, index) => {
        const callId = `call_${index}_${exchange.toolName.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        messages.push({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: callId,
              type: 'function',
              function: {
                name: exchange.toolName,
                arguments: JSON.stringify(exchange.args || {}),
              },
            },
          ],
        });
        messages.push({
          role: 'tool',
          tool_call_id: callId,
          content: this.stringifyForModel(exchange.result),
        });
      });

      const body: any = {
        model: model || 'gpt-4o',
        messages,
      };
      if (openAiTools.length > 0) {
        body.tools = openAiTools;
        body.tool_choice = 'auto';
      }

      const response = await this.fetchWithRetry(
        'https://api.openai.com/v1/chat/completions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
          body: JSON.stringify(body),
        },
        3,
        1000,
        120000,
        signal,
      );

      if (!response.ok) {
        let errorDetail = "";
        try {
          const data = await response.json();
          errorDetail = data.error?.message || JSON.stringify(data);
        } catch {
          errorDetail = await response.text();
        }
        throw new Error(`OpenAI Error (${response.status}): ${errorDetail}`);
      }
      const data = await response.json();
      const message = data.choices?.[0]?.message;

      if (message?.tool_calls?.length) {
        const tc = message.tool_calls[0].function;
        let parsedArgs: any = {};
        try {
          parsedArgs = tc.arguments ? JSON.parse(tc.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        return {
          message: "Calling tool...",
          toolCall: { name: tc.name, args: parsedArgs },
        };
      }
      return { message: message?.content || "No response." };
    }

    if (provider === 'claude') {
      const claudeTools = usableTools.map((declaration: any) => ({
        name: declaration.name,
        description: declaration.description,
        input_schema: declaration.parameters,
      }));

      const messages: any[] = [];
      if (history) {
        history.forEach((m) => {
          messages.push({
            role: m.role === 'user' ? 'user' : 'assistant',
            content: m.content,
          });
        });
      }
      messages.push({ role: 'user', content: userPrompt });

      toolExchanges.forEach((exchange, index) => {
        const toolUseId = `toolu_${index}_${exchange.toolName.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        messages.push({
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: toolUseId,
              name: exchange.toolName,
              input: exchange.args || {},
            },
          ],
        });
        messages.push({
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: toolUseId,
              content: this.stringifyForModel(exchange.result),
            },
          ],
        });
      });

      const body: any = {
        model: model || 'claude-3-5-sonnet-latest',
        max_tokens: 2048,
        system: systemPrompt,
        messages,
      };
      if (claudeTools.length > 0) {
        body.tools = claudeTools;
      }

      const response = await this.fetchWithRetry(
        'https://api.anthropic.com/v1/messages',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(body),
        },
        3,
        1000,
        120000,
        signal,
      );

      if (!response.ok) {
        let errorDetail = "";
        try {
          const data = await response.json();
          errorDetail = data.error?.message || JSON.stringify(data);
        } catch {
          errorDetail = await response.text();
        }
        throw new Error(`Claude Error (${response.status}): ${errorDetail}`);
      }
      const data = await response.json();
      const blocks: any[] = data.content || [];
      const toolUse = blocks.find((block: any) => block?.type === 'tool_use');
      if (toolUse) {
        return {
          message: "Calling tool...",
          toolCall: { name: toolUse.name, args: toolUse.input || {} },
        };
      }
      const text = blocks
        .filter((block: any) => block?.type === 'text')
        .map((block: any) => block.text || "")
        .join("\n");
      return { message: text || "No response." };
    }

    throw new Error(`Unsupported AI provider: ${provider}`);
  }

  async summarizeAgentResult(
    userPrompt: string,
    toolName: string,
    toolResult: any,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string,
    signal?: AbortSignal
  ): Promise<string> {
    let cleanResult = toolResult;
    try {
      if (toolResult && typeof toolResult === 'object') {
        if (Array.isArray(toolResult.content) && toolResult.content[0]?.text) {
          const text = toolResult.content[0].text;
          try {
            cleanResult = JSON.parse(text);
          } catch {
            cleanResult = text;
          }
        }
      }
    } catch (e) {
      // Keep as raw toolResult if parsing fails
    }

    const prompt = `
You are the Mycelia AI Agent for GitCanopy. 
The user asked: "${userPrompt}"
The tool "${toolName}" returned this result:
${typeof cleanResult === 'string' ? cleanResult : JSON.stringify(cleanResult, null, 2).substring(0, 20000)}

Your task is to present this data in a beautifully formatted, clear, and professional Markdown layout (e.g., tables, bulleted lists, or clean sections).
Rules:
1. STRICTLY NO EMOJIS.
2. Be professional, direct, and hyper-minimalist.
3. Avoid conversational filler (e.g., "Sure, here are the branches..."). Start directly with the formatted data or a clear header.
4. Focus entirely on presenting the information requested by the user.
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }]
        }),
      }, 3, 1000, 120000, signal);
      
      if (!response.ok) {
        let errorDetail = "";
        try {
          const data = await response.json();
          errorDetail = data.error?.message || JSON.stringify(data);
        } catch {
          errorDetail = await response.text();
        }
        throw new Error(`Gemini Error (${response.status}): ${errorDetail}`);
      }
      
      const data = await response.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || "No summary.";
    }

    if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || 'gpt-4o',
          messages: [{ role: 'user', content: prompt }]
        }),
      }, 3, 1000, 120000, signal);
      
      if (!response.ok) {
        let errorDetail = "";
        try {
          const data = await response.json();
          errorDetail = data.error?.message || JSON.stringify(data);
        } catch {
          errorDetail = await response.text();
        }
        throw new Error(`OpenAI Error (${response.status}): ${errorDetail}`);
      }
      
      const data = await response.json();
      return data.choices[0].message.content;
    }

    if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: model || 'claude-3-5-sonnet-latest',
          max_tokens: 2048,
          messages: [{ role: 'user', content: prompt }]
        }),
      }, 3, 1000, 120000, signal);
      
      if (!response.ok) {
        let errorDetail = "";
        try {
          const data = await response.json();
          errorDetail = data.error?.message || JSON.stringify(data);
        } catch {
          errorDetail = await response.text();
        }
        throw new Error(`Claude Error (${response.status}): ${errorDetail}`);
      }
      
      const data = await response.json();
      return data.content[0].text;
    }

    return "Summary provider not supported.";
  }

  async analyzeGitError(
    error: string,
    context: string,
    apiKey: string,
    provider: 'gemini' | 'openai' | 'claude' = 'gemini',
    model?: string
  ): Promise<string> {
    const prompt = `
You are a Git expert. A user encountered the following Git error:
"${error}"

The current repository context is: ${context}

Analyze this error and provide:
1. A clear explanation of what went wrong.
2. A suggested Git command to fix it.

Keep it concise and helpful. Use markdown.
`;

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.normalizeModel(model)}:generateContent?key=${apiKey}`;
      const response = await this.fetchWithRetry(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await response.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || "I couldn't analyze this error.";
    } else if (provider === 'openai') {
      const response = await this.fetchWithRetry('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model || 'gpt-4o', messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return data.choices[0].message.content;
    } else if (provider === 'claude') {
      const response = await this.fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: model || 'claude-3-5-sonnet-latest', max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await response.json();
      return data.content[0].text;
    }
    throw new Error("Provider not supported");
  }
}
