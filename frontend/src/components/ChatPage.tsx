import { useEffect, useCallback, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronLeftIcon, PlusIcon } from "@heroicons/react/24/outline";
import type { ProjectInfo, AllMessage, TimestampedSDKMessage } from "../types";
import { SettingsButton } from "./SettingsButton";
import { SettingsModal } from "./SettingsModal";
import { HistoryButton } from "./chat/HistoryButton";
import { HistoryView } from "./HistoryView";
import { FileTree, FileTreeToggle } from "./FileTree";
import { FileContentView } from "./FileContentView";
import { TerminalView } from "./TerminalView";
import { ChatSessionView } from "./chat/ChatSessionView";
import { getProjectsUrl, getConversationUrl } from "../config/api";
import { KEYBOARD_SHORTCUTS } from "../utils/constants";
import { normalizeWindowsPath } from "../utils/pathUtils";
import { generateId } from "../utils/id";
import { useMessageConverter } from "../hooks/useMessageConverter";

function isTimestampedSDKMessage(
  message: unknown,
): message is TimestampedSDKMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    "timestamp" in message &&
    typeof (message as { timestamp: unknown }).timestamp === "string"
  );
}

export function ChatPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFileTreeOpen, setIsFileTreeOpen] = useState(true);

  interface OpenTab {
    id: string;
    title: string;
    type: "chat" | "file" | "terminal" | "history";
    filePath?: string;
  }

  // Chat tab management
  const initialChatId = useRef(generateId()).current;
  const [chatIds, setChatIds] = useState<string[]>([initialChatId]);
  const [activeChatId, setActiveChatId] = useState(initialChatId);
  const chatCounter = useRef(1);
  const terminalCounter = useRef(0);

  // Derive openTabs from chatIds + file/terminal/history tabs
  const [openTabs, setOpenTabs] = useState<OpenTab[]>(() => [
    { id: initialChatId, title: "Chat", type: "chat" },
  ]);
  const [activeTabId, setActiveTabId] = useState(initialChatId);

  // History-loaded chat tabs: chatId -> { sessionId, encodedName, messages, loading, error }
  interface HistoryChatEntry {
    sessionId: string;
    encodedName: string;
    messages: AllMessage[] | null;
    loading: boolean;
    error: string | null;
  }
  const [historyChatData, setHistoryChatData] = useState<
    Record<string, HistoryChatEntry>
  >({});

  const { convertConversationHistory } = useMessageConverter();

  const handleNewChat = useCallback(() => {
    chatCounter.current += 1;
    const newId = generateId();
    const title = `Chat ${chatCounter.current}`;
    setChatIds((prev) => [...prev, newId]);
    setOpenTabs((prev) => [...prev, { id: newId, title, type: "chat" }]);
    setActiveTabId(newId);
    setActiveChatId(newId);
    navigate({ search: "" });
  }, [navigate]);

  const handleFileOpen = useCallback(
    (filePath: string) => {
      const fileName = filePath.split("/").pop() || filePath;
      const existingTab = openTabs.find(
        (t) => t.type === "file" && t.filePath === filePath,
      );
      if (existingTab) {
        setActiveTabId(existingTab.id);
        return;
      }
      const newTab: OpenTab = {
        id: `file-${Date.now()}`,
        title: fileName,
        type: "file",
        filePath,
      };
      setOpenTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    },
    [openTabs],
  );

  const handleTerminalOpen = useCallback(() => {
    terminalCounter.current += 1;
    const title =
      terminalCounter.current === 1
        ? "Console"
        : `Console ${terminalCounter.current}`;
    const newTab: OpenTab = {
      id: `terminal-${Date.now()}`,
      title,
      type: "terminal",
    };
    setOpenTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }, []);

  const handleHistoryTabOpen = useCallback(() => {
    const existingHistory = openTabs.find((t) => t.type === "history");
    if (existingHistory) {
      setActiveTabId(existingHistory.id);
      return;
    }
    const newTab: OpenTab = {
      id: `history-${Date.now()}`,
      title: "History",
      type: "history",
    };
    setOpenTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }, [openTabs]);

  const handleHistoryConversationSelect = useCallback(
    (sessionId: string) => {
      const encodedName = getEncodedName();
      if (!encodedName) return;

      // Check if already have a tab for this session
      const existingChatId = Object.keys(historyChatData).find(
        (id) => historyChatData[id].sessionId === sessionId,
      );
      if (existingChatId) {
        setActiveTabId(existingChatId);
        setActiveChatId(existingChatId);
        return;
      }

      chatCounter.current += 1;
      const newId = generateId();
      const title = `History ${chatCounter.current}`;

      setChatIds((prev) => [...prev, newId]);
      setOpenTabs((prev) => [...prev, { id: newId, title, type: "chat" }]);
      setActiveTabId(newId);
      setActiveChatId(newId);

      setHistoryChatData((prev) => ({
        ...prev,
        [newId]: {
          sessionId,
          encodedName,
          messages: null,
          loading: true,
          error: null,
        },
      }));
    },
    // getEncodedName is stable (useCallback), but we reference it inside
    [openTabs, historyChatData],
  );

  const handleTabClose = useCallback(
    (tabId: string) => {
      const tab = openTabs.find((t) => t.id === tabId);
      setOpenTabs((prev) => {
        if (tab?.type === "chat") {
          setChatIds((ids) => ids.filter((id) => id !== tabId));
          // Clean up history data for this tab
          setHistoryChatData((prev) => {
            if (prev[tabId]) {
              const next = { ...prev };
              delete next[tabId];
              return next;
            }
            return prev;
          });
        }
        const filtered = prev.filter((t) => t.id !== tabId);

        if (filtered.length === 0) {
          setActiveTabId("");
          return [];
        }

        if (activeTabId === tabId) {
          const newActive = filtered[filtered.length - 1].id;
          setActiveTabId(newActive);
          if (filtered.find((t) => t.id === newActive)?.type === "chat") {
            setActiveChatId(newActive);
          }
        }
        return filtered;
      });
    },
    [activeTabId, openTabs],
  );

  // Extract and normalize working directory from URL
  const workingDirectory = (() => {
    const rawPath = location.pathname.replace("/projects", "");
    if (!rawPath) return undefined;

    const decodedPath = decodeURIComponent(rawPath);
    return normalizeWindowsPath(decodedPath);
  })();

  // Get encoded name for current working directory
  const getEncodedName = useCallback(() => {
    if (!workingDirectory || !projects.length) {
      return null;
    }

    const normalizedWorking = normalizeWindowsPath(workingDirectory);
    const project = projects.find(
      (p) => normalizeWindowsPath(p.path) === normalizedWorking,
    );

    return project?.encodedName || null;
  }, [workingDirectory, projects]);

  // Load projects to get encodedName mapping
  useEffect(() => {
    const loadProjects = async () => {
      try {
        setProjectsLoading(true);
        setProjectsError(null);
        const response = await fetch(getProjectsUrl());
        if (response.ok) {
          const data = await response.json();
          setProjects(data.projects || []);
        } else {
          setProjectsError(
            `Failed to load projects: ${response.status} ${response.statusText}`,
          );
        }
      } catch (error) {
        setProjectsError(
          error instanceof Error ? error.message : "Failed to load projects",
        );
      } finally {
        setProjectsLoading(false);
      }
    };
    loadProjects();
  }, []);

  // Load history conversations for history chat tabs
  useEffect(() => {
    const pendingEntries = Object.entries(historyChatData).filter(
      ([, data]) => data.loading && data.messages === null && !data.error,
    );

    if (pendingEntries.length === 0) return;

    let cancelled = false;

    pendingEntries.forEach(([chatId, { sessionId, encodedName }]) => {
      fetch(getConversationUrl(encodedName, sessionId))
        .then((res) => {
          if (!res.ok)
            throw new Error(
              `Failed to load conversation: ${res.status} ${res.statusText}`,
            );
          return res.json();
        })
        .then((data) => {
          if (cancelled) return;

          if (!data.messages || !Array.isArray(data.messages)) {
            throw new Error("Invalid conversation history format");
          }

          const timestampedMessages: TimestampedSDKMessage[] = [];
          for (const msg of data.messages) {
            if (isTimestampedSDKMessage(msg)) {
              timestampedMessages.push(msg);
            }
          }

          const convertedMessages =
            convertConversationHistory(timestampedMessages);

          setHistoryChatData((prev) => ({
            ...prev,
            [chatId]: {
              ...prev[chatId],
              messages: convertedMessages,
              loading: false,
            },
          }));
        })
        .catch((error) => {
          if (cancelled) return;
          setHistoryChatData((prev) => ({
            ...prev,
            [chatId]: {
              ...prev[chatId],
              loading: false,
              error:
                error instanceof Error
                  ? error.message
                  : "Failed to load conversation",
            },
          }));
        });
    });

    return () => {
      cancelled = true;
    };
    // convertConversationHistory is stable (useCallback from hook)
  }, [historyChatData, convertConversationHistory]);

  // Per-chat abort functions for global Escape key
  const abortFnsRef = useRef<Map<string, () => Promise<void>>>(new Map());
  const registerAbortFn = useCallback((id: string, fn: () => Promise<void>) => {
    abortFnsRef.current.set(id, fn);
    return () => {
      abortFnsRef.current.delete(id);
    };
  }, []);

  // Global Escape key handler
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === KEYBOARD_SHORTCUTS.ABORT) {
        const abortFn = abortFnsRef.current.get(activeChatId);
        if (abortFn) {
          e.preventDefault();
          abortFn();
        }
      }
    };

    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, [activeChatId]);

  const handleSettingsClick = useCallback(() => {
    setIsSettingsOpen(true);
  }, []);

  const handleSettingsClose = useCallback(() => {
    setIsSettingsOpen(false);
  }, []);

  const handleBackToProjectChat = useCallback(() => {
    if (workingDirectory) {
      navigate(`/projects${workingDirectory}`);
    }
  }, [navigate, workingDirectory]);

  return (
    <div className="h-screen bg-slate-50 dark:bg-slate-900 transition-colors duration-300 flex overflow-hidden">
      {/* File Tree Sidebar */}
      {workingDirectory && (
        <div
          className={`${
            isFileTreeOpen ? "w-64" : "w-0"
          } transition-all duration-200 overflow-hidden flex-shrink-0`}
        >
          <FileTree
            workingDirectory={workingDirectory}
            isOpen={isFileTreeOpen}
            onToggle={() => setIsFileTreeOpen(false)}
            onFileOpen={handleFileOpen}
          />
        </div>
      )}

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="max-w-6xl mx-auto w-full p-3 sm:p-6 flex flex-col flex-1 min-h-0">
          {/* Header */}
          <div className="flex items-center justify-between mb-4 sm:mb-8 flex-shrink-0">
            <div className="flex items-center gap-4">
              <div>
                <nav aria-label="Breadcrumb">
                  <div className="flex items-center">
                    <h1 className="text-slate-800 dark:text-slate-100 text-lg sm:text-3xl font-bold tracking-tight">
                      Claude Code Web UI
                    </h1>
                  </div>
                </nav>
                {workingDirectory && (
                  <div className="flex items-center text-sm font-mono mt-1">
                    <button
                      onClick={handleBackToProjectChat}
                      className="text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900 rounded px-1 -mx-1 cursor-pointer"
                      aria-label={`Return to new chat in ${workingDirectory}`}
                    >
                      {workingDirectory}
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3">
              {workingDirectory && (
                <>
                  <FileTreeToggle
                    isOpen={isFileTreeOpen}
                    onToggle={() => setIsFileTreeOpen(!isFileTreeOpen)}
                  />
                  <button
                    onClick={handleTerminalOpen}
                    className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 transition-all duration-200 shadow-sm hover:shadow-md flex-shrink-0"
                    aria-label="Open console"
                    title="Open console"
                  >
                    <svg
                      className="w-5 h-5 text-slate-600 dark:text-slate-400"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                      />
                    </svg>
                  </button>
                </>
              )}
              <button
                onClick={handleNewChat}
                className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 transition-all duration-200 shadow-sm hover:shadow-md flex-shrink-0"
                aria-label="New chat"
                title="New chat"
              >
                <PlusIcon className="w-5 h-5 text-slate-600 dark:text-slate-400" />
              </button>
              <HistoryButton onClick={handleHistoryTabOpen} />
              <SettingsButton onClick={handleSettingsClick} />
            </div>
          </div>

          {/* Tab Bar */}
          <div className="flex items-center border-b border-slate-200 dark:border-slate-700 flex-shrink-0 -mx-3 sm:-mx-6 px-3 sm:px-6">
            {openTabs.map((tab) => (
              <div
                key={tab.id}
                className={`flex items-center gap-1.5 px-3 py-2 text-sm border-b-2 -mb-[1px] transition-colors cursor-pointer select-none ${
                  activeTabId === tab.id
                    ? "border-blue-500 text-blue-600 dark:text-blue-400"
                    : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                }`}
                onClick={() => {
                  setActiveTabId(tab.id);
                  if (tab.type === "chat") setActiveChatId(tab.id);
                }}
              >
                <span className="truncate max-w-40">{tab.title}</span>
                {
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTabClose(tab.id);
                    }}
                    className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                    aria-label={`Close ${tab.title}`}
                  >
                    <svg
                      className="w-3 h-3"
                      viewBox="0 0 12 12"
                      fill="currentColor"
                    >
                      <path d="M3.293 3.293a1 1 0 011.414 0L6 4.586l1.293-1.293a1 1 0 111.414 1.414L7.414 6l1.293 1.293a1 1 0 01-1.414 1.414L6 7.414 4.707 8.707a1 1 0 01-1.414-1.414L4.586 6 3.293 4.707a1 1 0 010-1.414z" />
                    </svg>
                  </button>
                }
              </div>
            ))}
          </div>

          {/* Projects loading error */}
          {projectsError && (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center max-w-md">
                <div className="w-16 h-16 mx-auto mb-4 bg-red-100 dark:bg-red-900/20 rounded-full flex items-center justify-center">
                  <svg
                    className="w-8 h-8 text-red-500"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                </div>
                <h2 className="text-slate-800 dark:text-slate-100 text-xl font-semibold mb-2">
                  Failed to Load Project
                </h2>
                <p className="text-slate-600 dark:text-slate-400 text-sm mb-4">
                  {projectsError}
                </p>
                <button
                  onClick={() => {
                    setProjectsError(null);
                    setProjectsLoading(true);
                    fetch(getProjectsUrl())
                      .then((res) => {
                        if (!res.ok)
                          throw new Error(
                            `Failed: ${res.status} ${res.statusText}`,
                          );
                        return res.json();
                      })
                      .then((data) => {
                        setProjects(data.projects || []);
                        setProjectsLoading(false);
                      })
                      .catch((err) => {
                        setProjectsError(
                          err instanceof Error
                            ? err.message
                            : "Failed to load projects",
                        );
                        setProjectsLoading(false);
                      });
                  }}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {/* Main Content */}
          {!projectsError && (
            <div className="flex-1 min-h-0 relative flex flex-col">
              {openTabs.length === 0 && (
                <div className="flex-1 flex items-center justify-center h-full">
                  <div className="text-center">
                    <p className="text-slate-500 dark:text-slate-400 text-sm">
                      No open tabs
                    </p>
                  </div>
                </div>
              )}
              {openTabs.map((tab) => {
                const isActive = tab.id === activeTabId;
                const tabStyle: React.CSSProperties = {
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  visibility: isActive ? "visible" : "hidden",
                  pointerEvents: isActive ? "auto" : "none",
                };

                if (tab.type === "terminal" && workingDirectory) {
                  return (
                    <div key={tab.id} style={tabStyle}>
                      <TerminalView cwd={workingDirectory} />
                    </div>
                  );
                }

                if (tab.type === "history" && workingDirectory) {
                  return (
                    <div key={tab.id} style={tabStyle}>
                      <HistoryView
                        workingDirectory={workingDirectory}
                        encodedName={getEncodedName()}
                        projectsLoading={projectsLoading}
                        onBack={() => {}}
                        onSelectConversation={handleHistoryConversationSelect}
                      />
                    </div>
                  );
                }

                if (tab.type === "file" && tab.filePath) {
                  return (
                    <div key={tab.id} style={tabStyle}>
                      <FileContentView filePath={tab.filePath} />
                    </div>
                  );
                }

                return null;
              })}

              {/* Chat sessions — render all, hide inactive */}
              {chatIds.map((chatId) => {
                const historyData = historyChatData[chatId];
                return (
                  <div
                    key={chatId}
                    className="flex-1 flex flex-col min-h-0"
                    style={
                      chatId === activeTabId ? undefined : { display: "none" }
                    }
                  >
                    {historyData?.loading && (
                      <div className="flex-1 flex items-center justify-center">
                        <div className="text-center">
                          <div className="w-8 h-8 border-2 border-slate-300 border-t-slate-600 rounded-full animate-spin mx-auto mb-4"></div>
                          <p className="text-slate-600 dark:text-slate-400">
                            Loading conversation history...
                          </p>
                        </div>
                      </div>
                    )}
                    {historyData?.error && (
                      <div className="flex-1 flex items-center justify-center">
                        <div className="text-center max-w-md">
                          <div className="w-16 h-16 mx-auto mb-4 bg-red-100 dark:bg-red-900/20 rounded-full flex items-center justify-center">
                            <svg
                              className="w-8 h-8 text-red-500"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                              />
                            </svg>
                          </div>
                          <h2 className="text-slate-800 dark:text-slate-100 text-xl font-semibold mb-2">
                            Error Loading Conversation
                          </h2>
                          <p className="text-slate-600 dark:text-slate-400 text-sm mb-4">
                            {historyData.error}
                          </p>
                        </div>
                      </div>
                    )}
                    {(!historyData ||
                      (!historyData.loading && !historyData.error)) && (
                      <ChatSessionView
                        chatId={chatId}
                        workingDirectory={workingDirectory}
                        registerAbortFn={registerAbortFn}
                        initialSessionId={historyData?.sessionId}
                        initialMessages={historyData?.messages ?? undefined}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Settings Modal */}
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={handleSettingsClose}
          />
        </div>
      </div>
    </div>
  );
}
