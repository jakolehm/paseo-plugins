import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrRow } from "./dashboard.ts";
import { groupFailures } from "./group-failures.ts";

function row(key: string, reason: string, dismissible = true) {
  return { key, reason, dismissible } as PrRow;
}

function keys(rows: PrRow[]) {
  return groupFailures(rows).map((group) => group.map(({ key }) => key));
}

test("groups failures with the same reason", () => {
  assert.deepEqual(keys([row("a", "login expired"), row("b", "timeout"), row("c", "login expired")]), [["a", "c"], ["b"]]);
});

test("keeps permission requests apart, because each one needs its own answer", () => {
  assert.deepEqual(keys([row("a", "waits for permission", false), row("b", "waits for permission", false)]), [["a"], ["b"]]);
});
