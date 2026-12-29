import { describe, expect, test } from "bun:test";
import { validateSettings } from "./settings-validation";
import { AppSettings } from "../../shared/types";
import {
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
} from "../../shared/ai-models";

describe("validateSettings", () => {
  test("persists valid window state", () => {
    const input: AppSettings = {
      theme: "dark",
      windowState: { width: 1440, height: 900, x: 100, y: 80 },
    };
    const result = validateSettings(input);
    expect(result.windowState).toEqual({ width: 1440, height: 900, x: 100, y: 80 });
  });

  test("clamps tiny window dimensions and rounds fractional bounds", () => {
    const result = validateSettings({
      theme: "light",
      windowState: { width: 300, height: 200, x: 10.6, y: -20.4 },
    });
    expect(result.windowState).toEqual({ width: 800, height: 600, x: 11, y: -20 });
  });

  test("drops invalid window state", () => {
    const result = validateSettings({
      theme: "system",
      windowState: { width: Number.NaN, height: 900 },
    });
    expect(result.windowState).toBeUndefined();
    expect(validateSettings({ theme: "system", windowState: null as any }).windowState).toBeUndefined();
  });

  test("falls back to system theme and filters recent repositories", () => {
    const result = validateSettings({
      theme: "neon" as any,
      recentRepositories: ["/a", 42 as any, "/b", null as any, "/c"],
    });
    expect(result.theme).toBe("system");
    expect(result.recentRepositories).toEqual(["/a", "/b", "/c"]);
  });

  test("caps recent repositories at 10", () => {
    const repos = Array.from({ length: 15 }, (_, i) => `/repo/${i}`);
    const result = validateSettings({ theme: "dark", recentRepositories: repos });
    expect(result.recentRepositories).toHaveLength(10);
  });

  test("preserves credentials, provider, model and GitLab settings", () => {
    const result = validateSettings({
      theme: "dark",
      aiProvider: "claude",
      aiApiKey: "enc:key1",
      openaiApiKey: "enc:key2",
      claudeApiKey: "enc:key3",
      githubToken: "enc:gh",
      githubTokenCreated: 123,
      gitlabToken: "enc:gl",
      gitlabApiUrl: "https://gitlab.example.com",
      gitlabProjectId: "42",
      gitlabProjectPath: "group/project",
      geminiModel: "gemini-3.5-flash-lite",
      openaiModel: "gpt-6.2-sol",
      claudeModel: "claude-sonnet-5-6",
      lastSeenVersion: "1.3.0",
    });
    expect(result.aiProvider).toBe("claude");
    expect(result.aiApiKey).toBe("enc:key1");
    expect(result.openaiApiKey).toBe("enc:key2");
    expect(result.claudeApiKey).toBe("enc:key3");
    expect(result.githubToken).toBe("enc:gh");
    expect(result.githubTokenCreated).toBe(123);
    expect(result.gitlabToken).toBe("enc:gl");
    expect(result.gitlabApiUrl).toBe("https://gitlab.example.com/api/v4");
    expect(result.gitlabProjectId).toBe("42");
    expect(result.gitlabProjectPath).toBe("group/project");
    expect(result.geminiModel).toBe("gemini-3.5-flash-lite");
    expect(result.openaiModel).toBe("gpt-6.2-sol");
    expect(result.claudeModel).toBe("claude-sonnet-5-6");
    expect(result.lastSeenVersion).toBe("1.3.0");
  });

  test("migrates retired Gemini models to the current default", () => {
    for (const retired of [
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-2.5-flash-lite",
      "gemini-2.0-flash-exp",
      "gemini-1.5-flash",
      "gemini-1.5-pro",
      "gemini-3-pro",
      "gemini-3-flash",
    ]) {
      expect(validateSettings({ theme: "dark", geminiModel: retired }).geminiModel).toBe(
        DEFAULT_GEMINI_MODEL,
      );
    }
  });

  test("keeps current and custom Gemini model IDs", () => {
    expect(
      validateSettings({ theme: "dark", geminiModel: "  gemini-3.5-flash  " }).geminiModel,
    ).toBe("gemini-3.5-flash");
    expect(
      validateSettings({ theme: "dark", geminiModel: "gemini-custom-preview" }).geminiModel,
    ).toBe("gemini-custom-preview");
  });

  test("migrates retired OpenAI and Claude models to current defaults", () => {
    for (const retired of [
      "gpt-4o",
      "gpt-4o-mini",
      "o1-preview",
      "o3",
      "o3-pro",
      "gpt-4.1",
      "gpt-5",
      "gpt-5.3-codex",
    ]) {
      expect(validateSettings({ theme: "dark", openaiModel: retired }).openaiModel).toBe(
        DEFAULT_OPENAI_MODEL,
      );
    }

    for (const retired of [
      "claude-3-5-sonnet-latest",
      "claude-3-5-haiku-latest",
      "claude-3-opus-latest",
      "claude-3-7-sonnet-20250219",
      "claude-sonnet-4-5-20250929",
    ]) {
      expect(validateSettings({ theme: "dark", claudeModel: retired }).claudeModel).toBe(
        DEFAULT_CLAUDE_MODEL,
      );
    }
  });

  test("keeps current and custom OpenAI and Claude model IDs", () => {
    expect(
      validateSettings({ theme: "dark", openaiModel: "  gpt-6-luna  " }).openaiModel,
    ).toBe("gpt-6-luna");
    expect(
      validateSettings({ theme: "dark", openaiModel: "gpt-custom-preview" }).openaiModel,
    ).toBe("gpt-custom-preview");
    expect(
      validateSettings({ theme: "dark", claudeModel: "  claude-haiku-5-5  " }).claudeModel,
    ).toBe("claude-haiku-5-5");
    expect(
      validateSettings({ theme: "dark", claudeModel: "claude-custom-preview" }).claudeModel,
    ).toBe("claude-custom-preview");
  });

  test("drops unknown AI provider", () => {
    const result = validateSettings({ theme: "dark", aiProvider: "unknown" as any });
    expect(result.aiProvider).toBeUndefined();
  });
});
