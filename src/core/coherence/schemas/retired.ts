/**
 * Retiring a schema while the fleet would still name it after the merge.
 *
 * The removal gate `openapi.remove-op-consumed` and `asyncapi.remove-message-consumed`
 * keep on their axes, on this one: a feature that takes
 * `services/<svc>/schemas/<name>.schema.json` away must leave nothing behind
 * that names `<svc>/<name>` — or the archive lands a fleet whose next
 * `validate --all` reports `spine.schema-undefined` and `schema.ref-unresolved`
 * against documents nobody in the feature touched. Three kinds of reference
 * count, each read as the merge would leave it:
 *
 * - an edge of the living `architecture/` project carrying
 *   `metadata { schema '<svc>/<name>' }` — the landscape merge only adds, so no
 *   feature takes one away;
 * - a living requirement's `Schemas:` line, after this feature's requirement
 *   deltas are folded in (`afterMerge`), so a requirement the feature removes
 *   or rewrites without the line has stopped naming it. One the feature WRITES
 *   is graded by `spine.schema-undefined` instead — the same breach, reported
 *   once, against the line the author is editing;
 * - a `$ref` in another living schema that lands in the retired document.
 *
 * Failing closed where it cannot look: a map that does not parse, or a living
 * spec file that does not read, counts as a consumer it could not rule out —
 * an unreadable document never vouches that nothing depends on a contract.
 */
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { loadArchitecture } from "../../c4/project/architecture.js";
import { afterMerge } from "../../consumers/after.js";
import { parseRequirements, readRequirementsDocument } from "../../document/parse.js";
import { type Requirement } from "../../document/spec.js";
import type { FleetContext } from "../../fleet-context.js";
import type { DocsDir, FeatureDir } from "../../kernel/ids/dirs.js";
import type { RawServiceId } from "../../kernel/ids/service.js";
import { featureSpecPaths, landscapePath, servicePathsAt, SPEC_AXES } from "../../repo/paths.js";
import { enumeratedServices } from "../../repo/service-target.js";
import type { Issue } from "../../vocabulary/issue.js";
import { type SchemaCorpus } from "../../jsonschema/corpus.js";
import { type SchemaDelta } from "../../jsonschema/delta/delta.js";
import { firstFew } from "../../jsonschema/grade.js";
import { refTarget } from "../../jsonschema/refs.js";

/** One requirement a feature WRITES (ADDED or MODIFIED), with where it sits. */
export interface WrittenRequirement {
  service: RawServiceId;
  file: string;
  requirement: Requirement;
}

/** A requirement file through the invocation's memo when there is one — absent reads as none. */
async function requirementsAt(path: string, context?: FleetContext): Promise<Requirement[] | undefined> {
  if (!existsSync(path)) return undefined;
  return context === undefined ? parseRequirements(await readRequirementsDocument(path)) : context.readRequirements(path);
}

/**
 * The requirements this feature adds or rewrites, in both spec files of every
 * service it carries a delta for. A delta that does not read is the delta
 * checks' finding (`delta.*`); here it names no schema.
 */
export async function featureRequirements(featureDir: FeatureDir, services: readonly RawServiceId[], context?: FleetContext): Promise<WrittenRequirement[]> {
  const out: WrittenRequirement[] = [];
  for (const service of services) {
    for (const axis of SPEC_AXES) {
      const reqs = await requirementsAt(featureSpecPaths(featureDir, service)[axis.key], context).catch(() => undefined);
      for (const requirement of reqs ?? []) {
        if (requirement.kind === "ADDED" || requirement.kind === "MODIFIED") out.push({ service, file: axis.file, requirement });
      }
    }
  }
  return out;
}

export interface RetirementCheck {
  docsDir: DocsDir;
  featureDir: FeatureDir;
  retirements: readonly SchemaDelta[];
  /** The living corpus, and every path this feature's documents land on — a schema it rewrites is graded as rewritten. */
  living: SchemaCorpus;
  touched: ReadonlySet<string>;
  context?: FleetContext;
}

export async function retirementIssues(check: RetirementCheck): Promise<Issue[]> {
  const { docsDir, featureDir, retirements, living, touched, context } = check;
  const rel = (path: string): string => relative(docsDir, path).replaceAll("\\", "/");
  const names = new Map<string, string[]>(retirements.map((r) => [`${r.service}/${r.read.name}`, []]));
  const note = (token: string, line: string): void => {
    names.get(token)?.push(line);
  };
  const all = (line: string): void => {
    for (const lines of names.values()) lines.push(line);
  };

  // The map's edges.
  if (existsSync(landscapePath(docsDir))) {
    const land = context === undefined ? await loadArchitecture(docsDir) : await context.architecture(docsDir);
    if (land.errors.length > 0) all("architecture/ does not parse — no edge naming the schema could be ruled out");
    for (const r of land.relationships) {
      if (r.schema !== undefined) note(r.schema, `edge ${r.source} -> ${r.target} in architecture/`);
    }
  }

  // Every living requirement, after this feature's deltas.
  for (const svc of await enumeratedServices(docsDir, context)) {
    const paths = servicePathsAt(svc.dir);
    for (const axis of SPEC_AXES) {
      let livingReqs: Requirement[] | undefined;
      try {
        livingReqs = await requirementsAt(paths[axis.key], context);
      } catch {
        // Unreadable: it could name the schema, so it counts — failing closed.
        all(`${rel(paths[axis.key])} does not read — its requirements could not be ruled out`);
        continue;
      }
      if (livingReqs === undefined) continue;
      const delta = await requirementsAt(featureSpecPaths(featureDir, svc.id)[axis.key], context).catch(() => undefined);
      for (const { requirement, written } of afterMerge(livingReqs, delta)) {
        if (written) continue;
        for (const token of requirement.schemas) note(token, `requirement '${requirement.name}' in ${rel(paths[axis.key])}`);
      }
    }
  }

  // Every other living schema's references into a retired document.
  const retiredAt = new Map(retirements.map((r) => [r.target, `${r.service}/${r.read.name}`]));
  for (const doc of living.docs) {
    if (touched.has(doc.path) || doc.read.kind !== "schema") continue;
    const origin = { path: doc.path, json: doc.read.json, ...(doc.read.id === undefined ? {} : { id: doc.read.id }) };
    for (const site of doc.read.refs) {
      const target = await refTarget(site.ref, origin, living);
      const token = "path" in target ? retiredAt.get(target.path) : undefined;
      if (token !== undefined) note(token, `\`$ref\` '${site.ref}' at ${site.pointer} in ${rel(doc.path)}`);
    }
  }

  const issues: Issue[] = [];
  for (const retirement of retirements) {
    const token = `${retirement.service}/${retirement.read.name}`;
    const still = names.get(token) ?? [];
    if (still.length === 0) continue;
    issues.push({
      severity: "error",
      code: "schema.remove-consumed",
      subject: retirement.service,
      message:
        `this feature retires schema ${token}, and ${still.length} reference(s) would still name it after the merge (${firstFew(still)}) — ` +
        "the next `loam validate --all` would report each against a document this feature does not touch. Move them off it in this feature, or archive with --approve",
      details: still,
    });
  }
  return issues;
}
