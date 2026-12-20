/**
 * The document-contract merge: each schema a feature carries, copied over the
 * service's living `schemas/` — created, replaced, or retired.
 *
 * Whole-file, as `core/jsonschema/delta/delta.ts` says why, and the planner's
 * whole job is to move the bytes the gate graded. It moves BYTES: the file is
 * read as a Buffer and staged as one, never round-tripped through a string,
 * so a contract lands exactly as its author wrote it — key order, whitespace
 * and the trailing newline a consumer's diff would otherwise show as a change.
 *
 * Nothing is written here. Everything lands in the `Plan`, so a failure on any
 * axis leaves the living docs exactly as they were; `loam unarchive` undoes a
 * creation by deleting it and a replacement or a retirement from the snapshot,
 * which the archive takes of every path it plans.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { CodedFailure, repoPath } from "../../../../core/envelope/json.js";
import { planWrite } from "../../../../core/staging/writes.js";
import { featureSchemaDeltas } from "../../../../core/jsonschema/delta/delta.js";
import { type Gated, type Plan } from "../state.js";
import type { FleetContext } from "../../../../core/fleet-context.js";
import type { DocsDir } from "../../../../core/kernel/ids/dirs.js";

export async function planSchemaContracts(
  config: { docsDir: DocsDir; fleet: FleetContext },
  gated: Gated,
  plan: Plan,
  say: (line?: string) => void,
): Promise<void> {
  const { deltas } = await featureSchemaDeltas(config.docsDir, gated.featureDir, gated.deltaServices, config.fleet);
  for (const delta of deltas) {
    const file = repoPath(config.docsDir, delta.target);
    const at = `${delta.service}/${delta.read.name}`;
    // Both refusals below were made at the gate with no `--approve` past them
    // (`schema.invalid` and `schema.remove-target-missing` are never
    // overridable): reaching here is the tree moving under the gate, and the
    // answer is the same as any merge that could not be computed.
    if (delta.read.kind === "unreadable" || delta.read.problems.length > 0) {
      throw new CodedFailure("merge-failed", `${repoPath(config.docsDir, delta.read.path)} is not what the gate graded for ${at} — nothing was written; re-run`);
    }
    if (delta.read.kind === "retirement") {
      if (!existsSync(delta.target)) {
        throw new CodedFailure("merge-failed", `${file} is gone since the gate graded the retirement of ${at} — nothing was written; re-run`);
      }
      plan.writes.push({ path: delta.target, content: null });
      say(`  schema: ${at} — retired ${file}`);
      continue;
    }
    const act = existsSync(delta.target) ? "replaced" : "created";
    plan.writes.push(planWrite(delta.target, await readFile(delta.read.path)));
    say(`  schema: ${at} — ${act} ${file}`);
  }
}
