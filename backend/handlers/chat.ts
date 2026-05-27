import { Context } from "hono";
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatRequest, StreamResponse } from "../../shared/types.ts";
import { logger } from "../utils/logger.ts";

type PermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan";

const CONTROL_MESSAGE_TYPES = new Set([
  "control_response",
  "control_request",
  "control_cancel_request",
  "stream_event",
]);

const realHome = process.env.HOME || "";
const realClaudeDir = realHome ? join(realHome, ".claude") : "";

function createIsolatedHome(): string {
  const tempHome = mkdtempSync(join(tmpdir(), "claude-webui-"));
  if (realClaudeDir) {
    try {
      cpSync(realClaudeDir, join(tempHome, ".claude"), { recursive: true });
    } catch {
      // ~/.claude doesn't exist or isn't readable — that's fine
    }
  }
  return tempHome;
}

function cleanupIsolatedHome(tempHome: string): void {
  try {
    rmSync(tempHome, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Executes a Claude CLI command by spawning an independent child process
 * with an isolated HOME directory. Each process gets its own ~/.claude/
 * copy, preventing settings-file races between concurrent requests.
 */
async function* executeClaudeCommand(
  message: string,
  scopedRequestId: string,
  requestAbortControllers: Map<string, AbortController>,
  cliPath: string,
  sessionId?: string,
  allowedTools?: string[],
  workingDirectory?: string,
  permissionMode?: PermissionMode,
  sharedHome?: string,
): AsyncGenerator<StreamResponse> {
  let childProcess: ChildProcess;
  let abortController: AbortController;
  let isolatedHome: string | undefined;
  let ownsHome = false;

  try {
    let processedMessage = message;
    if (message.startsWith("/")) {
      processedMessage = message.substring(1);
    }

    abortController = new AbortController();
    requestAbortControllers.set(scopedRequestId, abortController);

    const args = [
      cliPath,
      "--output-format",
      "stream-json",
      "--verbose",
      "-p",
      processedMessage,
    ];

    if (sessionId) {
      args.push("--resume", sessionId);
    }
    if (allowedTools && allowedTools.length > 0) {
      args.push("--allowed-tools", allowedTools.join(","));
    }
    if (permissionMode) {
      args.push("--permission-mode", permissionMode);
    }

    // Reuse shared HOME when resuming within the same chat session,
    // otherwise create an isolated one to prevent file races
    if (sharedHome) {
      isolatedHome = sharedHome;
    } else {
      isolatedHome = createIsolatedHome();
      ownsHome = true;
    }

    childProcess = spawn("node", args, {
      cwd: workingDirectory,
      env: { ...process.env, HOME: isolatedHome },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const onAbort = () => {
      if (!childProcess.killed) {
        childProcess.kill("SIGTERM");
      }
    };
    abortController.signal.addEventListener("abort", onAbort, { once: true });

    // Collect stderr in background
    let stderrData = "";
    childProcess.stderr!.on("data", (chunk: Buffer) => {
      stderrData += chunk.toString();
    });

    // Read stdout line by line
    const rl = createInterface({ input: childProcess.stdout! });

    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        const data = JSON.parse(line);
        if (!CONTROL_MESSAGE_TYPES.has(data.type)) {
          yield { type: "claude_json", data };
        }
      } catch {
        // Skip unparseable lines
      }
    }

    // Wait for process to exit
    const exitCode = await new Promise<number>((resolve, reject) => {
      childProcess.on("close", resolve);
      childProcess.on("error", reject);
    });

    abortController.signal.removeEventListener("abort", onAbort);

    if (stderrData.trim()) {
      logger.chat.debug(
        `Claude stderr [${scopedRequestId}]: ${stderrData.trim()}`,
      );
    }

    if (childProcess.killed) {
      yield { type: "aborted" };
    } else if (exitCode !== 0) {
      yield {
        type: "error",
        error: `Claude exited with code ${exitCode}`,
      };
    } else {
      yield { type: "done" };
    }
  } catch (error) {
    const isAbort = error instanceof Error && error.name === "AbortError";
    if (isAbort) {
      logger.chat.debug("Claude Code request aborted: {scopedRequestId}", {
        scopedRequestId,
      });
      yield { type: "aborted" };
    } else {
      logger.chat.error(
        "Claude Code execution failed [{scopedRequestId}]: {error}",
        { scopedRequestId, error },
      );
      yield {
        type: "error",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  } finally {
    if (requestAbortControllers.has(scopedRequestId)) {
      requestAbortControllers.delete(scopedRequestId);
    }
    if (isolatedHome && ownsHome) {
      cleanupIsolatedHome(isolatedHome);
    }
  }
}

/**
 * Handles POST /api/chat/:chatId requests with streaming responses
 */
export async function handleChatRequest(
  c: Context,
  requestAbortControllers: Map<string, AbortController>,
  chatIsolatedHomes: Map<string, string>,
) {
  const chatId = c.req.param("chatId");
  const chatRequest: ChatRequest = await c.req.json();
  const { cliPath } = c.var.config;

  // Scope requestId by chatId to isolate abort controllers between chats
  const scopedRequestId = `${chatId}:${chatRequest.requestId}`;

  logger.chat.debug(
    `Received chat request for chat=${chatId} [${scopedRequestId}]`,
    chatRequest as unknown as Record<string, unknown>,
  );

  // Share isolated HOME across requests within the same chat session
  // so that resumed requests can find the session file from prior requests
  let sharedHome = chatIsolatedHomes.get(chatId);
  if (!sharedHome) {
    sharedHome = createIsolatedHome();
    chatIsolatedHomes.set(chatId, sharedHome);
  }

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of executeClaudeCommand(
          chatRequest.message,
          scopedRequestId,
          requestAbortControllers,
          cliPath,
          chatRequest.sessionId,
          chatRequest.allowedTools,
          chatRequest.workingDirectory,
          chatRequest.permissionMode,
          sharedHome,
        )) {
          const data = JSON.stringify(chunk) + "\n";
          controller.enqueue(new TextEncoder().encode(data));
        }
        controller.close();
      } catch (error) {
        const errorResponse: StreamResponse = {
          type: "error",
          error: error instanceof Error ? error.message : String(error),
        };
        controller.enqueue(
          new TextEncoder().encode(JSON.stringify(errorResponse) + "\n"),
        );
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
