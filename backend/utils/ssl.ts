import { execSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { logger } from "./logger.ts";

const CACHE_DIR = join(process.env.HOME || "/tmp", ".claude-code-webui");
const CERT_PATH = join(CACHE_DIR, "selfsigned.crt");
const KEY_PATH = join(CACHE_DIR, "selfsigned.key");

interface TLSCredentials {
  cert: string;
  key: string;
}

function generateSelfSignedCert(): TLSCredentials | null {
  const id = randomUUID().substring(0, 8);
  const keyTmp = join(tmpdir(), `ssl-key-${id}.pem`);
  const certTmp = join(tmpdir(), `ssl-cert-${id}.pem`);

  try {
    // Generate private key
    execSync(`openssl genrsa -out "${keyTmp}" 2048 2>/dev/null`, {
      encoding: "utf-8",
      timeout: 10000,
    });

    // Generate self-signed certificate
    execSync(
      `openssl req -new -x509 -key "${keyTmp}" -out "${certTmp}" -days 365 -subj "/CN=localhost" 2>/dev/null`,
      { encoding: "utf-8", timeout: 10000 },
    );

    const key = readFileSync(keyTmp, "utf-8");
    const cert = readFileSync(certTmp, "utf-8");

    if (cert.includes("BEGIN CERTIFICATE") && key.includes("BEGIN")) {
      return { cert, key };
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      unlinkSync(keyTmp);
    } catch {
      /* ignore */
    }
    try {
      unlinkSync(certTmp);
    } catch {
      /* ignore */
    }
  }
}

export function getTLSCredentials(): TLSCredentials | null {
  // 1. Explicit env vars (paths or inline)
  const envCert = process.env.SSL_CERT;
  const envKey = process.env.SSL_KEY;
  if (envCert && envKey) {
    const cert = existsSync(envCert) ? readFileSync(envCert, "utf-8") : envCert;
    const key = existsSync(envKey) ? readFileSync(envKey, "utf-8") : envKey;
    if (cert && key) return { cert, key };
  }

  // 2. Cached self-signed cert
  if (existsSync(CERT_PATH) && existsSync(KEY_PATH)) {
    const cert = readFileSync(CERT_PATH, "utf-8");
    const key = readFileSync(KEY_PATH, "utf-8");
    if (cert.includes("BEGIN CERTIFICATE") && key.includes("BEGIN")) {
      return { cert, key };
    }
  }

  // 3. Generate new self-signed cert
  const creds = generateSelfSignedCert();
  if (creds) {
    try {
      mkdirSync(CACHE_DIR, { recursive: true });
      writeFileSync(CERT_PATH, creds.cert, { mode: 0o600 });
      writeFileSync(KEY_PATH, creds.key, { mode: 0o600 });
      logger.app.info("Generated self-signed SSL certificate");
    } catch {
      // Can't cache, but still return the creds
    }
    return creds;
  }

  logger.app.warn(
    "Failed to generate SSL certificate (openssl not available?)",
  );
  return null;
}
