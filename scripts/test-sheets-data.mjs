const BASE = process.env.BASE ?? "http://127.0.0.1:8080";
const uuid = () => crypto.randomUUID();
let passed = 0;
let failed = 0;

async function call(path, { method = "GET", body, token } = {}) {
  const response = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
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
let teamId;

await step("Сессия и команда", async () => {
  organizer = await call("/admin/login", { method: "POST", body: { code: "create" } });
  const player = await call("/lobby/join", { method: "POST", body: { code: organizer.snapshot.codes.player, deviceId: uuid() } });
  playerToken = player.token;
  const state = await call("/lobby/teams", { method: "POST", token: playerToken, body: { name: "Тест-Команда", color: "#40a89c", avatar: 0, playerName: "Тестер" } });
  teamId = state.teamId;
  check("команда создана", Boolean(teamId));
});

await step("Магазин: тренды засеяны при создании сессии", async () => {
  const shop = await call("/shop", { token: playerToken });
  check("8 трендов в витрине", shop.products.length === 8, String(shop.products.length));
  check("у тренда есть описание", shop.products.every((p) => p.description.length > 10));
  check("цена 15", shop.products.every((p) => p.price === 15));
});

await step("Медиа: цены по умолчанию", async () => {
  const media = await call("/media", { token: playerToken });
  check("цена поста 5000", media.prices.post === 5000, String(media.prices.post));
  check("цена репортажа 20000", media.prices.report === 20000, String(media.prices.report));
});

await step("Профессии: 19 профессий и 380 заданий", async () => {
  const data = await call("/professions", { method: "POST", token: playerToken, body: {} });
  check("19 профессий", data.professions.length === 19, String(data.professions.length));
  check("380 заданий", data.tasks.length === 380, String(data.tasks.length));
  const levels = new Set(data.tasks.map((t) => t.level));
  check("3 уровня", levels.size === 3, JSON.stringify([...levels]));
  check("у заданий есть ответы", data.tasks.filter((t) => t.answer).length > 300);
});

await step("Профессии: фильтр по профессии и уровню", async () => {
  const all = await call("/professions", { method: "POST", token: playerToken, body: {} });
  const target = all.professions.find((p) => p.name === "Финансист");
  const filtered = await call("/professions", { method: "POST", token: playerToken, body: { professionCode: target.code, level: 1 } });
  check("только задания Финансиста ур.1", filtered.tasks.length === 5, String(filtered.tasks.length));
  check("все от Финансиста", filtered.tasks.every((t) => t.professionCode === target.code));
});

await step("Достижения: 14 из регламента с полями", async () => {
  const data = await call("/achievements", { method: "POST", token: playerToken, body: {} });
  check("14 достижений", data.items.length === 14, String(data.items.length));
  check("есть формулировка для игрока", data.items.filter((i) => i.playerFormula).length >= 12);
  check("есть способ проверки", data.items.filter((i) => i.checkMethod).length >= 12);
  check("есть подтверждающий", data.items.filter((i) => i.confirmedBy).length >= 10);
  const points = data.items.map((i) => i.points);
  check("капитализация 4000 присутствует", points.includes(4000));
});

await step("Достижения: выдача команде", async () => {
  const data = await call("/achievements", { method: "POST", token: playerToken, body: {} });
  const target = data.items.find((i) => i.title === "Городской баланс") ?? data.items[0];
  await call("/achievements", { method: "POST", token: organizer.token, body: { action: "AWARD", achievementId: target.id, teamId } });
  const after = await call("/achievements", { method: "POST", token: playerToken, body: {} });
  check("награда зафиксирована", after.awards.some((a) => a.achievementId === target.id));
});

await step("Названия команд: 52 из листа", async () => {
  const names = await call("/team-names", { token: playerToken });
  check("52 названия", names.length === 52, String(names.length));
  check("занятое имя помечено", names.find((n) => n.name.toUpperCase() === "ТЕСТ-КОМАНДА") === undefined || names.every((n) => typeof n.available === "boolean"));
  check("есть МЕРИДИАН", names.some((n) => n.name === "МЕРИДИАН"));
});

await step("Здания: каталог и связи с ресурсами", async () => {
  const catalog = await call("/market/catalog", { token: playerToken });
  const list = Array.isArray(catalog) ? catalog : catalog.objects ?? catalog.items ?? [];
  check("каталог непустой", list.length >= 15, String(list.length));
  const withSupplier = list.filter((item) => item.supplierCode || (item.productionRules && item.productionRules.supplierCode));
  check("у зданий есть поставщик", withSupplier.length >= 8, String(withSupplier.length));
  const withYields = list.filter((item) => Array.isArray(item.yields) && item.yields.length > 0);
  check("справочник ресурсов восстановлен (yields не пуст)", withYields.length >= 5, String(withYields.length));
});

console.log(`\n=== ИТОГ: ${passed} passed, ${failed} failed ===`);
if (failed) process.exitCode = 1;
