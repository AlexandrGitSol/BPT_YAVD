import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const isWindows = process.platform === "win32";
const PORTS = [8080, 3001, 3002];

const say = (text = "") => console.log(text);

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return { ok: result.status === 0, out: (result.stdout ?? "").trim() };
}

function pidsOnPort(port) {
  if (isWindows) {
    const { out } = run("netstat", ["-ano"]);
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes("LISTENING")) continue;
      if (!new RegExp(`[:.]${port}\\s`).test(line)) continue;
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (/^\d+$/.test(pid)) pids.add(Number(pid));
    }
    return [...pids];
  }
  const { out } = run("sh", ["-c", `lsof -ti tcp:${port} -sTCP:LISTEN 2>/dev/null`]);
  return out.split(/\s+/).filter((value) => /^\d+$/.test(value)).map(Number);
}

function processName(pid) {
  if (isWindows) {
    const { out } = run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
    const match = out.match(/^"([^"]+)"/);
    return match ? match[1].toLowerCase() : null;
  }
  const { out } = run("ps", ["-p", String(pid), "-o", "comm="]);
  return out ? out.split("/").pop().toLowerCase() : null;
}

function alive(pid) {
  if (isWindows) {
    const { out } = run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
    return out.startsWith('"');
  }
  const { out } = run("ps", ["-p", String(pid), "-o", "pid="]);
  return Boolean(out.trim());
}

function killTree(pid) {
  if (isWindows) return run("taskkill", ["/PID", String(pid), "/T", "/F"]).ok;
  return run("kill", ["-TERM", String(pid)]).ok;
}

function nodeProcesses() {
  if (isWindows) {
    const { out } = run("powershell", [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
    ]);
    if (!out) return [];
    try {
      const parsed = JSON.parse(out);
      return (Array.isArray(parsed) ? parsed : [parsed]).map((item) => ({
        pid: Number(item.ProcessId),
        cmd: String(item.CommandLine ?? ""),
      }));
    } catch {
      return [];
    }
  }
  const { out } = run("sh", ["-c", "ps -eo pid=,args= | grep -E 'node' | grep -v grep || true"]);
  return out.split(/\r?\n/).filter(Boolean).map((line) => {
    const trimmed = line.trim();
    const pid = Number(trimmed.split(/\s+/)[0]);
    return { pid, cmd: trimmed };
  }).filter((item) => item.pid);
}

function cloudflaredProcesses() {
  if (!isWindows) {
    const { out } = run("sh", ["-c", "ps -eo pid=,args= | grep cloudflared | grep -v grep || true"]);
    return out.split(/\r?\n/).filter(Boolean).map((line) => {
      const trimmed = line.trim();
      return { pid: Number(trimmed.split(/\s+/)[0]), cmd: trimmed };
    }).filter((item) => item.pid);
  }
  const { out } = run("powershell", [
    "-NoProfile",
    "-Command",
    "Get-CimInstance Win32_Process -Filter \"Name='cloudflared.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
  ]);
  if (!out) return [];
  try {
    const parsed = JSON.parse(out);
    return (Array.isArray(parsed) ? parsed : [parsed]).map((item) => ({
      pid: Number(item.ProcessId),
      cmd: String(item.CommandLine ?? ""),
    }));
  } catch {
    return [];
  }
}

function envValue(name) {
  try {
    const env = readFileSync(join(root, ".env"), "utf8");
    const match = env.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, "m"));
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

say("");
say("Остановка проекта «Я В ДЕЛЕ»");
say("=".repeat(58));

const stopped = [];
const skipped = [];

// --- Шаг 1: оркестратор и служебные процессы (убиваем дерево целиком) ---
const ourNode = nodeProcesses().filter(({ cmd }) =>
  /public-host|public-tunnel|start-game/.test(cmd)
  || (/[\\/]ЯВД[\\/]/.test(cmd) && /concurrently|next|tsx|dev-proxy/.test(cmd)),
);

for (const { pid } of ourNode) {
  if (!alive(pid)) continue;
  if (killTree(pid)) stopped.push(`служебный процесс (pid ${pid})`);
  else if (!alive(pid)) stopped.push(`служебный процесс (pid ${pid}) — завершился сам`);
  else skipped.push(`служебный процесс pid ${pid} — нужны права администратора`);
}

// --- Шаг 2: туннель (только наш, смотрящий на прокси) ---
for (const { pid, cmd } of cloudflaredProcesses()) {
  if (!pid) continue;
  if (!/8080|trycloudflare/.test(cmd)) {
    skipped.push(`cloudflared pid ${pid} — другой туннель, не трогаю`);
    continue;
  }
  if (killTree(pid)) stopped.push(`туннель cloudflared (pid ${pid})`);
  else if (!alive(pid)) stopped.push(`туннель cloudflared (pid ${pid}) — завершился сам`);
}

// --- Шаг 3: остатки на портах (только наши процессы) ---
await new Promise((resolve) => setTimeout(resolve, 1500));
for (const port of PORTS) {
  for (const pid of pidsOnPort(port)) {
    const name = processName(pid);
    if (name && !["node.exe", "node", "cmd.exe"].includes(name)) {
      skipped.push(`порт ${port}: занят процессом ${name} (pid ${pid}) — не трогаю`);
      continue;
    }
    if (killTree(pid)) stopped.push(`остаток на порту ${port} (pid ${pid})`);
    else if (!alive(pid)) stopped.push(`остаток на порту ${port} (pid ${pid}) — завершился сам`);
    else skipped.push(`порт ${port}: не удалось остановить pid ${pid}`);
  }
}

say("");
if (stopped.length) {
  say("  Остановлено:");
  for (const item of stopped) say(`    - ${item}`);
}
if (skipped.length) {
  say("");
  say("  Пропущено:");
  for (const item of skipped) say(`    - ${item}`);
}

// --- Шаг 4: проверка ---
await new Promise((resolve) => setTimeout(resolve, 1500));
const stillBusy = PORTS.filter((port) => pidsOnPort(port).length > 0);
const tunnelLeft = cloudflaredProcesses().filter(({ cmd }) => /8080|trycloudflare/.test(cmd));

if (!stopped.length && !skipped.length) {
  say("  Проект не запущен — останавливать нечего.");
} else if (!stillBusy.length && !tunnelLeft.length) {
  say("");
  say("  Проект остановлен. Все порты свободны, туннель закрыт.");
} else {
  say("");
  if (stillBusy.length) say(`  ВНИМАНИЕ: порты всё ещё заняты: ${stillBusy.join(", ")}`);
  if (tunnelLeft.length) say("  ВНИМАНИЕ: туннель всё ещё работает.");
  say("  Попробуйте запустить скрипт от имени администратора.");
}
say("=".repeat(58));

if (stopped.length) {
  const url = envValue("SKYLINE_PUBLIC_BASE_URL");
  if (url) say(`  Ссылка ${url} больше не работает (туннель остановлен).`);
  if (existsSync(join(root, ".skyline-public.log"))) say("  Лог работы: .skyline-public.log");
}
say("");
