import { AppSettings, WindowState } from "../../shared/types";
import { normalizeGitLabApiUrl } from "../../shared/gitlab-url";
import {
  migrateClaudeModel,
  migrateGeminiModel,
  migrateOpenAiModel,
} from "../../shared/ai-models";

/**
 * Validates and normalizes persisted application settings.
 * Token values are expected to already be encrypted by SettingsService.
 * Pure function so persistence rules can be unit-tested without Electron.
 */
export function validateSettings(settings: AppSettings): AppSettings {
  const validated: AppSettings = {
    theme: ["light", "dark", "system"].includes(settings.theme) ? settings.theme : "system",
    recentRepositories: Array.isArray(settings.recentRepositories)
      ? settings.recentRepositories.filter((r) => typeof r === "string").slice(0, 10)
      : [],
  };

  // Persist window bounds so the window reopens where the user left it
  const windowState = settings.windowState as WindowState | undefined;
  if (
    windowState &&
    typeof windowState === "object" &&
    typeof windowState.width === "number" &&
    typeof windowState.height === "number" &&
    Number.isFinite(windowState.width) &&
    Number.isFinite(windowState.height)
  ) {
    validated.windowState = {
      width: Math.max(800, Math.round(windowState.width)),
      height: Math.max(600, Math.round(windowState.height)),
      ...(typeof windowState.x === "number" && Number.isFinite(windowState.x)
        ? { x: Math.round(windowState.x) }
        : {}),
      ...(typeof windowState.y === "number" && Number.isFinite(windowState.y)
        ? { y: Math.round(windowState.y) }
        : {}),
    };
  }

  // Preserve GitHub token if present (it's already encrypted if it was supposed to be)
  if (settings.githubToken && typeof settings.githubToken === "string") {
    validated.githubToken = settings.githubToken;
  }
  if (settings.githubTokenCreated && typeof settings.githubTokenCreated === "number") {
    validated.githubTokenCreated = settings.githubTokenCreated;
  }
  if (settings.lastSeenVersion && typeof settings.lastSeenVersion === "string") {
    validated.lastSeenVersion = settings.lastSeenVersion;
  }

  if (settings.gitlabToken && typeof settings.gitlabToken === "string") {
    validated.gitlabToken = settings.gitlabToken;
  }
  if (settings.gitlabApiUrl && typeof settings.gitlabApiUrl === "string") {
    const normalizedGitLabApiUrl = normalizeGitLabApiUrl(settings.gitlabApiUrl);
    if (normalizedGitLabApiUrl) {
      validated.gitlabApiUrl = normalizedGitLabApiUrl;
    }
  }
  if (settings.gitlabProjectPath && typeof settings.gitlabProjectPath === "string") {
    validated.gitlabProjectPath = settings.gitlabProjectPath;
  }
  if (settings.gitlabProjectId && typeof settings.gitlabProjectId === "string") {
    validated.gitlabProjectId = settings.gitlabProjectId;
  }

  if (settings.aiProvider && ["gemini", "openai", "claude"].includes(settings.aiProvider)) {
    validated.aiProvider = settings.aiProvider;
  }

  if (settings.aiApiKey && typeof settings.aiApiKey === "string") {
    validated.aiApiKey = settings.aiApiKey;
  }

  // Preserve AI Model selections
  if (settings.geminiModel && typeof settings.geminiModel === "string") {
    validated.geminiModel = migrateGeminiModel(settings.geminiModel);
  }
  if (settings.openaiModel && typeof settings.openaiModel === "string") {
    validated.openaiModel = migrateOpenAiModel(settings.openaiModel);
  }
  if (settings.claudeModel && typeof settings.claudeModel === "string") {
    validated.claudeModel = migrateClaudeModel(settings.claudeModel);
  }
  if (settings.openaiApiKey && typeof settings.openaiApiKey === "string") {
    validated.openaiApiKey = settings.openaiApiKey;
  }
  if (settings.claudeApiKey && typeof settings.claudeApiKey === "string") {
    validated.claudeApiKey = settings.claudeApiKey;
  }

  return validated;
}
