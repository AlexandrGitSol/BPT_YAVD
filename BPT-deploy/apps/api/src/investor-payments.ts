import { Prisma } from "@prisma/client";

export async function payInvestors(tx: Prisma.TransactionClient, sessionId: string, quarter: number) {
  const setting = await tx.serviceSetting.findUnique({
    where: { sessionId_key: { sessionId, key: "investorCyclePayment" } },
  });
  const amount = typeof setting?.value === "number" ? setting.value : 20_000;
  // Only newly inserted receipts may increase balances, including during clock recovery.
  await tx.$executeRaw`
    WITH receipts AS (
      INSERT INTO investor_payments (session_id, number, quarter, amount)
      SELECT session_id, number, ${quarter}::int, ${amount}::int
      FROM investor_accounts WHERE session_id = ${sessionId}::uuid
      ON CONFLICT DO NOTHING
      RETURNING session_id, number, amount
    )
    UPDATE investor_accounts AS account SET balance = account.balance + receipts.amount
    FROM receipts WHERE account.session_id = receipts.session_id AND account.number = receipts.number
  `;
}
