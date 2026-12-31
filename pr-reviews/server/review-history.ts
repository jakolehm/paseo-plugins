import type { ReviewRecord } from "./review-store";

// A busy day has hundreds of PRs. A larger list, or one with all the notes, does not fit in one tool result.
const MAX_PULL_REQUESTS = 200;
const MAX_WITH_NOTES = 100;

export function reviewHistory(records: readonly ReviewRecord[], since: number) {
  const byPullRequest = new Map<string, ReviewRecord[]>();
  for (const record of records) {
    if (record.status !== "done" || !record.finishedAt || Date.parse(record.finishedAt) < since) continue;
    byPullRequest.set(record.key, [...(byPullRequest.get(record.key) ?? []), record]);
  }
  const pullRequests = [...byPullRequest.values()].map(summary).sort((a, b) => Date.parse(b.finishedAt!) - Date.parse(a.finishedAt!));
  const hasNotes = pullRequests.length <= MAX_WITH_NOTES;
  return {
    pullRequests: pullRequests.slice(0, MAX_PULL_REQUESTS).map(({ note, ...rest }) => (hasNotes ? { ...rest, note } : rest)),
    notesLeftOut: !hasNotes,
    olderPullRequestsNotShown: Math.max(0, pullRequests.length - MAX_PULL_REQUESTS),
  };
}

function summary(records: ReviewRecord[]) {
  const last = records.reduce((a, b) => (Date.parse(b.finishedAt!) > Date.parse(a.finishedAt!) ? b : a));
  return {
    pr: last.key,
    title: last.title,
    author: last.author,
    reviewer: last.reviewerName,
    finishedAt: last.finishedAt,
    result: last.outcome?.event ?? null,
    note: last.outcome?.reason ?? null,
    reviews: records.length,
    findings: records.reduce((total, record) => total + (record.outcome?.findings ?? 0), 0),
  };
}
