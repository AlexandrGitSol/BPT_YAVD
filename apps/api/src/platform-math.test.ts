import { describe, expect, it } from "vitest";
import { canAfford, clampBalance, investmentReturn, isValidServiceCode, loanTotalDue, normalizeDecision } from "./platform-math.js";

describe("loanTotalDue", () => {
  it("returns principal when rate is zero", () => {
    expect(loanTotalDue(50_000, 0, 3)).toBe(50_000);
  });

  it("adds simple interest per quarter", () => {
    // 50 000 ₽, 10% за цикл, 3 цикла → 65 000 ₽
    expect(loanTotalDue(50_000, 1000, 3)).toBe(65_000);
  });

  it("rounds fractional interest", () => {
    expect(loanTotalDue(1_000, 333, 1)).toBe(1_033);
  });

  it("rejects invalid principal", () => {
    expect(() => loanTotalDue(0, 1000, 3)).toThrow();
    expect(() => loanTotalDue(-100, 1000, 3)).toThrow();
    expect(() => loanTotalDue(1.5, 1000, 3)).toThrow();
  });

  it("rejects invalid quarters", () => {
    expect(() => loanTotalDue(1000, 1000, 0)).toThrow();
    expect(() => loanTotalDue(1000, 1000, -1)).toThrow();
  });

  it("rejects negative rate", () => {
    expect(() => loanTotalDue(1000, -1, 1)).toThrow();
  });
});

describe("investmentReturn", () => {
  it("defaults to 20% per cycle", () => {
    expect(investmentReturn(10_000)).toBe(2_000);
  });

  it("supports a custom rate", () => {
    expect(investmentReturn(10_000, 1000)).toBe(1_000);
  });

  it("rejects negative amounts", () => {
    expect(() => investmentReturn(-1)).toThrow();
  });
});

describe("isValidServiceCode", () => {
  it("accepts six character codes", () => {
    expect(isValidServiceCode("ABC234")).toBe(true);
    expect(isValidServiceCode("abc234")).toBe(true);
    expect(isValidServiceCode("  ABC234  ")).toBe(true);
  });

  it("rejects wrong lengths", () => {
    expect(isValidServiceCode("ABC23")).toBe(false);
    expect(isValidServiceCode("ABC2345")).toBe(false);
  });

  it("rejects non-string input", () => {
    expect(isValidServiceCode(123456)).toBe(false);
    expect(isValidServiceCode(null)).toBe(false);
  });

  it("rejects ambiguous characters", () => {
    expect(isValidServiceCode("ABC0O1")).toBe(false);
  });
});

describe("normalizeDecision", () => {
  it("uppercases and validates", () => {
    expect(normalizeDecision("approve", ["APPROVE", "REJECT"])).toBe("APPROVE");
  });

  it("throws on unsupported value", () => {
    expect(() => normalizeDecision("maybe", ["APPROVE", "REJECT"])).toThrow();
  });

  it("throws on non-string", () => {
    expect(() => normalizeDecision(1, ["APPROVE"])).toThrow();
  });
});

describe("balance guards", () => {
  it("canAfford respects the balance", () => {
    expect(canAfford(1000, 1000)).toBe(true);
    expect(canAfford(1000, 1001)).toBe(false);
    expect(canAfford(1000, -5)).toBe(true);
  });

  it("clampBalance keeps values inside int32", () => {
    expect(clampBalance(0)).toBe(true);
    expect(clampBalance(2_147_483_647)).toBe(true);
    expect(clampBalance(-1)).toBe(false);
    expect(clampBalance(2_147_483_648)).toBe(false);
  });
});
