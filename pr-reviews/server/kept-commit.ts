import { rm, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { execCommand } from "@getpaseo/plugin/server";

const BROKEN_REF = /bad object (refs\/paseo\/kept-commits\/([0-9a-f]{40}))$/m;

// Paseo keeps the last commit of a removed worktree in a ref. An empty ref file stops each fetch in the repo.
// The ref name is the commit ID, so the correct value is known. Other broken refs need a person.
export async function repairKeptCommit(checkout: string, error: string) {
  const [, ref, commit] = error.match(BROKEN_REF) ?? [];
  if (!ref) return false;
  const git = (...args: string[]) => execCommand("git", args, { cwd: checkout, timeout: 30_000 });
  try {
    const { stdout } = await git("rev-parse", "--git-common-dir");
    const file = resolve(checkout, stdout.trim(), ref);
    if ((await stat(file)).size > 0) return false;
    await git("cat-file", "-e", `${commit}^{commit}`);
    await rm(file);
    await git("update-ref", ref, commit);
    return true;
  } catch (cause) {
    console.error(`Could not repair ${ref} in ${checkout}`, cause);
    return false;
  }
}
