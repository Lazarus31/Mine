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

test("groupTransactionsByPerson merges case variants and preserves chronological order", () => {
  const items = [
    makeTx("tx-2", "  ABebe   Alemu ", 500, "out", "2026-12-10", "14:00", { phone: "+251911000001" }),
    makeTx("tx-1", "Abebe Alemu", 200, "in", "2026-12-08", "09:15", { phone: "+251922000002" }),
    makeTx("tx-3", "abebe alemu", 150, "out", "2026-12-12", "18:30"),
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
  assert.deepEqual(thread.aliasNames, []);
  assert.equal(thread.identifiers?.length, 2);
});

test("merges first and father names across banks and keeps distinct names separate", () => {
  const items = [
    makeTx("a", "Abenezer Zerihun", 10, "in", "2026-12-01", "10:00", { provider: "Telebirr" }),
    makeTx("b", "abenezer   zerihun", 20, "out", "2026-12-02", "11:00", { provider: "Commercial Bank of Ethiopia" }),
    makeTx("c", "Abenezer Getachew", 30, "out", "2026-12-03", "12:00", { provider: "Bank of Abyssinia" }),
    makeTx("d", "Abenézer Zerihun", 40, "in", "2026-12-04", "13:00"),
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 2);
  assert.equal(groups.find(group => group.key === "abenezer zerihun")?.items.length, 3);
});

test("merges a third name when first and father's names match exactly", () => {
  const items = [
    makeTx("a", "ABENEZER ZERIHUN AWANO", 10, "in", "2026-12-01", "10:00", { provider: "Commercial Bank of Ethiopia" }),
    makeTx("b", "abenezer zerihun", 20, "out", "2026-12-02", "11:00"),
  ];
  assert.equal(groupTransactionsByPerson(items).length, 1);
  assert.equal(groupTransactionsByPerson(items)[0].items.length, 2);
});

test("keeps manually separated people distinct even when first and father names match", () => {
  const items = [
    makeTx("a", "Alex Smith", 10, "in", "2026-12-01", "10:00"),
    makeTx("b", "Alex Smith Jr", 20, "out", "2026-12-02", "11:00", { personGroupId: "separate" }),
  ];
  assert.equal(groupTransactionsByPerson(items).length, 2);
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
