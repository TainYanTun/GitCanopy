import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AppSettings } from "@shared/types";
import {
  CLAUDE_MODEL_OPTIONS,
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
  GEMINI_MODEL_OPTIONS,
  OPENAI_MODEL_OPTIONS,
} from "@shared/ai-models";
import {
  CloseOutlined,
  SaveOutlined,
  RobotOutlined,
  GithubOutlined,
  GitlabOutlined,
  SettingOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  DownOutlined,
} from "@ant-design/icons";
import { useTheme } from "./ThemeContext";

interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
  repoPath?: string;
}

interface ModelPickerProps {
  id: string;
  value: string;
  defaultValue: string;
  options: Array<{ id: string; label: string }>;
  onChange: (value: string) => void;
}

/**
 * Editable dropdown for AI model IDs: looks and behaves like the app's other
 * selects, while still allowing any custom model ID to be typed.
 */
const ModelPicker: React.FC<ModelPickerProps> = ({
  id,
  value,
  defaultValue,
  options,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [menuPosition, setMenuPosition] = useState<{
    left: number;
    width: number;
    maxHeight: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = `${id}-listbox`;

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setFilter("");
    };

    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [open]);

  // Render the menu in a portal with fixed positioning so the Settings panel's
  // scroll container cannot clip it; flip above the input when space is tight.
  useLayoutEffect(() => {
    if (!open) {
      setMenuPosition(null);
      return;
    }

    const updatePosition = () => {
      const input = inputRef.current;
      if (!input) return;
      const rect = input.getBoundingClientRect();
      // If the Settings panel scrolls the field out of view, dismiss the menu
      // rather than leaving it detached at the viewport edge.
      if (
        rect.bottom < 0 ||
        rect.top > window.innerHeight ||
        rect.right < 0 ||
        rect.left > window.innerWidth
      ) {
        setOpen(false);
        setFilter("");
        return;
      }
      const gap = 4;
      const viewportPadding = 8;
      const spaceBelow =
        window.innerHeight - rect.bottom - gap - viewportPadding;
      const spaceAbove = rect.top - gap - viewportPadding;
      const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
      // Let the menu grow to show every option; only constrain it to the actual
      // viewport space (and scroll) when the window itself is too short.
      const maxHeight = Math.max(96, openUpward ? spaceAbove : spaceBelow);

      setMenuPosition({
        left: Math.max(
          viewportPadding,
          Math.min(rect.left, window.innerWidth - rect.width - viewportPadding),
        ),
        width: rect.width,
        maxHeight,
        ...(openUpward
          ? { bottom: window.innerHeight - rect.top + gap }
          : { top: rect.bottom + gap }),
      });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const close = () => {
    setOpen(false);
    setFilter("");
  };

  const query = filter.trim().toLowerCase();
  const visibleOptions = query
    ? options.filter(
        (option) =>
          option.id.toLowerCase().includes(query) ||
          option.label.toLowerCase().includes(query),
      )
    : options;

  return (
    <div
      ref={containerRef}
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          close();
        }
      }}
    >
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          value={value}
          placeholder={defaultValue}
          spellCheck={false}
          autoComplete="off"
          onFocus={() => {
            setOpen(true);
            setFilter("");
          }}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            onChange(event.target.value);
            setFilter(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" || event.key === "Enter") {
              event.preventDefault();
              close();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
            }
          }}
          className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show model options"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const next = !open;
            setOpen(next);
            setFilter("");
            if (next) inputRef.current?.focus();
          }}
          className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-zed-muted hover:bg-zed-element hover:text-zed-text dark:text-zed-dark-muted dark:hover:bg-zed-dark-element dark:hover:text-zed-dark-text"
        >
          <DownOutlined className={`text-[10px] transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open &&
        menuPosition &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            style={{
              position: "fixed",
              left: menuPosition.left,
              width: menuPosition.width,
              maxHeight: menuPosition.maxHeight,
              ...(menuPosition.top !== undefined
                ? { top: menuPosition.top }
                : { bottom: menuPosition.bottom }),
            }}
            onWheel={(event) => event.stopPropagation()}
            className="z-[100] overflow-y-auto overscroll-contain rounded border border-zed-border bg-zed-bg py-1 shadow-lg dark:border-zed-dark-border dark:bg-zed-dark-surface"
          >
            {visibleOptions.length > 0 ? (
              visibleOptions.map((option) => {
                const selected = value === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      onChange(option.id);
                      close();
                    }}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left hover:bg-zed-element dark:hover:bg-zed-dark-element ${
                      selected ? "bg-zed-element dark:bg-zed-dark-element" : ""
                    }`}
                  >
                    <span className="min-w-0">
                      <span
                        className={`block truncate text-xs ${
                          selected
                            ? "font-medium text-zed-accent dark:text-zed-dark-accent"
                            : ""
                        }`}
                      >
                        {option.label}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-zed-muted dark:text-zed-dark-muted">
                        {option.id}
                      </span>
                    </span>
                    {selected && (
                      <span className="text-[10px] text-zed-accent dark:text-zed-dark-accent">✓</span>
                    )}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-2 text-[10px] text-zed-muted dark:text-zed-dark-muted">
                Press Enter to use &quot;{value.trim() || defaultValue}&quot; as a custom model ID.
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};

export const SettingsModal: React.FC<SettingsModalProps> = ({ visible, onClose, repoPath }) => {
  const { setTheme: setAppTheme } = useTheme();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [activeTab, setActiveTab] = useState<'general' | 'ai' | 'github' | 'gitlab'>('general');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  
  // Local override state
  const [isLocalProjectId, setIsLocalProjectId] = useState(false);
  const [isLocalProjectPath, setIsLocalProjectPath] = useState(false);

  // Identity state
  const [identity, setIdentity] = useState({ name: '', email: '' });

  useEffect(() => {
    if (visible) {
      window.gitcanopyAPI.getSettings(repoPath).then(setSettings);
      
      if (repoPath) {
        Promise.all([
          window.gitcanopyAPI.getLocalConfig(repoPath, 'gitcanopy.gitlabProjectId'),
          window.gitcanopyAPI.getLocalConfig(repoPath, 'gitcanopy.gitlabProjectPath')
        ]).then(([projectId, projectPath]) => {
          setIsLocalProjectId(!!projectId);
          setIsLocalProjectPath(!!projectPath);
        });
      }

      // Fetch git identity
      Promise.all([
        window.gitcanopyAPI.getGlobalConfig('user.name'),
        window.gitcanopyAPI.getGlobalConfig('user.email')
      ]).then(([name, email]) => {
        setIdentity({ name, email });
      });
    }
  }, [visible, repoPath]);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      // 1. Save global settings (minus local overrides)
      const globalSettings = { ...settings };
      
      // If saving as local, don't update global settings with these values
      // Wait, getSettings already merges local into the object. 
      // If we want to save them LOCALLY, we should write them to git config and 
      // possibly NOT save them to settings.json if the user intended for them to be local only.
      
      await window.gitcanopyAPI.saveSettings(globalSettings);
      
      // 2. Handle local overrides
      if (repoPath) {
        if (isLocalProjectId) {
          await window.gitcanopyAPI.setLocalConfig(repoPath, 'gitcanopy.gitlabProjectId', settings.gitlabProjectId || '');
        } else {
          // If unchecked, clear local config so it falls back to global
          await window.gitcanopyAPI.setLocalConfig(repoPath, 'gitcanopy.gitlabProjectId', '');
        }

        if (isLocalProjectPath) {
          await window.gitcanopyAPI.setLocalConfig(repoPath, 'gitcanopy.gitlabProjectPath', settings.gitlabProjectPath || '');
        } else {
          await window.gitcanopyAPI.setLocalConfig(repoPath, 'gitcanopy.gitlabProjectPath', '');
        }
      }
      
      // Sync theme with context
      if (settings.theme) {
        setAppTheme(settings.theme);
      }
      
      // Save git identity sequentially to avoid lock file conflicts
      await window.gitcanopyAPI.setGlobalConfig('user.name', identity.name);
      await window.gitcanopyAPI.setGlobalConfig('user.email', identity.email);
      
      onClose();
    } catch (e) {
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  if (!visible || !settings) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white dark:bg-zed-dark-surface w-[600px] rounded-lg shadow-2xl border border-zed-border dark:border-zed-dark-border overflow-hidden flex flex-col max-h-[80vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-zed-border dark:border-zed-dark-border bg-zed-bg dark:bg-zed-dark-bg">
          <h2 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2">
            <SettingOutlined /> Settings
          </h2>
          <button onClick={onClose} className="text-zed-muted hover:text-zed-text dark:text-zed-dark-muted dark:hover:text-zed-dark-text">
            <CloseOutlined />
          </button>
        </div>

        {/* Content */}
        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar */}
          <div className="w-40 border-r border-zed-border dark:border-zed-dark-border bg-[#f8f8f8] dark:bg-zed-dark-bg/50 p-2 space-y-1">
            <button
              onClick={() => setActiveTab('general')}
              className={`w-full text-left px-3 py-2 text-xs font-medium rounded ${activeTab === 'general' ? 'bg-zed-element dark:bg-zed-dark-element text-zed-text dark:text-zed-dark-text' : 'text-zed-muted hover:bg-black/5 dark:hover:bg-white/5'}`}
            >
              General
            </button>
            <button
              onClick={() => setActiveTab('ai')}
              className={`w-full text-left px-3 py-2 text-xs font-medium rounded flex items-center gap-2 ${activeTab === 'ai' ? 'bg-zed-element dark:bg-zed-dark-element text-zed-text dark:text-zed-dark-text' : 'text-zed-muted hover:bg-black/5 dark:hover:bg-white/5'}`}
            >
              <RobotOutlined /> AI Assistant
            </button>
             <button
              onClick={() => setActiveTab('github')}
              className={`w-full text-left px-3 py-2 text-xs font-medium rounded flex items-center gap-2 ${activeTab === 'github' ? 'bg-zed-element dark:bg-zed-dark-element text-zed-text dark:text-zed-dark-text' : 'text-zed-muted hover:bg-black/5 dark:hover:bg-white/5'}`}
            >
              <GithubOutlined /> GitHub
            </button>
            <button
              onClick={() => setActiveTab('gitlab')}
              className={`w-full text-left px-3 py-2 text-xs font-medium rounded flex items-center gap-2 ${activeTab === 'gitlab' ? 'bg-zed-element dark:bg-zed-dark-element text-zed-text dark:text-zed-dark-text' : 'text-zed-muted hover:bg-black/5 dark:hover:bg-white/5'}`}
            >
              <GitlabOutlined /> GitLab
            </button>
          </div>

          {/* Panel */}
          <div className="flex-1 p-6 overflow-y-auto">
            {activeTab === 'general' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-bold mb-4">User Identity</h3>
                  <p className="text-[10px] text-zed-muted mb-4 leading-relaxed">
                    These settings are used for your commit authorship and are stored in your global Git configuration.
                  </p>
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <label className="text-xs font-bold opacity-70">Full Name</label>
                      <input
                        type="text"
                        value={identity.name}
                        onChange={(e) => setIdentity({ ...identity, name: e.target.value })}
                        placeholder="e.g. John Doe"
                        className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold opacity-70">Email Address</label>
                      <input
                        type="email"
                        value={identity.email}
                        onChange={(e) => setIdentity({ ...identity, email: e.target.value })}
                        placeholder="e.g. john@example.com"
                        className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-zed-border dark:border-zed-dark-border">
                  <h3 className="text-sm font-bold mb-4">Application</h3>
                   <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <label className="text-xs font-bold opacity-70">Theme</label>
                        <p className="text-[10px] text-zed-muted">Select your preferred interface style.</p>
                      </div>
                      <select
                        value={settings.theme || 'system'}
                        onChange={(e) => setSettings({ ...settings, theme: e.target.value as any })}
                        className="bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                      >
                        <option value="light">Light</option>
                        <option value="dark">Dark</option>
                        <option value="system">System</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {activeTab === 'ai' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-bold mb-4">AI Configuration</h3>
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <label className="text-xs font-bold opacity-70">Primary Provider</label>
                      <select
                        value={settings.aiProvider || 'gemini'}
                        onChange={(e) => setSettings({ ...settings, aiProvider: e.target.value as any })}
                        className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                      >
                        <option value="gemini">Google Gemini</option>
                        <option value="openai">OpenAI</option>
                        <option value="claude">Anthropic Claude</option>
                      </select>
                    </div>

                    {/* Gemini Settings */}
                    {settings.aiProvider === 'gemini' && (
                      <div className="space-y-4 animate-in fade-in slide-in-from-top-1">
                        <div className="space-y-1">
                          <label className="text-xs font-bold opacity-70">Gemini Model</label>
                          <ModelPicker
                            id="gemini-model"
                            value={settings.geminiModel ?? DEFAULT_GEMINI_MODEL}
                            defaultValue={DEFAULT_GEMINI_MODEL}
                            options={GEMINI_MODEL_OPTIONS}
                            onChange={(value) => setSettings({ ...settings, geminiModel: value })}
                          />
                          <p className="text-[10px] text-zed-muted">
                            Pick a current model or enter any Gemini model ID. Retired models (such as Gemini 2.5) are no longer available to new API keys.
                          </p>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-bold opacity-70">Gemini API Key</label>
                          <div className="relative">
                            <input
                              type={showKey ? "text" : "password"}
                              value={settings.aiApiKey || ''}
                              onChange={(e) => setSettings({ ...settings, aiApiKey: e.target.value })}
                              placeholder="Enter your Google API Key"
                              className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent pr-10 dark:text-zed-dark-text"
                            />
                            <button onClick={() => setShowKey(!showKey)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zed-muted hover:text-zed-text">
                              {showKey ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                            </button>
                          </div>
                          <p className="text-[10px] text-zed-muted mt-1">Get a free key at <a href="#" onClick={() => window.gitcanopyAPI.openExternal("https://aistudio.google.com/app/apikey")} className="text-blue-500 hover:underline">Google AI Studio</a>.</p>
                        </div>
                      </div>
                    )}

                    {/* OpenAI Settings */}
                    {settings.aiProvider === 'openai' && (
                      <div className="space-y-4 animate-in fade-in slide-in-from-top-1">
                        <div className="space-y-1">
                          <label className="text-xs font-bold opacity-70">OpenAI Model</label>
                          <ModelPicker
                            id="openai-model"
                            value={settings.openaiModel ?? DEFAULT_OPENAI_MODEL}
                            defaultValue={DEFAULT_OPENAI_MODEL}
                            options={OPENAI_MODEL_OPTIONS}
                            onChange={(value) => setSettings({ ...settings, openaiModel: value })}
                          />
                          <p className="text-[10px] text-zed-muted">
                            Pick a current model or enter any OpenAI model ID. Retired models (such as GPT-4o) are no longer supported defaults.
                          </p>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-bold opacity-70">OpenAI API Key</label>
                          <div className="relative">
                            <input
                              type={showKey ? "text" : "password"}
                              value={settings.openaiApiKey || ''}
                              onChange={(e) => setSettings({ ...settings, openaiApiKey: e.target.value })}
                              placeholder="sk-..."
                              className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent pr-10 dark:text-zed-dark-text"
                            />
                            <button onClick={() => setShowKey(!showKey)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zed-muted hover:text-zed-text">
                              {showKey ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Claude Settings */}
                    {settings.aiProvider === 'claude' && (
                      <div className="space-y-4 animate-in fade-in slide-in-from-top-1">
                        <div className="space-y-1">
                          <label className="text-xs font-bold opacity-70">Claude Model</label>
                          <ModelPicker
                            id="claude-model"
                            value={settings.claudeModel ?? DEFAULT_CLAUDE_MODEL}
                            defaultValue={DEFAULT_CLAUDE_MODEL}
                            options={CLAUDE_MODEL_OPTIONS}
                            onChange={(value) => setSettings({ ...settings, claudeModel: value })}
                          />
                          <p className="text-[10px] text-zed-muted">
                            Pick a current model or enter any Claude model ID. Retired models (such as Claude 3.5) no longer accept requests.
                          </p>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-bold opacity-70">Anthropic API Key</label>
                          <div className="relative">
                            <input
                              type={showKey ? "text" : "password"}
                              value={settings.claudeApiKey || ''}
                              onChange={(e) => setSettings({ ...settings, claudeApiKey: e.target.value })}
                              placeholder="sk-ant-..."
                              className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent pr-10 dark:text-zed-dark-text"
                            />
                            <button onClick={() => setShowKey(!showKey)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zed-muted hover:text-zed-text">
                              {showKey ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
             {activeTab === 'github' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-sm font-bold mb-4">GitHub Integration</h3>
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold opacity-70">Personal Access Token</label>
                        <div className="relative">
                          <input
                            type={showKey ? "text" : "password"}
                            value={settings.githubToken || ''}
                            onChange={(e) => setSettings({ ...settings, githubToken: e.target.value })}
                            placeholder="ghp_... or github_pat_..."
                            className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent pr-10 dark:text-zed-dark-text"
                          />
                          <button
                            onClick={() => setShowKey(!showKey)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-zed-muted hover:text-zed-text"
                          >
                            {showKey ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                          </button>
                        </div>
                        <p className="text-[10px] text-zed-muted mt-2 leading-relaxed">
                          Required for private repositories, PRs, and workflow monitoring.
                          Generate a token at <a href="#" onClick={() => window.gitcanopyAPI.openExternal("https://github.com/settings/tokens")} className="text-blue-500 hover:underline">GitHub Settings</a>.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
             )}
             {activeTab === 'gitlab' && (
                <div className="space-y-6">
                  <div>
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-sm font-bold">GitLab Integration</h3>
                      <span className="px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 text-[10px] font-bold uppercase tracking-tight">Active Integration</span>
                    </div>
                    
                    <div className="p-3 mb-6 rounded border border-blue-100 bg-blue-50 dark:border-blue-900/30 dark:bg-blue-900/20 text-[11px] text-blue-800 dark:text-blue-300 leading-relaxed">
                      <strong>AI Agent Capabilities:</strong> This integration utilizes the <strong>Model Context Protocol (MCP)</strong> to enable autonomous repository management. Configure these settings to allow the AI assistant to interact directly with your GitLab projects.
                    </div>

                    <div className="space-y-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold opacity-70">Personal Access Token (PAT)</label>
                        <div className="relative">
                          <input
                            type={showKey ? "text" : "password"}
                            value={settings.gitlabToken || ''}
                            onChange={(e) => setSettings({ ...settings, gitlabToken: e.target.value })}
                            placeholder="glpat-..."
                            className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent pr-10 dark:text-zed-dark-text"
                          />
                          <button
                            onClick={() => setShowKey(!showKey)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-zed-muted hover:text-zed-text"
                          >
                            {showKey ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                          </button>
                        </div>
                        <p className="text-[10px] text-zed-muted mt-2 leading-relaxed">
                          The <strong>master key</strong> that allows the agent to act on your behalf. Required for all features.
                          Scopes: <code>api, read_api, read_repository, write_repository</code>.
                        </p>
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold opacity-70">GitLab API URL (Optional)</label>
                        <input
                          type="text"
                          value={settings.gitlabApiUrl || ''}
                          onChange={(e) => setSettings({ ...settings, gitlabApiUrl: e.target.value })}
                          placeholder="https://gitlab.example.com/api/v4"
                          className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                        />
                        <p className="text-[10px] text-zed-muted mt-1 leading-relaxed">
                          Only needed for <strong>self-hosted</strong> GitLab instances. Leave empty for GitLab.com.
                          Instance or project URLs are normalized to <code>/api/v4</code> automatically.
                        </p>
                      </div>
                      
                      <div className="grid grid-cols-2 gap-4 pt-2">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <label className="text-xs font-bold opacity-70">Project ID</label>
                            {repoPath && (
                              <label className="flex items-center gap-1.5 cursor-pointer group select-none">
                                <input 
                                  type="checkbox" 
                                  checked={isLocalProjectId}
                                  onChange={(e) => setIsLocalProjectId(e.target.checked)}
                                  className="w-3.5 h-3.5 rounded-sm border-zed-border bg-zed-bg text-zed-accent focus:ring-zed-accent focus:ring-offset-0 dark:border-zed-dark-border dark:bg-zed-dark-bg transition-all cursor-pointer"
                                />
                                <span className="text-[10px] font-bold uppercase tracking-tight text-zed-muted group-hover:text-zed-accent transition-colors">Repo Only</span>
                              </label>
                            )}
                          </div>
                          <input
                            type="text"
                            value={settings.gitlabProjectId || ''}
                            onChange={(e) => setSettings({ ...settings, gitlabProjectId: e.target.value })}
                            placeholder="e.g. 12345678"
                            className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                          />
                          <p className="text-[10px] text-zed-muted mt-1 leading-relaxed">
                            The <strong>target</strong> project. Tells the agent exactly which repo to manage.
                          </p>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <label className="text-xs font-bold opacity-70">Project Path</label>
                            {repoPath && (
                              <label className="flex items-center gap-1.5 cursor-pointer group select-none">
                                <input 
                                  type="checkbox" 
                                  checked={isLocalProjectPath}
                                  onChange={(e) => setIsLocalProjectPath(e.target.checked)}
                                  className="w-3.5 h-3.5 rounded-sm border-zed-border bg-zed-bg text-zed-accent focus:ring-zed-accent focus:ring-offset-0 dark:border-zed-dark-border dark:bg-zed-dark-bg transition-all cursor-pointer"
                                />
                                <span className="text-[10px] font-bold uppercase tracking-tight text-zed-muted group-hover:text-zed-accent transition-colors">Repo Only</span>
                              </label>
                            )}
                          </div>
                          <input
                            type="text"
                            value={settings.gitlabProjectPath || ''}
                            onChange={(e) => setSettings({ ...settings, gitlabProjectPath: e.target.value })}
                            placeholder="e.g. username/repo"
                            className="w-full bg-zed-bg dark:bg-zed-dark-bg border border-zed-border dark:border-zed-dark-border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-zed-accent dark:text-zed-dark-text"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
             )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-zed-border dark:border-zed-dark-border bg-zed-bg dark:bg-zed-dark-bg flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-xs font-bold rounded hover:bg-black/5 dark:hover:bg-white/5 transition-colors text-zed-text dark:text-zed-dark-text">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 text-xs font-bold rounded bg-zed-accent text-white hover:opacity-90 transition-opacity flex items-center gap-2"
          >
            {saving ? "Saving..." : <><SaveOutlined /> Save Changes</>}
          </button>
        </div>
      </div>
    </div>
  );
};
