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
  const excludedOnly = selectWallets(items, { [walletKey(provider, "•••• 7261")]: false });
  assert.equal(excludedOnly.total, 10983.44);
});

test("confirming a wallet preserves its latest balance", () => {
  const item = credit("7988", 100);
  const selection = selectWallets([item], { [walletKey(item.provider, item.account)]: true });
  assert.equal(selection.total, 100);
});

test("identifies a single owner's wallet from either transfer direction", () => {
  const incoming = credit("4567", 900);
  const outgoing = parseSms("You have transferred ETB 100 from account 1********4567 to account 1********1234 (Recipient). Your current balance is ETB 800. Thanks for Banking with CBE.");
  assert.ok(outgoing);
  const selection = selectWallets([incoming, outgoing], {});
  assert.equal(selection.confirmed.length, 1);
  assert.equal(selection.confirmed[0].account, "•••• 4567");
  assert.equal(selection.pending.length, 0);
});

test("does not infer ownership from a counterparty or a record without message evidence", () => {
  const item = parseSms("You have received ETB 100 from account 1********1234 (Sender). Your current balance is ETB 900. Thanks for Banking with CBE.");
  assert.ok(item);
  const legacy = { ...item, account: "•••• 1234", original: "" };
  const selection = selectWallets([legacy], {});
  assert.equal(selection.total, 0);
  assert.equal(selection.pending.length, 1);
});

test("identifies a mobile wallet balance without treating the recipient phone as the wallet", () => {
  const item = parseSms("You have transferred ETB 200 to Genet Girma (2519****6210). Your current E-Money Account balance is ETB 1281.70. Thank you for using telebirr.");
  assert.ok(item);
  const selection = selectWallets([item], {});
  assert.equal(selection.confirmed.length, 1);
  assert.equal(selection.confirmed[0].account, "");
  assert.equal(selection.total, 1281.70);
});

test("reads an explicitly named Telebirr owner number", () => {
  const item = parseSms("Your Telebirr mobile number is 251952474336. You have received ETB 150 from Genet Girma (2519****6210). Your current E-Money Account balance is ETB 1695.70. Thank you for using telebirr.");
  assert.ok(item);
  const selection = selectWallets([item], {});
  assert.equal(selection.confirmed[0].account, "•••• 4336");
  assert.equal(selection.confirmed[0].displayNumber, "251952474336");
});

test("uses the explicitly named owner even when a sender phone appears first", () => {
  const item = parseSms("You have received ETB 150 from Genet Girma (251911116210). Your Telebirr mobile number is 251952474336. Your current E-Money Account balance is ETB 1695.70. Thank you for using telebirr.");
  assert.ok(item);
  const selection = selectWallets([item], {});
  assert.equal(selection.confirmed[0].displayNumber, "251952474336");
});

test("offers an airtime number for confirmation without assuming ownership", () => {
  const item = parseSms("You have recharged ETB 10.00 airtime for 251952474336 on 17/12/2026 19:35:07. Your current balance is ETB 1,483.70. Thank you for using telebirr.");
  assert.ok(item);
  const selection = selectWallets([item], {});
  assert.equal(selection.confirmed[0].account, "");
  assert.equal(selection.suggestions["Telebirr|"], "•••• 4336");
  const confirmed = selectWallets([item], { "Telebirr|4336": true });
  assert.equal(confirmed.confirmed[0].account, "•••• 4336");
  assert.equal(confirmed.confirmed[0].displayNumber, "251952474336");
  assert.equal(confirmed.total, 1483.70);
  const excluded = selectWallets([item], { "Telebirr|4336": false });
  assert.equal(excluded.total, 0);
  assert.equal(excluded.excluded.length, 1);
});

test("does not suggest a recipient or choose between different recharge numbers", () => {
  const transfer = parseSms("You have transferred ETB 200 to Genet Girma (2519****6210). Your current E-Money Account balance is ETB 1281.70. Thank you for using telebirr.");
  const recharge = (phone: string) => parseSms("You have recharged ETB 10 airtime for " + phone + ". Your current balance is ETB 1000. Thank you for using telebirr.");
  const a = recharge("251952474336");
  const b = recharge("251911112222");
  assert.ok(transfer && a && b);
  assert.deepEqual(selectWallets([transfer], {}).suggestions, {});
  assert.deepEqual(selectWallets([a, b], {}).suggestions, {});
});
