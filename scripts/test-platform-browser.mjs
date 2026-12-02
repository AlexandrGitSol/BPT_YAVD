import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import pg from "pg";

const base = "http://127.0.0.1:3100";
const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
const children = [];
let browser, session;
function start(args, extra = {}) {
  const child = spawn(process.execPath, args, { env: { ...process.env, ...extra }, windowsHide: true, stdio: "inherit" });
  children.push(child);
}
try {
  await db.connect();
  start(["node_modules/next/dist/bin/next", "start", "apps/web", "-H", "127.0.0.1", "-p", "3102"]);
  start(["scripts/dev-proxy.mjs"], { SKYLINE_PROXY_HOST: "127.0.0.1", SKYLINE_PROXY_PORT: "3100", SKYLINE_API_PORT: "3101", SKYLINE_WEB_PORT: "3102" });
  for (let i=0; i<75; i++) {
    if (await fetch(base+"/service-login").then(r => r.ok).catch(() => false)) break;
    await delay(200);
  }
  const created = await fetch(base + "/api/admin/login", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({code:"create"}) });
  assert.equal(created.status,201);
  session = await created.json();
  const codes = await (await fetch(base+"/api/service/codes",{headers:{authorization:"Bearer "+session.token}})).json();
  browser = await chromium.launch({ channel: process.env.BPT_BROWSER_CHANNEL || "msedge", headless:true });
  const page = await browser.newPage({ viewport:{ width:390, height:844 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(base+"/service-login");
  await page.getByLabel("Код службы").fill(codes.find(c => c.serviceRole==="SUPERADMIN").code);
  await page.getByRole("button",{name:"Войти",exact:true}).click();
  await page.waitForURL("**/platform");
  const nav = page.getByRole("navigation",{name:"Разделы платформы"});
  for(const width of [390,1280]) {
    await page.setViewportSize({width,height:844});
    await nav.getByRole("button",{name:"Карта",exact:true}).click();
    for(const n of ["1","2"]) {
      await page.getByRole("button",{name:n,exact:true}).click();
      const cells = page.locator("button[aria-label^='Участок ']");
      await cells.nth(249).waitFor();
      assert.equal(await cells.count(),250);
      await cells.nth(249).click();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    }
    await page.getByRole("button",{name:"Открыть змейку"}).click();
    const dialog = page.getByRole("dialog",{name:"Змейка"});
    await dialog.getByRole("button",{name:"Старт",exact:true}).click();
    await page.keyboard.press("ArrowDown");
    await dialog.getByRole("button",{name:"Пауза",exact:true}).click();
    await dialog.getByRole("button",{name:"Закрыть",exact:true}).click();
    await nav.getByRole("button",{name:"Настройки",exact:true}).click();
    await page.getByRole("button",{name:"Полный сброс",exact:true}).click();
    assert.ok(await page.getByRole("button",{name:"Создать копию и подтвердить сброс"}).isDisabled());
    await page.getByRole("button",{name:"Отмена",exact:true}).click();
  }
  await page.getByRole("button",{name:"Переключиться в службу"}).click();
  await page.getByRole("button",{name:"Вернуться в суперадмин"}).waitFor();
  assert.equal(await nav.getByRole("button",{name:"Настройки",exact:true}).count(),0);
  await page.getByRole("button",{name:"Вернуться в суперадмин"}).click();
  await nav.getByRole("button",{name:"Настройки",exact:true}).waitFor();
  async function post(path, body, token) {
    const response = await fetch(base + "/api" + path, { method: "POST", headers: {
      "content-type": "application/json", ...(token && { authorization: "Bearer " + token }),
    }, body: JSON.stringify(body) });
    assert.equal(response.status, 201, path);
    return response.json();
  }
  const player = await post("/lobby/join", { code: session.snapshot.codes.player, deviceId: crypto.randomUUID() });
  await post("/lobby/teams", { name: "Инженеры", color: "#087cff", avatar: 1, playerName: "Анна" }, player.token);
  const corporation = await post("/corporations", { action: "CREATE", name: "Городской транспорт" }, player.token);
  const project = await post("/assignments", { kind: "PROJECT", target: corporation.id, title: "Трамвай", description: "Новый маршрут", steps: ["Расчёт"], reward: 100, key: crypto.randomUUID() }, session.token);
  await post("/admin/start", {}, session.token);
  for (const slot of [1, 2]) {
    const investor = await browser.newPage();
    await investor.goto(base + "/service-login");
    await investor.getByLabel("Код службы").fill(codes.find(c => c.serviceRole === "INVESTOR" && c.slot === slot).code);
    await investor.getByRole("button", { name: "Войти", exact: true }).click();
    const investments = investor.getByRole("button", { name: "Инвестиции", exact: true });
    await investments.click();
    if (slot === 1) {
      await investor.getByLabel("Получатель инвестиции в Городской транспорт").selectOption(project.id);
      await investor.getByRole("textbox").filter({visible:true}).last().fill("5000");
      await investor.getByRole("button", { name: "Инвестировать", exact: true }).click();
      await investor.getByText(/Инвестировано 5\s000 ₽ · Сделок 1/).waitFor();
    }
    for (let reload = 0; reload < 2; reload++) {
      await investor.reload();
      await investments.click();
      await investor.getByText(slot === 1 ? /Инвестор №1 · 15\s000/ : /Инвестор №2 · 20\s000/).waitFor();
      await investor.getByText(slot === 1 ? /Трамвай · выплачено/ : "Инвестиций нет", {exact:false}).waitFor();
    }
    await investor.close();
  }
  const worker = await post("/lobby/join", { code: session.snapshot.codes.player, deviceId: crypto.randomUUID() });
  await post("/lobby/teams", { name: "Сметчики", color: "#009955", avatar: 2, playerName: "Вера" }, worker.token);
  async function openOffers(access) {
    const tab = await browser.newPage();
    await tab.addInitScript(value => localStorage.setItem("skyline-access-v1", JSON.stringify(value)), { token: access.token, sessionId: session.sessionId, role: "PLAYER" });
    await tab.goto(base + "/platform");
    await tab.getByRole("button", { name: "Офферы", exact: true }).click();
    return tab;
  }
  const customer = await openOffers(player);
  await customer.getByLabel("Счёт заказчика").selectOption("corp:" + corporation.id);
  await customer.getByLabel("Исполнитель").selectOption({ label: "Вера" });
  await customer.getByLabel("Название", { exact: true }).fill("Смета маршрута");
  await customer.getByLabel("Описание работы").fill("Оценить затраты");
  await customer.getByLabel(/Обязательные этапы/).fill("Расчёт\nПроверка");
  await customer.getByLabel(/Оплата с вашего счёта/).fill("490");
  await customer.getByRole("button", { name: "Отправить оффер" }).click();
  await customer.getByText("Смета маршрута", { exact: true }).waitFor();
  const executor = await openOffers(worker);
  await executor.getByRole("button", { name: "Принять", exact: true }).click();
  await executor.getByLabel("Расчёт", { exact: true }).click();
  await executor.getByText("Выполнено 1 из 2").waitFor();
  assert.ok(await executor.getByRole("button", { name: "Отправить на проверку" }).isDisabled());
  await executor.getByLabel("Проверка", { exact: true }).click();
  await executor.getByRole("button", { name: "Отправить на проверку" }).click();
  await customer.getByRole("button", { name: "Подтвердить и оплатить" }).click();
  await customer.getByText(/Оплачен · 490/).waitFor();
  await customer.getByRole("button", { name: "Счета", exact: true }).click();
  await customer.getByRole("button", { name: "Выбрать получателя" }).click();
  await customer.getByRole("combobox").getByRole("option", {name: /Вера/}).waitFor({state:"attached"});
  await customer.setViewportSize({ width: 390, height: 844 });
  for (const section of ["Достижения", "Уведомления"]) {
    await customer.getByRole("navigation", { name: "Разделы платформы" }).getByRole("button", { name: section, exact: true }).click();
    await customer.getByText(section, {exact:true}).last().waitFor();
    assert.ok(await customer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await customer.screenshot({path: "artifacts/" + section + "-390.png"});
  }
  await customer.close();
  await executor.close();
  const projectPath = "/assignments/" + project.id;
  await post(projectPath, { action: "CHECK", index: 0, done: true }, player.token);
  await post(projectPath, { action: "SUBMIT" }, player.token);
  await post(projectPath, { action: "APPROVE" }, session.token);
  await nav.getByRole("button", { name: "Инвестиции", exact: true }).click();
  await page.getByText(/баллы проектов 100$/).waitFor();
  assert.deepEqual(errors,[]);
  console.log("Edge: 390 и 1280 px, 500 клеток, змейка, подтверждение сброса и режим службы проверены.");
} finally {
  if(browser) await browser.close();
  for (const child of children.reverse()) child.kill();
  if(session) await db.query("UPDATE game_sessions SET status='FINISHED' WHERE id=$1",[session.sessionId]);
  await db.end();
}
