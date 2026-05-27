import type { Server } from "node:http";
import process from "node:process";
import { WebSocketServer, WebSocket } from "ws";
import { spawn, type IPty } from "node-pty";
import { logger } from "../utils/logger.ts";

// TerminalClient interface removed - no longer needed

/**
 * Sets up WebSocket terminal support on the HTTP server.
 * Clients connect to ws://host:port/api/terminal?cwd=/path
 */
export function setupTerminalWebSocket(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url || "", `http://${request.headers.host}`);
    if (url.pathname === "/api/terminal") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });

  wss.on("connection", (ws, request) => {
    const url = new URL(request.url || "", `http://${request.headers.host}`);
    const cwd = url.searchParams.get("cwd") || process.env.HOME || "/";

    logger.api.info("Terminal client connected, cwd: {cwd}", { cwd });

    const shell = process.platform === "win32" ? "powershell.exe" : "bash";
    const shellArgs = process.platform === "win32" ? [] : [];

    let pty: IPty;
    try {
      pty = spawn(shell, shellArgs, {
        name: "xterm-256color",
        cols: 80,
        rows: 24,
        cwd,
        env: { ...process.env, TERM: "xterm-256color" },
      });
    } catch (err) {
      logger.api.error("Failed to spawn PTY: {error}", { error: err });
      ws.send("\r\nFailed to start terminal\r\n");
      ws.close();
      return;
    }

    pty.onData((data: string) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    });

    pty.onExit(({ exitCode }) => {
      logger.api.info("Terminal PTY exited with code {code}", {
        code: exitCode,
      });
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "input") {
          pty.write(msg.data);
        } else if (msg.type === "resize") {
          pty.resize(msg.cols, msg.rows);
        }
      } catch {
        // Plain text input
        pty.write(raw.toString());
      }
    });

    ws.on("close", () => {
      logger.api.info("Terminal client disconnected");
      try {
        pty.kill();
      } catch {
        // Process already dead
      }
    });

    ws.on("error", (err) => {
      logger.api.error("Terminal WebSocket error: {error}", { error: err });
      try {
        pty.kill();
      } catch {
        // Process already dead
      }
    });
  });
}
