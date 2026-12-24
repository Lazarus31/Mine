import test from "node:test";
import assert from "node:assert/strict";
import { buildAnalytics } from "./analytics.ts";
import { cashFlowAmount, parseSms } from "./finance.ts";
import { isStandaloneBankFee, transactionMeaning } from "./transaction-meaning.ts";
import type { Transaction } from "../models.ts";

test("recognizes standalone bank charges without treating transfer fees as the whole payment", () => {
  const charge = "CBE: Your account was debited ETB 10.00 for a bank fee.";
  assert.equal(isStandaloneBankFee(charge), true);
  assert.equal(transactionMeaning(charge, "out").category, "Bank fees");
  const parsed = parseSms(charge);
  assert.ok(parsed);
  assert.equal(cashFlowAmount(parsed), 10);
  assert.equal(isStandaloneBankFee("Telebirr: You have transferred ETB 50.00 to Alex. The service fee is ETB 2.00."), false);
});

test("shows only funded categories and allocates charges once", () => {
  const base: Transaction = { id: "a", provider: "Telebirr", type: "out", amount: 100, fee: 2, category: "Transfers", date: "2026-12-20" };
  const items: Transaction[] = [base,
    { ...base, id: "b", amount: 5, fee: 0, category: "Bank fees" },
    { ...base, id: "c", amount: 50, fee: 0, type: "in", category: "Deposits" },
    { ...base, id: "d", isOwnTransfer: true },
    { ...base, id: "e", date: "2026-11-01" },
  ];
  const result = buildAnalytics(items, "This month", "2026-12-21");
  assert.deepEqual(result.totals, { in: 50, out: 107 });
  assert.equal(result.fees, 7);
  assert.deepEqual(result.groups.map(group => group.name).sort(), ["Bank fees", "Deposits", "Transfers"]);
  assert.equal(result.groups.find(group => group.name === "Bank fees")?.outgoing, 7);
});
