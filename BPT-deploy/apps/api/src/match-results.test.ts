import { describe, expect, it } from "vitest";
import { calculateMatchResults } from "./match-results.js";

describe("calculateMatchResults", () => {
  const teams = [
    { id: "alpha", name: "Альфа", balance: 500, assetsCount: 2, unpaidFines: 100, violations: 1 },
    { id: "beta", name: "Бета", balance: 1000, assetsCount: 1, unpaidFines: 0, violations: 0 },
  ];
  const buildings = [
    { teamId: "alpha", purchaseTotal: 4500 },
    { teamId: "beta", purchaseTotal: 3000 },
  ];

  it("values actual purchases and subtracts full debt and fines without counting balance", () => {
    const results = calculateMatchResults(teams, buildings, [
      { teamId: "alpha", amount: 800 }, { teamId: "beta", amount: 200 },
    ]);
    expect(results[0]).toMatchObject({ teamId: "alpha", buildingPoints: 4500, resourcePoints: 0, debtDeduction: 800, unpaidFines: 100, score: 3600, rank: 1, isWinner: true });
    expect(results[1]).toMatchObject({ teamId: "beta", buildingPoints: 3000, debtDeduction: 200, score: 2800, rank: 2, isWinner: false });
  });

  it("breaks equal scores by smaller debt, then more buildings, then fewer violations", () => {
    const tied = calculateMatchResults(teams, [{ teamId: "alpha", purchaseTotal: 4000 }, { teamId: "beta", purchaseTotal: 3900 }], [
      { teamId: "alpha", amount: 0 }, { teamId: "beta", amount: 0 },
    ]);
    expect(tied.map((team) => team.score)).toEqual([3900, 3900]);
    expect(tied.map((team) => team.teamId)).toEqual(["alpha", "beta"]);
    expect(tied.map((team) => team.rank)).toEqual([1, 2]);
    const indebted = calculateMatchResults([teams[0]], [], [{ teamId: "alpha", amount: 1500 }]);
    expect(indebted[0].score).toBe(-1600);
  });
});
