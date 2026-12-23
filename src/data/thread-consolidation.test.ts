import assert from "node:assert/strict";
import test from "node:test";
import type { Transaction } from "../models.ts";
import { groupTransactionsByPerson, normalizeContactName, searchConsolidatedPeople } from "./transaction-details.ts";

const makeTx = (id: string, person: string, amount: number, type: "in" | "out", date: string, time: string, extra: Partial<Transaction> = {}): Transaction => ({
  id,
  person,
  amount,
  type,
  provider: "Telebirr",
  date,
  time,
  ...extra,
});

test("normalizeContactName trims, collapses spaces, lowercases, and strips diacritics", () => {
  assert.equal(normalizeContactName("  José   Álvarez  "), "jose alvarez");
  assert.equal(normalizeContactName("ABebe   ALEMU"), "abebe alemu");
  assert.equal(normalizeContactName("abebe alemu"), "abebe alemu");
});

test("groupTransactionsByPerson merges strictly by normalized name with aliasNames and chronological order", () => {
  const items = [
    makeTx("tx-2", "  ABebe   Alemu ", 500, "out", "2026-12-10", "14:00", { phone: "+251911000001" }),
    makeTx("tx-1", "Abebe Alemu", 200, "in", "2026-12-08", "09:15", { phone: "+251922000002" }),
    makeTx("tx-3", "abébe alemu", 150, "out", "2026-12-12", "18:30"),
  ];
  const threads = groupTransactionsByPerson(items);
  assert.equal(threads.length, 1);

  const thread = threads[0];
  assert.equal(thread.key, "abebe alemu");
  assert.deepEqual(thread.items.map((item) => item.id), ["tx-1", "tx-2", "tx-3"]);
  assert.equal(thread.received, 200);
  assert.equal(thread.sent, 650);
  assert.equal(thread.latestDate, "2026-12-12");
  assert.ok(thread.latestSnippet?.includes("150.00"));
  assert.ok((thread.rawNames || []).length >= 2);
  assert.ok((thread.aliasNames || []).length >= 1);
});

test("searchConsolidatedPeople returns one consolidated thread per normalized name", () => {
  const items = [
    makeTx("tx-1", "Hana Bekele", 100, "out", "2026-12-01", "10:00", { description: "Coffee" }),
    makeTx("tx-2", "hana   bekele", 250, "in", "2026-12-02", "11:00", { description: "Lunch refund" }),
    makeTx("tx-3", "Mekdes Tadesse", 400, "out", "2026-12-03", "12:00", { description: "Books" }),
  ];

  const byName = searchConsolidatedPeople(items, "HANA BEKELE");
  assert.equal(byName.length, 1);
  assert.equal(byName[0].matchCount, 2);

  const byReason = searchConsolidatedPeople(items, "coffee");
  assert.equal(byReason.length, 1);
  assert.equal(byReason[0].key, "hana bekele");
  assert.equal(byReason[0].matchCount, 1);
});
