/**
 * What OTHER features in flight already define, govern, describe and call — the
 * answer that turns "broken contract" into "ordering dependency", and "nobody
 * does this" into "the feature beside this one does".
 *
 * Cross-service work normally lands as feature A consuming an operation that
 * in-flight feature B introduces; grading that as `op-undefined` tells the
 * author to fix a contract that is merely queued. coherence.ts downgrades to
 * the `*-pending` warnings on this module's answer. It is the openapi mirror
 * of delta.ts's `activeAdditions`, and lives beside its caller rather than in
 * delta.ts only because that module is at its size ceiling and the two
 * mirrors never share code — each reads a different axis's documents.
 *
 * The last two questions grade nothing. `api.op-unconsumed` and
 * `service.no-requirement-delta` stand whatever the answer is, since a feature
 * is graded on what it merges itself; the answer only decides what the finding
 * says. So a document of the OTHER feature that cannot be read is silence here,
 * never a failure of this one: its own gate reports it.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { loadFile } from "../c4/likec4.js";
import { serviceResolver } from "../c4/resolve/service.js";
import { featurePaths, featureSpecPaths } from "../repo/paths.js";
import { listFeatures } from "../repo/repo.js";
import { enumeratedServiceIds } from "../repo/service-target.js";
import { operations } from "../openapi/doc.js";
import { parseRequirements } from "../document/parse.js";
import type { FleetContext } from "../fleet-context.js";
import type { DocsDir } from "../kernel/ids/dirs.js";

/** An operation another feature in flight defines, and what its contract says of it. */
export interface PendingOperation {
  feature: string;
  /** The contract that will land already marks it `deprecated: true`. */
  deprecated: boolean;
}

/**
 * (service, operationId) pairs other ACTIVE features' openapi deltas define,
 * mapped to the feature. Archived features are excluded: their ops are in
 * the living openapi already or gone for good, and neither is "pending". First
 * feature wins a clash — one name to archive first is enough to make progress.
 */
export async function activeOpAdditions(
  docsDir: DocsDir,
  exclude: string,
  context?: FleetContext,
): Promise<Map<string, PendingOperation>> {
  const map = new Map<string, PendingOperation>();
  for (const feature of await listFeatures(docsDir, {}, context)) {
    if (feature.id === exclude) continue;
    for (const service of feature.services) {
      for (const op of await operations(featureSpecPaths(feature.dir, service).openapi, context)) {
        if (op.remove) continue;
        const k = `${service} ${op.id}`;
        if (!map.has(k)) map.set(k, { feature: feature.id, deprecated: op.deprecated });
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

/**
 * The other ACTIVE feature whose `specs/<service>/` holds a requirement
 * document, first by id. The FOLDER is not enough: one holding a contract alone
 * would be named as carrying requirements nobody wrote.
 */
export async function activeSpecOwner(
  docsDir: DocsDir,
  exclude: string,
  service: string,
  context?: FleetContext,
): Promise<string | undefined> {
  const owner = (await listFeatures(docsDir, {}, context)).find(
    (feature) =>
      feature.id !== exclude &&
      feature.services.some((id) => {
        const paths = featureSpecPaths(feature.dir, id);
        return id === service && (existsSync(paths.spec) || existsSync(paths.archSpec));
      }),
  );
  return owner?.id;
}

/** The edge another feature in flight adds onto an operation, by the ends a reader knows. */
export interface OperationCaller {
  feature: string;
  /** The calling service. */
  caller: string;
}

/**
 * The other ACTIVE feature that adds an edge calling `op` on `service`, first by
 * id.
 *
 * TAGGED edges only, the same reading this feature's own edges take: an untagged
 * one is context, and that feature's merge would not add it.
 *
 * Each delta is asked for its TEXT first and parsed only when it spells the
 * operationId, because a parse is a LikeC4 workspace and the caller is one
 * advisory sentence. One feature at a time, for the same reason: the first
 * answer ends the walk.
 */
export async function activeOpCaller(
  scope: { docsDir: DocsDir; exclude: string },
  service: string,
  op: string,
  context?: FleetContext,
): Promise<OperationCaller | undefined> {
  const fleetIds = await enumeratedServiceIds(scope.docsDir, context);
  for (const feature of await listFeatures(scope.docsDir, {}, context)) {
    if (feature.id === scope.exclude || !feature.has.delta) continue;
    const path = featurePaths(feature.dir).delta;
    try {
      const text = context === undefined ? await readFile(path, "utf8") : await context.readText(path);
      if (!text.includes(op)) continue;
      const doc = context === undefined ? await loadFile(path) : await context.loadLikeC4(path);
      if (doc.errors.length > 0) continue;
      // `service` rides in beside that feature's own names: it is introduced
      // HERE, so a container the other delta draws in it resolves to the
      // service rather than to its own title.
      const svcOf = serviceResolver(doc.elements, new Set([...fleetIds, ...feature.services, service]));
      const edge = doc.relationships.find((r) => r.tags.includes(feature.id) && r.op === op && svcOf(r.target) === service);
      if (edge !== undefined) return { feature: feature.id, caller: svcOf(edge.source) };
    } catch {
      // Unreadable is not a caller. That feature's own gate names the file.
    }
  }
  return undefined;
}
