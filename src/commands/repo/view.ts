/**
 * One registered repository as both `repo` verbs report it: what the registry
 * states, what is on this machine, and — when nothing is — the clone to make.
 *
 * Shared because `repo add` answers with the row it just wrote and `repo list`
 * with every row, and an agent reading either must find the same keys: the
 * `clone` it acts on is the same instruction whichever verb produced it.
 */
import type { DocsDir } from "../../core/kernel/ids/dirs.js";
import { probeCheckout, type CheckoutState } from "../../core/checkout/probe.js";
import { checkoutDir, codeRoot, type RepoEntry } from "../../core/checkout/registry.js";
import { cloneCommand } from "../../core/checkout/remote.js";
import { NOT_CHECKED_MARK, SEVERITY_MARK } from "../../core/vocabulary/report.js";

export interface RepoRow {
  service: string;
  remote: string;
  /** As the registry writes it, relative to the docs repo. */
  path: string;
  subdir?: string;
  checkout: {
    /** The clone's directory on this machine. */
    dir: string;
    /** The service's code root: `dir`, or `dir/subdir`. */
    codeRoot: string;
  } & CheckoutState;
  /**
   * The clone to make, when the path holds nothing. Null in every other state:
   * a present clone needs nothing, and over a wrong one a clone would fail or —
   * worse — land beside it under another name.
   */
  clone: { remote: string; into: string } | null;
}

/** The row for one entry, its checkout probed now. */
export async function repoRow(docsDir: DocsDir, entry: RepoEntry): Promise<RepoRow> {
  const dir = checkoutDir(docsDir, entry);
  const state = await probeCheckout(dir, entry.remote);
  return {
    service: entry.service,
    remote: entry.remote,
    path: entry.path,
    ...(entry.subdir === undefined ? {} : { subdir: entry.subdir }),
    checkout: { dir, codeRoot: codeRoot(docsDir, entry), ...state },
    clone: state.state === "missing" ? { remote: entry.remote, into: dir } : null,
  };
}

/** The row as one human line: mark, id, where, and what — if anything — is owed. */
export function rowLine(row: RepoRow, width: number): string {
  const where = row.subdir === undefined ? row.path : `${row.path} (${row.subdir})`;
  const head = `${row.service.padEnd(width)}  ${where}`;
  switch (row.checkout.state) {
    case "present":
      return `  ${SEVERITY_MARK.ok} ${head}`;
    case "missing":
      return `  ${NOT_CHECKED_MARK} ${head} — not cloned here: ${cloneCommand(row.remote, row.checkout.dir)}`;
    case "not-checkout":
      return `  ${SEVERITY_MARK.warn} ${head} — ${row.checkout.detail}`;
    case "remote-mismatch": {
      const known = row.checkout.remotes.length === 0 ? "no remote at all" : row.checkout.remotes.join(", ");
      return `  ${SEVERITY_MARK.warn} ${head} — a clone of ${known}, not ${row.remote}`;
    }
  }
}
