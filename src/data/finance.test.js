import assert from "node:assert/strict";
import test from "node:test";
import {
  filterTransactionsByPeriod,
  formatDate,
  getPeriodBounds,
  getAccountBalances,
  parseSms,
  transactionFingerprint,
} from "./finance.js";

test("formats transaction dates in Amharic while retaining a localized missing-date label", () => {
  const locale = "am-ET-u-ca-gregory";
  assert.match(formatDate("2026-12-16", locale), /ዲሴም/);
  assert.equal(formatDate("", locale), "ቀኑ አልተገኘም");
});

test("parses a CBE credit, reference, and verified balance", () => {
  const transaction = parseSms(
    "CBE: Your account has been credited with ETB 2,400.00 from Mekdes Tadesse on 16/12/2026 at 16:54. Transaction Ref: CBE-12345. Balance: ETB 16,530.00",
  );

  assert.equal(transaction.provider, "Commercial Bank of Ethiopia");
  assert.equal(transaction.type, "in");
  assert.equal(transaction.amount, 2400);
  assert.equal(transaction.person, "Mekdes Tadesse");
  assert.equal(transaction.reference, "CBE-12345");
  assert.equal(transaction.date, "2026-12-16");
  assert.equal(transaction.balance, 16530);
});

test("parses Telebirr messages with a masked sender number and transaction number", () => {
  const message = `Dear Alazar
You have received ETB 150.00 from Abenezer Habtamu(2519****7039)  on 17/12/2026 18:19:57. Your transaction number is DLH2P9HCDG. Your current E-Money Account balance is ETB 1,695.70.
Thank you for using telebirr
Ethio telecom`;
  const transaction = parseSms({ body: message, senderId: "127", messageId: "sms-1" });

  assert.equal(transaction.provider, "Telebirr");
  assert.equal(transaction.type, "in");
  assert.equal(transaction.amount, 150);
  assert.equal(transaction.person, "Abenezer Habtamu");
  assert.equal(transaction.phone, "2519****7039");
  assert.equal(transaction.reference, "DLH2P9HCDG");
  assert.equal(transaction.date, "2026-12-17");
  assert.equal(transaction.time, "18:19:57");
  assert.equal(transaction.balance, 1695.7);
  assert.notEqual(transaction.category, "Rent and housing");

  const duplicate = parseSms({ body: message, senderId: "127", messageId: "sms-2" });
  assert.equal(transactionFingerprint(transaction), transactionFingerprint(duplicate));
  assert.equal(transactionFingerprint({
    ...transaction,
    messageId: "sms-old",
    reference: "",
  }), transactionFingerprint(duplicate));
});

test("parses Telebirr transfers, Amharic names, spaced phone numbers, and fees", () => {
  const transaction = parseSms(
    "Telebirr: You have sent ETB 220.00 to አበበ አለሙ on 16/12/2026. Ref: TB-9999. Balance is ETB 1,000.00. Fee: ETB 2.00. Contact +251 911 234 567.",
  );

  assert.equal(transaction.provider, "Telebirr");
  assert.equal(transaction.type, "out");
  assert.equal(transaction.person, "አበበ አለሙ");
  assert.equal(transaction.phone, "+251911234567");
  assert.equal(transaction.balance, 1000);
  assert.equal(transaction.fee, 2);
});

test("leaves absent sender, date, and balance fields empty", () => {
  const transaction = parseSms("Telebirr: You received ETB 50.00.");

  assert.equal(transaction.type, "in");
  assert.equal(transaction.amount, 50);
  assert.equal(transaction.person, "");
  assert.equal(transaction.date, "");
  assert.equal(transaction.balance, null);
});

test("uses Android sender, message ID, and timestamp metadata without losing dedupe identity", () => {
  const transaction = parseSms({
    senderId: "127",
    messageId: "android-sms-24",
    timestamp: new Date("2026-12-16T22:15:00Z").getTime(),
    body: "You purchased an internet data package for ETB 100.00.",
  });

  assert.equal(transaction.provider, "Telebirr");
  assert.equal(transaction.type, "out");
  assert.equal(transaction.category, "Data packages");
  assert.equal(transaction.date, "2026-12-17");
  assert.equal(transaction.time, "01:15");
  assert.equal(transaction.messageId, "android-sms-24");
  assert.equal(transactionFingerprint(transaction), "Telebirr|sms:android-sms-24");
});

test("maps bank sender IDs and classifies airtime separately from data packages", () => {
  const cbe = parseSms({ senderId: "CBE", body: "ETB 75.00 was deducted for airtime recharge." });
  const boa = parseSms({ senderId: "BOA", body: "ETB 200.00 was charged for a data bundle." });

  assert.equal(cbe.provider, "Commercial Bank of Ethiopia");
  assert.equal(cbe.type, "out");
  assert.equal(cbe.category, "Airtime");
  assert.equal(boa.provider, "Bank of Abyssinia");
  assert.equal(boa.type, "out");
  assert.equal(boa.category, "Data packages");
});

test("filters weekly and monthly dashboard records using Addis date boundaries", () => {
  const transactions = [
    { date: "2026-12-10" },
    { date: "2026-12-11" },
    { date: "2026-12-16" },
    { date: "2026-12-17" },
  ];

  assert.deepEqual(getPeriodBounds("This week", "2026-12-17"), {
    start: "2026-12-11",
    end: "2026-12-17",
  });
  assert.deepEqual(filterTransactionsByPeriod(transactions, "This week", "2026-12-17"), [
    transactions[1],
    transactions[2],
    transactions[3],
  ]);
  assert.deepEqual(filterTransactionsByPeriod(transactions, "This month", "2026-12-17"), transactions);
});

test("supports day and quarter reporting periods", () => {
  assert.deepEqual(getPeriodBounds("Today", "2026-12-17"), {
    start: "2026-12-17",
    end: "2026-12-17",
  });
  assert.deepEqual(getPeriodBounds("This quarter", "2026-12-17"), {
    start: "2026-10-01",
    end: "2026-12-17",
  });
});

test("uses the latest time when an account has multiple balances on the same day", () => {
  const transactions = [
    { provider: "Telebirr", account: "**** 7788", balance: 2500, date: "2026-12-17", time: "16:30" },
    { provider: "Telebirr", account: "**** 7788", balance: 1200, date: "2026-12-17", time: "09:15" },
  ];

  assert.deepEqual(getAccountBalances(transactions), {
    accounts: [{ provider: "Telebirr", balance: 2500, date: "2026-12-17", account: "•••• 7788", accountHolder: "" }],
    total: 2500,
  });
});
