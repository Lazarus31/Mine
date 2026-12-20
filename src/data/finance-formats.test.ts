import test from "node:test";
import assert from "node:assert/strict";
import { parseSms as parseRaw } from "./finance.ts";

function parseSms(input: Parameters<typeof parseRaw>[0]) {
  const transaction = parseRaw(input);
  assert.ok(transaction, "Expected a recognized transaction");
  return transaction;
}

test("extracts CBE account sender and debit beneficiary", () => {
  const incoming = parseSms("You have received ETB 10,000.00 from account 1********7367 (Test Sender) to your account 1********7988. Your current balance is ETB 10,983.44. Thanks for Banking with CBE.");
  assert.equal(incoming.person, "Test Sender");
  assert.equal(incoming.amount, 10000);
  const debit = parseSms("Your Account 1********7988 has been debited for Test University with ETB 335. Your Current Balance is ETB 1254.66. Thank you for Banking with CBE!");
  assert.equal(debit.person, "Test University");
  assert.equal(debit.type, "out");
});

test("extracts Telebirr recipient without categorizing the footer as utilities", () => {
  const transaction = parseSms("You have transferred ETB 200.00 to Test Recipient (0967****12) on 17/12/2026 18:20:08. Your transaction number is DLH8P9HL42. The service fee is ETB 1.74 and 15% VAT on the service fee is ETB 0.26. Your current E-Money Account balance is ETB 1,493.70. Thank you for using telebirr Ethio telecom");
  assert.equal(transaction.person, "Test Recipient");
  assert.equal(transaction.fee, 2);
  assert.equal(transaction.category, "Transfers");
});
