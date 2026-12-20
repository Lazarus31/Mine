import assert from "node:assert/strict";
import test from "node:test";
import { parseSms, getAccountBalances, getOwnedAccountNumber } from "./finance.ts";

test("incoming CBE transfers use the destination as the owned wallet", () => {
  const incoming = parseSms("You have received ETB 10,000.00 from account 1********7367 (Test Sender) to your account 1********7988. Your current balance is ETB 10,983.44. Thanks for Banking with CBE.");
  assert.ok(incoming);
  assert.equal(incoming.account, "•••• 7988");
  assert.equal(incoming.sourceAccount, "•••• 7367");
  assert.equal(incoming.destinationAccount, "•••• 7988");
  const outgoing = parseSms("You have successfully transferred ETB 60.00 from account 1********7988 to account 1********3735 (Test Recipient). Your current balance is ETB 1,194.05. Thanks for Banking with CBE.");
  assert.ok(outgoing);
  assert.equal(outgoing.account, "•••• 7988");
  assert.equal(outgoing.destinationAccount, "•••• 3735");
  const balances = getAccountBalances([incoming, outgoing]);
  assert.equal(balances.accounts.length, 1);
  assert.equal(balances.accounts[0].account, "•••• 7988");
});

test("repairs old incoming account attribution and avoids guessing missing destinations", () => {
  assert.equal(getOwnedAccountNumber({ type: "in", account: "•••• 7367", original: "Received ETB 100 from account 1********7367 (Sender) to your account 1********7988." }), "1********7988");
  assert.equal(getOwnedAccountNumber({ type: "in", account: "•••• 7367", original: "Received ETB 100 from account 1********7367 (Sender)." }), "");
});

test("an unidentified balance does not create a second wallet when a known one exists", () => {
  const balances = getAccountBalances([
    { provider: "Commercial Bank of Ethiopia", account: "•••• 7988", balance: 100, date: "2026-12-01" },
    { provider: "Commercial Bank of Ethiopia", balance: 90, date: "2026-12-02" },
  ]);
  assert.equal(balances.accounts.length, 1);
  assert.equal(balances.accounts[0].account, "•••• 7988");
});
