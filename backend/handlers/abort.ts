import { Context } from "hono";
import { logger } from "../utils/logger.ts";

/**
 * Handles POST /api/abort/:chatId/:requestId requests
 * Aborts an ongoing chat request scoped by chat ID
 */
export function handleAbortRequest(
  c: Context,
  requestAbortControllers: Map<string, AbortController>,
) {
  const chatId = c.req.param("chatId");
  const requestId = c.req.param("requestId");
  const scopedRequestId = `${chatId}:${requestId}`;

  if (!chatId || !requestId) {
    return c.json({ error: "Chat ID and Request ID are required" }, 400);
  }

  logger.api.debug(`Abort attempt for chat=${chatId} request=${requestId}`);
  logger.api.debug(
    `Active requests: ${Array.from(requestAbortControllers.keys())}`,
  );

  const abortController = requestAbortControllers.get(scopedRequestId);
  if (abortController) {
    abortController.abort();
    requestAbortControllers.delete(scopedRequestId);

    logger.api.debug(`Aborted chat=${chatId} request=${requestId}`);

    return c.json({ success: true, message: "Request aborted" });
  } else {
    return c.json({ error: "Request not found or already completed" }, 404);
  }
}
