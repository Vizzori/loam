/**
 * `loam repo list` — every registered repository, what is cloned of it on this
 * machine, and every declared service the registry still owes an entry.
 *
 * The agent's reading of the registry: `clone` on a row is the exact clone to
 * make, and `unregistered` is the worklist for `repo add`. It writes nothing
 * and exits 0 whatever it finds — a missing clone is a normal state, and an
 * unregistered service is `loam validate`'s to fail on, not a listing's.
 */
import { emitJson, fail } from "../../core/envelope/json.js";
import type { DocsDir } from "../../core/kernel/ids/dirs.js";
import { inOrder } from "../../core/kernel/concurrency.js";
import { readRegistry, registryNames, REPOS_FILE } from "../../core/checkout/registry.js";
import { listServices } from "../../core/repo/repo.js";
import { repoRow, rowLine } from "./view.js";

export async function runList(json: boolean, docsDir: DocsDir): Promise<void> {
  const read = await readRegistry(docsDir);
  if (read.kind === "invalid") {
    fail(json, "config-invalid", `${REPOS_FILE} cannot be read: ${read.problem}. Fix the file — or delete it to switch the registry off.`);
    return;
  }
  if (read.kind === "absent") {
    if (json) {
      emitJson({ command: "repo", verb: "list", file: REPOS_FILE, exists: false, repos: [], problems: [], unregistered: [] });
      return;
    }
    console.log(`No ${REPOS_FILE} — the registry is off, and nothing is owed an entry.`);
    console.log("Start it with `loam repo add <service> --remote <git-url>`.");
    return;
  }
  const rows = await inOrder(read.entries, (entry) => repoRow(docsDir, entry));
  const unregistered = (await listServices(docsDir)).map((s) => s.id).filter((id) => !registryNames(read, id));
  if (json) {
    emitJson({ command: "repo", verb: "list", file: REPOS_FILE, exists: true, repos: rows, problems: read.problems, unregistered });
    return;
  }
  console.log(`${REPOS_FILE} — ${rows.length} repositor${rows.length === 1 ? "y" : "ies"}`);
  const width = Math.max(0, ...rows.map((row) => row.service.length));
  for (const row of rows) console.log(rowLine(row, width));
  for (const p of read.problems) console.log(`  ✗ ${p.key} — ${p.problem}`);
  if (unregistered.length > 0) {
    console.log(`\nNot registered (${unregistered.length}): ${unregistered.join(", ")}`);
    console.log("Each one: `loam repo add <service> --remote <git-url>`.");
  }
}
