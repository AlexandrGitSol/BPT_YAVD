import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const envPath = join(root, ".env");
const logPath = join(root, ".skyline-public.log");
process.env.BPT_PUBLIC_HOST = "1";
const proxyPort = Number(process.env.SKYLINE_PROXY_PORT ?? 8080);
const urlPattern = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

const cloudflaredCandidates = [
  process.env.CLOUDFLARED_PATH,
  join(process.env.LOCALAPPDATA ?? "", "cfd", "cloudflared.exe"),
  "cloudflared",
].filter(Boolean);

function log(message) {
  const line = `[public] ${message}`;
  console.log(line);
  try {
    appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging must never break the launcher.
  }
}

function findCloudflared() {
  for (const candidate of cloudflaredCandidates) {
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
    log(`.env not found at ${envPath}; skipping SKYLINE_PUBLIC_BASE_URL update`);
    return;
  }
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  const value = `SKYLINE_PUBLIC_BASE_URL="${publicUrl}"`;
  const index = lines.findIndex((line) => line.startsWith("SKYLINE_PUBLIC_BASE_URL="));
  if (index >= 0) lines[index] = value;
  else lines.push(value);
  writeFileSync(envPath, lines.join("\r\n"), "utf8");
  log(`.env updated: SKYLINE_PUBLIC_BASE_URL=${publicUrl}`);
}

function npmCommand(args) {
  return spawn(process.platform === "win32" ? "npm.cmd" : "npm", args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

let stopping = false;
let tunnelProcess = null;
let stackProcess = null;
let activeUrl = null;
let stackStarting = false;

function stopStack() {
  if (!stackProcess || stackProcess.killed) return;
  stackStarting = false;
  const child = stackProcess;
  stackProcess = null;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

function startStack() {
  if (stopping || stackStarting) return;
  stackStarting = true;
  log("starting app stack (api + web + proxy)");
  stackProcess = npmCommand(["run", "mobile:stack"]);
  stackProcess.on("exit", (code) => {
    stackProcess = null;
    stackStarting = false;
    if (stopping) return;
    log(`app stack exited with code ${code ?? 1}; restarting in 5s`);
    setTimeout(startStack, 5000);
  });
}

function startTunnel() {
  if (stopping) return;
  const cloudflared = findCloudflared();
  log(`starting Cloudflare quick tunnel to http://127.0.0.1:${proxyPort}`);
  tunnelProcess = spawn(
    cloudflared,
    ["tunnel", "--url", `http://127.0.0.1:${proxyPort}`, "--no-autoupdate"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let resolvedUrl = false;
  const handleChunk = (chunk) => {
    const text = String(chunk);
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) appendFileSync(logPath, `${new Date().toISOString()} cloudflared: ${line}\n`);
    }
    if (resolvedUrl) return;
    const match = text.match(urlPattern);
    if (!match) return;
    resolvedUrl = true;
    const publicUrl = match[0];
    const changed = publicUrl !== activeUrl;
    activeUrl = publicUrl;
    log("");
    log("==================================================");
    log(`PUBLIC URL: ${publicUrl}`);
    log("==================================================");
    log("");
    if (changed) {
      patchEnv(publicUrl);
      if (stackProcess) {
        log("public URL changed; restarting app stack so the new URL is picked up");
        stopStack();
        setTimeout(startStack, 2000);
      } else {
        startStack();
      }
    }
  };

  tunnelProcess.stdout.setEncoding("utf8");
  tunnelProcess.stderr.setEncoding("utf8");
  tunnelProcess.stdout.on("data", handleChunk);
  tunnelProcess.stderr.on("data", handleChunk);

  tunnelProcess.on("error", (error) => {
    log(`cloudflared failed to start: ${error.message}`);
  });

  tunnelProcess.on("exit", (code) => {
    tunnelProcess = null;
    if (stopping) return;
    log(`tunnel exited with code ${code ?? 1} (VPN toggle or network change?). Reconnecting in 5s...`);
    setTimeout(startTunnel, 5000);
  });
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  log("shutting down tunnel and app stack");
  stopStack();
  if (tunnelProcess) {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(tunnelProcess.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      tunnelProcess.kill("SIGTERM");
    }
  }
  setTimeout(() => process.exit(0), 1500);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

log("building web app once before going public");
const build = npmCommand(["run", "build", "--workspace", "apps/web"]);
build.on("exit", (code) => {
  if (stopping) return;
  if (code !== 0) {
    log(`web build failed with code ${code ?? 1}; starting anyway`);
  }
  startTunnel();
});
