import test from "node:test";
import assert from "node:assert/strict";
import { parseSms, refreshTransactionMeaning } from "./finance.ts";
import { exactAmountMatches, isPlaceholderParty, matchesTransactionSearch, sortTransactions, transactionMeaning } from "./transaction-meaning.ts";

test("recharge download instructions never become a person or spending category", () => {
  const sms = "You have recharged ETB 10.00 airtime for 251952474336. Your current balance is ETB 1483.70. To download your payment information please click this link: https://example.com/data/package. Thank you for using telebirr.";
  const item = parseSms(sms);
  assert.ok(item);
  assert.equal(item.category, "Airtime");
  assert.equal(item.description, "Airtime recharge");
  assert.ok(!item.person || !isPlaceholderParty(item.person));
  const repaired = refreshTransactionMeaning({ ...item, person: "download", receiver: "download", category: "Data packages" });
  assert.equal(repaired.person, "");
  assert.equal(repaired.receiver, "");
  assert.equal(repaired.category, "Airtime");
});

test("distinguishes data, airtime, transfers and known purposes", () => {
  assert.equal(transactionMeaning("You purchased a 2 GB data package recharge", "out").category, "Data packages");
  assert.equal(transactionMeaning("You have purchased ETB 50.00 data for 251900000000", "out").category, "Data packages");
  assert.equal(transactionMeaning("You recharged ETB 20 airtime", "out").category, "Airtime");
  assert.deepEqual(transactionMeaning("You have transferred ETB 200 to Genet Girma", "out", false, "Telebirr"),
    { category: "Transfers", description: "Money transfer" });
  assert.equal(transactionMeaning("Your account was debited for university fees", "out").category, "Education");
  assert.equal(transactionMeaning("You paid ETB 50 at an unknown merchant", "out").category, "Uncategorized");
  assert.equal(transactionMeaning("You withdrew ETB 500 at ATM", "out").category, "Cash withdrawals");
});

test("exact amounts use cents and do not match partial amounts", () => {
  assert.ok(exactAmountMatches(200, "200.00"));
  assert.ok(exactAmountMatches(1234.5, "1,234.50"));
  assert.equal(exactAmountMatches(2000, "200"), false);
  assert.equal(exactAmountMatches(200, "abc"), false);
  assert.ok(matchesTransactionSearch({ amount: 200, category: "Airtime" }, "ETB 200"));
  assert.ok(matchesTransactionSearch({ amount: 200, category: "Airtime" }, "airtime"));
});

test("sorts explicitly by date, time and amount in both directions", () => {
  const items = [
    { amount: 200, date: "2026-12-01", time: "11:00 PM" },
    { amount: 10, date: "2026-12-01", time: "09:00 AM" },
    { amount: 50, date: "2026-12-02", time: "08:00" },
  ];
  assert.deepEqual(sortTransactions(items, "date-desc").map(i => i.amount), [50, 200, 10]);
  assert.deepEqual(sortTransactions(items, "date-asc").map(i => i.amount), [10, 200, 50]);
  assert.deepEqual(sortTransactions(items, "amount-desc").map(i => i.amount), [200, 50, 10]);
  assert.deepEqual(sortTransactions(items, "amount-asc").map(i => i.amount), [10, 50, 200]);
});

test("search finds translated categories and reasons without changing stored data", () => {
  const item = { amount: 50, category: "Data packages", description: "Data package purchase" };
  const labels = ["የዳታ ፓኬጆች", "የዳታ ጥቅል ግዢ"];
  assert.ok(matchesTransactionSearch(item, "ዳታ", labels));
  assert.ok(matchesTransactionSearch(item, "Data packages", labels));
  assert.equal(matchesTransactionSearch(item, "የስልክ", labels), false);
});
