import { readFileSync, writeFileSync } from "node:fs";

const raw = JSON.parse(readFileSync("scripts/data/raw-sheets.json", "utf8"));

// ---------- профессии ----------
const professions = [];
for (const row of raw["профессии"].slice(1)) {
  const name = (row[0] || "").trim();
  if (!name || name === "Роли:") continue;
  professions.push({
    code: name
      .toUpperCase()
      .replace(/[^А-ЯЁA-Z0-9]+/gi, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 40),
    name,
    category: (row[1] || "").trim() || "Без категории",
    description: (row[2] || "").trim(),
    bonus: (row[3] || "").trim(),
  });
}

// ---------- задания ----------
const tasks = [];
for (const row of raw["Задания для профессий"].slice(3)) {
  const profession = (row[0] || "").trim();
  const level = Number(row[1]);
  const number = Number(row[2]);
  const task = (row[3] || "").trim();
  if (!profession || !Number.isFinite(level) || !Number.isFinite(number) || !task) continue;
  tasks.push({
    profession,
    level: Math.round(level),
    number: Math.round(number),
    task,
    answer: (row[4] || "").trim(),
    bonus: (row[5] || "").trim(),
  });
}

// ---------- достижения ----------
const achievements = [];
for (const row of raw["достижения"].slice(1)) {
  const title = (row[0] || "").trim();
  if (!title || title === "Название") continue;
  achievements.push({
    code: title
      .toUpperCase()
      .replace(/[^А-ЯЁA-Z0-9]+/gi, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 40),
    title,
    playerFormula: (row[1] || "").trim(),
    checkMethod: (row[2] || "").trim(),
    points: Number(String(row[3] || "0").replace(/[^\d.]/g, "")) || 0,
    awardMode: (row[4] || "").trim(),
    confirmedBy: (row[5] || "").trim(),
  });
}

// ---------- товары (тренды) ----------
const products = [];
for (const row of raw["товары"].slice(1)) {
  const name = (row[0] || "").trim();
  if (!name) continue;
  products.push({
    name,
    price: Number(String(row[1] || "0").replace(/[^\d.]/g, "")) || 0,
    description: (row[2] || "").trim(),
    category: "Тренд",
  });
}

// ---------- названия команд ----------
const teamNames = (raw["названия"][0]?.[0] || "")
  .split(",")
  .map((n) => n.trim())
  .filter(Boolean);

// ---------- здания ----------
const buildingCodeByName = {
  "Парк": "PARK",
  "Дом": "HOUSE",
  "Электростанция": "POWER_PLANT",
  "Лесопилка": "SAWMILL",
  "Мастерская": "WORKSHOP",
  "Отель": "HOTEL",
  "Бизнес-центр": "BUSINESS_CENTER",
  "Магазин": "STORE",
  "Кафе": "CAFE",
  "Пекарня": "BAKERY",
  "Кинотеатр": "CINEMA",
  "Кирпичный завод": "BRICK_PLANT",
  "Стекольный завод": "GLASS_PLANT",
  "Пищевой комбинат": "FOOD_PLANT",
  "Металлоперерабатывающий завод": "METAL_PLANT",
};

const supplierCodeByName = {
  "Лесопилка": "SAWMILL",
  "Металлоперерабатывающий завод": "METAL_PLANT",
  "Кирпичный завод": "BRICK_PLANT",
  "Стекольный завод": "GLASS_PLANT",
  "Пищевой комбинат": "FOOD_PLANT",
  "Электростанция": "POWER_PLANT",
};

const buildings = [];
for (const row of raw["здания"].slice(1)) {
  const name = (row[0] || "").trim();
  const code = buildingCodeByName[name];
  if (!code) continue; // пропускаем числовые артефакты 239, 240...
  const supplierRaw = (row[4] || "").trim();
  const supplierName = supplierRaw.split("(")[0].trim();
  buildings.push({
    code,
    label: name,
    price: Number(row[1]) || 0,
    income: Number(row[2]) || 0,
    utility: Number(row[3]) || 0,
    supplierCode: supplierCodeByName[supplierName] ?? null,
    supplierNote: supplierRaw,
    cityLimit: Number(row[5]) || 21,
  });
}

writeFileSync("scripts/data/professions.json", JSON.stringify(professions, null, 2), "utf8");
writeFileSync("scripts/data/profession-tasks.json", JSON.stringify(tasks, null, 2), "utf8");
writeFileSync("scripts/data/achievements.json", JSON.stringify(achievements, null, 2), "utf8");
writeFileSync("scripts/data/trends.json", JSON.stringify(products, null, 2), "utf8");
writeFileSync("scripts/data/team-names.json", JSON.stringify(teamNames, null, 2), "utf8");
writeFileSync("scripts/data/buildings.json", JSON.stringify(buildings, null, 2), "utf8");

console.log(`профессии: ${professions.length}`);
console.log(`задания: ${tasks.length}`);
console.log(`достижения: ${achievements.length}`);
console.log(`тренды: ${products.length}`);
console.log(`названия команд: ${teamNames.length}`);
console.log(`здания: ${buildings.length}`);
console.log("\nзадания по профессиям:");
const byProf = {};
for (const t of tasks) byProf[t.profession] = (byProf[t.profession] || 0) + 1;
console.log(JSON.stringify(byProf, null, 1));
