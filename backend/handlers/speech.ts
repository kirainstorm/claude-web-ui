import type { Context } from "hono";
import { execFile } from "node:child_process";
import { writeFileSync, unlinkSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ConfigContext } from "../middleware/config.ts";
import { logger } from "../utils/logger.ts";

function findWhisperCli(): string | null {
  const fromEnv = process.env.WHISPER_CPP_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  // Common locations
  const candidates = [
    join(process.cwd(), "whisper.cpp/build/bin/whisper-cli"),
    join(process.cwd(), "whisper.cpp/whisper-cli"),
    "/usr/local/bin/whisper-cli",
    join(process.env.HOME || "/home", "whisper.cpp/build/bin/whisper-cli"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function findModel(): string | null {
  const fromEnv = process.env.WHISPER_MODEL_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const models = [
    "ggml-base.bin",
    "ggml-small.bin",
    "ggml-medium.bin",
    "ggml-large-v3.bin",
  ];
  const modelDirs = [
    process.env.WHISPER_MODEL_DIR,
    join(process.cwd(), "whisper.cpp/models"),
    join(process.env.HOME || "/home", "whisper.cpp/models"),
  ].filter(Boolean) as string[];
  for (const dir of modelDirs) {
    for (const m of models) {
      const p = join(dir, m);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

function transcribeWithWhisper(
  wavPath: string,
  whisperPath: string,
  modelPath: string,
): Promise<string> {
  const txtPath = wavPath.replace(/\.wav$/i, "") + ".wav.txt";

  return new Promise((resolve, reject) => {
    const child = execFile(
      whisperPath,
      ["-m", modelPath, "-f", wavPath, "-l", "zh", "--no-timestamps", "-otxt"],
      { timeout: 300000, maxBuffer: 1024 * 1024 },
      (err, _stdout, _stderr) => {
        // -otxt always writes to file, read it for clean output
        try {
          if (existsSync(txtPath)) {
            const text = readFileSync(txtPath, "utf-8").trim();
            unlinkSync(txtPath);
            if (text) {
              resolve(text);
              return;
            }
          }
        } catch {
          // fall through
        }
        if (err) {
          reject(err);
        } else {
          resolve("");
        }
      },
    );

    child.stderr?.on("data", () => {
      // whisper.cpp outputs progress to stderr, ignore
    });
  });
}

/**
 * POST /api/speech-to-text
 *
 * Uses local whisper.cpp for offline speech recognition.
 *
 * Env vars:
 *   WHISPER_CPP_PATH  - path to whisper-cli binary
 *   WHISPER_MODEL_PATH - path to ggml model file
 */
export function logWhisperStatus(): void {
  const whisperPath = findWhisperCli();
  const modelPath = findModel();

  if (whisperPath && modelPath) {
    logger.cli.info("Whisper.cpp: ready — cli={cli}, model={model}", {
      cli: whisperPath,
      model: modelPath,
    });
  } else {
    const missing: string[] = [];
    if (!whisperPath) missing.push("whisper-cli not found");
    if (!modelPath) missing.push("model not found");
    logger.cli.warn("Whisper.cpp: not available — {reason}", {
      reason: missing.join(", "),
    });
  }
}

export async function handleSpeechToText(c: Context<ConfigContext>) {
  try {
    const audioBuffer = await c.req.arrayBuffer();
    if (audioBuffer.byteLength === 0) {
      return c.json({ error: "No audio data received" }, 400);
    }

    const whisperPath = findWhisperCli();
    const modelPath = findModel();

    if (!whisperPath || !modelPath) {
      logger.api.warn("No speech recognition available. Install whisper.cpp.");
      return c.json(
        {
          error: "No speech recognition configured. Install whisper.cpp.",
          setup: {
            whisper: !whisperPath ? "whisper-cli not found" : "OK",
            model: !modelPath ? "ggml model not found" : "OK",
          },
        },
        400,
      );
    }

    const wavPath = join(tmpdir(), `whisper-${randomUUID()}.wav`);
    try {
      writeFileSync(wavPath, new Uint8Array(audioBuffer));

      const text = await transcribeWithWhisper(wavPath, whisperPath, modelPath);

      try {
        unlinkSync(wavPath);
      } catch {
        /* ignore */
      }

      if (text) {
        logger.api.info("Whisper transcription: {text}", {
          text: text.substring(0, 100),
        });
        return c.json({ text });
      }

      logger.api.warn("Whisper transcription returned empty result");
      return c.json({ text: "" });
    } catch (e) {
      logger.api.warn("Whisper transcription failed: {error}", {
        error: String(e),
      });
      try {
        unlinkSync(wavPath);
      } catch {
        /* ignore */
      }
      return c.json({ error: "Speech recognition failed" }, 500);
    }
  } catch (error) {
    logger.api.error("Speech-to-text error: {error}", { error: String(error) });
    return c.json({ error: "Speech recognition failed" }, 500);
  }
}
