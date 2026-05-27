/// <reference types="vitest" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import os from "os";

const __dirname = dirname(fileURLToPath(import.meta.url));

function getHttpsConfig() {
  const certDir = join(os.homedir(), ".claude-code-webui");
  const certPath = join(certDir, "selfsigned.crt");
  const keyPath = join(certDir, "selfsigned.key");

  if (existsSync(certPath) && existsSync(keyPath)) {
    return {
      cert: readFileSync(certPath, "utf-8"),
      key: readFileSync(keyPath, "utf-8"),
    };
  }

  // Also check env vars for explicit paths
  const envCert = process.env.SSL_CERT;
  const envKey = process.env.SSL_KEY;
  if (envCert && envKey) {
    return {
      cert: existsSync(envCert) ? readFileSync(envCert, "utf-8") : envCert,
      key: existsSync(envKey) ? readFileSync(envKey, "utf-8") : envKey,
    };
  }

  return null;
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, resolve(__dirname, ".."), "");
  const apiPort = env.PORT || "8080";
  const httpsConfig = getHttpsConfig();
  const useHttps = !!httpsConfig;

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@shared": resolve(__dirname, "../shared"),
      },
    },
    server: {
      host: "0.0.0.0",
      port: 3000,
      https: httpsConfig || undefined,
      proxy: {
        "/api": {
          target: `${useHttps ? "https" : "http"}://localhost:${apiPort}`,
          changeOrigin: true,
          secure: false,
          ws: true,
        },
      },
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test-setup.ts"],
      globals: true,
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/cypress/**",
        "**/.{idea,git,cache,output,temp}/**",
        "**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*",
        "**/scripts/**",
        "**/tests/**",
      ],
    },
  };
});
