import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewHistory } from "./review-history.ts";
import type { ReviewRecord } from "./review-store";

const SINCE = Date.parse("2026-12-31T00:00:00Z");

function record(number: number, finishedAt: string | null, changes: Partial<ReviewRecord> = {}) {
  return {
    key: `acme/app#${number}`,
    status: "done",
    finishedAt,
    outcome: { event: "COMMENT", findings: 2, needsHuman: false, reason: finishedAt },
    ...changes,
  } as ReviewRecord;
}

test("each PR has one entry with the last result and the total of the findings", () => {
  const { pullRequests } = reviewHistory(
    [record(1, "2026-12-31T05:00:00Z"), record(2, "2026-12-31T06:00:00Z"), record(1, "2026-12-31T07:00:00Z")],
    SINCE,
  );
  assert.deepEqual(
    pullRequests.map(({ pr, finishedAt, reviews, findings }) => ({ pr, finishedAt, reviews, findings })),
    [
      { pr: "acme/app#1", finishedAt: "2026-12-31T07:00:00Z", reviews: 2, findings: 4 },
      { pr: "acme/app#2", finishedAt: "2026-12-31T06:00:00Z", reviews: 1, findings: 2 },
    ],
  );
});

test("older and unfinished reviews are not in the history", () => {
  const records = [
    record(1, "2026-12-30T23:00:00Z"),
    record(2, null, { status: "running", outcome: null }),
    record(3, "2026-12-31T05:00:00Z", { status: "failed", outcome: null }),
  ];
  assert.deepEqual(reviewHistory(records, SINCE).pullRequests, []);
});

test("a long history tells how many PRs it does not show", () => {
  const records = Array.from({ length: 203 }, (_, number) => record(number, "2026-12-31T05:00:00Z"));
  const history = reviewHistory(records, SINCE);
  assert.equal(history.pullRequests.length, 200);
  assert.equal(history.olderPullRequestsNotShown, 3);
});

test("only a short history has the notes", () => {
  const records = Array.from({ length: 101 }, (_, number) => record(number, "2026-12-31T05:00:00Z"));
  const long = reviewHistory(records, SINCE);
  assert.equal(long.notesLeftOut, true);
  assert.equal("note" in long.pullRequests[0], false);
  const short = reviewHistory(records.slice(1), SINCE);
  assert.equal(short.notesLeftOut, false);
  assert.equal("note" in short.pullRequests[0], true);
});
