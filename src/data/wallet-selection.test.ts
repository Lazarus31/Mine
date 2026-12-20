import assert from "node:assert/strict";
import test from "node:test";
import { parseSms } from "./finance.ts";
import { selectWallets, walletKey } from "./wallet-selection.ts";

function credit(lastFour: string, balance: number) {
  const item = parseSms("You have received ETB 100 from account 1********1234 (Sender) to your account 1********" +
    lastFour + ". Your current balance is ETB " + balance + ". Thanks for Banking with CBE.");
  assert.ok(item);
  return item;
}

test("unconfirmed CBE accounts do not affect totals and excluded accounts stay excluded", () => {
  const items = [credit("7988", 10983.44), credit("7261", 24233.31)];
  const initial = selectWallets(items, {});
  assert.equal(initial.pending.length, 2);
  assert.equal(initial.total, 0);
  const provider = "Commercial Bank of Ethiopia";
  const decisions = {
    [walletKey(provider, "•••• 7988")]: true,
    [walletKey(provider, "•••• 7261")]: false,
  };
  const selected = selectWallets(items, decisions);
  assert.equal(selected.total, 10983.44);
  assert.equal(selected.confirmed.length, 1);
  assert.equal(selected.excluded.length, 1);
  assert.equal(selected.pending.length, 0);
});

test("confirming a wallet preserves its latest balance", () => {
  const item = credit("7988", 100);
  const selection = selectWallets([item], { [walletKey(item.provider, item.account)]: true });
  assert.equal(selection.total, 100);
});
