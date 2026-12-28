/**
 * AI model catalogs shared by the main process and renderer.
 *
 * Keep the option lists limited to models that are currently available to new
 * API projects. Users can still type any custom model ID in Settings, so newly
 * released models do not require an app update.
 */
export type AiModelProvider = 'gemini' | 'openai' | 'claude';

export interface AiModelOption {
  id: string;
  label: string;
}

/** @deprecated Use AiModelOption. */
export type GeminiModelOption = AiModelOption;

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_OPENAI_MODEL = 'gpt-6.2-sol';
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-6';

export const GEMINI_MODEL_OPTIONS: AiModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Recommended)' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (Preview)' },
  { id: 'gemini-4-helium', label: 'Gemini 4 Helium' },
];

export const OPENAI_MODEL_OPTIONS: AiModelOption[] = [
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (Recommended)' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna (Fast & economical)' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra (Fast)' },
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra (Flagship)' },
  { id: 'gpt-5.4', label: 'GPT-5.4' },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
];

export const CLAUDE_MODEL_OPTIONS: AiModelOption[] = [
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (Recommended)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (Fastest)' },
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (Most capable)' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (Deep reasoning)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
];

/**
 * Models that older GitCanopy versions saved or offered in Settings but that
 * Google no longer serves to new API projects. They are transparently
 * migrated to DEFAULT_GEMINI_MODEL on load.
 */
export const RETIRED_GEMINI_MODELS: readonly string[] = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-3-pro',
  'gemini-3-flash',
];

/**
 * Models previously offered by GitCanopy or retired by OpenAI. The old
 * defaults (gpt-4o, gpt-4o-mini, o1-preview) are deprecated or shut down, so
 * saved selections are migrated to DEFAULT_OPENAI_MODEL on load.
 */
export const RETIRED_OPENAI_MODELS: readonly string[] = [
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-4o-2024-05-13',
  'gpt-4o-2024-08-06',
  'gpt-4o-2024-11-20',
  'gpt-4o-mini-2024-07-18',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-4.1-2025-04-14',
  'gpt-4.1-mini-2025-04-14',
  'gpt-4.1-nano-2025-04-14',
  'gpt-4',
  'gpt-4-turbo',
  'gpt-3.5-turbo',
  'gpt-4.5-preview',
  'o1-preview',
  'o1-mini',
  'o1',
  'o1-2024-12-17',
  'o1-pro',
  'o1-pro-2025-03-19',
  'o3',
  'o3-2025-04-16',
  'o3-pro',
  'o3-pro-2025-06-10',
  'o3-mini',
  'o3-mini-2025-01-31',
  'o4-mini',
  'o4-mini-2025-04-16',
  'gpt-5',
  'gpt-5-2025-08-07',
  'gpt-5-mini',
  'gpt-5-mini-2025-08-07',
  'gpt-5-nano',
  'gpt-5-nano-2025-08-07',
  'gpt-5-pro',
  'gpt-5-pro-2025-10-06',
  'gpt-5.1',
  'gpt-5.1-2025-11-13',
  'gpt-5.3-codex',
  'gpt-5.4-nano',
  'gpt-5.4-nano-2026-03-17',
];

/**
 * Claude 2/3 models, the old GitCanopy Claude select options, and models that
 * Anthropic has retired or scheduled for imminent retirement.
 */
export const RETIRED_CLAUDE_MODELS: readonly string[] = [
  'claude-3-5-sonnet-latest',
  'claude-3-5-sonnet-20240620',
  'claude-3-5-sonnet-20241022',
  'claude-3-5-haiku-latest',
  'claude-3-5-haiku-20241022',
  'claude-3-opus-latest',
  'claude-3-opus-20240229',
  'claude-3-sonnet-20240229',
  'claude-3-haiku-20240307',
  'claude-3-7-sonnet-latest',
  'claude-3-7-sonnet-20250219',
  'claude-2.0',
  'claude-2.1',
  'claude-instant-1.2',
  'claude-sonnet-4-20250514',
  'claude-opus-4-20250514',
  'claude-opus-4-1-20250805',
  'claude-sonnet-4-5',
  'claude-sonnet-4-5-20250929',
  'claude-opus-4-5',
  'claude-opus-4-5-20251101',
];

function migrateModel(
  model: string,
  retired: readonly string[],
  fallback: string,
): string {
  const trimmed = model.trim();
  if (!trimmed || retired.includes(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export function migrateGeminiModel(model: string): string {
  return migrateModel(model, RETIRED_GEMINI_MODELS, DEFAULT_GEMINI_MODEL);
}

export function migrateOpenAiModel(model: string): string {
  return migrateModel(model, RETIRED_OPENAI_MODELS, DEFAULT_OPENAI_MODEL);
}

export function migrateClaudeModel(model: string): string {
  return migrateModel(model, RETIRED_CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL);
}

export function defaultModelForProvider(provider: AiModelProvider): string {
  if (provider === 'openai') return DEFAULT_OPENAI_MODEL;
  if (provider === 'claude') return DEFAULT_CLAUDE_MODEL;
  return DEFAULT_GEMINI_MODEL;
}

export function migrateModelForProvider(provider: AiModelProvider, model: string): string {
  if (provider === 'openai') return migrateOpenAiModel(model);
  if (provider === 'claude') return migrateClaudeModel(model);
  return migrateGeminiModel(model);
}
