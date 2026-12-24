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
    { id: "c", type: "out" as const, amount: 40, date: "2026-12-04", provider: "Telebirr", person: "Alex Jones", phone: "251911110001" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 2);
  assert.equal(groups.find(group => group.phone.endsWith("0001"))?.items.length, 2);
  assert.equal(groups.find(group => group.phone.endsWith("0001"))?.sent, 25);
  assert.equal(groups.find(group => group.name === "Alex Jones")?.items.length, 1);
});

test("groups exact same names across accounts while keeping similar names separate", () => {
  const items = [
    { id: "a", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "Alex Smith", phone: "251911110001" },
    { id: "b", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Telebirr", person: "Alex Smith" },
    { id: "c", type: "out" as const, amount: 30, date: "2026-12-03", provider: "Telebirr", person: "Alex Smith", phone: "251911110002" },
    { id: "d", type: "out" as const, amount: 40, date: "2026-12-04", provider: "Telebirr", person: "Alex Jones", phone: "251911110001" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 2);
  assert.equal(groups.find(group => group.name === "Alex Smith")?.items.length, 3);
  assert.equal(groups.find(group => group.name === "Alex Smith")?.sent, 55);
  assert.equal(groups.find(group => group.name === "Alex Jones")?.items.length, 1);
});
test("groups the same exact name even when phone formatting or accounts differ", () => {
  const items = [
    { id: "a", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "Alex Smith", phone: "251911110001" },
    { id: "b", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Telebirr", person: "Alex Smith", phone: "251922220001" },
    { id: "c", type: "out" as const, amount: 30, date: "2026-12-03", provider: "Telebirr", person: "Alex Smith", phone: "0911110001" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 3);
});

test("groups first and father's name across banks, keeps one readable label and preserves identifiers", () => {
  const items = [
    { id: "cbe", type: "in" as const, amount: 3000, date: "2026-12-03", provider: "Commercial Bank of Ethiopia", person: "ABENEZER ZERIHUN AWANO", phone: "2519****7903" },
    { id: "telebirr", type: "out" as const, amount: 250, date: "2026-12-13", provider: "Telebirr", person: "abenezer zerihun", phone: "•••• 2661" },
  ];
  const groups = groupTransactionsByPerson(items);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, "Abenezer Zerihun");
  assert.equal(groups[0].items.length, 2);
  assert.deepEqual(new Set(groups[0].identifiers), new Set(["2519****7903", "•••• 2661"]));
  assert.deepEqual(groups[0].aliasNames, ["ABENEZER ZERIHUN AWANO"]);
});

test("normalizes accents but does not merge different father names by a one-character typo", () => {
  const accentVariants = [
    { id: "a", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "José María" },
    { id: "b", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Commercial Bank of Ethiopia", person: "JOSE MARIA" },
  ];
  assert.equal(groupTransactionsByPerson(accentVariants).length, 1);

  const similarNames = [
    { id: "c", type: "in" as const, amount: 100, date: "2026-12-01", provider: "Telebirr", person: "Abebe Berhanu" },
    { id: "d", type: "out" as const, amount: 25, date: "2026-12-02", provider: "Commercial Bank of Ethiopia", person: "Abebe Berhanuu" },
  ];
  assert.equal(groupTransactionsByPerson(similarNames).length, 2);
});

test("uses the counterparty account and displays the transaction reason", () => {
  assert.equal(counterpartyAccount({ type: "out" as const, account: "•••• 1111", destinationAccount: "•••• 2222" }), "•••• 2222");
  assert.equal(transactionReason({ type: "out", category: "Airtime", description: "Recharge" }), "Airtime");
  assert.equal(transactionReason({ type: "out", category: "Other", description: "Bank transfer" }), "Bank transfer");
});
