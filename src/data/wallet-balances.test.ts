import assert from "node:assert/strict";
import test from "node:test";
import { effectiveWalletBalance } from "./wallet-balances.ts";
import { getAccountBalances, parseSms } from "./finance.ts";
import { selectWallets } from "./wallet-selection.ts";

test("a corrected balance persists until a later timestamped message", () => {
  const correction = { amount: 1281.70, updatedAt: 2000 };
  assert.deepEqual(effectiveWalletBalance(4281.70, correction, 1000), { balance: 1281.70, manualBalance: true });
  assert.deepEqual(effectiveWalletBalance(4281.70, correction), { balance: 1281.70, manualBalance: true });
  assert.deepEqual(effectiveWalletBalance(900, correction, 3000), { balance: 900, manualBalance: false });
  assert.equal(effectiveWalletBalance(200, { amount: 0, updatedAt: 2000 }).balance, 0);
});

test("balances from messages in the same minute use seconds", () => {
  const result = getAccountBalances([
    { id: "old", provider: "Telebirr", balance: 4281.70, date: "2026-12-20", time: "11:42:01" },
    { id: "new", provider: "Telebirr", balance: 1281.70, date: "2026-12-20", time: "11:42:59" },
  ]);
  assert.equal(result.accounts[0].balance, 1281.70);
  assert.equal(result.accounts[0].sourceId, "new");
});

test("transaction time wins over a later import timestamp when choosing a balance", () => {
  const result = getAccountBalances([
    { id: "later-transaction", provider: "Telebirr", balance: 1281.70, date: "2026-12-20", time: "11:42:59", timestamp: 1766260000000 },
    { id: "older-transaction-imported-later", provider: "Telebirr", balance: 4281.70, date: "2026-12-20", time: "11:42:01", timestamp: 1766261000000 },
  ]);
  assert.equal(result.accounts[0].balance, 1281.70);
  assert.equal(result.accounts[0].sourceId, "later-transaction");
});
test("a wallet correction changes the total without changing the transaction", () => {
  const item = parseSms("You have transferred ETB 200 to Genet Girma (2519****6210). Your current E-Money Account balance is ETB 4281.70. Thank you for using telebirr.");
  assert.ok(item);
  const result = selectWallets([item], {}, [{ id: "wallet", provider: "Telebirr", accountNumber: "251952474336", accountName: "Telebirr", holderName: "", useUnidentifiedBalance: true }], { "Telebirr|4336": { amount: 1281.70, updatedAt: Date.now() } });
  assert.equal(result.total, 1281.70);
  assert.equal(result.confirmed[0].manualBalance, true);
  assert.equal(item.balance, 4281.70);
});
