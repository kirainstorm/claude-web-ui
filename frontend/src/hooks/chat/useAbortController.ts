import { useCallback } from "react";
import { getAbortUrl } from "../../config/api";

export function useAbortController() {
  const performAbortRequest = useCallback(
    async (chatId: string, requestId: string) => {
      await fetch(getAbortUrl(chatId, requestId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
    },
    [],
  );

  const abortRequest = useCallback(
    async (
      chatId: string,
      requestId: string | null,
      isLoading: boolean,
      onAbortComplete: () => void,
    ) => {
      if (!requestId || !isLoading) return;

      try {
        await performAbortRequest(chatId, requestId);
      } catch (error) {
        console.error("Failed to abort request:", error);
      } finally {
        onAbortComplete();
      }
    },
    [performAbortRequest],
  );

  const createAbortHandler = useCallback(
    (chatId: string, requestId: string) => async () => {
      try {
        await performAbortRequest(chatId, requestId);
      } catch (error) {
        console.error("Failed to abort request:", error);
      }
    },
    [performAbortRequest],
  );

  return {
    abortRequest,
    createAbortHandler,
  };
}
