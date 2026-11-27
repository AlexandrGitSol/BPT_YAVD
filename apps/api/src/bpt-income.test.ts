import { describe, expect, it } from "vitest";
import { calculateCycleIncome } from "./bpt-income.js";

describe("BPT cycle income", () => {
  const assets = [
    { id: "park", teamId: "a", code: "PARK", quantity: 1, firstProductionQuarter: 2, netIncome: -100, listedIncome: 0 },
    { id: "house", teamId: "a", code: "HOUSE", quantity: 2, firstProductionQuarter: 2, netIncome: 1300, listedIncome: 1500 },
    { id: "cafe", teamId: "a", code: "CAFE", quantity: 1, firstProductionQuarter: 2, netIncome: 1800, listedIncome: 2000 },
  ];
  it("waits until next cycle and applies park to one house and one cafe", () => {
    expect(calculateCycleIncome(assets, [], 1).size).toBe(0);
    expect(calculateCycleIncome(assets, [], 2).get("a")).toBe(5300);
  });
  it("applies a patent to one building after registration", () => {
    const patents = [{ ownedObjectId: "cafe", registeredQuarter: 2, duration: 2, coefficientBasisPoints: 15000 }];
    expect(calculateCycleIncome(assets, patents, 2).get("a")).toBe(5300);
    expect(calculateCycleIncome(assets, patents, 3).get("a")).toBe(6300);
    expect(calculateCycleIncome(assets, patents, 5).get("a")).toBe(5300);
  });
  it("adds supply from the next cycle using listed income before utilities", () => {
    const linked = [...assets, { id: "food", teamId: "b", code: "FOOD_PLANT", quantity: 1, firstProductionQuarter: 2, netIncome: 2200, listedIncome: 2500 }];
    const supplies = [{ sourceAssetId: "food", targetAssetId: "cafe", targetUnitIndex: 1, startsQuarter: 3, endsQuarter: null, duration: 2 }];
    expect(calculateCycleIncome(linked, [], 2, supplies).get("a")).toBe(5300);
    expect(calculateCycleIncome(linked, [], 3, supplies).get("a")).toBe(6300);
    expect(calculateCycleIncome(linked, [], 4, supplies).get("a")).toBe(6300);
    expect(calculateCycleIncome(linked, [], 5, supplies).get("a")).toBe(5300);
    expect(calculateCycleIncome(linked, [], 3, supplies).get("b")).toBe(2200);
  });
  it("does not stack a patent and supply on the same building", () => {
    const linked = [...assets, { id: "food", teamId: "b", code: "FOOD_PLANT", quantity: 1, firstProductionQuarter: 2, netIncome: 2200, listedIncome: 2500 }];
    const supplies = [{ sourceAssetId: "food", targetAssetId: "cafe", targetUnitIndex: 1, startsQuarter: 3, endsQuarter: null, duration: 2 }];
    expect(calculateCycleIncome(linked, [{ ownedObjectId: "cafe", registeredQuarter: 2, duration: 2, coefficientBasisPoints: 15000 }], 3, supplies).get("a")).toBe(6300);
  });
  it("applies each park to at most one own house and one own cafe", () => {
    const many = [
      { id: "p1", teamId: "a", code: "PARK", quantity: 2, firstProductionQuarter: 2, netIncome: -100, listedIncome: 0 },
      { id: "h1", teamId: "a", code: "HOUSE", quantity: 3, firstProductionQuarter: 2, netIncome: 1300, listedIncome: 1500 },
      { id: "c1", teamId: "a", code: "CAFE", quantity: 1, firstProductionQuarter: 2, netIncome: 1800, listedIncome: 2000 },
      { id: "h2", teamId: "b", code: "HOUSE", quantity: 1, firstProductionQuarter: 2, netIncome: 1300, listedIncome: 1500 },
    ];
    expect(calculateCycleIncome(many, [], 2).get("a")).toBe(7000);
    expect(calculateCycleIncome(many, [], 2).get("b")).toBe(1300);
    expect(calculateCycleIncome(many, [], 1).size).toBe(0);
  });
  it("does not bonus an inactive factory or an incompatible service", () => {
    const linked = [...assets, { id: "food", teamId: "b", code: "FOOD_PLANT", quantity: 1, firstProductionQuarter: 4, netIncome: 2200, listedIncome: 2500 }];
    const supplies = [{ sourceAssetId: "food", targetAssetId: "cafe", targetUnitIndex: 1, startsQuarter: 3, endsQuarter: null, duration: 2 }, { sourceAssetId: "food", targetAssetId: "house", targetUnitIndex: 1, startsQuarter: 3, endsQuarter: null, duration: 2 }];
    expect(calculateCycleIncome(linked, [], 3, supplies).get("a")).toBe(5300);
    expect(calculateCycleIncome(linked, [], 4, supplies).get("a")).toBe(6300);
  });
});
