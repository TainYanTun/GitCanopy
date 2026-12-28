import React, { useState, useEffect, useMemo, useRef } from "react";
import { MyceliaIcon } from "./MyceliaIcon";
import {
  CheckCircleFilled,
  ExclamationCircleFilled,
  ToolOutlined,
  CloudServerOutlined,
  CloseOutlined,
  SearchOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import { McpServerStatus, McpTool } from "@shared/types";

interface McpStatusPanelProps {
  visible: boolean;
  onClose: () => void;
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Unknown error";
};

const formatClock = (timestamp: number): string =>
  new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export const McpStatusPanel: React.FC<McpStatusPanelProps> = ({ visible, onClose }) => {
  const [servers, setServers] = useState<McpServerStatus[]>([]);
  const [tools, setTools] = useState<McpTool[]>([]);
  const [loading, setLoading] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const requestSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const refreshPendingRef = useRef(false);
  const skeletonTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fast local IPC calls finish in a few milliseconds; only reveal loading UI
  // when an operation actually takes long enough for the user to notice.
  const LOADING_UI_DELAY_MS = 220;

  const clearTimer = (ref: React.MutableRefObject<ReturnType<typeof setTimeout> | null>) => {
    if (ref.current) {
      clearTimeout(ref.current);
      ref.current = null;
    }
  };

  // Only accepts a response that is at least as new as the last applied one so
  // a slow initial fetch cannot overwrite a newer refresh result.
  const applySnapshot = (
    seq: number,
    serverList: McpServerStatus[],
    toolList: McpTool[],
  ): boolean => {
    if (seq < appliedSeqRef.current) return false;
    appliedSeqRef.current = seq;
    setServers(serverList);
    setTools(toolList);
    return true;
  };

  const loadData = async (silent: boolean) => {
    const seq = ++requestSeqRef.current;
    if (!silent) {
      setLoading(true);
      clearTimer(skeletonTimerRef);
      skeletonTimerRef.current = setTimeout(() => {
        skeletonTimerRef.current = null;
        setShowSkeleton(true);
      }, LOADING_UI_DELAY_MS);
    }

    try {
      const [serverList, toolList] = await Promise.all([
        window.gitcanopyAPI.getMcpServers(),
        window.gitcanopyAPI.getAllMcpTools(),
      ]);
      if (applySnapshot(seq, serverList, toolList)) setError(null);
    } catch (err) {
      // A newer request may have already succeeded; do not overwrite its state.
      if (seq >= appliedSeqRef.current) {
        setError(`Could not load MCP status: ${getErrorMessage(err)}`);
      }
    } finally {
      if (!silent) {
        clearTimer(skeletonTimerRef);
        setLoading(false);
        setShowSkeleton(false);
      }
    }
  };

  const handleRefresh = async () => {
    if (refreshPendingRef.current) return;
    refreshPendingRef.current = true;

    const seq = ++requestSeqRef.current;
    setError(null);
    setNotice(null);
    clearTimer(refreshTimerRef);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      setRefreshing(true);
    }, LOADING_UI_DELAY_MS);

    try {
      const result = await window.gitcanopyAPI.refreshMcp();
      // The main process already returns a fresh snapshot; skip it only if a
      // still-newer response has landed while this request was in flight.
      if (applySnapshot(seq, result.servers, result.tools)) {
        if (result.error) {
          setError(`Refresh failed: ${result.error}`);
        } else {
          setLastRefreshedAt(Date.now());
          const serverCount = result.servers.length;
          const toolCount = result.tools.length;
          setNotice(
            serverCount === 0
              ? "Refresh complete. No MCP servers are connected — add a GitLab token in Settings → GitLab, then save."
              : `Refresh complete. ${serverCount} server${serverCount === 1 ? "" : "s"}, ${toolCount} tool${toolCount === 1 ? "" : "s"} available.`,
          );
        }
      }
    } catch (err) {
      setError(`Refresh failed: ${getErrorMessage(err)}`);
      setNotice(null);
      // Keep the last known-good list visible and try to sync status counts.
      await loadData(true);
    } finally {
      clearTimer(refreshTimerRef);
      setRefreshing(false);
      refreshPendingRef.current = false;
    }
  };

  useEffect(() => {
    if (!visible) return;

    // Clear stale feedback from the previous open/close cycle.
    setError(null);
    setNotice(null);

    // Reopening the panel refreshes silently when we already have data, so the
    // layout does not flash back to skeletons. First open shows the skeleton.
    void loadData(servers.length > 0 || tools.length > 0);

    const unsubscribe = window.gitcanopyAPI.onMcpToolsUpdated((updatedTools) => {
      // Show new tools immediately; server counts are synced silently after.
      setTools(updatedTools);
      void loadData(true);
    });

    return () => {
      unsubscribe();
      clearTimer(skeletonTimerRef);
      clearTimer(refreshTimerRef);
    };
    // Only re-run when the panel opens/closes; fetches intentionally read the
    // snapshot captured at that moment.
  }, [visible]);

  const filteredTools = useMemo(() => {
    return tools.filter(t => 
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
      (t.description && t.description.toLowerCase().includes(searchQuery.toLowerCase()))
    );
  }, [tools, searchQuery]);

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div 
        className="fixed inset-0 bg-black/60 backdrop-blur-md z-[-1] animate-in fade-in duration-300" 
        onClick={onClose}
      />
      
      <div className="w-[600px] h-[80vh] bg-zed-surface dark:bg-zed-dark-surface border border-zed-border dark:border-zed-dark-border shadow-2xl rounded-lg overflow-hidden flex flex-col font-sans animate-in zoom-in-95 duration-200">
        <div className="px-6 py-4 border-b border-zed-border dark:border-zed-dark-border bg-zed-bg dark:bg-zed-dark-bg flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 flex items-center justify-center">
              <MyceliaIcon className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-zed-text dark:text-zed-dark-text">
                MCP Infrastructure
              </h3>
              <p className="text-[10px] text-zed-muted font-medium uppercase tracking-tight opacity-60">
                Model Context Protocol Active
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
              {lastRefreshedAt !== null && !refreshing && (
                <span className="text-[9px] font-mono uppercase tracking-widest text-zed-muted opacity-60">
                  Synced {formatClock(lastRefreshedAt)}
                </span>
              )}
              <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={refreshing}
                  aria-busy={refreshing}
                  className="flex items-center justify-center gap-1.5 min-w-[92px] px-2.5 py-1 rounded border border-indigo-500/20 text-[10px] font-bold text-indigo-500 hover:text-indigo-400 hover:border-indigo-500/40 uppercase tracking-widest transition-colors disabled:opacity-50 disabled:cursor-wait"
              >
                  <ReloadOutlined spin={refreshing} className="text-[10px]" />
                  {refreshing ? "Refreshing" : "Refresh"}
              </button>
              <button 
                  type="button"
                  onClick={onClose}
                  className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-colors text-zed-muted hover:text-zed-text"
              >
                  <CloseOutlined />
              </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 px-3 py-2 rounded border border-rose-500/20 bg-rose-500/5 text-[10px] text-rose-600 dark:text-rose-400 leading-relaxed"
          >
            {error}
          </div>
        )}
        {notice && !error && (
          <div
            role="status"
            className="mx-6 mt-4 px-3 py-2 rounded border border-indigo-500/20 bg-indigo-500/5 text-[10px] text-zed-text dark:text-zed-dark-text leading-relaxed"
          >
            {notice}
          </div>
        )}

        <div className="flex-1 overflow-hidden flex flex-col bg-zed-surface dark:bg-zed-dark-surface">
          <div className="p-6 pb-0 space-y-6">
            <div className="space-y-4">
              <div className="flex items-center gap-2 opacity-60">
                <CloudServerOutlined className="text-xs" />
                <span className="text-[11px] font-bold uppercase tracking-[0.2em]">Active Servers</span>
              </div>
              
              {loading && !showSkeleton ? (
                <div className="h-12" aria-hidden="true" />
              ) : showSkeleton ? (
                <div className="py-2 space-y-2">
                  <div className="h-12 bg-zed-element/20 dark:bg-zed-dark-element/20 animate-pulse rounded-md"></div>
                </div>
              ) : servers.length === 0 ? (
                <div className="py-8 px-4 text-center border border-dashed border-zed-border dark:border-zed-dark-border rounded-lg space-y-1.5">
                    <div className="text-xs text-zed-muted italic">No MCP servers connected</div>
                    <div className="text-[10px] text-zed-muted opacity-70 leading-relaxed">
                      Add a GitLab token in Settings → GitLab and save, then press Refresh.
                    </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {servers.map((server) => (
                    <div key={server.id} className="p-4 bg-zed-bg dark:bg-zed-dark-bg border border-zed-border/40 dark:border-zed-dark-border/40 rounded-lg flex items-center justify-between group shadow-sm hover:border-indigo-500/30 transition-colors">
                      <div className="flex flex-col">
                        <span className="text-xs font-bold text-zed-text dark:text-zed-dark-text">{server.name}</span>
                        <span className="text-[9px] text-zed-muted uppercase tracking-tight font-mono mt-0.5">{server.id}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex flex-col items-end">
                          <span className="text-[10px] font-bold text-indigo-500">{server.toolCount} tools</span>
                          <div className="flex items-center gap-1 mt-0.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${server.status === 'connected' ? 'bg-emerald-500' : 'bg-rose-500'}`}></span>
                            <span className="text-[9px] uppercase tracking-tighter opacity-50 font-black">{server.status}</span>
                          </div>
                        </div>
                        {server.status === 'connected' ? (
                            <CheckCircleFilled className="text-emerald-500 text-xs" />
                        ) : (
                            <ExclamationCircleFilled className="text-rose-500 text-xs" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 opacity-60">
                  <ToolOutlined className="text-xs" />
                  <span className="text-[11px] font-bold uppercase tracking-[0.2em]">
                    Global Capabilities ({filteredTools.length}{filteredTools.length !== tools.length ? ` of ${tools.length}` : ""})
                  </span>
                </div>
                <div className="relative">
                  <SearchOutlined className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-zed-muted" />
                  <input 
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter tools..."
                    className="bg-zed-element/40 dark:bg-zed-dark-element/40 border border-zed-border/20 dark:border-zed-dark-border/20 rounded-md py-1 pl-8 pr-3 text-[10px] font-medium focus:outline-none focus:border-indigo-500/50 w-48 transition-all"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex-1 px-6 mt-4 mb-2 overflow-y-auto custom-scrollbar" aria-busy={refreshing}>
            {loading && !showSkeleton ? (
               <div className="h-10" aria-hidden="true" />
            ) : showSkeleton ? (
               <div className="space-y-2">
                 {[1,2,3,4].map(i => (
                   <div key={i} className="h-10 bg-zed-element/10 dark:bg-zed-dark-element/10 animate-pulse rounded"></div>
                 ))}
               </div>
            ) : filteredTools.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-zed-muted italic">
                    {searchQuery ? "No tools match your filter" : "No tools discovered"}
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-6 px-1 pb-4">
                  {filteredTools.map((tool) => (
                    <div
                      key={tool.name}
                      className="flex flex-col gap-0.5 px-3 py-2 hover:bg-zed-element dark:hover:bg-zed-dark-element transition-colors rounded group min-w-0"
                    >
                      <span className="text-[11px] font-mono font-bold text-pink-500 dark:text-pink-400 group-hover:text-pink-400 truncate">
                        @{tool.name}
                      </span>
                      <span className="text-[10px] text-zed-muted leading-relaxed line-clamp-2">
                        {tool.description || "Experimental Git action"}
                      </span>
                    </div>
                  ))}
                </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 bg-zed-bg/50 dark:bg-zed-dark-bg/50 border-t border-zed-border dark:border-zed-dark-border flex items-center justify-between">
            <p className="text-[9px] text-zed-muted leading-relaxed uppercase tracking-wider opacity-60 font-bold">
              Secure Stdio Transport Protocol
            </p>
            <button 
              type="button"
              onClick={onClose}
              className="px-6 py-2 bg-zed-element dark:bg-zed-dark-element hover:opacity-80 text-[10px] font-bold uppercase tracking-widest transition-all rounded"
            >
              Acknowledge
            </button>
        </div>
      </div>
    </div>
  );
};
