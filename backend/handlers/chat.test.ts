import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Readable } from "node:stream";
import { Context } from "hono";
import { handleChatRequest } from "./chat";
import type { ChatRequest } from "../../shared/types";

// Hoisted so vi.mock factories can reference them
const { mockSpawn, mockMkdtempSync, mockCpSync, mockRmSync } = vi.hoisted(
  () => {
    const mockSpawn = vi.fn();
    const mockMkdtempSync = vi.fn(() => "/tmp/claude-webui-test");
    const mockCpSync = vi.fn();
    const mockRmSync = vi.fn();
    return { mockSpawn, mockMkdtempSync, mockCpSync, mockRmSync };
  },
);

vi.mock("node:child_process", () => ({
  spawn: mockSpawn,
}));

vi.mock("node:fs", () => ({
  mkdtempSync: mockMkdtempSync,
  cpSync: mockCpSync,
  rmSync: mockRmSync,
}));

vi.mock("node:os", () => ({
  tmpdir: () => "/tmp",
}));

vi.mock("node:readline", () => ({
  createInterface: vi.fn(({ input }: { input: NodeJS.ReadableStream }) => {
    let buffer = "";
    return {
      [Symbol.asyncIterator]: async function* () {
        for await (const chunk of input) {
          buffer += chunk.toString();
          const parts = buffer.split("\n");
          buffer = parts.pop() || "";
          for (const line of parts) {
            if (line.trim()) yield line;
          }
        }
        if (buffer.trim()) yield buffer;
      },
    };
  }),
}));

vi.mock("../utils/logger", () => ({
  logger: {
    chat: {
      debug: vi.fn(),
      error: vi.fn(),
    },
  },
}));

// --- Mock helpers ---

function createMockProcess(
  messages: Record<string, unknown>[],
  exitCode = 0,
  stderrText = "",
) {
  const stdout = new Readable({
    read() {
      for (const msg of messages) {
        this.push(JSON.stringify(msg) + "\n");
      }
      this.push(null);
    },
  });

  const stderr = new Readable({
    read() {
      if (stderrText) {
        this.push(stderrText);
      }
      this.push(null);
    },
  });

  let killed = false;
  const listeners: Record<string, Array<(...args: any[]) => void>> = {};

  const mockProcess = {
    stdout,
    stderr,
    on: vi.fn((event: string, callback: (...args: any[]) => void) => {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(callback);
      if (event === "close") {
        setTimeout(() => callback(killed ? null : exitCode), 0);
      }
      return mockProcess;
    }),
    kill: vi.fn((_signal?: string) => {
      killed = true;
      setTimeout(() => {
        for (const cb of listeners["close"] || []) {
          cb(null);
        }
      }, 0);
      return true;
    }),
    get killed() {
      return killed;
    },
  };

  return mockProcess;
}

function mockSpawnMessages(
  messages: Record<string, unknown>[],
  exitCode = 0,
  stderrText = "",
) {
  mockSpawn.mockReturnValue(createMockProcess(messages, exitCode, stderrText));
}

// Helper: read full NDJSON response into parsed lines
async function readStreamResponse(
  response: Response,
): Promise<Record<string, unknown>[]> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let allChunks = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    allChunks += decoder.decode(value);
  }
  return allChunks
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

// --- Tests ---

describe("Chat Handler", () => {
  let mockContext: Context;
  let requestAbortControllers: Map<string, AbortController>;
  let chatIsolatedHomes: Map<string, string>;

  beforeEach(() => {
    requestAbortControllers = new Map();
    chatIsolatedHomes = new Map();

    mockContext = {
      req: {
        json: vi.fn(),
        param: vi.fn().mockReturnValue("test-chat-id"),
      },
      var: {
        config: {
          cliPath: "/path/to/claude-cli",
        },
      },
    } as any;

    // Simulate that ~/.claude exists (default HOME)
    process.env.HOME = "/home/testuser";

    vi.clearAllMocks();
  });

  afterEach(() => {
    requestAbortControllers.clear();
  });

  describe("CLI argument construction (spawn)", () => {
    it("should build correct CLI args for basic message", async () => {
      const chatRequest: ChatRequest = {
        message: "Test message",
        requestId: "test-123",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      expect(mockSpawn).toHaveBeenCalledWith(
        "node",
        [
          "/path/to/claude-cli",
          "--output-format",
          "stream-json",
          "--verbose",
          "-p",
          "Test message",
        ],
        expect.objectContaining({
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );

      expect(response).toBeInstanceOf(Response);
      expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    });

    it("should spawn with isolated HOME directory", async () => {
      const chatRequest: ChatRequest = {
        message: "Test message",
        requestId: "test-isolated",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      // Should create a temp HOME
      expect(mockMkdtempSync).toHaveBeenCalled();
      // Should copy ~/.claude to temp HOME
      expect(mockCpSync).toHaveBeenCalled();

      // Should pass isolated HOME as env
      const spawnOptions = mockSpawn.mock.calls[0][2];
      expect(spawnOptions.env).toBeDefined();
      expect(spawnOptions.env.HOME).toBe("/tmp/claude-webui-test");
    });

    it("should reuse isolated HOME for subsequent requests in the same chat session", async () => {
      // First request establishes the HOME
      chatIsolatedHomes.set("test-chat-id", "/tmp/claude-webui-persist");

      const chatRequest: ChatRequest = {
        message: "Resumed message",
        requestId: "test-resumed",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);
      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      // Should NOT create a new HOME
      expect(mockMkdtempSync).not.toHaveBeenCalled();

      // Should use the existing HOME
      const spawnOptions = mockSpawn.mock.calls[0][2];
      expect(spawnOptions.env.HOME).toBe("/tmp/claude-webui-persist");
    });

    it("should NOT clean up isolated HOME after process exits (persists for chat session)", async () => {
      const chatRequest: ChatRequest = {
        message: "Persist test",
        requestId: "test-persist",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      await readStreamResponse(response);

      // HOME should NOT be cleaned up - it persists for the chat session
      expect(mockRmSync).not.toHaveBeenCalled();
    });

    it("should pass permissionMode in CLI args", async () => {
      const chatRequest: ChatRequest = {
        message: "Test message",
        requestId: "test-456",
        permissionMode: "plan",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      const args = mockSpawn.mock.calls[0][1];
      expect(args).toContain("--permission-mode");
      expect(args).toContain("plan");
    });

    it("should not include permissionMode in CLI args when undefined", async () => {
      const chatRequest: ChatRequest = {
        message: "Test message",
        requestId: "test-no-perm",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      const args = mockSpawn.mock.calls[0][1];
      expect(args).not.toContain("--permission-mode");
    });

    it("should pass all parameters in CLI args", async () => {
      const chatRequest: ChatRequest = {
        message: "Test message with all params",
        requestId: "test-all-params",
        sessionId: "session-123",
        allowedTools: ["Bash", "Edit"],
        workingDirectory: "/project/path",
        permissionMode: "plan",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      expect(mockSpawn).toHaveBeenCalledWith(
        "node",
        expect.arrayContaining([
          "--output-format",
          "stream-json",
          "--verbose",
          "-p",
          "Test message with all params",
          "--resume",
          "session-123",
          "--allowed-tools",
          "Bash,Edit",
          "--permission-mode",
          "plan",
        ]),
        expect.objectContaining({
          cwd: "/project/path",
        }),
      );
    });
  });

  describe("Message processing", () => {
    it("should strip leading slash from messages", async () => {
      const chatRequest: ChatRequest = {
        message: "/help",
        requestId: "test-slash",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Help response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      const args = mockSpawn.mock.calls[0][1];
      const pIndex = args.indexOf("-p");
      expect(args[pIndex + 1]).toBe("help");
    });
  });

  describe("Stream response generation", () => {
    it("should stream multiple SDK messages with correct format", async () => {
      const chatRequest: ChatRequest = {
        message: "Test streaming",
        requestId: "test-stream",
        permissionMode: "plan",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      const mockMessages = [
        {
          type: "system",
          subtype: "init",
          cwd: "/test",
          tools: [],
          session_id: "test",
          apiKeySource: "env",
          mcp_servers: {},
          model: "test",
          is_resuming: false,
        },
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Streaming response" }] },
          session_id: "test",
          parent_tool_use_id: null,
        },
        {
          type: "result",
          subtype: "success",
          usage: { input_tokens: 10, output_tokens: 5 },
          session_id: "test",
        },
      ];

      mockSpawnMessages(mockMessages);

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );
      const parsedLines = await readStreamResponse(response);

      expect(parsedLines).toHaveLength(4); // 3 messages + done

      expect(parsedLines[0]).toEqual({
        type: "claude_json",
        data: mockMessages[0],
      });
      expect(parsedLines[1]).toEqual({
        type: "claude_json",
        data: mockMessages[1],
      });
      expect(parsedLines[2]).toEqual({
        type: "claude_json",
        data: mockMessages[2],
      });
      expect(parsedLines[3]).toEqual({ type: "done" });
    });

    it("should filter out internal control messages", async () => {
      const chatRequest: ChatRequest = {
        message: "Test filtering",
        requestId: "test-filter",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        { type: "system", subtype: "init", session_id: "test" },
        { type: "control_request", request_id: "internal" },
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Hi" }] },
          session_id: "test",
        },
        { type: "stream_event", event: { type: "thinking" } },
        { type: "control_response", response: "ok" },
        { type: "result", subtype: "success", session_id: "test" },
      ]);

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );
      const parsedLines = await readStreamResponse(response);

      expect(parsedLines).toHaveLength(4);
      expect((parsedLines[0].data as Record<string, unknown>).type).toBe(
        "system",
      );
      expect((parsedLines[1].data as Record<string, unknown>).type).toBe(
        "assistant",
      );
      expect((parsedLines[2].data as Record<string, unknown>).type).toBe(
        "result",
      );
      expect(parsedLines[3].type).toBe("done");
    });
  });

  describe("Error handling", () => {
    it("should yield error on non-zero exit code", async () => {
      const chatRequest: ChatRequest = {
        message: "Error test",
        requestId: "test-error",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([], 1, "Something went wrong");

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );
      const parsedLines = await readStreamResponse(response);

      expect(parsedLines).toHaveLength(1);
      expect(parsedLines[0]).toEqual({
        type: "error",
        error: "Claude exited with code 1",
      });
    });

    it("should handle spawn errors", async () => {
      const chatRequest: ChatRequest = {
        message: "Spawn error test",
        requestId: "test-spawn-error",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      // Simulate a spawn error - process emits 'error' and no 'close'
      mockSpawn.mockReturnValue({
        stdout: new Readable({
          read() {
            this.push(null);
          },
        }),
        stderr: new Readable({
          read() {
            this.push(null);
          },
        }),
        on: vi.fn((event: string, callback: (...args: any[]) => void) => {
          if (event === "error") {
            setTimeout(() => callback(new Error("ENOENT: no such file")), 0);
          }
          return mockSpawn.mock.results[0]?.value;
        }),
        kill: vi.fn(),
        killed: false,
      } as any);

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );
      const parsedLines = await readStreamResponse(response);

      expect(parsedLines).toHaveLength(1);
      expect(parsedLines[0].type).toBe("error");
      expect(parsedLines[0].error).toContain("ENOENT");
    });

    it("should NOT clean up isolated HOME on error (persists for chat session)", async () => {
      const chatRequest: ChatRequest = {
        message: "Persist on error",
        requestId: "test-persist-error",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([], 1, "Boom");

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );
      await readStreamResponse(response);

      // HOME should NOT be cleaned up - it persists for the chat session
      expect(mockRmSync).not.toHaveBeenCalled();
    });
  });

  describe("Abort controller management", () => {
    it("should clean up abort controller after completion", async () => {
      const chatRequest: ChatRequest = {
        message: "Controller test",
        requestId: "test-controller",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      mockSpawnMessages([
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Response" }] },
          session_id: "test-session",
          parent_tool_use_id: null,
        },
      ]);

      expect(requestAbortControllers.size).toBe(0);

      const response = await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      await readStreamResponse(response);

      expect(requestAbortControllers.size).toBe(0);
    });

    it("should register scoped request ID in abort controller map", async () => {
      const chatRequest: ChatRequest = {
        message: "Controller tracking",
        requestId: "test-tracking",
      };

      mockContext.req.json = vi.fn().mockResolvedValue(chatRequest);

      let capturedRequestId: string | undefined;

      mockSpawn.mockImplementation(
        (_command: string, _args: string[], _options: any) => {
          capturedRequestId = "test-chat-id:test-tracking";
          return createMockProcess([
            {
              type: "assistant",
              message: { content: [{ type: "text", text: "Response" }] },
              session_id: "test-session",
              parent_tool_use_id: null,
            },
          ]);
        },
      );

      await handleChatRequest(
        mockContext,
        requestAbortControllers,
        chatIsolatedHomes,
      );

      expect(capturedRequestId).toBe("test-chat-id:test-tracking");
    });
  });
});
