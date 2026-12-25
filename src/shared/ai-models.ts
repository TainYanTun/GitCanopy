/**
 * Gemini model catalog shared by the main process and renderer.
 *
 * Keep GEMINI_MODEL_OPTIONS limited to models that are currently available to
 * new Google AI Studio projects. Users can still type any custom model ID in
 * Settings, so newly released models do not require an app update.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export interface GeminiModelOption {
  id: string;
  label: string;
}

export const GEMINI_MODEL_OPTIONS: GeminiModelOption[] = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Recommended)' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (Preview)' },
  { id: 'gemini-4-helium', label: 'Gemini 4 Helium' },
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

export function migrateGeminiModel(model: string): string {
  const trimmed = model.trim();
  if (!trimmed || RETIRED_GEMINI_MODELS.includes(trimmed)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return trimmed;
}
