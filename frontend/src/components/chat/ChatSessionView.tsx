import { useCallback, useRef, useEffect } from "react";
import type {
  ChatRequest,
  ChatMessage,
  PermissionMode,
  AllMessage,
} from "../../types";
import { useClaudeStreaming } from "../../hooks/useClaudeStreaming";
import { useChatState } from "../../hooks/chat/useChatState";
import { usePermissions } from "../../hooks/chat/usePermissions";
import { usePermissionMode } from "../../hooks/chat/usePermissionMode";
import { useAbortController } from "../../hooks/chat/useAbortController";
import { ChatInput } from "./ChatInput";
import { ChatMessages } from "./ChatMessages";
import { getChatUrl } from "../../config/api";
import type { StreamingContext } from "../../hooks/streaming/useMessageProcessor";

interface ChatSessionViewProps {
  chatId: string;
  workingDirectory?: string;
  registerAbortFn?: (chatId: string, fn: () => Promise<void>) => () => void;
  initialSessionId?: string;
  initialMessages?: AllMessage[];
}

export function ChatSessionView({
  chatId,
  workingDirectory,
  registerAbortFn,
  initialSessionId,
  initialMessages,
}: ChatSessionViewProps) {
  const { processStreamLine } = useClaudeStreaming();
  const { createAbortHandler } = useAbortController();

  const {
    messages,
    input,
    isLoading,
    currentSessionId,
    currentRequestId,
    hasShownInitMessage,
    currentAssistantMessage,
    setInput,
    setCurrentSessionId,
    setHasShownInitMessage,
    setHasReceivedInit,
    setCurrentAssistantMessage,
    addMessage,
    updateLastMessage,
    clearInput,
    generateRequestId,
    resetRequestState,
    startRequest,
  } = useChatState({
    initialMessages,
    initialSessionId: initialSessionId ?? undefined,
  });

  const { permissionMode, setPermissionMode } = usePermissionMode();

  const {
    allowedTools,
    permissionRequest,
    showPermissionRequest,
    closePermissionRequest,
    allowToolTemporary,
    allowToolPermanent,
    isPermissionMode,
    planModeRequest,
    showPlanModeRequest,
    closePlanModeRequest,
    updatePermissionMode,
  } = usePermissions({
    onPermissionModeChange: setPermissionMode,
  });

  // Ref to avoid stale closure for currentAssistantMessage in StreamingContext
  const assistantRef = useRef(currentAssistantMessage);
  useEffect(() => {
    assistantRef.current = currentAssistantMessage;
  }, [currentAssistantMessage]);

  const handlePermissionError = useCallback(
    (toolName: string, patterns: string[], toolUseId: string) => {
      if (patterns.includes("ExitPlanMode")) {
        showPlanModeRequest("");
      } else {
        showPermissionRequest(toolName, patterns, toolUseId);
      }
    },
    [showPermissionRequest, showPlanModeRequest],
  );

  const sendMessage = useCallback(
    async (
      messageContent?: string,
      tools?: string[],
      hideUserMessage = false,
      overridePermissionMode?: PermissionMode,
    ) => {
      const content = messageContent || input.trim();
      if (!content || isLoading) return;

      const requestId = generateRequestId();

      if (!hideUserMessage) {
        const userMessage: ChatMessage = {
          type: "chat",
          role: "user",
          content: content,
          timestamp: Date.now(),
        };
        addMessage(userMessage);
      }

      if (!messageContent) clearInput();
      startRequest();

      try {
        const response = await fetch(getChatUrl(chatId), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: content,
            requestId,
            ...(currentSessionId ? { sessionId: currentSessionId } : {}),
            allowedTools: tools || allowedTools,
            ...(workingDirectory ? { workingDirectory } : {}),
            permissionMode: overridePermissionMode || permissionMode,
          } as ChatRequest),
        });

        if (!response.body) throw new Error("No response body");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        let localHasReceivedInit = false;
        let shouldAbort = false;

        const streamingContext: StreamingContext = {
          get currentAssistantMessage() {
            return assistantRef.current;
          },
          setCurrentAssistantMessage: (msg: ChatMessage | null) => {
            assistantRef.current = msg;
            setCurrentAssistantMessage(msg);
          },
          addMessage,
          updateLastMessage,
          onSessionId: setCurrentSessionId,
          shouldShowInitMessage: () => !hasShownInitMessage,
          onInitMessageShown: () => setHasShownInitMessage(true),
          get hasReceivedInit() {
            return localHasReceivedInit;
          },
          setHasReceivedInit: (received: boolean) => {
            localHasReceivedInit = received;
            setHasReceivedInit(received);
          },
          onPermissionError: handlePermissionError,
          onAbortRequest: async () => {
            shouldAbort = true;
            await createAbortHandler(chatId, requestId)();
          },
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done || shouldAbort) break;

          const chunk = decoder.decode(value);
          const lines = chunk.split("\n").filter((line) => line.trim());

          for (const line of lines) {
            if (shouldAbort) break;
            processStreamLine(line, streamingContext);
          }

          if (shouldAbort) break;
        }
      } catch (error) {
        console.error("Failed to send message:", error);
        addMessage({
          type: "chat",
          role: "assistant",
          content: "Error: Failed to get response",
          timestamp: Date.now(),
        });
      } finally {
        resetRequestState();
      }
    },
    [
      chatId,
      input,
      isLoading,
      currentSessionId,
      allowedTools,
      hasShownInitMessage,
      workingDirectory,
      permissionMode,
      generateRequestId,
      clearInput,
      startRequest,
      addMessage,
      updateLastMessage,
      setCurrentSessionId,
      setHasShownInitMessage,
      setHasReceivedInit,
      setCurrentAssistantMessage,
      resetRequestState,
      processStreamLine,
      handlePermissionError,
      createAbortHandler,
    ],
  );

  const handleAbort = useCallback(async () => {
    if (!currentRequestId || !isLoading) return;
    try {
      await createAbortHandler(chatId, currentRequestId)();
    } catch (error) {
      console.error("Failed to abort request:", error);
    } finally {
      resetRequestState();
    }
  }, [
    chatId,
    currentRequestId,
    isLoading,
    resetRequestState,
    createAbortHandler,
  ]);

  // Register abort function for global Escape key
  useEffect(() => {
    if (registerAbortFn) {
      return registerAbortFn(chatId, handleAbort);
    }
  }, [chatId, handleAbort, registerAbortFn]);

  // Permission handlers
  const handlePermissionAllow = useCallback(() => {
    if (!permissionRequest) return;
    let updatedAllowedTools = allowedTools;
    permissionRequest.patterns.forEach((pattern) => {
      updatedAllowedTools = allowToolTemporary(pattern, updatedAllowedTools);
    });
    closePermissionRequest();
    if (currentSessionId) {
      sendMessage("continue", updatedAllowedTools, true);
    }
  }, [
    permissionRequest,
    currentSessionId,
    sendMessage,
    allowedTools,
    allowToolTemporary,
    closePermissionRequest,
  ]);

  const handlePermissionAllowPermanent = useCallback(() => {
    if (!permissionRequest) return;
    let updatedAllowedTools = allowedTools;
    permissionRequest.patterns.forEach((pattern) => {
      updatedAllowedTools = allowToolPermanent(pattern, updatedAllowedTools);
    });
    closePermissionRequest();
    if (currentSessionId) {
      sendMessage("continue", updatedAllowedTools, true);
    }
  }, [
    permissionRequest,
    currentSessionId,
    sendMessage,
    allowedTools,
    allowToolPermanent,
    closePermissionRequest,
  ]);

  const handlePermissionDeny = useCallback(() => {
    closePermissionRequest();
  }, [closePermissionRequest]);

  const handlePlanAcceptWithEdits = useCallback(() => {
    updatePermissionMode("acceptEdits");
    closePlanModeRequest();
    if (currentSessionId) {
      sendMessage("accept", allowedTools, true, "acceptEdits");
    }
  }, [
    updatePermissionMode,
    closePlanModeRequest,
    currentSessionId,
    sendMessage,
    allowedTools,
  ]);

  const handlePlanAcceptDefault = useCallback(() => {
    updatePermissionMode("default");
    closePlanModeRequest();
    if (currentSessionId) {
      sendMessage("accept", allowedTools, true, "default");
    }
  }, [
    updatePermissionMode,
    closePlanModeRequest,
    currentSessionId,
    sendMessage,
    allowedTools,
  ]);

  const handlePlanKeepPlanning = useCallback(() => {
    updatePermissionMode("plan");
    closePlanModeRequest();
  }, [updatePermissionMode, closePlanModeRequest]);

  const handlePermissionModeChange = useCallback(
    (mode: PermissionMode) => {
      setPermissionMode(mode);
    },
    [setPermissionMode],
  );

  // Permission data for ChatInput
  const permissionData = permissionRequest
    ? {
        patterns: permissionRequest.patterns,
        onAllow: handlePermissionAllow,
        onAllowPermanent: handlePermissionAllowPermanent,
        onDeny: handlePermissionDeny,
      }
    : undefined;

  const planPermissionData = planModeRequest
    ? {
        onAcceptWithEdits: handlePlanAcceptWithEdits,
        onAcceptDefault: handlePlanAcceptDefault,
        onKeepPlanning: handlePlanKeepPlanning,
      }
    : undefined;

  return (
    <>
      <ChatMessages messages={messages} isLoading={isLoading} />
      <ChatInput
        input={input}
        isLoading={isLoading}
        currentRequestId={currentRequestId}
        onInputChange={setInput}
        onSubmit={() => sendMessage()}
        onAbort={handleAbort}
        permissionMode={permissionMode}
        onPermissionModeChange={handlePermissionModeChange}
        showPermissions={isPermissionMode}
        permissionData={permissionData}
        planPermissionData={planPermissionData}
      />
    </>
  );
}
