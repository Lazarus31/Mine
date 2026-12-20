import test from "node:test";
import assert from "node:assert/strict";
import { partyKey, counterpartyAccount, transactionReason } from "./transaction-details.ts";

test("groups the same name and account across transaction directions", () => {
  const incoming = { type: "in" as const, person: " Test Person ", phone: "0911 234 567" };
  const outgoing = { type: "out" as const, person: "test person", phone: "0911234567" };
  assert.equal(partyKey(incoming), partyKey(outgoing));
  assert.notEqual(partyKey(incoming), partyKey({ ...outgoing, phone: "0921234567" }));
});

test("uses the counterparty account and displays the transaction reason", () => {
  assert.equal(counterpartyAccount({ type: "out" as const, account: "•••• 1111", destinationAccount: "•••• 2222" }), "•••• 2222");
  assert.equal(transactionReason({ type: "out", category: "Airtime", description: "Recharge" }), "Airtime");
  assert.equal(transactionReason({ type: "out", category: "Other", description: "Bank transfer" }), "Bank transfer");
});
