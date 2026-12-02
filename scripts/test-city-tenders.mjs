const BASE = process.env.BASE ?? "http://127.0.0.1:8080";
const uuid = () => crypto.randomUUID();
let passed = 0;
let failed = 0;

async function call(path, { method = "GET", body, token } = {}) {
  const response = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!response.ok) {
    const message = typeof data === "object" && data ? data.message : text;
    throw new Error(`${method} ${path} -> ${response.status}: ${message}`);
  }
  return data;
}

function check(name, condition, extra = "") {
  if (condition) { passed += 1; console.log(`  ok   ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name} ${extra}`); }
}

async function step(name, fn) {
  try { console.log(`\n== ${name}`); await fn(); }
  catch (error) { failed += 1; console.log(`  FAIL ${name}: ${error.message}`); }
}

let organizer;
let playerToken;
let playerCode;
let teamId;
let catalogId;

await step("Подготовка сессии", async () => {
  organizer = await call("/admin/login", { method: "POST", body: { code: "create" } });
  playerCode = organizer.snapshot.codes.player;
  const player = await call("/lobby/join", { method: "POST", body: { code: playerCode, deviceId: uuid() } });
  playerToken = player.token;
  const state = await call("/lobby/teams", { method: "POST", token: playerToken, body: { name: "Тендерная компания", color: "#40a89c", avatar: 0, playerName: "Игрок" } });
  teamId = state.teamId;
  check("сессия и команда готовы", Boolean(teamId));
});

await step("Каталог содержит 100 тендеров", async () => {
  const data = await call("/city-tenders", { token: playerToken });
  check("100 тендеров", data.catalog.length === 100, String(data.catalog.length));
  const categories = new Set(data.catalog.map((item) => item.category));
  check("10 категорий", categories.size === 10, String(categories.size));
  const budgets = data.catalog.reduce((acc, item) => ({ ...acc, [item.budget]: (acc[item.budget] ?? 0) + 1 }), {});
  check("бюджеты 1500/2500/4000", budgets[1500] === 40 && budgets[2500] === 40 && budgets[4000] === 20, JSON.stringify(budgets));
  check("есть задача у каждого", data.catalog.every((item) => item.task.length > 10));
  catalogId = data.catalog[0].id;
});

await step("Игрок подаёт заявку на тендер", async () => {
  const bid = await call("/city-tenders/bids", { method: "POST", token: playerToken, body: { catalogId, solution: "Предлагаем три способа разгрузить городские дороги.", idempotencyKey: uuid() } });
  check("заявка создана", bid.status === "PENDING", bid.status);
  check("бюджет 1500", bid.budget === 1500, String(bid.budget));
});

await step("Повторная заявка запрещена", async () => {
  let rejected = false;
  try {
    await call("/city-tenders/bids", { method: "POST", token: playerToken, body: { catalogId, solution: "Повторная попытка подать заявку.", idempotencyKey: uuid() } });
  } catch { rejected = true; }
  check("дубликат отклонён", rejected);
});

await step("Администрация одобряет и выплачивает бюджет", async () => {
  const data = await call("/city-tenders", { token: organizer.token });
  const bid = data.bids.find((item) => item.status === "PENDING");
  check("заявка видна администрации", Boolean(bid));
  const decision = await call(`/city-tenders/bids/${bid.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "APPROVE", note: "Принято" } });
  check("выплата 1500", decision.payout === 1500, String(decision.payout));
});

await step("Тендер закрыт для других компаний", async () => {
  const data = await call("/city-tenders", { token: organizer.token });
  const item = data.catalog.find((entry) => entry.id === catalogId);
  check("помечен как выигранный", item.taken === true);
});

console.log(`\n=== ИТОГ: ${passed} passed, ${failed} failed ===`);
if (failed) process.exitCode = 1;
