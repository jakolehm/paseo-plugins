import assert from "node:assert/strict";
import { test } from "node:test";
import { errorSummary } from "./error-summary.ts";

test("shows the Git cause and not the list of remotes", () => {
  const error = "Unable to fetch change request refs into refs/heads/fix: origin refs/pull/1/head, paseo-pr-2 refs/pull/1/head\nfatal: bad object refs/paseo/kept-commits/abc\nerror: origin did not send all necessary objects\n";
  assert.equal(errorSummary(error), "fatal: bad object refs/paseo/kept-commits/abc");
});

test("removes the gh command", () => {
  assert.equal(errorSummary("GitHub command failed: gh api graphql -f query=abc\nmore"), "GitHub command failed");
});

test("keeps an error with one line", () => {
  assert.equal(errorSummary("The PR closed before the review started"), "The PR closed before the review started");
});

test("names an unknown error", () => {
  assert.equal(errorSummary(null), "unknown error");
});
