import assert from "node:assert/strict";
import test from "node:test";
import { transitionListPage } from "./list-pagination.ts";

test("search clamps only while needed and restores the prior page when cleared", () => {
  const searching = transitionListPage("", "Alex", 4, 0, 1);
  assert.deepEqual(searching, { page: 0, restorePage: 4 });
  const cleared = transitionListPage("Alex", "", searching.page, searching.restorePage, 8);
  assert.deepEqual(cleared, { page: 4, restorePage: 4 });
});

test("filtering keeps the current page when it still exists and clamps when it does not", () => {
  assert.deepEqual(transitionListPage("", "", 2, 2, 5), { page: 2, restorePage: 2 });
  assert.deepEqual(transitionListPage("", "", 4, 2, 3), { page: 2, restorePage: 2 });
  assert.deepEqual(transitionListPage("Alex", "", 0, 8, 3), { page: 2, restorePage: 8 });
});