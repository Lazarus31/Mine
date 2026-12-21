import test from "node:test";
import assert from "node:assert/strict";
import { parseSms, splitSmsText } from "./finance.ts";
import { selectWallets, attachLinkedWallets } from "./wallet-selection.ts";
import { transactionMeaning } from "./transaction-meaning.ts";

// Names and numbers are synthetic. The structure follows the supplied messages.
test("Telebirr messages distinguish transfer parties and recharge targets from the owner", () => {
  const outgoing = parseSms("Dear Alex You have transferred ETB 200.00 to Test Recipient (2519****6210) on 20/12/2026 11:42:00. Your transaction number is TESTOUT001. The service fee is ETB 1.74 and 15% VAT on the service fee is ETB 0.26. Your current E-Money Account balance is ETB 1,281.70. To download your payment information please click this link: https://example.com/receipt. Thank you for using telebirr Ethio telecom");
  const incoming = parseSms("Dear Alex You have received ETB 200.00 from Test Sender(2519****7039) on 08/12/2026 22:08:42. Your transaction number is TESTIN001. Your current E-Money Account balance is ETB 819.70. Thank you for using telebirr Ethio telecom");
  const recharge = parseSms("Dear Alex You have recharged ETB 5.00 airtime for 251911112222 on 14/12/2026 11:25:11. Your transaction number is TESTAIR001. Your current balance is ETB 640.70. Thank you for using telebirr Ethio telecom");
  assert.ok(outgoing && incoming && recharge);
  assert.equal(outgoing.receiver, "Test Recipient");
  assert.equal(outgoing.fee, 2);
  assert.equal(outgoing.feeBreakdown?.serviceCharge, 1.74);
  assert.equal(outgoing.feeBreakdown?.vat, 0.26);
  assert.equal(outgoing.ownerNameHint, "Alex");
  assert.equal(outgoing.balance, 1281.7);
  assert.equal(incoming.sender, "Test Sender");
  assert.equal(recharge.category, "Airtime");
  assert.equal(recharge.rechargeTargetNumber, "251911112222");
  for (const item of [outgoing, incoming, recharge]) assert.equal(item.account, "");
  assert.equal(selectWallets([outgoing, incoming, recharge], {}).total, 0);
  const saved = [{ id: "w", provider: "Telebirr", accountNumber: "251911112222", accountName: "Mine", holderName: "", useUnidentifiedBalance: true }];
  assert.equal(attachLinkedWallets([outgoing], saved)[0].account, "•••• 2222");
  assert.equal(attachLinkedWallets([outgoing, recharge], [], { "Telebirr|2222": true })[0].account, "•••• 2222");
});

test("incoming sender names stop before the destination phrase and retain the SMS transaction date", () => {
  const transaction = parseSms({
    senderId: "127",
    body: "Dear Alazar You have received ETB 3,000.00 from Commercial Bank of Ethiopia to your Telebirr account 2519****4336 on 03/12/2026 15:51:26. Your transaction number is DL332LX5VV. Your current E-Money Account balance is ETB 4,275.33. Thank you for using telebirr.",
  });

  assert.ok(transaction);
  assert.equal(transaction.provider, "Telebirr");
  assert.equal(transaction.person, "Commercial Bank of Ethiopia");
  assert.equal(transaction.category, "Transfers");
  assert.equal(transaction.description, "Money transfer");
  assert.equal(transaction.date, "2026-12-03");
  assert.equal(transaction.time, "15:51:26");
  assert.equal(transaction.balance, 4275.33);
});
test("CBE source, destination and debit purpose survive concatenated messages", () => {
  const transfer = "Dear Alex You have successfully transferred ETB 15.00 from account 1********7988 to account 1********7218 (Test Recipient). Service charge of ETB 0.50 and VAT(15%) of ETB 0.08 and Disaster Recovery(5%) of 0.03 with total of ETB 15.61. Your current balance is ETB 2,280.27. Thanks for Banking with CBE.";
  const debit = "Dear Mr Alex your Account 1********7988 has been debited for ET. CIVIL SER. UNIVERSTYD AC) with ETB 335. Your Current Balance is ETB 1254.66. Thank you for Banking with CBE!";
  assert.equal(splitSmsText(transfer + transfer + debit).length, 3);
  const a = parseSms(transfer), b = parseSms(debit);
  assert.ok(a && b);
  assert.equal(a.account, "•••• 7988");
  assert.equal(a.destinationAccount, "•••• 7218");
  assert.equal(a.person, "Test Recipient");
  assert.equal(a.totalAmount, 15.61);
  assert.equal(b.account, "•••• 7988");
  assert.equal(b.category, "Education");
  assert.equal(b.description, "ET. CIVIL SER. UNIVERSTYD AC)");
  assert.equal(selectWallets([a, b], {}).confirmed.length, 1);
});

test("categories use stated purpose and never infer a category from a recipient name", () => {
  assert.equal(transactionMeaning("You transferred ETB 50 to Coffee Market (2519****1234).", "out").category, "Transfers");
  assert.equal(transactionMeaning("You transferred ETB 50 to Alex for rent.", "out").category, "Rent and housing");
  assert.equal(transactionMeaning("You paid ETB 50 for a mobile data package.", "out").category, "Data packages");
  assert.equal(transactionMeaning("You paid ETB 50 for bill payment.", "out").category, "Bill payments");
  assert.equal(transactionMeaning("Your account was debited ETB 50.", "out").category, "Uncategorized");
});

test("keeps unrecognized messages visible when splitting a batch instead of dropping them", () => {
  const batch = [
    "Dear Alex You have transferred ETB 50.00 to Test Person on 20/12/2026. Thank you for using telebirr.",
    "Dear Alex your appointment is confirmed for tomorrow.",
    "Dear Alex You have received ETB 25.00 from Test Person on 20/12/2026. Thank you for using telebirr.",
  ].join("\n\n");
  const messages = splitSmsText(batch);
  assert.equal(messages.length, 3);
  assert.equal(messages.filter(message => parseSms(message)).length, 2);
});
