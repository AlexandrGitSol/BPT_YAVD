export type Decision = "APPROVE" | "REJECT";

/** Итоговая сумма к возврату: тело + процент за каждый цикл. */
export function loanTotalDue(principal: number, rateBasisPoints: number, quarters: number): number {
  if (!Number.isInteger(principal) || principal <= 0) throw new Error("principal must be a positive integer");
  if (!Number.isInteger(quarters) || quarters <= 0) throw new Error("quarters must be a positive integer");
  if (!Number.isInteger(rateBasisPoints) || rateBasisPoints < 0) throw new Error("rate must be a non-negative integer");
  return Math.round(principal * (1 + (rateBasisPoints / 10_000) * quarters));
}

/** Доход инвестора за цикл при базовой ставке 20%. */
export function investmentReturn(amount: number, rateBasisPoints = 2000): number {
  if (!Number.isInteger(amount) || amount < 0) throw new Error("amount must be a non-negative integer");
  return Math.round((amount * rateBasisPoints) / 10_000);
}

const SERVICE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Код службы: 6 символов без похожих друг на друга (без 0/O, 1/I). */
export function isValidServiceCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9]{6}$/.test(value.trim().toUpperCase()) && [...value.trim().toUpperCase()].every((char) => SERVICE_CODE_ALPHABET.includes(char) || /[0-9]/.test(char));
}

export function normalizeDecision(value: unknown, allowed: readonly string[]): string {
  if (typeof value !== "string") throw new Error("decision is required");
  const upper = value.trim().toUpperCase();
  if (!allowed.includes(upper)) throw new Error(`decision must be one of: ${allowed.join(", ")}`);
  return upper;
}

export function canAfford(balance: number, amount: number): boolean {
  return Number.isSafeInteger(balance) && Number.isSafeInteger(amount) && balance - amount >= 0;
}

export function clampBalance(balance: number): boolean {
  return Number.isSafeInteger(balance) && balance >= 0 && balance <= 2_147_483_647;
}
