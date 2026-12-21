import test from "node:test";
import assert from "node:assert/strict";
import { partyKey, counterpartyAccount, transactionReason, groupTransactionsByPerson } from "./transaction-details.ts";

test("groups the same name and account across transaction directions", () => {
  const incoming = { type: "in" as const, person: " Test Person ", phone: "0911 234 567" };
  const outgoing = { type: "out" as const, person: "test person", phone: "0911234567" };
  assert.equal(partyKey(incoming), partyKey(outgoing));
  assert.notEqual(partyKey(incoming), partyKey({ ...outgoing, phone: "0921234567" }));
});

test("merges an accountless exact-name record when one account match is unambiguous", () => {
  const items = [
    { id: "a", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "Alex Smith", phone: "251911110001" },
    { id: "b", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Telebirr", person: " alex   smith " },
    { id: "c", type: "out" as const, amount: 40, date: "2026-12-04", provider: "Telebirr", person: "Alex Smith Jr", phone: "251911110001" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 2);
  assert.equal(groups.find(group => group.phone.endsWith("0001"))?.items.length, 2);
  assert.equal(groups.find(group => group.phone.endsWith("0001"))?.sent, 25);
  assert.equal(groups.find(group => group.name === "Alex Smith Jr")?.items.length, 1);
});

test("keeps same-name different-account records and ambiguous accountless records separate", () => {
  const items = [
    { id: "a", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "Alex Smith", phone: "251911110001" },
    { id: "b", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Telebirr", person: "Alex Smith" },
    { id: "c", type: "out" as const, amount: 30, date: "2026-12-03", provider: "Telebirr", person: "Alex Smith", phone: "251911110002" },
    { id: "d", type: "out" as const, amount: 40, date: "2026-12-04", provider: "Telebirr", person: "Alex Smith Jr", phone: "251911110001" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 4);
  assert.equal(groups.find(group => group.phone.endsWith("0001"))?.items.length, 1);
  assert.equal(groups.find(group => group.phone.endsWith("0002"))?.items.length, 1);
  assert.equal(groups.find(group => group.name === "Alex Smith Jr")?.items.length, 1);
});
test("does not merge people whose accounts share only the final four digits", () => {
  const items = [
    { id: "a", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "Alex Smith", phone: "251911110001" },
    { id: "b", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Telebirr", person: "Alex Smith", phone: "251922220001" },
    { id: "c", type: "out" as const, amount: 30, date: "2026-12-03", provider: "Telebirr", person: "Alex Smith", phone: "0911110001" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.items.length).sort(), [1, 2]);
});
test("uses the counterparty account and displays the transaction reason", () => {
  assert.equal(counterpartyAccount({ type: "out" as const, account: "•••• 1111", destinationAccount: "•••• 2222" }), "•••• 2222");
  assert.equal(transactionReason({ type: "out", category: "Airtime", description: "Recharge" }), "Airtime");
  assert.equal(transactionReason({ type: "out", category: "Other", description: "Bank transfer" }), "Bank transfer");
});
