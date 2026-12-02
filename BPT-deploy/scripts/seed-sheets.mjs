import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const load = (name) => JSON.parse(readFileSync(`scripts/data/${name}.json`, "utf8"));

const professions = load("professions");
const tasks = load("profession-tasks");
const achievements = load("achievements");
const trends = load("trends");
const teamNames = load("team-names");
const buildings = load("buildings");

// В листе заданий профессии записаны сокращённо — сопоставляем с полными названиями.
const TASK_NAME_TO_PROFESSION = {
  "Финансист": "Финансист",
  "Бухгалтер": "Бухгалтер",
  "Инвест. аналитик": "Инвестиционный аналитик",
  "Дипломат": "Дипломат",
  "Член Совета": "Член Совета Города",
  "Маркетолог": "Маркетолог",
  "Менеджер продаж": "Менеджер продаж",
  "PR-специалист": "PR-специалист",
  "SMM-специалист": "SMM-специалист",
  "Эколог-инженер": "Эколог-инженер",
  "Спец. по безопас.": "Специалист по безопасности в научной среде",
  "IT-специалист": "IT-специалист",
  "Научный исслед.": "Научный исследователь",
  "Проектный менеджер": "Проектный менеджер",
  "Руковод. проекта": "Руководитель проекта",
  "Инженер": "Инженер",
  "HR-специалист": "HR-специалист",
  "Строитель": "Строитель",
  "Управляющий недвижимостью": "Управляющий недвижимостью",
};

// ---------- 1. Ресурсы (справочник был опустошён миграцией bpt_economy_catalog) ----------
const resourceSeed = [
  ["ENERGY", "Энергия", 120],
  ["HOUSING", "Жильё", 150],
  ["GAS", "Газ", 90],
  ["METAL", "Металл", 200],
  ["WOOD", "Древесина", 100],
  ["COAL", "Уголь", 110],
];
for (const [code, label, price] of resourceSeed) {
  await db.resourceType.upsert({ where: { code }, create: { code, label, baseUnitPrice: price }, update: { label, baseUnitPrice: price } });
}
const resources = await db.resourceType.findMany({ select: { id: true, code: true } });
const resByCode = new Map(resources.map((r) => [r.code, r.id]));

const yieldSeed = [
  ["SAWMILL", "WOOD", 30],
  ["METAL_PLANT", "METAL", 18],
  ["BRICK_PLANT", "GAS", 24],
  ["GLASS_PLANT", "ENERGY", 26],
  ["FOOD_PLANT", "HOUSING", 22],
  ["POWER_PLANT", "ENERGY", 34],
  ["HOUSE", "HOUSING", 30],
];
const objects = await db.objectType.findMany({ select: { id: true, code: true } });
const objByCode = new Map(objects.map((o) => [o.code, o.id]));
let yieldsCreated = 0;
for (const [objectCode, resourceCode, units] of yieldSeed) {
  const objectTypeId = objByCode.get(objectCode);
  const resourceTypeId = resByCode.get(resourceCode);
  if (!objectTypeId || !resourceTypeId) continue;
  await db.objectYield.upsert({
    where: { objectTypeId_resourceTypeId: { objectTypeId, resourceTypeId } },
    create: { objectTypeId, resourceTypeId, unitsPerQuarter: units },
    update: { unitsPerQuarter: units },
  });
  yieldsCreated += 1;
}

// ---------- 2. Здания: коммуналка, поставщик, лимит города ----------
let buildingsUpdated = 0;
for (const b of buildings) {
  const result = await db.objectType.updateMany({
    where: { code: b.code },
    data: { utilityCost: b.utility, supplierCode: b.supplierCode, cityLimit: b.cityLimit },
  });
  buildingsUpdated += result.count;
}

// ---------- 3. Профессии и задания ----------
let professionsCreated = 0;
let tasksCreated = 0;
for (const p of professions) {
  const profession = await db.profession.upsert({
    where: { code: p.code },
    create: { code: p.code, name: p.name, category: p.category, description: p.description, bonus: p.bonus },
    update: { name: p.name, category: p.category, description: p.description, bonus: p.bonus },
  });
  professionsCreated += 1;
}
const allProfessions = await db.profession.findMany({ select: { id: true, name: true } });
const profByName = new Map(allProfessions.map((p) => [p.name, p.id]));

for (const t of tasks) {
  const fullName = TASK_NAME_TO_PROFESSION[t.profession];
  const professionId = fullName ? profByName.get(fullName) : undefined;
  if (!professionId) continue;
  await db.professionTask.upsert({
    where: { professionId_level_number: { professionId, level: t.level, number: t.number } },
    create: { professionId, level: t.level, number: t.number, task: t.task, answer: t.answer, bonus: t.bonus },
    update: { task: t.task, answer: t.answer, bonus: t.bonus },
  });
  tasksCreated += 1;
}

// ---------- 4. Достижения ----------
let achievementsCreated = 0;
for (const a of achievements) {
  await db.achievement.upsert({
    where: { code: a.code },
    create: { code: a.code, title: a.title, playerFormula: a.playerFormula, checkMethod: a.checkMethod, confirmedBy: a.confirmedBy, awardMode: a.awardMode, points: a.points },
    update: { title: a.title, playerFormula: a.playerFormula, checkMethod: a.checkMethod, confirmedBy: a.confirmedBy, awardMode: a.awardMode, points: a.points },
  });
  achievementsCreated += 1;
}

// ---------- 5. Названия команд ----------
let namesCreated = 0;
for (const name of teamNames) {
  const existing = await db.teamNameCatalog.findUnique({ where: { name } });
  if (existing) continue;
  await db.teamNameCatalog.create({ data: { name } });
  namesCreated += 1;
}

console.log(JSON.stringify({
  resources: resources.length,
  yields: yieldsCreated,
  buildingsUpdated,
  professions: professionsCreated,
  tasks: tasksCreated,
  achievements: achievementsCreated,
  teamNames: namesCreated,
  trendsTemplate: trends.length,
}, null, 2));

await db.$disconnect();
