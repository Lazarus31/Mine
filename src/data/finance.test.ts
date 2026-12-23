import assert from "node:assert/strict";
import test from "node:test";
import {
  filterTransactionsByPeriod,
  formatDate,
  getPeriodBounds,
  getAccountBalances,
  getReceiptDetails,
  parseSms as parseRaw,
  redactSmsText,
  refreshTransactionMeaning,
  transactionFingerprint,
} from "./finance.ts";

function parseSms(input: Parameters<typeof parseRaw>[0]) {
  const transaction = parseRaw(input);
  assert.ok(transaction, "Expected a recognized transaction");
  return transaction;
}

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
  assert.equal(transaction.phone, "");
  assert.equal(transaction.balance, 1000);
  assert.equal(transaction.fee, 2);
});

test("uses the first direction keyword when an SMS describes both sides of a transfer", () => {
  const fixtures = [
    { body: "CBE: You received ETB 500.00 as payment for books.", senderId: "CBE", expected: "in" },
    { body: "CBE: Your account was credited ETB 250.00. Sent by Hana Bekele.", senderId: "CBE", expected: "in" },
    { body: "Dashen Bank: ETB 600.00 credited to your account, transferred from Mulu Tadesse.", expected: "in" },
    { body: "Telebirr: You have sent ETB 125.00 to Abebe Alemu.", senderId: "127", expected: "out" },
  ];
  fixtures.forEach(({ expected, ...sms }) => assert.equal(parseSms(sms)?.type, expected));
});

test("parses anonymized transaction examples for supported providers", () => {
  const fixtures = [
    { senderId: "CBE", body: "CBE: Your account was debited ETB 210.00 for a transfer to Fana Gebreanenia Weldeslassie. Ref: CBE-DEMO-1." },
    { senderId: "127", body: "Dear Alazar, You have received ETB 150.00 from Abenezer Habtamu(2519****7039) on 17/12/2026. Your transaction number is TB-DEMO-2. Thank you for using telebirr. Ethio telecom." },
    { senderId: "BOA", body: "Bank of Abyssinia: ETB 300.00 was transferred to Hana Bekele. Reference: BOA-DEMO-3." },
    { body: "Dashen Bank: You received ETB 450.00 from Mekdes Tadesse. Transaction ID: DB-DEMO-4." },
  ];
  const expectedProviders = ["Commercial Bank of Ethiopia", "Telebirr", "Bank of Abyssinia", "Dashen Bank"];
  fixtures.forEach((fixture, index) => assert.equal(parseSms(fixture)?.provider, expectedProviders[index]));
});

test("ignores personal messages that mention money without a recognized bank or wallet", () => {
  assert.equal(parseRaw({ senderId: "Alex", body: "I transferred ETB 250.00 to you for dinner." }), null);
  assert.equal(parseRaw({ senderId: "127", body: "You have transferred ETB 250.00 to Alex on 20/12/2026." })?.provider, "Telebirr");
  assert.equal(parseRaw({ senderId: "BOA", body: "ETB 300.00 was transferred to Hana Bekele." })?.provider, "Bank of Abyssinia");
  assert.equal(parseRaw({ senderId: "CommercialBank", body: "Your account was credited with ETB 100.00." })?.provider, "Commercial Bank of Ethiopia");
});

test("does not infer shopping from deposit or business from the substring bus", () => {
  const deposit = parseSms("CBE: Your account received ETB 2,000.00 from a cash deposit.");
  const salary = parseSms("CBE: Your account was credited ETB 2,000.00 as salary deposit.");
  const business = parseSms("CBE: You paid ETB 500.00 for a business invoice.");

  assert.equal(deposit.category, "Deposits");
  assert.equal(salary.category, "Business");
  assert.equal(business.category, "Business");
});

test("counts a total fee once, masks account numbers, and only trusts an allowlisted receipt domain", () => {
  const sms = "CBE: You have successfully transferred ETB 210.00 from account 1000739617988 to account 1000739617218 (Fana Gebreanenia Weldeslassie). Service charge 5, VAT 0.75, total charge 5.75. Total amount ETB 210.61. https://mbreciept.cbe.com.et/v2-demo";
  const transaction = parseSms(sms);

  assert.equal(transaction.person, "Fana Gebreanenia Weldeslassie");
  assert.equal(transaction.fee, 5.75);
  assert.equal(transaction.totalAmount, 210.61);
  assert.equal(transaction.sourceAccount, "•••• 7988");
  assert.equal(transaction.destinationAccount, "•••• 7218");
  assert.equal(transaction.receiptUrl, "https://mbreciept.cbe.com.et/v2-demo");
  assert.doesNotMatch(transaction.original, /1000739617988|1000739617218/);
  assert.match(transaction.original, /•••• 7988/);
  assert.deepEqual(getReceiptDetails("https://cbe.com.et.evil.example/receipt"), {
    url: "",
    host: "cbe.com.et.evil.example",
  });
  assert.equal(redactSmsText("Account 1000739617988"), "Account •••• 7988");
});

test("extracts the named beneficiary, fee details, total debit, and receipt from the CBE transfer format", () => {
  const sms = "Dear Alazar Eshete Erkihun You have successfully transferred ETB 210.00 from account 1********7988 to account 1********7218 (Fana Gebreanenia Weldeslassie). Service charge of ETB 0.50 and VAT(15%) of ETB 0.08 and Disaster Recovery(5%) of 0.03 with total of ETB 210.61. Your current balance is ETB 983.44. Thanks for Banking with CBE. https://mbreciept.cbe.com.et/v2-hfHCxOMiM29oCXFEbsbj";
  const transaction = parseSms(sms);

  assert.equal(transaction.person, "Fana Gebreanenia Weldeslassie");
  assert.equal(transaction.amount, 210);
  assert.equal(transaction.totalAmount, 210.61);
  assert.equal(transaction.fee, 0.61);
  assert.deepEqual(transaction.feeBreakdown, { serviceCharge: 0.5, vat: 0.08, disasterRecovery: 0.03, other: 0 });
  assert.equal(transaction.sourceAccount, "•••• 7988");
  assert.equal(transaction.destinationAccount, "•••• 7218");
  assert.equal(transaction.receiptHost, "mbreciept.cbe.com.et");
  assert.equal(parseSms(sms.replace("https://", "https\\://")).receiptUrl, transaction.receiptUrl);
});

test("recognizes official Telebirr receipt links", () => {
  const transaction = parseSms("Dear Alex You have transferred ETB 50.00 to Test Person (2519****0409) on 11/12/2026 18:38:59. Your transaction number is DLB6FN9TLE. Your current E-Money Account balance is ETB 1,018.70. To download your payment information please click this link: https\\://transactioninfo.ethiotelecom.et/receipt/DLB6FN9TLE. Thank you for using telebirr.");
  assert.equal(transaction.receiptHost, "transactioninfo.ethiotelecom.et");
  assert.equal(transaction.receiptUrl, "https://transactioninfo.ethiotelecom.et/receipt/DLB6FN9TLE");
  assert.equal(transaction.date, "2026-12-11");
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

test("ignores invalid numeric dates in SMS messages", () => {
  const parsed = parseSms({ body: "Telebirr: You have received ETB 300.00 from Mekdes Tadesse on 32/13/2026. Ref: TB-DATE-1.", senderId: "127" });
  assert.equal(parsed.date, "");
});

test("preserves extracted phone numbers when refreshing redacted transactions", () => {
  const original = "Telebirr: You have received ETB 300.00 from Mekdes Tadesse (+251911223344) on 17/12/2026. Ref: TB-PHONE-1.";
  const parsed = parseSms({ body: original, senderId: "127" });
  assert.equal(parsed.phone, "+251911223344");

  const refreshed = refreshTransactionMeaning(parsed);
  assert.equal(refreshed.phone, "+251911223344");
});
