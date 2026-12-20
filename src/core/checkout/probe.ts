/**
 * What is at a registered path on THIS machine: the clone the registry names,
 * nothing yet, or something else.
 *
 * Read-only, and local by construction. Two git questions, both answered from
 * the checkout's own `.git` — where its root is, and which remotes it knows —
 * through `gitText`, so under the one timeout and output cap every git question
 * loam asks lives under. Nothing here fetches: whether the clone is current is
 * its owner's business, not a fact loam can state without the network.
 *
 * `missing` is a normal state, not a fault. In a large fleet a person works in
 * a handful of services, and the rest stay uncloned until somebody needs them;
 * that is why callers report it only where a command actually needs the code.
 * The two states that ARE surprises — the path holds something that is
 * not a clone, or a clone of a different repository — are what `doctor` names.
 */
import { realpathSync, statSync } from "node:fs";
import { declineDetail, gitText } from "../provenance/git.js";
import { sameRemote, withoutUserinfo } from "./remote.js";

export type CheckoutState =
  | { state: "present" }
  | { state: "missing" }
  | { state: "not-checkout"; detail: string }
  | { state: "remote-mismatch"; remotes: string[] };

/**
 * One directory's identity for "is this the root of that clone": realpath,
 * because git answers with its own resolution (`/private/var` for `/var` on
 * macOS), and case-folded only on win32, where NTFS ignores case and realpath
 * does not promise to normalise it — the rule `core/workspace/discover.ts`
 * applies to the same question.
 */
function identityOf(dir: string): string | null {
  try {
    const real = realpathSync(dir);
    return process.platform === "win32" ? real.toLowerCase() : real;
  } catch {
    // Unresolvable names nothing on this machine — the caller's "not that dir".
    return null;
  }
}

/** Is there a directory at `dir`? A probe that cannot answer says no. */
function isDirectory(dir: string): boolean | null {
  try {
    const stat = statSync(dir, { throwIfNoEntry: false });
    return stat === undefined ? null : stat.isDirectory();
  } catch {
    // EACCES, ENOTDIR on a parent: there is something, and it is not usable.
    return false;
  }
}

/**
 * Every remote URL the clone at `dir` knows, from `remote.<name>.url`. Empty
 * when it has none. Stripped of http(s) credentials HERE, at the one read, so no
 * caller can print a token it did not know it held; `sameRemote` ignores the
 * user anyway, so the verdict cannot move.
 */
async function remoteUrls(dir: string): Promise<string[]> {
  const answer = await gitText(dir, ["config", "--get-regexp", "^remote\\..*\\.url$"]);
  // Exit 1 with no output is git's "no such keys": a clone with no remotes.
  if (answer.code !== 0) return [];
  return answer.out
    .split("\n")
    .map((line) => withoutUserinfo(line.slice(line.indexOf(" ") + 1).trim()))
    .filter((url) => url !== "");
}

/**
 * The state of the clone the registry places at `dir` for `remote`. Any remote
 * of the clone may match — a fork's `origin` with the registered repository as
 * `upstream` is a clone of it — because which remote is called what is the
 * person's choice, not a fact about which repository this is.
 */
export async function probeCheckout(dir: string, remote: string): Promise<CheckoutState> {
  const directory = isDirectory(dir);
  if (directory === null) return { state: "missing" };
  if (!directory) return { state: "not-checkout", detail: `${dir} is not a directory` };
  const top = await gitText(dir, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return { state: "not-checkout", detail: `${dir} is not a git checkout — ${declineDetail(top)}` };
  const root = top.out.trim();
  if (identityOf(root) !== identityOf(dir)) {
    return { state: "not-checkout", detail: `${dir} is inside the git checkout at ${root}, not the root of one` };
  }
  const remotes = await remoteUrls(dir);
  return remotes.some((url) => sameRemote(url, remote)) ? { state: "present" } : { state: "remote-mismatch", remotes };
}
