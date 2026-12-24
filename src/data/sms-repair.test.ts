import test from "node:test";
import assert from "node:assert/strict";
import { parseSms, refreshTransactionMeaning } from "./finance.ts";
import { groupTransactionsByPerson } from "./transaction-details.ts";

test("declined balance notices never become transactions", () => {
  const body = "Sorry, You have insufficient balance for the requested transaction. Your account balance is ETB 348.55. Please deposit additional amount and try again. Thank you for using telebirr Ethio telecom";
  assert.equal(parseSms({ body, senderId: "127", timestamp: 1760000000000 }), null);
});

test("repairs saved dates from the transaction message", () => {
  const parsed = parseSms("You have transferred ETB 50 to Abenezer Zerihun (2519****0409) on 20/12/2026 18:38:59. Your transaction number is TEST1234. Your current balance is ETB 100. Thank you for using telebirr.");
  assert.ok(parsed);
  const repaired = refreshTransactionMeaning({ ...parsed, date: "2026-12-12", time: "09:00" });
  assert.equal(repaired.date, "2026-12-20");
  assert.equal(repaired.time, "18:38:59");
});

test("name grouping ignores case and allows selected transactions to be reassigned", () => {
  const first = parseSms("You have transferred ETB 50 to Abenezer Zerihun on 20/12/2026. Thank you for using telebirr.");
  const second = parseSms("You have received ETB 25 from abenezer zerihun on 21/12/2026. Thank you for using telebirr.");
  assert.ok(first && second);
  assert.equal(groupTransactionsByPerson([first, second]).length, 1);
  const groups = groupTransactionsByPerson([first, { ...second, personOverride: "Another Person" }]);
  assert.equal(groups.length, 2);
  assert.equal(groups.find(group => group.name === "Another Person")?.items[0].id, second.id);
});
