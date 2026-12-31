import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentToolContext } from "@getpaseo/plugin/server";
import type { Dashboard, PrRow } from "../shared/dashboard";
import { type AssistantActions, assistantTools, isAssistantSession } from "./assistant-tools.ts";
import type { ReviewRecord } from "./review-store";

function row(number: number, changes: Partial<PrRow> = {}): PrRow {
  return {
    key: `record-${number}`,
    repo: "Acme/app",
    number,
    title: `PR ${number}`,
    url: `https://github.com/Acme/app/pull/${number}`,
    author: "ann",
    reviewer: "Bob",
    reviewerId: "bob",
    agentId: null,
    archived: false,
    closed: false,
    reason: "Check the migration",
    at: "2026-12-31T08:00:00Z",
    dismissible: false,
    status: null,
    tokens: null,
    ...changes,
  };
}

function dashboard(changes: Partial<Dashboard> = {}): Dashboard {
  return {
    syncedAt: "2026-12-31T09:00:00Z",
    error: null,
    usageHold: null,
    actionNeeded: { agents: [], reviews: [], ownPullRequests: [] },
    inProgress: [],
    waitingOnOthers: [],
    recentlyDone: [],
    reviewers: [],
    ...changes,
  } as unknown as Dashboard;
}

function call(name: string, input: unknown, actions: Partial<AssistantActions>) {
  const tool = assistantTools({
    dashboard,
    records: () => [],
    startReview: async () => assert.fail("must not start a review"),
    dismiss: () => assert.fail("must not dismiss"),
    ...actions,
  }).find((candidate) => candidate.name === name)!;
  return tool.execute(tool.input.parse(input), {} as AgentToolContext);
}

async function callJson(name: string, input: unknown, actions: Partial<AssistantActions>) {
  return JSON.parse((await call(name, input, actions)).text!);
}

test("only agents in the selected workspace get the tools", () => {
  assert.equal(isAssistantSession({ workspaceId: "w1", labels: {} }, "w1"), true);
  assert.equal(isAssistantSession({ workspaceId: "w2", labels: {} }, "w1"), false);
  assert.equal(isAssistantSession({ workspaceId: null, labels: {} }, ""), false);
});

test("a review agent never gets the tools", () => {
  assert.equal(isAssistantSession({ workspaceId: "w1", labels: { "pr-reviews": "bob" } }, "w1"), false);
});

test("the overview shows failures with one cause as one entry", async () => {
  const failed = { dismissible: true, reason: "Review failed: login expired" };
  const result = await callJson("pr_overview", {}, {
    dashboard: () => dashboard({ actionNeeded: { agents: [row(1, failed), row(2, failed)], reviews: [row(3)], ownPullRequests: [] } }),
  });
  assert.equal(result.needsUser.reviewAgents.length, 1);
  assert.deepEqual(result.needsUser.reviewAgents[0].prs.map((pr: { pr: string }) => pr.pr), ["Acme/app#1", "Acme/app#2"]);
  assert.equal(result.needsUser.reviews[0].reason, "Check the migration");
});

test("the overview tells when the first check is not complete", async () => {
  const result = await callJson("pr_overview", {}, { dashboard: () => dashboard({ syncedAt: null }) });
  assert.match(result.lastCheckAt, /not complete/);
});

test("the details find a PR by URL and ignore the letter case of the repo", async () => {
  const record = { repo: "Acme/app", number: 3, status: "done", outcome: { reason: "Full note" }, error: null } as ReviewRecord;
  const result = await callJson("pr_review_details", { pr: "https://github.com/acme/APP/pull/3" }, {
    dashboard: () => dashboard({ waitingOnOthers: [row(3)] }),
    records: () => [record, { ...record, number: 4 }],
  });
  assert.deepEqual(result.current.map((row: { pr: string }) => row.pr), ["Acme/app#3"]);
  assert.deepEqual(result.reviews.map((review: { outcome: unknown }) => review.outcome), [{ reason: "Full note" }]);
});

test("the details show each list that contains the PR", async () => {
  const actionNeeded = { agents: [row(3, { reason: "Review failed" })], reviews: [], ownPullRequests: [row(3, { reason: "Changes requested" })] };
  const result = await callJson("pr_review_details", { pr: "acme/app#3" }, { dashboard: () => dashboard({ actionNeeded }) });
  assert.deepEqual(result.current.map((row: { reason: string }) => row.reason), ["Review failed", "Changes requested"]);
});

test("the details refuse an unknown PR and text that is not a PR", async () => {
  await assert.rejects(async () => call("pr_review_details", { pr: "acme/app#9" }, {}), /no data about/);
  await assert.rejects(async () => call("pr_review_details", { pr: "number 9" }, {}), /is not a PR/);
});

test("the start tool passes the PR and reports a refusal", async () => {
  const started: string[] = [];
  await call("pr_review_start", { pr: "acme/app#5" }, { startReview: async (repo, number) => void started.push(`${repo}#${number}`) });
  assert.deepEqual(started, ["acme/app#5"]);
  const refuse = async () => Promise.reject(new Error("No reviewer covers acme/app"));
  await assert.rejects(async () => call("pr_review_start", { pr: "acme/app#5" }, { startReview: refuse }), /No reviewer covers/);
});

test("the dismiss tool accepts only a result that can be dismissed", async () => {
  const dismissed: string[] = [];
  const actions = {
    dashboard: () => dashboard({ actionNeeded: { agents: [], reviews: [row(1, { dismissible: true }), row(2)], ownPullRequests: [] } }),
    dismiss: (key: string) => void dismissed.push(key),
  };
  await call("pr_review_dismiss", { pr: "acme/app#1" }, actions);
  await assert.rejects(async () => call("pr_review_dismiss", { pr: "acme/app#2" }, actions), /no review result to dismiss/);
  assert.deepEqual(dismissed, ["record-1"]);
});

test("the overview lists each reviewer with its repos", async () => {
  const reviewers = [{ name: "Bob", enabled: false, focus: "Security", repos: [{ currentName: "acme/app" }], lastPollAt: null, error: null }];
  const result = await callJson("pr_overview", {}, { dashboard: () => dashboard({ reviewers } as unknown as Partial<Dashboard>) });
  assert.deepEqual(result.reviewers, [{ name: "Bob", active: false, focus: "Security", repos: ["acme/app"], lastCheckAt: null, error: null }]);
});

test("the history filters by reviewer name and refuses an unknown name", async () => {
  const reviewers = [{ id: "bob", name: "Bob" }, { id: "eve", name: "Eve" }];
  const finishedAt = new Date().toISOString();
  const actions = {
    dashboard: () => dashboard({ reviewers } as unknown as Partial<Dashboard>),
    records: () => reviewers.map(({ id }) => ({ key: `acme/app#${id}`, reviewerId: id, status: "done", finishedAt, outcome: null }) as ReviewRecord),
  };
  const all = await callJson("pr_review_history", {}, actions);
  assert.equal(all.pullRequests.length, 2);
  const one = await callJson("pr_review_history", { reviewer: "bob" }, actions);
  assert.deepEqual(one.pullRequests.map((pr: { pr: string }) => pr.pr), ["acme/app#bob"]);
  await assert.rejects(async () => call("pr_review_history", { reviewer: "Zed" }, actions), /The reviewers are: Bob, Eve/);
});
