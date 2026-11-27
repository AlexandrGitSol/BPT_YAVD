import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const HEALTH = "http://127.0.0.1:8080/api/health";

const isWindows = process.platform === "win32";

function say(text = "") {
  console.log(text);
}

async function healthy() {
  try {
    const response = await fetch(HEALTH, { signal: AbortSignal.timeout(2500) });
    return response.ok;
  } catch {
    return false;
  }
}

function portBusy(port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (result) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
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

async function ensureDatabase() {
  if (await portBusy(5432)) {
    say("[1/3] PostgreSQL уже запущен (порт 5432).");
    return true;
  }
  say("[1/3] PostgreSQL не отвечает — пробую поднять контейнер skyline-pg...");
  const start = spawnSync("docker", ["start", "skyline-pg"], { encoding: "utf8" });
  if (start.status !== 0) {
    say("      Не удалось запустить контейнер. Запустите Docker Desktop и повторите.");
    say(`      ${(start.stderr || start.stdout || "").trim().split("\n").slice(-1)[0] ?? ""}`);
    return false;
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await portBusy(5432)) {
      say("      PostgreSQL готов.");
      return true;
    }
    await delay(1000);
  }
  say("      PostgreSQL не поднялся за 40 секунд.");
  return false;
}

async function ensureStack() {
  if (await healthy()) {
    say("[2/3] Приложение уже запущено — переиспользую текущий процесс.");
    return true;
  }

  say("[2/3] Запускаю приложение и публичный туннель (это займёт до 2 минут)...");
  const child = spawn(isWindows ? "cmd.exe" : "sh", isWindows
    ? ["/c", "npm", "run", "public"]
    : ["-c", "npm run public"], {
    cwd: root,
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const started = Date.now();
  while (Date.now() - started < 240_000) {
    await delay(3000);
    if (await healthy()) {
      say(`      Готово за ${Math.round((Date.now() - started) / 1000)} с.`);
      return true;
    }
  }
  say("      Приложение не поднялось за 4 минуты.");
  say("      Смотрите лог: .skyline-public.log");
  return false;
}

async function ensureSession() {
  try {
    const response = await fetch("http://127.0.0.1:8080/api/health", { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return;
  } catch {
    return;
  }
  // Проверяем наличие активной сессии через создание: 409 = уже существует.
  try {
    const response = await fetch("http://127.0.0.1:8080/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "create" }),
      signal: AbortSignal.timeout(20000),
    });
    if (response.status === 201) {
      say("      Сессия создана автоматически.");
    } else if (response.status === 409) {
      // уже есть открытая сессия — ничего не делаем
    }
  } catch {
    say("      Не удалось создать сессию автоматически — создайте вручную на /admin/login (команда create).");
  }
}

async function checkTunnel() {  const url = envValue("SKYLINE_PUBLIC_BASE_URL");
  if (url) {
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(8000) });
      if (response.ok) {
        say("[3/3] Публичная ссылка работает.");
        return;
      }
      say("[3/3] Публичная ссылка не отвечает — пересоздаю туннель...");
    } catch {
      say("[3/3] Публичная ссылка недоступна — пересоздаю туннель...");
    }
  } else {
    say("[3/3] Публичной ссылки нет — создаю туннель...");
  }

  spawnSync("taskkill", ["/F", "/IM", "cloudflared.exe"], { stdio: "ignore" });
  const child = spawn(process.execPath, ["scripts/public-tunnel.mjs"], {
    cwd: root,
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await delay(2000);
    const fresh = envValue("SKYLINE_PUBLIC_BASE_URL");
    if (!fresh || fresh === url) continue;
    try {
      const response = await fetch(`${fresh}/api/health`, { signal: AbortSignal.timeout(8000) });
      if (response.ok) {
        say("      Новая ссылка готова.");
        return;
      }
    } catch {
      // туннель ещё поднимается
    }
  }

  say("      Не удалось создать ссылку. Локально игра доступна: http://localhost:8080");
  say("      Подробности: .skyline-public.log");
}

say("");
say("Запуск проекта «Я В ДЕЛЕ»");
say("=".repeat(58));

const databaseReady = await ensureDatabase();
if (!databaseReady) {
  say("");
  say("Без базы данных игра не запустится. Остановлено.");
  process.exit(1);
}

const stackReady = await ensureStack();
if (!stackReady) {
  say("");
  say("Приложение не запущено. Остановлено.");
  process.exit(1);
}

await checkTunnel();

await ensureSession();

say("");
const access = spawnSync(process.execPath, ["--env-file=.env", "scripts/print-access.mjs"], {
  cwd: root,
  stdio: "inherit",
});

if (access.status !== 0) {
  say("Не удалось прочитать коды доступа. Проверьте .env и базу данных.");
  process.exit(access.status ?? 1);
}

say("Приложение работает в фоне. Чтобы остановить — закройте окна node/cmd");
say("или выполните: taskkill /F /IM node.exe (остановит все node-процессы).");
say("");
