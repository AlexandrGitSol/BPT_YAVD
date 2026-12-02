import { mkdirSync, writeFileSync } from "node:fs";

const docId = "16CJFl9-soD1dW9aN0DL66PBy0kX54dc3ucBiO_5B4s4";

const docText = await (await fetch(`https://docs.google.com/document/d/${docId}/export?format=txt`)).text();

// ---------- Tenders ----------

const tenders = [];
let currentCategory = null;

for (const rawLine of docText.split(/\r?\n/)) {
  const line = rawLine.trim();

  const categoryMatch = line.match(/^###\s+\*\*\d+\.\s*(.+?)\*\*$/);
  if (categoryMatch) {
    currentCategory = categoryMatch[1].trim();
    continue;
  }

  if (!line.startsWith("|")) continue;

  const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
  const cells = trimmed.split("|").map((cell) => cell.trim());
  if (cells.length !== 4) continue;
  if (/^[-:\s]+$/.test(cells[0])) continue; // separator
  if (cells[0] === "№") continue; // header
  if (!/^\d+$/.test(cells[0])) continue;

  const number = Number(cells[0]);
  const budget = Number(cells[2].replace(/[^\d]/g, ""));
  if (!number || !budget) continue;

  tenders.push({
    number,
    category: currentCategory ?? "Без категории",
    title: cells[1],
    budget,
    difficulty: budget === 1500 ? "Базовый" : budget === 2500 ? "Средний" : "Высокий",
    task: cells[3],
  });
}

// ---------- Write ----------

mkdirSync("scripts/data", { recursive: true });
writeFileSync("scripts/data/city-tenders.json", JSON.stringify(tenders, null, 2), "utf8");

const categories = [...new Set(tenders.map((item) => item.category))];
console.log(`tenders: ${tenders.length}`);
console.log(`categories: ${categories.length} -> ${categories.join(" | ")}`);
console.log(`budgets: ${JSON.stringify(tenders.reduce((acc, item) => ({ ...acc, [item.budget]: (acc[item.budget] ?? 0) + 1 }), {}))}`);
