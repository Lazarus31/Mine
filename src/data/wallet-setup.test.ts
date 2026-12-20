import test from "node:test";
import assert from "node:assert/strict";
import type { AccountDetails } from "../models.ts";
import { parseSms } from "./finance.ts";
import { selectWallets } from "./wallet-selection.ts";
import { linkedManualAccount, normalizeWalletNumber } from "./wallet-setup.ts";

const account = (number: string, link = false): AccountDetails => ({
  id: number, provider: "Telebirr", accountNumber: number, accountName: "Wallet", holderName: "",
  useUnidentifiedBalance: link,
});

test("accepts complete numbers and rejects masked or invalid entries", () => {
  assert.equal(normalizeWalletNumber("+251 952 474 336"), "251952474336");
  assert.equal(normalizeWalletNumber("•••• 4336"), "");
  assert.equal(normalizeWalletNumber("123"), "");
  assert.equal(normalizeWalletNumber("1234abc5678"), "");
});

test("keeps manually entered wallets without inventing a balance", () => {
  const selected = selectWallets([], {}, [account("251952474336")]);
  assert.equal(selected.total, 0);
  assert.equal(selected.confirmed.length, 0);
  assert.equal(selected.manualOnly.length, 1);
});

test("links an unidentified balance only with explicit, unique confirmation", () => {
  const item = parseSms("You have transferred ETB 200 to Genet (2519****6210). Your current E-Money Account balance is ETB 1281.70. Thank you for using telebirr.");
  assert.ok(item);
  const saved = account("251952474336");
  assert.equal(selectWallets([item], {}, [saved]).confirmed[0].account, "");
  const linked = selectWallets([item], {}, [{ ...saved, useUnidentifiedBalance: true }]);
  assert.equal(linked.confirmed[0].account, "•••• 4336");
  assert.equal(linked.confirmed[0].displayNumber, "251952474336");
  assert.equal(linked.total, 1281.7);
  assert.equal(linkedManualAccount("Telebirr", [account("251952474336", true), account("251911112222", true)]), undefined);
});

test("uses complete owner numbers from messages when available", () => {
  const item = parseSms("You have received ETB 100 from account 100011112222 (Sender) to your account 1000739617988. Your current balance is ETB 900. Thanks for Banking with CBE.");
  assert.ok(item);
  assert.equal(selectWallets([item], {}).confirmed[0].displayNumber, "1000739617988");
});

test("discovers owner accounts even when the SMS has no balance", () => {
  const item = parseSms("CBE: You have received ETB 100 from account 100011112222 (Sender) to your account 1000739617988. Thanks for Banking with CBE.");
  assert.ok(item);
  const selected = selectWallets([item], {});
  assert.equal(selected.discovered[0].displayNumber, "1000739617988");
  assert.equal(selected.total, 0);
});
