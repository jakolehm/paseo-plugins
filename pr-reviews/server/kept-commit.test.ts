import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { repairKeptCommit } from "./kept-commit.ts";

function brokenRepo(t: TestContext, { content = "", commit }: { content?: string; commit?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "kept-commit-"));
  t.after(() => rmSync(root, { recursive: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x");
  const sha = commit ?? git("rev-parse", "HEAD");
  const ref = `refs/paseo/kept-commits/${sha}`;
  const file = join(root, ".git", ref);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
  return { root, git, sha, ref, file, error: `Unable to fetch\nfatal: bad object ${ref}\nerror: more\n` };
}

test("writes an empty kept-commits ref again", async (t) => {
  const { root, git, sha, ref, error } = brokenRepo(t);
  assert.equal(await repairKeptCommit(root, error), true);
  assert.equal(git("rev-parse", ref), sha);
});

test("repairs from a linked worktree", async (t) => {
  const { root, git, sha, ref, error } = brokenRepo(t);
  git("worktree", "add", "-q", "--detach", "linked");
  assert.equal(await repairKeptCommit(join(root, "linked"), error), true);
  assert.equal(git("rev-parse", ref), sha);
});

test("keeps a ref file that is not empty", async (t) => {
  const { root, file, error } = brokenRepo(t, { content: "garbage" });
  assert.equal(await repairKeptCommit(root, error), false);
  assert.equal(readFileSync(file, "utf8"), "garbage");
});

test("keeps the ref file when the commit is missing", async (t) => {
  const { root, file, error } = brokenRepo(t, { commit: "a".repeat(40) });
  assert.equal(await repairKeptCommit(root, error), false);
  assert.equal(readFileSync(file, "utf8"), "");
});

test("ignores other broken refs", async (t) => {
  const { root, sha } = brokenRepo(t);
  assert.equal(await repairKeptCommit(root, `fatal: bad object refs/heads/${sha}`), false);
});
