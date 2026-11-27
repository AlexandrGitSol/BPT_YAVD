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
  try {
    console.log(`\n== ${name}`);
    await fn();
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}: ${error.message}`);
  }
}

let organizer;
let player;
let sessionId;
let playerCode;
let serviceCodes;
let bankToken;
let teamId;
let teamId2;

await step("Создание сессии организатором", async () => {
  organizer = await call("/admin/login", { method: "POST", body: { code: "create" } });
  sessionId = organizer.sessionId;
  playerCode = organizer.snapshot.codes.player;
  check("сессия создана", Boolean(sessionId));
  check("код игроков 5 цифр", /^\d{5}$/.test(playerCode), playerCode);
});

await step("Коды служб доступны организатору", async () => {
  serviceCodes = await call("/service/codes", { token: organizer.token });
  check("коды служб выданы", serviceCodes.length >= 14, `получено ${serviceCodes.length}`);
  const bank = serviceCodes.find((item) => item.serviceRole === "BANK_ADMIN");
  check("есть код банка", Boolean(bank?.code), bank?.code);
});

await step("Вход службы банка по коду", async () => {
  const bankCode = serviceCodes.find((item) => item.serviceRole === "BANK_ADMIN").code;
  const login = await call("/service/login", { method: "POST", body: { code: bankCode } });
  bankToken = login.token;
  check("роль SERVICE", login.role === "SERVICE", login.role);
  check("serviceRole = BANK_ADMIN", login.serviceRole === "BANK_ADMIN", login.serviceRole);
  const me = await call("/auth/me", { token: bankToken });
  check("/auth/me отдаёт serviceRole", me.serviceRole === "BANK_ADMIN", me.serviceRole);
});

await step("Повторный вход по тому же коду запрещён", async () => {
  const bankCode = serviceCodes.find((item) => item.serviceRole === "BANK_ADMIN").code;
  let rejected = false;
  try { await call("/service/login", { method: "POST", body: { code: bankCode } }); } catch { rejected = true; }
  check("код одноразовый", rejected);
});

await step("Игрок входит и создаёт команду", async () => {
  player = await call("/lobby/join", { method: "POST", body: { code: playerCode, deviceId: uuid() } });
  check("роль PLAYER", player.role === "PLAYER", player.role);
  const state = await call("/lobby/teams", { method: "POST", token: player.token, body: { name: "Тест-Команда", color: "#40a89c", avatar: 1, playerName: "Тестер" } });
  teamId = state.teamId;
  check("команда создана", Boolean(teamId));

  const player2 = await call("/lobby/join", { method: "POST", body: { code: playerCode, deviceId: uuid() } });
  const state2 = await call("/lobby/teams", { method: "POST", token: player2.token, body: { name: "Вторая команда", color: "#e69137", avatar: 2, playerName: "Второй" } });
  teamId2 = state2.teamId;
  check("вторая команда создана", Boolean(teamId2));
});

await step("Фаза 1: заявка на кредит и одобрение банком", async () => {
  const application = await call("/bank/applications", { method: "POST", token: player.token, body: { principal: 50_000, quarters: 3, purpose: "Тест", idempotencyKey: uuid() } });
  check("заявка создана", application.status === "PENDING", application.status);
  const overview = await call("/bank/overview", { token: bankToken });
  check("банк видит заявку", overview.applications.some((item) => item.id === application.id));
  const decision = await call(`/bank/applications/${application.id}/decide`, { method: "POST", token: bankToken, body: { decision: "APPROVE" } });
  check("кредит одобрен", decision.status === "APPROVED", decision.status);
  check("сумма к возврату 65 000", decision.totalDue === 65_000, String(decision.totalDue));
});

await step("Фаза 1: перевод и отмена перевода", async () => {
  const transfer = await call("/transfers", { method: "POST", token: bankToken, body: { fromTeamId: teamId, toTeamId: teamId2, amount: 1000, idempotencyKey: uuid() } });
  check("перевод создан", transfer.amount === 1000);
  const reversed = await call(`/transfers/${transfer.id}/reverse`, { method: "POST", token: organizer.token });
  check("перевод отменён", reversed.reversed === true);
});

await step("Фаза 2: проект и грант", async () => {
  const project = await call("/projects", { method: "POST", token: player.token, body: { title: "Новый парк", description: "Тест", budget: 30_000, idempotencyKey: uuid() } });
  check("проект создан", project.status === "PENDING");
  const decision = await call(`/projects/${project.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "APPROVE", grantAmount: 10_000 } });
  check("проект одобрен с грантом", decision.status === "APPROVED" && decision.grantAmount === 10_000);
});

await step("Фаза 3: вакансия, отклик, одобрение", async () => {
  const job = await call("/career/jobs", { method: "POST", token: organizer.token, body: { title: "Инженер", profession: "Инженер", level: "middle", salary: 20_000 } });
  check("вакансия создана", Boolean(job.id));
  const applied = await call(`/career/jobs/${job.id}/apply`, { method: "POST", token: player.token, body: { idempotencyKey: uuid() } });
  check("отклик создан", applied.status === "PENDING");
  const decided = await call(`/career/applications/${applied.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "APPROVE" } });
  check("отклик одобрен", decided.status === "APPROVED");
});

await step("Фаза 3: собеседование", async () => {
  const interview = await call("/career/interviews", { method: "POST", token: player.token, body: { action: "CREATE", profession: "Инженер", targetLevel: "senior", idempotencyKey: uuid() } });
  check("запрос создан", interview.status === "PENDING");
  const decided = await call(`/career/interviews/${interview.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "PASS", score: 90 } });
  check("собеседование пройдено", decided.status === "PASSED");
});

await step("Фаза 4: магазин — товар и покупка", async () => {
  const product = await call("/shop/products", { method: "POST", token: organizer.token, body: { name: "Кофе", price: 500, stock: 5 } });
  check("товар создан", Boolean(product.id));
  const purchase = await call(`/shop/products/${product.id}/buy`, { method: "POST", token: player.token, body: { quantity: 2, idempotencyKey: uuid() } });
  check("покупка на 1000", purchase.total === 1000, String(purchase.total));
  let rejected = false;
  try { await call(`/shop/products/${product.id}/buy`, { method: "POST", token: player.token, body: { quantity: 10, idempotencyKey: uuid() } }); } catch { rejected = true; }
  check("нельзя купить больше остатка", rejected);
});

await step("Фаза 4: медиа — цена, заявка, публикация", async () => {
  await call("/media/prices", { method: "PATCH", token: organizer.token, body: { kind: "post", price: 3000 } });
  const request = await call("/media/requests", { method: "POST", token: player.token, body: { kind: "post", title: "Наш успех", body: "Текст", idempotencyKey: uuid() } });
  check("списана цена публикации", request.price === 3000, String(request.price));
  const decided = await call(`/media/requests/${request.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "APPROVE" } });
  check("публикация одобрена", decided.status === "PUBLISHED");
});

await step("Фаза 5: карта и размещение", async () => {
  const seeded = await call("/map/seed", { method: "POST", token: organizer.token, body: { width: 4, height: 3 } });
  check("карта создана 12 участков", seeded.created === 12, String(seeded.created));
  const map = await call("/map", { token: player.token });
  const free = map.tiles.find((tile) => tile.status === "FREE");
  const placement = await call("/map/placements", { method: "POST", token: player.token, body: { tileId: free.id, objectTypeCode: "HOUSE", idempotencyKey: uuid() } });
  check("заявка на размещение создана", placement.status === "PENDING");
  const decided = await call(`/map/placements/${placement.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "APPROVE" } });
  check("размещение одобрено", decided.status === "APPROVED");
});

await step("Фаза 5: проверка со штрафом", async () => {
  const result = await call("/inspections", { method: "POST", token: organizer.token, body: { action: "CREATE", teamId, result: "VIOLATION", comment: "Нарушение", fineAmount: 2000, idempotencyKey: uuid() } });
  check("проверка зафиксирована", result.ok === true);
  const list = await call("/inspections", { method: "POST", token: organizer.token, body: {} });
  check("штраф в истории", list.some((item) => item.fineAmount === 2000));
});

await step("Фаза 5: обращение к мэру", async () => {
  const appeal = await call("/appeals", { method: "POST", token: player.token, body: { action: "CREATE", subject: "Нужен парк", body: "Просим", idempotencyKey: uuid() } });
  check("обращение создано", appeal.status === "PENDING");
  const decided = await call(`/appeals/${appeal.id}/decide`, { method: "POST", token: organizer.token, body: { decision: "RESOLVE", response: "Одобрено" } });
  check("обращение решено", decided.ok === true);
});

await step("Фаза 5: корпорация и инвестиции", async () => {
  const corporation = await call("/corporations", { method: "POST", token: player.token, body: { action: "CREATE", name: "Тест-Корп" } });
  check("корпорация создана", Boolean(corporation.id));
  const deal = await call("/investments", { method: "POST", token: player.token, body: { corporationId: corporation.id, amount: 10_000, idempotencyKey: uuid() } });
  check("доход 2000 за цикл", deal.returnPerCycle === 2000, String(deal.returnPerCycle));
});

await step("Фаза 5: наука — служба видит патенты", async () => {
  const scienceCode = serviceCodes.find((item) => item.serviceRole === "SCIENCE_ADMIN").code;
  const login = await call("/service/login", { method: "POST", body: { code: scienceCode } });
  const data = await call("/platform/science", { token: login.token });
  check("каталог отраслей доступен", Array.isArray(data.objectTypes) && data.objectTypes.length > 0, `${data.objectTypes?.length}`);
  check("список патентов доступен", Array.isArray(data.patents));
});

await step("Уведомления", async () => {
  const items = await call("/notifications", { token: player.token });
  check("уведомления есть", items.length > 0, `получено ${items.length}`);
  await call("/notifications/read", { method: "POST", token: player.token });
  const after = await call("/notifications", { token: player.token });
  check("все прочитаны", after.every((item) => item.readAt), `${after.filter((item) => !item.readAt).length} непрочитанных`);
});

await step("Права доступа", async () => {
  let rejected = false;
  try { await call("/bank/overview", { token: player.token }); } catch { rejected = true; }
  check("игроку закрыт банк", rejected);
  rejected = false;
  try { await call("/service/codes", { token: bankToken }); } catch { rejected = true; }
  check("службе закрыты коды служб", rejected);
});

console.log(`\n=== ИТОГ: ${passed} passed, ${failed} failed ===`);
if (failed) process.exitCode = 1;
