import test from "node:test";
import assert from "node:assert/strict";
import { parseSms } from "./finance.ts";
import { dayOffset, debtReminderDates, emptyPlanning, planningAlerts, remainingDebt, spendingProgress } from "./planning.ts";

test("repayment reminders cover upcoming, overdue, and settled debts", () => {
  const debt = { id: "d1", person: "Alex", direction: "lent" as const, amount: 100, repaid: 25, dueDate: "2026-12-23" };
  const data = { ...emptyPlanning(), debts: [debt] };
  assert.equal(remainingDebt(debt), 75);
  assert.equal(dayOffset("2026-12-31", 1), "2027-01-01");
  assert.deepEqual(debtReminderDates(debt, "2026-12-19"), [
    { stage: "soon", date: "2026-12-20" }, { stage: "overdue", date: "2026-12-24" },
  ]);
  assert.equal(planningAlerts(data, [], "2026-12-20")[0].severity, "soon");
  assert.equal(planningAlerts(data, [], "2026-12-24")[0].severity, "overdue");
  assert.deepEqual(planningAlerts({ ...data, debts: [{ ...debt, repaid: 100 }] }, [], "2026-12-24"), []);
});

test("daily withdrawal cap only counts cash withdrawal transactions", () => {
  const withdrawal = parseSms("CBE: ETB 300.00 withdrawn as cash on 20/12/2026.");
  const payment = parseSms("CBE: ETB 500.00 paid to Test Market on 20/12/2026.");
  assert.ok(withdrawal && payment);
  const result = spendingProgress([
    { ...withdrawal, date: "2026-12-20" },
    { ...payment, date: "2026-12-20" },
  ], { daily: 400, monthly: null }, "2026-12-20");
  assert.equal(result.find(row => row.period === "daily")?.spent, 300);
});
test("limits count actual outgoing totals, exclude own transfers and demo, and deduplicate by period", () => {
  const base = parseSms("Telebirr: You have transferred ETB 200 to Test Person (2519****6210). Your current balance is ETB 1000. Thank you for using telebirr.");
  assert.ok(base);
  const items = [{ ...base, date: "2026-12-20", category: "Cash withdrawals", totalAmount: 202 },
    { ...base, date: "2026-12-19", category: "Cash withdrawals", amount: 50 },
    { ...base, date: "2026-12-20", isOwnTransfer: true },
    { ...base, date: "2026-12-20", demo: true }];
  const limits = { daily: 250, monthly: 240 };
  assert.deepEqual(spendingProgress(items, limits, "2026-12-20").map(row => row.spent), [202, 252]);
  assert.deepEqual(planningAlerts({ ...emptyPlanning(), limits }, items, "2026-12-20").map(a => a.severity), ["near", "exceeded"]);
});
