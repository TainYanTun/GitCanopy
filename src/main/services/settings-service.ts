import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { safeStorage } from 'electron';
import { AppSettings } from '../../shared/types';
import { getAppDataPath, safeJsonParse } from '../utils';
import { logError } from './logger-service';
import { validateSettings } from './settings-validation';
import { normalizeGitLabApiUrl } from '../../shared/gitlab-url';
import {
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
  migrateClaudeModel,
  migrateGeminiModel,
  migrateOpenAiModel,
} from '../../shared/ai-models';

export class SettingsService {
  private settingsPath: string;
  private defaultSettings: AppSettings = {
    theme: 'system',
    recentRepositories: [],
    geminiModel: DEFAULT_GEMINI_MODEL,
    openaiModel: DEFAULT_OPENAI_MODEL,
    claudeModel: DEFAULT_CLAUDE_MODEL,
  };

  constructor() {
    this.settingsPath = join(getAppDataPath(), 'settings.json');
  }

  async getSettings(): Promise<AppSettings> {
    try {
      if (!existsSync(this.settingsPath)) {
        await this.saveSettings(this.defaultSettings);
        return this.defaultSettings;
      }

      const settingsJson = readFileSync(this.settingsPath, 'utf8');
      const settings = safeJsonParse<AppSettings>(settingsJson, this.defaultSettings);

      // Merge with defaults to ensure all properties exist
      const mergedSettings = { ...this.defaultSettings, ...settings };

      // Migrate retired provider models saved by older versions
      if (mergedSettings.geminiModel) {
        mergedSettings.geminiModel = migrateGeminiModel(mergedSettings.geminiModel);
      }
      if (mergedSettings.openaiModel) {
        mergedSettings.openaiModel = migrateOpenAiModel(mergedSettings.openaiModel);
      }
      if (mergedSettings.claudeModel) {
        mergedSettings.claudeModel = migrateClaudeModel(mergedSettings.claudeModel);
      }

      // Normalize legacy GitLab web/project URLs to the API v4 base URL so
      // requests do not hit Cloudflare-protected HTML routes.
      if (mergedSettings.gitlabApiUrl) {
        const normalizedGitLabApiUrl = normalizeGitLabApiUrl(mergedSettings.gitlabApiUrl);
        mergedSettings.gitlabApiUrl = normalizedGitLabApiUrl;
      }

      // Decrypt tokens if they exist and are encrypted
      if (mergedSettings.githubToken && typeof mergedSettings.githubToken === 'string') {
        mergedSettings.githubToken = this.decryptToken(mergedSettings.githubToken);
      }
      if (mergedSettings.aiApiKey && typeof mergedSettings.aiApiKey === 'string') {
        mergedSettings.aiApiKey = this.decryptToken(mergedSettings.aiApiKey);
      }
      if (mergedSettings.openaiApiKey && typeof mergedSettings.openaiApiKey === 'string') {
        mergedSettings.openaiApiKey = this.decryptToken(mergedSettings.openaiApiKey);
      }
      if (mergedSettings.claudeApiKey && typeof mergedSettings.claudeApiKey === 'string') {
        mergedSettings.claudeApiKey = this.decryptToken(mergedSettings.claudeApiKey);
      }
      if (mergedSettings.gitlabToken && typeof mergedSettings.gitlabToken === 'string') {
        mergedSettings.gitlabToken = this.decryptToken(mergedSettings.gitlabToken);
      }

      return mergedSettings;
    } catch (error) {
      logError("SettingsService", `Failed to load settings: ${error}`);
      return this.defaultSettings;
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    try {
      // Ensure the settings directory exists
      const settingsDir = getAppDataPath();
      if (!existsSync(settingsDir)) {
        mkdirSync(settingsDir, { recursive: true });
      }

      // Clone settings to avoid mutating the original object
      const settingsToSave = { ...settings };

      // Encrypt tokens before saving
      if (settingsToSave.githubToken && typeof settingsToSave.githubToken === 'string') {
        settingsToSave.githubToken = this.encryptToken(settingsToSave.githubToken);
      }
      if (settingsToSave.aiApiKey && typeof settingsToSave.aiApiKey === 'string') {
        settingsToSave.aiApiKey = this.encryptToken(settingsToSave.aiApiKey);
      }
      if (settingsToSave.openaiApiKey && typeof settingsToSave.openaiApiKey === 'string') {
        settingsToSave.openaiApiKey = this.encryptToken(settingsToSave.openaiApiKey);
      }
      if (settingsToSave.claudeApiKey && typeof settingsToSave.claudeApiKey === 'string') {
        settingsToSave.claudeApiKey = this.encryptToken(settingsToSave.claudeApiKey);
      }
      if (settingsToSave.gitlabToken && typeof settingsToSave.gitlabToken === 'string') {
        settingsToSave.gitlabToken = this.encryptToken(settingsToSave.gitlabToken);
      }

      // Validate settings before saving
      const validatedSettings = validateSettings(settingsToSave);

      // Atomic write: a crash mid-save must not corrupt the existing settings file
      const tmpPath = `${this.settingsPath}.tmp`;
      writeFileSync(tmpPath, JSON.stringify(validatedSettings, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      renameSync(tmpPath, this.settingsPath);
    } catch (error) {
      logError("SettingsService", `Failed to save settings: ${error}`);
      throw new Error('Could not save settings');
    }
  }

  private encryptToken(token: string): string {
    if (!token || !safeStorage.isEncryptionAvailable()) {
      return token;
    }
    try {
      const encrypted = safeStorage.encryptString(token);
      return `enc:${encrypted.toString('base64')}`;
    } catch (error) {
      logError("SettingsService", `Failed to encrypt token: ${error}`);
      return token;
    }
  }

  private decryptToken(encryptedToken: string): string {
    if (!encryptedToken || !encryptedToken.startsWith('enc:') || !safeStorage.isEncryptionAvailable()) {
      return encryptedToken;
    }
    try {
      const base64Data = encryptedToken.substring(4);
      const buffer = Buffer.from(base64Data, 'base64');
      return safeStorage.decryptString(buffer);
    } catch (error) {
      logError("SettingsService", `Failed to decrypt token: ${error}`);
      // If decryption fails, it might be a plain token that was saved with 'enc:' prefix by mistake,
      // or from a different machine. In any case, we return the original if it doesn't work.
      return encryptedToken;
    }
  }

  async addRecentRepository(path: string): Promise<void> {
    const settings = await this.getSettings();
    let recent = settings.recentRepositories || [];

    // Remove if already exists to move to front
    recent = recent.filter(p => p !== path);
    // Add to front
    recent.unshift(path);
    // Limit size
    recent = recent.slice(0, 10); // Keep max 10 recent repositories

    await this.saveSettings({ ...settings, recentRepositories: recent });
  }
}
