/**
 * What OTHER features in flight already define — the answer that turns "broken
 * contract" into "ordering dependency".
 *
 * Cross-service work normally lands as feature A consuming an operation that
 * in-flight feature B introduces; grading that as `op-undefined` tells the
 * author to fix a contract that is merely queued. coherence.ts downgrades to
 * the `*-pending` warnings on this module's answer. It is the openapi mirror
 * of delta.ts's `activeAdditions`, and lives beside its caller rather than in
 * delta.ts only because that module is at its size ceiling and the two
 * mirrors never share code — each reads a different axis's documents.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { featureSpecPaths } from "../repo/paths.js";
import { listFeatures } from "../repo/repo.js";
import { operations } from "../openapi/doc.js";
import { parseRequirements } from "../document/parse.js";
import type { FleetContext } from "../fleet-context.js";
import type { DocsDir } from "../kernel/ids/dirs.js";

/**
 * (service, operationId) pairs other ACTIVE features' openapi deltas define,
 * mapped to the feature id. Archived features are excluded: their ops are in
 * the living openapi already or gone for good, and neither is "pending". First
 * feature wins a clash — one name to archive first is enough to make progress.
 */
export async function activeOpAdditions(
  docsDir: DocsDir,
  exclude: string,
  context?: FleetContext,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const feature of await listFeatures(docsDir, {}, context)) {
    if (feature.id === exclude) continue;
    for (const service of feature.services) {
      for (const op of await operations(featureSpecPaths(feature.dir, service).openapi, context)) {
        if (op.remove) continue;
        const k = `${service} ${op.id}`;
        if (!map.has(k)) map.set(k, feature.id);
      }
    }
  }
  return map;
}

/**
 * (service, operationId) pairs a requirement in another ACTIVE feature's
 * `specs/<service>/spec.md` governs — `Operations:` on an ADDED or MODIFIED
 * requirement, the same reading this feature's own `reqOps` takes — mapped to
 * the feature id, first feature winning a clash.
 *
 * The requirement half of `activeOpAdditions`, for the same reason. A feature
 * calling an operation another feature in flight introduces usually finds the
 * governing requirement in THAT feature, written beside the contract it adds,
 * because governance belongs to the provider. `c4.op-ungoverned` used to ask
 * only this feature's specs and the living ones, so the same edge warned
 * twice — `c4-api.op-pending` and "no requirement governs it" — and the
 * second was false (a real fleet, 2026-12-11).
 */
export async function activeOpGovernors(
  docsDir: DocsDir,
  exclude: string,
  context?: FleetContext,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const feature of await listFeatures(docsDir, {}, context)) {
    if (feature.id === exclude) continue;
    for (const service of feature.services) {
      const path = featureSpecPaths(feature.dir, service).spec;
      if (!existsSync(path)) continue;
      const reqs = context === undefined ? parseRequirements(await readFile(path, "utf8")) : await context.readRequirements(path);
      for (const op of reqs.filter((r) => r.kind !== "REMOVED").flatMap((r) => r.operations)) {
        const k = `${service} ${op}`;
        if (!map.has(k)) map.set(k, feature.id);
      }
    }
  }
  return map;
}
