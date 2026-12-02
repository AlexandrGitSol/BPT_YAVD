import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const tenders = JSON.parse(readFileSync("scripts/data/city-tenders.json", "utf8"));

let createdTenders = 0;
for (const item of tenders) {
  await db.cityTenderCatalog.upsert({
    where: { number: item.number },
    create: { number: item.number, category: item.category, title: item.title, budget: item.budget, difficulty: item.difficulty, task: item.task },
    update: { category: item.category, title: item.title, budget: item.budget, difficulty: item.difficulty, task: item.task },
  });
  createdTenders += 1;
}

await db.$disconnect();
