import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const envPath = join(root, ".env");
const proxyPort = Number(process.env.SKYLINE_PROXY_PORT ?? 8080);

const candidates = [
  process.env.CLOUDFLARED_PATH,
  join(process.env.LOCALAPPDATA ?? "", "cfd", "cloudflared.exe"),
  "cloudflared",
].filter(Boolean);

function findCloudflared() {
  for (const candidate of candidates) {
    if (candidate.includes("\\") || candidate.includes("/")) {
      if (existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  throw new Error(
    "cloudflared not found. Set CLOUDFLARED_PATH or place cloudflared.exe in %LOCALAPPDATA%\\cfd\\",
  );
}

function patchEnv(publicUrl) {
  if (!existsSync(envPath)) {
    console.warn(`.env not found at ${envPath}; skipping SKYLINE_PUBLIC_BASE_URL update`);
    return;
  }
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  const value = `SKYLINE_PUBLIC_BASE_URL="${publicUrl}"`;
  const index = lines.findIndex((line) => line.startsWith("SKYLINE_PUBLIC_BASE_URL="));
  if (index >= 0) lines[index] = value;
  else lines.push(value);
  writeFileSync(envPath, lines.join("\r\n"), "utf8");
  console.log(`Updated ${envPath}: SKYLINE_PUBLIC_BASE_URL=${publicUrl}`);
}

const cloudflared = findCloudflared();
const logDir = mkdtempSync(join(tmpdir(), "skyline-tunnel-"));
const logFile = join(logDir, "cloudflared.log");

console.log(`Starting Cloudflare quick tunnel to http://127.0.0.1:${proxyPort} ...`);
const tunnel = spawn(cloudflared, ["tunnel", "--url", `http://127.0.0.1:${proxyPort}`, "--no-autoupdate"], {
  stdio: ["ignore", "pipe", "pipe"],
});
tunnel.stdout.setEncoding("utf8");
tunnel.stderr.setEncoding("utf8");

let resolved = false;
const urlPattern = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

function onChunk(chunk) {
  if (resolved) return;
  const match = chunk.match(urlPattern);
  if (!match) return;
  resolved = true;
  const publicUrl = match[0];
  console.log(`\n=== PUBLIC URL: ${publicUrl} ===\n`);
  patchEnv(publicUrl);
  console.log("Now start the app stack:  npm run public:stack\n");
}

tunnel.stdout.on("data", onChunk);
tunnel.stderr.on("data", onChunk);

tunnel.on("error", (error) => {
  console.error(`Cannot start cloudflared: ${error.message}`);
  process.exitCode = 1;
});
tunnel.on("exit", (code) => {
  console.error(`cloudflared exited with code ${code ?? 1}`);
  process.exitCode = code ?? 1;
});

process.on("SIGINT", () => tunnel.kill("SIGINT"));
process.on("SIGTERM", () => tunnel.kill("SIGTERM"));

setTimeout(() => {
  if (resolved) return;
  console.error(`Could not read the public URL within 60s. Check the tunnel logs in ${logFile}`);
  process.exitCode = 1;
}, 60_000).unref();
