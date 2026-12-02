export type IncomeAsset = {
  id: string; teamId: string; code: string; quantity: number;
  firstProductionQuarter: number; netIncome: number; listedIncome: number;
};
export type IncomePatent = {
  ownedObjectId: string | null; registeredQuarter: number; duration: number; coefficientBasisPoints: number;
};
export type IncomeSupply = {
  sourceAssetId: string; targetAssetId: string; targetUnitIndex: number;
  startsQuarter: number; endsQuarter: number | null; duration: number;
};

export const requiredSupplier: Record<string, string> = {
  HOUSE: "SAWMILL", WORKSHOP: "METAL_PLANT", STORE: "GLASS_PLANT",
  CAFE: "FOOD_PLANT", BAKERY: "FOOD_PLANT", CINEMA: "POWER_PLANT",
  HOTEL: "BRICK_PLANT", BUSINESS_CENTER: "POWER_PLANT",
};

function parkBonus(assets: IncomeAsset[], teamId: string) {
  const count = (code: string) => assets.filter((asset) => asset.teamId === teamId && asset.code === code).reduce((sum, asset) => sum + asset.quantity, 0);
  const parks = count("PARK");
  return 500 * (Math.min(parks, count("HOUSE")) + Math.min(parks, count("CAFE")));
}

export function calculateCycleIncome(assets: IncomeAsset[], patents: IncomePatent[], quarter: number, supplies: IncomeSupply[] = []) {
  const active = assets.filter((asset) => asset.firstProductionQuarter <= quarter);
  const byId = new Map(active.map((asset) => [asset.id, asset]));
  const totals = new Map<string, number>();
  const bonuses = new Map<string, number>();
  for (const asset of active) totals.set(asset.teamId, (totals.get(asset.teamId) ?? 0) + asset.quantity * asset.netIncome);
  for (const supply of supplies) {
    if (quarter < supply.startsQuarter || quarter >= supply.startsQuarter + supply.duration || supply.endsQuarter !== null && quarter >= supply.endsQuarter) continue;
    const source = byId.get(supply.sourceAssetId);
    const target = byId.get(supply.targetAssetId);
    if (!source || !target || source.code !== requiredSupplier[target.code] || supply.targetUnitIndex < 1 || supply.targetUnitIndex > target.quantity) continue;
    const key = `${target.id}:${supply.targetUnitIndex}`;
    bonuses.set(key, Math.max(bonuses.get(key) ?? 0, Math.round(target.listedIncome / 2)));
  }
  for (const patent of patents) {
    const asset = patent.ownedObjectId && byId.get(patent.ownedObjectId);
    if (!asset || quarter <= patent.registeredQuarter || quarter > patent.registeredQuarter + patent.duration) continue;
    const key = `${asset.id}:1`;
    const extra = Math.round(asset.listedIncome * (patent.coefficientBasisPoints - 10000) / 10000);
    bonuses.set(key, Math.max(bonuses.get(key) ?? 0, extra));
  }
  for (const [key, amount] of bonuses) {
    const asset = byId.get(key.split(":")[0]);
    if (asset) totals.set(asset.teamId, (totals.get(asset.teamId) ?? 0) + amount);
  }
  for (const teamId of totals.keys()) totals.set(teamId, totals.get(teamId)! + parkBonus(active, teamId));
  for (const amount of totals.values()) if (!Number.isSafeInteger(amount)) throw new Error("Cycle income exceeds safe integer range");
  return totals;
}
