import test from "node:test";
import assert from "node:assert/strict";
import { buildAnalytics } from "./analytics.ts";
import { cashFlowAmount, getTransactionFee, parseSms, refreshTransactionMeaning } from "./finance.ts";
import { isStandaloneBankFee, transactionMeaning } from "./transaction-meaning.ts";
import type { Transaction } from "../models.ts";

test("recognizes standalone bank charges without treating transfer fees as the whole payment", () => {
  const charge = "CBE: Your account was debited ETB 10.00 for a bank fee.";
  assert.equal(isStandaloneBankFee(charge), true);
  assert.equal(transactionMeaning(charge, "out").category, "Bank fees");
  const parsed = parseSms(charge);
  assert.ok(parsed);
  assert.equal(cashFlowAmount(parsed), 10);
  assert.equal(isStandaloneBankFee("CBE: Your account was debited ETB 10.00 for bank fees."), true);
  assert.equal(isStandaloneBankFee("Telebirr: You have transferred ETB 50.00 to Alex. The service fee is ETB 2.00."), false);
});

test("shows only funded categories and allocates charges once", () => {
  const base: Transaction = { id: "a", provider: "Telebirr", type: "out", amount: 100, fee: 2, category: "Transfers", date: "2026-12-20" };
  const items: Transaction[] = [base,
    { ...base, id: "b", amount: 5, fee: 0, category: "Bank fees", description: "Bank fee" },
    { ...base, id: "c", amount: 50, fee: 0, type: "in", category: "Deposits" },
    { ...base, id: "d", isOwnTransfer: true },
    { ...base, id: "e", date: "2026-11-01" },
  ];
  const result = buildAnalytics(items, "This month", "2026-12-21");
  assert.deepEqual(result.totals, { in: 50, out: 107 });
  assert.equal(result.fees, 2);
  assert.equal(result.feeTransactionCount, 1);
  assert.deepEqual(result.groups.map(group => group.name).sort(), ["Bank fees", "Deposits", "Transfers", "Uncategorized"]);
  assert.equal(result.groups.find(group => group.name === "Bank fees")?.outgoing, 2);
  assert.equal(result.groups.find(group => group.name === "Uncategorized")?.outgoing, 5);
});

test("a transfer with a 3000 birr total shows only its actual fee under Bank fees", () => {
  const transfer: Transaction = { id: "transfer", provider: "CBE", type: "out", amount: 2995, totalAmount: 3000, fee: 5, category: "Bank fees", description: "Bank transfer", date: "2026-12-20", original: "You transferred ETB 2995.00 to Alex (2519****0000). The transaction fee is ETB 5.00." };
  const result = buildAnalytics([transfer], "This month", "2026-12-21");
  assert.equal(result.totals.out, 3000);
  assert.equal(result.fees, 5);
  assert.equal(result.feeTransactionCount, 1);
  assert.equal(result.groups.find(group => group.name === "Transfers")?.outgoing, 2995);
  assert.equal(result.groups.find(group => group.name === "Bank fees")?.outgoing, 5);
});

test("does not count a miscategorized transfer principal as Bank fees", () => {
  const transfer: Transaction = { id: "legacy-transfer", provider: "CBE", type: "out", amount: 85000, category: "Bank fees", description: "Bank transfer", date: "2026-12-20" };
  const result = buildAnalytics([transfer], "This year", "2026-12-21");
  assert.equal(result.totals.out, 85000);
  assert.equal(result.fees, 0);
  assert.equal(result.feeTransactionCount, 0);
  assert.equal(result.groups.find(group => group.name === "Bank fees"), undefined);
  assert.equal(result.groups.find(group => group.name === "Transfers")?.outgoing, 85000);
});

test("ignores stale fee and total amounts when a legacy fee row has no source SMS", () => {
  const transfer: Transaction = { id: "unverified-fee", provider: "CBE", type: "out", amount: 85000, fee: 85000,
    totalAmount: 170000, category: "Bank fees", description: "Bank transfer", date: "2026-12-20" };
  const result = buildAnalytics([transfer], "This year", "2026-12-21");
  assert.equal(result.totals.out, 85000);
  assert.equal(result.fees, 0);
  assert.equal(result.groups.find(group => group.name === "Bank fees"), undefined);
});

test("keeps a CBE transfer principal out of Bank fees when its message mentions a transfer charge", () => {
  const original = "CBE: Your account was debited for a bank transfer to Yohannes with ETB 4,016.80. The transfer fee is ETB 0.61.";
  assert.equal(isStandaloneBankFee(original), false);
  const transfer: Transaction = { id: "cbe-transfer", provider: "CBE", type: "out", amount: 4016.8, totalAmount: 4017.41, fee: 0.61,
    category: "Bank fees", description: "Bank fee", person: "Yohannes", date: "2026-12-04", original };
  const result = buildAnalytics([transfer], "This year", "2026-12-21");
  assert.equal(result.totals.out, 4017.41);
  assert.equal(result.fees, 0.61);
  assert.equal(result.groups.find(group => group.name === "Transfers")?.outgoing, 4016.8);
  assert.equal(result.groups.find(group => group.name === "Bank fees")?.outgoing, 0.61);
});

test("classifies a CBE debit with amount-before-recipient as a transfer, not its fee", () => {
  const original = "CBE: Your account was debited ETB 6,024.15 to Fana Gebreanenia Weldeslassie for a bank transfer. The bank transfer fee is ETB 0.61.";
  assert.equal(isStandaloneBankFee(original), false);
  const transfer: Transaction = { id: "cbe-debit-order", provider: "CBE", type: "out", amount: 6024.15,
    totalAmount: 6024.76, fee: 0.61, category: "Bank fees", description: "Bank fee", person: "Fana Gebreanenia Weldeslassie",
    date: "2026-12-04", original };
  const result = buildAnalytics([transfer], "This year", "2026-12-21");
  assert.equal(result.fees, 0.61);
  assert.equal(result.groups.find(group => group.name === "Transfers")?.outgoing, 6024.15);
  assert.equal(result.groups.find(group => group.name === "Bank fees")?.outgoing, 0.61);
});

test("recognizes bank fees only in the 0 to 25 ETB range", () => {
  const valid = parseSms("CBE: Your account was debited ETB 25.00 for a bank fee.");
  const oversized = parseSms("CBE: Your account was debited ETB 26.00 for a bank fee.");
  assert.equal(valid?.category, "Bank fees");
  assert.equal(oversized?.category, "Uncategorized");
  assert.equal(oversized?.fee, 0);
  assert.equal(oversized?.feeBreakdown.serviceCharge, 0);

  const transferText = "CBE: Your account was debited for a bank transfer to Hana with ETB 1,000.00. The transfer fee is ETB 30.00.";
  assert.equal(getTransactionFee(transferText), 0);
  assert.equal(parseSms(transferText)?.fee, 0);
  const invalidFee = { ...oversized!, id: "oversized-standalone-fee", date: "2026-12-20" };
  const legacyTransfer: Transaction = { id: "oversized-saved-fee", provider: "CBE", type: "out", amount: 1000,
    totalAmount: 1030, fee: 30, category: "Transfers", description: "Bank transfer", date: "2026-12-20" };
  const result = buildAnalytics([invalidFee, legacyTransfer], "This month", "2026-12-21");
  assert.equal(result.fees, 0);
  assert.equal(result.feeTransactionCount, 0);
  assert.equal(result.groups.find(group => group.name === "Bank fees"), undefined);
  assert.equal(result.groups.find(group => group.name === "Uncategorized")?.outgoing, 26);
});

test("repairs saved transfer fee and total amounts from the original CBE message", () => {
  const original = "Dear Alex You have successfully transferred ETB 4,016.80 from account 1********7988 to account 1********7218 (Yohannes). Service charge of ETB 0.61 with total of ETB 4,017.41. Your current balance is ETB 2,280.27. Thanks for Banking with CBE.";
  const stale: Transaction = { id: "stale-cbe-transfer", provider: "CBE", type: "out", amount: 4016.8, fee: 4016.8, totalAmount: 8033.6,
    category: "Bank fees", description: "Bank fee", person: "Yohannes", date: "2026-12-04", original };
  const repaired = refreshTransactionMeaning(stale);
  assert.equal(repaired.fee, 0.61);
  assert.equal(repaired.totalAmount, 4017.41);
  assert.equal(repaired.category, "Transfers");
});
