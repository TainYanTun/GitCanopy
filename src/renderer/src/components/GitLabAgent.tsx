import React, { useState, useEffect, useRef } from "react";
import { useToast } from "./ToastContext";
import {
  UserOutlined,
  SendOutlined,
  CopyOutlined,
  CheckOutlined,
  RobotOutlined,
} from "@ant-design/icons";
import { MyceliaIcon } from "./MyceliaIcon";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { McpTool, ChatMessage, AgentStep, MAX_AGENT_STEPS } from "@shared/types";
import { McpStatusPanel } from "./McpStatusPanel";

const formatMentions = (text: string): string => {
  if (!text) return "";
  return text.replace(/(?<!`)(@[\w-]+)(?!`)/g, "`$1`");
};

interface GitLabAgentProps {
  repoPath: string;
  projectName: string;
  currentBranch: string;
  onHelpClick?: () => void;
}

export const GitLabAgent: React.FC<GitLabAgentProps> = ({
  repoPath,
  projectName,
  currentBranch,
  onHelpClick,
}) => {
  const { showToast } = useToast();
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([]);
  const [isAgentTyping, setIsAgentTyping] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [availableTools, setAvailableTools] = useState<McpTool[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [gitlabProjectPath, setGitlabProjectPath] = useState<
    string | undefined
  >(undefined);
  const [gitlabProjectId, setGitlabProjectId] = useState<string | undefined>(
    undefined,
  );
  const [showMcpStatus, setShowMcpStatus] = useState(false);
  const [loadingTools, setLoadingTools] = useState(true);
  const [aiProvider, setAiProvider] = useState<string>("Gemini");
  const [workspaceStatus, setWorkspaceStatus] = useState<{ staged: number, unstaged: number, ahead: number, behind: number } | null>(null);
  const [suggestionSelectedIndex, setSuggestionSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const fetchWorkspaceContext = async () => {
    try {
      const status = await window.gitcanopyAPI.getStatus(repoPath);
      const staged = status.files.filter(f => f.staged).length;
      const unstaged = status.files.filter(f => !f.staged).length;
      setWorkspaceStatus({ staged, unstaged, ahead: status.ahead, behind: status.behind });
    } catch (e) {
      console.error("Failed to fetch workspace context", e);
    }
  };

  const fetchTools = async () => {
    try {
      setLoadingTools(true);
      const tools = await window.gitcanopyAPI.getAllMcpTools();
      setAvailableTools(tools);
    } catch (e) {
      console.error("Failed to fetch MCP tools", e);
    } finally {
      setLoadingTools(false);
    }
  };

  useEffect(() => {
    fetchTools();
    fetchWorkspaceContext();

    const unsubscribeTools = window.gitcanopyAPI.onMcpToolsUpdated((tools) => {
      setAvailableTools(tools);
      setLoadingTools(false);
    });

    // Live per-step trace while the agent runs
    const unsubscribeSteps = window.gitcanopyAPI.onAgentStep((step) => {
      setLiveSteps((prev) => [...prev, step]);
    });

    // Restore persisted chat history for this repository
    let cancelled = false;
    setChatHistory([]);
    window.gitcanopyAPI
      .getChatHistory(repoPath)
      .then((messages) => {
        if (!cancelled) setChatHistory(messages || []);
      })
      .catch(() => { });

    window.gitcanopyAPI
      .getSettings(repoPath)
      .then((s: any) => {
        if (s?.gitlabProjectPath) setGitlabProjectPath(s.gitlabProjectPath);
        if (s?.gitlabProjectId) setGitlabProjectId(s.gitlabProjectId);
        if (s?.aiProvider) {
          const providerMap: Record<string, string> = {
            gemini: "Gemini",
            openai: "OpenAI",
            claude: "Claude",
          };
          setAiProvider(providerMap[s.aiProvider] || "Gemini");
        }
      })
      .catch(() => { });

    return () => {
      cancelled = true;
      unsubscribeTools();
      unsubscribeSteps();
    };
  }, [repoPath]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTo({
        top: chatScrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  }, [chatHistory, isAgentTyping]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInputValue(value);
    if (value.startsWith("@") && !value.includes(" ")) {
      setShowSuggestions(true);
      setSuggestionSelectedIndex(0);
    } else {
      setShowSuggestions(false);
    }
  };

  const getRequiredParams = (tool: McpTool): string[] => {
    if (!tool.inputSchema || !tool.inputSchema.required) return [];
    return tool.inputSchema.required.filter(
      (p: string) =>
        !["projectId", "project_id", "projectPath", "project_path"].includes(p),
    );
  };

  const handleSuggestionClick = (tool: any, isCommand: boolean = false) => {
    if (isCommand) {
      setInputValue(`@${tool.name} `);
    } else {
      const params = getRequiredParams(tool);
      const paramString = params.length > 0 ? params.map(p => `${p}=""`).join(' ') : '';
      const newVal = `@${tool.name} ${paramString}${paramString ? ' ' : ''}`;
      setInputValue(newVal);
      setTimeout(() => {
        if (inputRef.current && params.length > 0) {
          const firstQuotePos = newVal.indexOf('""') + 1;
          inputRef.current.setSelectionRange(firstQuotePos, firstQuotePos);
        }
      }, 0);
    }
    setShowSuggestions(false);
    inputRef.current?.focus();
  };

  const renderHighlightedInput = () => {
    const tokens = inputValue.split(/(\s+|@\w+|\w+=|"(?:[^"\\]|\\.)*")/g);
    return tokens.map((token, i) => {
      if (!token) return null;
      if (token.startsWith("@")) {
        return <span key={i} className="text-purple-700 dark:text-purple-400">{token}</span>;
      }
      if (token.endsWith("=")) {
        return <span key={i} className="text-pink-700 dark:text-pink-400">{token}</span>;
      }
      if (token.startsWith("\"") && token.endsWith("\"")) {
        return <span key={i} className="text-emerald-700 dark:text-emerald-400">{token}</span>;
      }
      return <span key={i} className="opacity-90 dark:opacity-80">{token}</span>;
    });
  };

  const handleCopy = async (content: string, index: number) => {
    try {
      await window.gitcanopyAPI.copyToClipboard(content);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
      showToast("Copied", "success", 1000);
    } catch (err) {
      showToast("Failed to copy", "error");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = inputValue.trim();
    if (!prompt || isAgentTyping) return;

    if (prompt === "@clear") {
      setChatHistory([]);
      setLiveSteps([]);
      setInputValue("");
      setShowSuggestions(false);
      window.gitcanopyAPI.clearChatHistory(repoPath).catch(() => { });
      return;
    }

    setInputValue("");
    setShowSuggestions(false);
    setLiveSteps([]);
    const userMsg: ChatMessage = {
      role: "user",
      content: prompt,
      timestamp: Date.now(),
    };
    const historyForRequest = chatHistory;
    const historyWithUser = [...historyForRequest, userMsg];
    setChatHistory(historyWithUser);
    setIsAgentTyping(true);

    try {
      const status = await window.gitcanopyAPI.getStatus(repoPath);
      const context = JSON.stringify({
        project: projectName,
        branch: currentBranch,
        status: status.files,
        ...(gitlabProjectPath && { gitlabProjectPath }),
        ...(gitlabProjectId && { gitlabProjectId }),
      });

      const response = await window.gitcanopyAPI.triggerDuoAgent(
        prompt,
        context,
        historyForRequest.slice(-10)
      );

      const agentMsg: ChatMessage = {
        role: "agent",
        content:
          response?.message || "No response received.",
        timestamp: Date.now(),
        ...(response?.steps && response.steps.length > 0
          ? { steps: response.steps }
          : {}),
      };
      const nextHistory = [...historyWithUser, agentMsg];
      setChatHistory(nextHistory);
      window.gitcanopyAPI.saveChatHistory(repoPath, nextHistory).catch(() => { });
    } catch (error: any) {
      showToast(error?.message || "Connection error", "error");
      window.gitcanopyAPI.saveChatHistory(repoPath, historyWithUser).catch(() => { });
    } finally {
      setIsAgentTyping(false);
      setLiveSteps([]);
      inputRef.current?.focus();
    }
  };

  const clientCommands = [
    { name: "clear", description: "Clear chat history" },
  ];

  const filteredCommands = clientCommands.filter((c) =>
    c.name.toLowerCase().includes(inputValue.substring(1).toLowerCase()),
  );

  const filteredTools = availableTools.filter((t) =>
    t.name.toLowerCase().includes(inputValue.substring(1).toLowerCase()),
  );

  const combinedSuggestions = [
    ...filteredCommands.map(c => ({ ...c, isCommand: true })),
    ...filteredTools.map(t => ({ ...t, isCommand: false }))
  ];
  const hasSuggestions = combinedSuggestions.length > 0;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setShowSuggestions(false);
      return;
    }

    if (showSuggestions && hasSuggestions) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSuggestionSelectedIndex((prev) => (prev + 1) % combinedSuggestions.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSuggestionSelectedIndex((prev) => (prev - 1 + combinedSuggestions.length) % combinedSuggestions.length);
      } else if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        const selected = combinedSuggestions[suggestionSelectedIndex];
        handleSuggestionClick(selected, selected.isCommand);
      }
    }
  };

  const renderInputSection = (isCentered: boolean) => (
    <div className={`w-full max-w-3xl mx-auto relative ${isCentered ? 'scale-100 transition-all duration-500' : ''}`}>
      {showSuggestions && hasSuggestions && (
        <div className="absolute bottom-full left-0 w-full max-h-64 mb-3 bg-zed-surface dark:bg-[#1e2227] border border-zed-border dark:border-white/10 rounded-lg shadow-2xl overflow-hidden z-50 flex flex-col animate-in slide-in-from-bottom-2">
          <div className="px-3 py-1.5 border-b border-zed-border dark:border-white/5 bg-zed-element dark:bg-white/5 flex items-center justify-between">
            <span className="text-[9px] font-mono font-black uppercase tracking-[0.2em] opacity-40 dark:opacity-30">Technical_Modules</span>
            <span className="text-[9px] opacity-30 dark:opacity-20 font-mono tracking-tighter">TAB_SELECT</span>
          </div>
          <div className="overflow-y-auto custom-scrollbar">
            {combinedSuggestions.map((item, index) => (
              <button 
                key={item.name} 
                onClick={() => handleSuggestionClick(item, item.isCommand)} 
                className={`w-full text-left px-4 py-2.5 flex items-center justify-between group transition-colors ${index === suggestionSelectedIndex ? 'bg-zed-accent/10 dark:bg-white/10' : 'hover:bg-zed-element dark:hover:bg-white/5'}`}
              >
                <div className="flex flex-col">
                  <div className="flex items-center gap-2">
                    <span className={`text-[12px] font-mono font-bold ${item.isCommand ? 'text-purple-700 dark:text-purple-400' : 'text-zed-accent dark:text-zed-dark-accent'}`}>@{item.name}</span>
                    {!item.isCommand && getRequiredParams(item as any).map(p => <span key={p} className="text-[8px] font-mono bg-pink-500/10 text-pink-700 dark:text-pink-400 px-1 rounded-sm border border-pink-500/20">{p}</span>)}
                  </div>
                  <span className="text-[10px] font-sans font-medium opacity-50 dark:opacity-40 tracking-tight">{item.description || "Git Action"}</span>
                </div>
                {index === suggestionSelectedIndex && <span className="text-[9px] font-mono opacity-40 animate-pulse">SELECT</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      <form 
        onSubmit={handleSubmit} 
        className="relative group rounded-xl bg-zed-element/80 dark:bg-white/5 border border-zed-border dark:border-white/10 shadow-xl shadow-black/5 focus-within:border-zed-accent/40 dark:focus-within:border-white/20 transition-all"
      >
        <div className="absolute inset-y-0 left-5 flex items-center pointer-events-none text-zed-text dark:text-zed-dark-text opacity-40 group-focus-within:opacity-70 transition-opacity">
          <SendOutlined className="text-xs" />
        </div>

        <div className="absolute inset-0 px-12 py-3 text-[14px] font-sans font-medium tracking-tight pointer-events-none whitespace-pre break-all overflow-hidden flex items-center">
          {renderHighlightedInput()}
        </div>

        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          disabled={isAgentTyping}
          placeholder="Command..."
          className="relative w-full bg-transparent px-12 py-4 text-[14px] font-sans font-medium tracking-tight border-none focus:outline-none focus:ring-0 placeholder:opacity-50 dark:placeholder:opacity-30 text-transparent caret-zed-accent dark:caret-zed-dark-accent min-h-[54px] rounded-2xl"
          autoFocus
        />

        <div className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-2 opacity-20 group-focus-within:opacity-40 transition-opacity">
          <kbd className="text-[10px] font-mono font-bold tracking-tight border border-black/10 dark:border-white/10 px-1.5 rounded-md">ENTER</kbd>
        </div>
      </form>
    </div>
  );

  const renderStepTrace = (steps: AgentStep[]) => (
    <div className="mt-2 space-y-1 border-l-2 border-black/10 dark:border-white/10 pl-3">
      {steps.map((step) => (
        <div
          key={`${step.step}-${step.tool}`}
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono tracking-tight"
        >
          <span className="opacity-30 dark:opacity-20 font-black">STEP {step.step}</span>
          <span className="text-zed-accent dark:text-zed-dark-accent font-bold">@{step.tool}</span>
          {step.args && Object.keys(step.args).length > 0 && (
            <span className="opacity-35 dark:opacity-25 truncate max-w-[280px]">
              {JSON.stringify(step.args)}
            </span>
          )}
          <span
            className={
              step.status === "error"
                ? "text-red-600 dark:text-red-400 font-black"
                : "text-emerald-600 dark:text-emerald-500 font-black"
            }
          >
            {step.status === "error" ? "FAILED" : "OK"}
          </span>
          <span className="opacity-30 dark:opacity-20">{step.durationMs}ms</span>
          {step.error && (
            <span className="text-red-600 dark:text-red-400 opacity-80 truncate max-w-[360px]">
              {step.error}
            </span>
          )}
        </div>
      ))}
    </div>
  );

  const getWorkspacePulse = () => {
    if (!workspaceStatus) return (
      <div className="flex items-center gap-3">
        <div className="w-3 h-3 text-zed-accent opacity-40">
          <svg className="animate-spin w-full h-full" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
        </div>
        <span className="animate-pulse opacity-30 dark:opacity-20 font-mono tracking-[0.2em] text-[10px] font-black uppercase">Analysing_Context...</span>
      </div>
    );
    
    return (
      <div className="flex flex-col items-center gap-5">
        <div className="flex items-center gap-8 text-[12px] font-mono tracking-wider">
          <div className="flex flex-col items-center">
            <span className={`text-[20px] font-mono font-black tracking-tighter ${workspaceStatus.staged > 0 ? 'text-emerald-600 dark:text-emerald-500' : 'opacity-30 dark:opacity-20'}`}>
              {workspaceStatus.staged.toString().padStart(2, '0')}
            </span>
            <span className="text-[8px] opacity-40 dark:opacity-30 uppercase font-black tracking-[0.3em]">Staged</span>
          </div>
          <div className="w-[1px] h-6 bg-black/10 dark:bg-white/10" />
          <div className="flex flex-col items-center">
            <span className={`text-[20px] font-mono font-black tracking-tighter ${workspaceStatus.unstaged > 0 ? 'text-amber-600 dark:text-amber-500' : 'opacity-30 dark:opacity-20'}`}>
              {workspaceStatus.unstaged.toString().padStart(2, '0')}
            </span>
            <span className="text-[8px] opacity-40 dark:opacity-30 uppercase font-black tracking-[0.3em]">Unstaged</span>
          </div>
          <div className="w-[1px] h-6 bg-black/10 dark:bg-white/10" />
          <div className="flex flex-col items-center">
            <span className={`text-[20px] font-mono font-black tracking-tighter ${workspaceStatus.ahead > 0 || workspaceStatus.behind > 0 ? 'text-zed-accent' : 'opacity-30 dark:opacity-20'}`}>
              {workspaceStatus.ahead}/{workspaceStatus.behind}
            </span>
            <span className="text-[8px] opacity-40 dark:opacity-30 uppercase font-black tracking-[0.3em]">Sync_State</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="h-full w-full bg-zed-bg dark:bg-zed-dark-bg text-[13px] text-zed-text dark:text-zed-dark-text flex flex-col font-sans selection:bg-zed-accent/20 dark:selection:bg-zed-dark-accent/30 relative overflow-hidden transition-colors duration-300">
      {/* Ambient Texture Layer */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.04] dark:opacity-[0.03] mix-blend-multiply dark:mix-blend-overlay"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")`
        }}
      />

      <McpStatusPanel
        visible={showMcpStatus}
        onClose={() => setShowMcpStatus(false)}
      />

      {/* Zed-style Breadcrumb Header */}
      <div className="flex-shrink-0 h-10 px-4 border-b border-zed-border dark:border-zed-dark-border flex items-center justify-between bg-zed-bg/50 dark:bg-zed-dark-bg/50 backdrop-blur-xl sticky top-0 z-40 transition-colors">
        <div className="flex items-center gap-3 overflow-hidden">
          <RobotOutlined className="text-zed-accent dark:text-zed-dark-accent opacity-80" />
          <div className="flex items-center gap-2 text-[10px] font-mono font-bold tracking-tight whitespace-nowrap">
            <span className="opacity-50 dark:opacity-40 uppercase tracking-[0.2em] font-black">Mycelia</span>
            <span className="opacity-30 dark:opacity-20">/</span>
            <span className="opacity-70 dark:opacity-60 tracking-tight">{projectName}</span>
            <span className="opacity-30 dark:opacity-20">/</span>
            <span className="text-zed-accent dark:text-zed-dark-accent font-black tracking-tight">{currentBranch}</span>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <button
            onClick={onHelpClick}
            className="text-[10px] font-mono font-black uppercase tracking-widest opacity-20 hover:opacity-60 hover:text-zed-accent transition-all"
          >
            How_it_works?
          </button>

          <button
            onClick={() => setShowMcpStatus(true)}
            className="flex items-center gap-1.5 px-2 py-1 hover:bg-white/5 transition-colors group"
          >
            <div className={`w-1 h-1 rounded-full ${availableTools.length > 0 ? "bg-emerald-600 dark:bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" : "bg-amber-600"}`} />
            <span className="text-[9px] font-mono font-black uppercase tracking-[0.2em] opacity-40 dark:opacity-30 group-hover:opacity-70 transition-opacity">MCP_Link</span>
          </button>

          <div className="flex items-center gap-1.5 px-2 py-1">
            <div className={`w-1 h-1 rounded-full ${aiProvider === 'OpenAI' ? 'bg-emerald-500' : aiProvider === 'Claude' ? 'bg-orange-500' : 'bg-purple-500'}`} />
            <span className="text-[9px] font-mono font-black uppercase tracking-[0.2em] opacity-40 dark:opacity-30">{aiProvider}</span>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-hidden relative z-10">
        <div
          ref={chatScrollRef}
          className="h-full overflow-y-auto scrollbar-hide flex flex-col"
        >
          <div className={`max-w-4xl mx-auto px-10 py-12 w-full ${chatHistory.length === 0 ? 'flex-1 flex flex-col items-center justify-center' : 'space-y-10'}`}>
            {chatHistory.length === 0 && (
              <div className="flex-1 flex flex-col items-center justify-center animate-in fade-in duration-1000 w-full space-y-14">
                <div className="text-center space-y-10">
                  <div className="flex flex-col items-center gap-3">
                    <span className="text-[10px] font-mono font-black tracking-[0.7em] uppercase opacity-30 dark:opacity-20">Hybrid_Agent_Core</span>
                    {getWorkspacePulse()}
                  </div>
                </div>

                <div className="w-full">
                  {renderInputSection(true)}
                </div>

                {loadingTools ? (
                  <div className="flex flex-col items-center gap-6 animate-in fade-in duration-500">
                    <div className="flex items-center gap-4 px-1 w-full max-w-3xl">
                      <div className="h-[1px] flex-1 bg-black/10 dark:bg-white/10 opacity-30" />
                      <div className="flex items-center gap-3">
                        <div className="w-3 h-3 text-zed-accent opacity-40">
                          <svg className="animate-spin w-full h-full" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                          </svg>
                        </div>
                        <span className="text-[9px] font-mono font-black uppercase tracking-[0.5em] opacity-20 dark:opacity-15 animate-pulse">Syncing_Modules</span>
                      </div>
                      <div className="h-[1px] flex-1 bg-black/10 dark:bg-white/10 opacity-30" />
                    </div>
                    <div className="grid grid-cols-2 gap-4 w-full max-w-3xl">
                      <div className="h-[60px] rounded border border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01] animate-pulse" />
                      <div className="h-[60px] rounded border border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01] animate-pulse" />
                    </div>
                  </div>
                ) : availableTools.length > 0 && (
                  <div className="flex flex-col items-center gap-6 animate-in fade-in slide-in-from-bottom-4 duration-1000 delay-500">
                    <div className="flex items-center gap-4 px-1 w-full max-w-3xl">
                      <div className="h-[1px] flex-1 bg-black/10 dark:bg-white/10 opacity-30" />
                      <span className="text-[9px] font-mono font-black uppercase tracking-[0.5em] opacity-20 dark:opacity-15">Contextual_Bridge</span>
                      <div className="h-[1px] flex-1 bg-black/10 dark:bg-white/10 opacity-30" />
                    </div>
                    <div className="grid grid-cols-2 gap-4 w-full max-w-3xl">
                      <button 
                        onClick={() => { setInputValue("List open merge requests for this project"); inputRef.current?.focus(); }}
                        className="flex flex-col gap-1 p-4 rounded border border-black/10 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.01] text-left hover:border-zed-accent/50 dark:hover:border-white/10 transition-all group shadow-sm"
                      >
                        <span className="text-[12px] font-mono font-black uppercase tracking-tighter opacity-50 dark:opacity-40 group-hover:opacity-100 transition-opacity">List_MRs</span>
                        <span className="text-[10px] font-sans font-medium opacity-40 dark:opacity-20 tracking-tight group-hover:opacity-60 transition-opacity truncate">Fetch merge requests via GitLab MCP server.</span>
                      </button>
                      <button 
                        onClick={() => { setInputValue("Show current pipeline status"); inputRef.current?.focus(); }}
                        className="flex flex-col gap-1 p-4 rounded border border-black/10 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.01] text-left hover:border-zed-accent/50 dark:hover:border-white/10 transition-all group shadow-sm"
                      >
                        <span className="text-[12px] font-mono font-black uppercase tracking-tighter opacity-50 dark:opacity-40 group-hover:opacity-100 transition-opacity">Pipeline_Status</span>
                        <span className="text-[10px] font-sans font-medium opacity-40 dark:opacity-20 tracking-tight group-hover:opacity-60 transition-opacity truncate">Inspect CI/CD status using hybrid tool-use.</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {chatHistory.map((msg, i) => (
              <div key={i} className="group animate-in fade-in slide-in-from-bottom-1 duration-300">
                <div className="flex items-start gap-5">
                  <div className={`shrink-0 w-6 h-6 flex items-center justify-center mt-1 ${msg.role === 'user' ? 'opacity-20 dark:opacity-10' : 'text-zed-accent dark:text-zed-dark-accent opacity-80 dark:opacity-60'}`}>
                    {msg.role === "user" ? <UserOutlined /> : <MyceliaIcon className="w-5 h-5" />}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[9px] font-mono font-black uppercase tracking-[0.2em] opacity-30 dark:opacity-20">
                        {msg.role === "user" ? "Operator" : "Mycelia"}
                      </span>
                      {msg.role === "agent" && (
                        <button
                          onClick={() => handleCopy(msg.content, i)}
                          className="opacity-0 group-hover:opacity-40 hover:opacity-100 p-1 transition-all"
                        >
                          {copiedIndex === i ? <CheckOutlined className="text-emerald-600 dark:text-emerald-500" /> : <CopyOutlined className="text-[10px]" />}
                        </button>
                      )}
                    </div>
                    <div className="text-[13.5px] font-sans font-medium tracking-tight text-black dark:text-zed-dark-text/90 leading-relaxed markdown-content">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          code({ className, children, ...props }) {
                            const match = /language-(\w+)/.exec(className || "");
                            const codeText = String(children).replace(/\n$/, "");
                            const isInline = !className;

                            if (isInline) {
                              return <code className={`px-1.5 py-0.5 font-mono font-bold text-[11px] ${codeText.startsWith('@') ? 'text-purple-700 dark:text-purple-400' : 'text-pink-700 dark:text-pink-400 bg-black/5 dark:bg-white/5'} rounded-sm`} {...props}>{children}</code>;
                            }

                            return (
                              <div className="my-3 overflow-hidden rounded-sm border border-black/10 dark:border-white/5 bg-white dark:bg-black/20">
                                <div className="flex items-center justify-between px-3 py-1 bg-black/5 dark:bg-white/5 border-b border-black/10 dark:border-white/5">
                                  <span className="text-[9px] font-mono font-black uppercase tracking-[0.1em] opacity-40 dark:opacity-30">{match ? match[1] : "code"}</span>
                                  <button onClick={() => { window.gitcanopyAPI.copyToClipboard(codeText); showToast("Copied", "success", 1000); }} className="text-[9px] font-mono font-black uppercase tracking-widest opacity-40 dark:opacity-30 hover:opacity-100 transition-opacity">Copy</button>
                                </div>
                                <pre className="p-3 m-0 overflow-x-auto font-mono text-[12px] leading-relaxed"><code className={className} {...props}>{children}</code></pre>
                              </div>
                            );
                          },
                          table: ({ children }) => <div className="my-4 overflow-x-auto"><table className="w-full text-left border-collapse">{children}</table></div>,
                          th: ({ children }) => <th className="font-mono font-black text-[9px] uppercase tracking-widest opacity-60 dark:opacity-50">{children}</th>,
                          td: ({ children }) => <td className="font-sans font-medium tracking-tight text-[12.5px] opacity-90 dark:opacity-80">{children}</td>,
                        }}
                      >
                        {formatMentions(msg.content)}
                      </ReactMarkdown>
                    </div>
                    {msg.steps && msg.steps.length > 0 && renderStepTrace(msg.steps)}
                  </div>
                </div>
              </div>
            ))}

            {isAgentTyping && (
              <div className="flex items-start gap-5 animate-pulse-slow">
                <div className="shrink-0 w-6 h-6 flex items-center justify-center mt-1 text-zed-accent dark:text-zed-dark-accent opacity-40 dark:opacity-30">
                  <MyceliaIcon className="w-5 h-5" />
                </div>
                <div className="flex-1 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-mono font-black uppercase tracking-[0.2em] opacity-25 dark:opacity-15">Mycelia</span>
                    <button
                      type="button"
                      onClick={() => {
                        window.gitcanopyAPI.cancelAgent().catch(() => { });
                        showToast("Cancelling agent...", "info", 1200);
                      }}
                      className="text-[9px] font-mono font-black uppercase tracking-widest px-2 py-1 border border-black/10 dark:border-white/10 rounded opacity-40 hover:opacity-80 hover:border-red-500/40 hover:text-red-600 dark:hover:text-red-400 transition-all"
                    >
                      Stop
                    </button>
                  </div>
                  <div className="flex items-center gap-3 py-2">
                    <div className="w-3.5 h-3.5 text-zed-accent opacity-60">
                      <svg className="animate-spin w-full h-full" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                    </div>
                    <span className="text-[10px] font-mono font-bold uppercase tracking-widest opacity-30 animate-pulse">
                      {liveSteps.length > 0 ? `Executing step ${liveSteps.length}/${MAX_AGENT_STEPS}` : "Processing"}
                    </span>
                  </div>
                  {liveSteps.length > 0 && renderStepTrace(liveSteps)}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Zed-style Integrated Input */}
      {chatHistory.length > 0 && (
        <div className="flex-shrink-0 p-4 pb-6 bg-gradient-to-t from-zed-bg via-zed-bg/95 to-transparent dark:from-zed-dark-bg dark:via-zed-dark-bg/95 border-t border-zed-border/50 dark:border-white/5">
          {renderInputSection(false)}
        </div>
      )}
    </div>
  );
};
