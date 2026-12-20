/**
 * The document-contract axis of the feature gate: are the JSON Schemas this
 * feature creates, replaces or retires sound in the tree its merge would
 * leave — and does everything the feature writes that names a schema name one
 * that tree holds?
 *
 * The event axis's shape (`../events/`), one join over: the reader lives in
 * `core/jsonschema/`, and this package grades a feature's documents with it.
 * Every verdict is asked of the MERGED corpus — the living schemas with this
 * feature's documents laid over their living paths — because that is the
 * tree the next `loam validate --all` reads. A document that is sound only
 * against the living tree (a `$ref` into a sibling the same feature retires)
 * or only against the feature's own (a reference into a schema the living
 * fleet does not have) would pass here and fail there, against a file whoever
 * reads the finding did not write.
 *
 * The codes are validate's own wherever the breach is one validate also
 * reports — `schema.invalid`, `schema.id-duplicate`, `schema.ref-unresolved`,
 * `spine.schema-undefined` — so a finding reads the same before the archive
 * and after it. The two the gate alone can see are the retirement's:
 * `schema.remove-target-missing` and `schema.remove-consumed` (`./retired.ts`).
 */
import { relative } from "node:path";
import { type Rel } from "../../c4/likec4.js";
import type { FleetContext } from "../../fleet-context.js";
import type { DocsDir, FeatureDir } from "../../kernel/ids/dirs.js";
import type { RawServiceId } from "../../kernel/ids/service.js";
import { enumeratedServices } from "../../repo/service-target.js";
import type { Issue } from "../../vocabulary/issue.js";
import { schemaCorpus, type CorpusDoc, type SchemaCorpus } from "../../jsonschema/corpus.js";
import { featureSchemaDeltas, type SchemaDelta } from "../../jsonschema/delta/delta.js";
import { duplicateSentence, firstFew, gradeDocument, refSentence, tokenProblem } from "../../jsonschema/grade.js";
import { refTarget, unresolvedRefs } from "../../jsonschema/refs.js";
import { featureRequirements, retirementIssues } from "./retired.js";

/** What featureCoherence hands the schema axis — the delta facts it already computed. */
export interface SchemaCoherenceRequest {
  scope: { docsDir: DocsDir; featureDir: FeatureDir; featureId: string };
  /** The services this feature's specs/ touch. */
  svcNames: RawServiceId[];
  /** The delta's tagged relationships — the edges the landscape merge would splice. */
  taggedRels: Rel[];
  context?: FleetContext;
}

export async function schemaCoherence(request: SchemaCoherenceRequest): Promise<Issue[]> {
  const { scope, svcNames, taggedRels, context } = request;
  const { docsDir, featureDir } = scope;
  const { deltas, stray } = await featureSchemaDeltas(docsDir, featureDir, svcNames, context);
  const written = await featureRequirements(featureDir, svcNames, context);
  const tokens = [
    ...written.flatMap((w) => w.requirement.schemas.map((token) => ({ token, where: `requirement '${w.requirement.name}' in ${w.service}'s ${w.file} delta` }))),
    ...taggedRels.filter((r) => r.schema !== undefined).map((r) => ({ token: r.schema!, where: `tagged edge ${r.source} -> ${r.target}` })),
  ];
  // The axis costs nothing for a feature that touches no schema: no
  // directory read beyond the `specs/<svc>/schemas/` probes above, no fleet
  // corpus, no map.
  if (deltas.length === 0 && stray.length === 0 && tokens.length === 0) return [];

  const issues: Issue[] = [];
  const rel = (path: string): string => relative(docsDir, path).replaceAll("\\", "/");
  for (const path of stray) {
    issues.push({
      severity: "error",
      code: "schema.invalid",
      message: `${rel(path)} is a .json file in a schemas/ delta that is not named <name>.schema.json — the archive would copy nothing for it, and nothing grades it. Rename it, or move it out of schemas/`,
    });
  }

  const services = await enumeratedServices(docsDir, context);
  const text = context === undefined ? {} : { text: (path: string) => context.readText(path) };
  const overlay: CorpusDoc[] = deltas.map((d) => ({ service: d.service, name: d.read.name, path: d.target, read: d.read }));
  const living = await schemaCorpus(docsDir, services.map((s) => ({ id: s.id, dir: s.dir })), text);
  const merged = await schemaCorpus(docsDir, services.map((s) => ({ id: s.id, dir: s.dir })), { ...text, overlay });

  for (const delta of deltas) issues.push(...(await deltaIssues(delta, merged, rel)));
  issues.push(...(await brokenElsewhere(living, merged, deltas)));

  // A token this feature writes resolves against the merged tree, over every
  // service the merge leaves a directory for — so a requirement naming a
  // schema the same feature creates resolves, and one naming a schema it
  // retires does not.
  const known = new Set<string>([...services.map((s) => s.id), ...svcNames]);
  for (const { token, where } of tokens) {
    const problem = tokenProblem(token, merged, known);
    if (problem === null) continue;
    issues.push({ severity: "error", code: "spine.schema-undefined", message: `${where} names schema '${token}', but ${problem}` });
  }

  const retirements = deltas.filter((d) => d.read.kind === "retirement" && d.read.problems.length === 0);
  if (retirements.length > 0) {
    const touched = new Set(deltas.map((d) => d.target));
    issues.push(...(await retirementIssues({ docsDir, featureDir, retirements, living, touched, ...(context === undefined ? {} : { context }) })));
  }
  return issues;
}

/** What one delta document earns in the merged tree. */
async function deltaIssues(delta: SchemaDelta, merged: SchemaCorpus, rel: (path: string) => string): Promise<Issue[]> {
  const at = `${delta.service}/${delta.read.name}`;
  const file = rel(delta.read.path);
  if (delta.read.problems.length > 0 || delta.read.kind === "unreadable") {
    return [
      {
        severity: "error",
        code: "schema.invalid",
        subject: delta.service,
        message: `${file} is not a schema the archive can copy (${at}) — ${delta.read.problems[0] ?? "it does not read"}`,
        details: delta.read.problems,
      },
    ];
  }
  if (delta.read.kind === "retirement") {
    if (delta.living) return [];
    return [
      {
        severity: "error",
        code: "schema.remove-target-missing",
        subject: delta.service,
        message: `${file} retires ${at}, but ${delta.service} publishes no ${rel(delta.target)} — the archive would remove nothing while reporting a retirement. Check the file name`,
      },
    ];
  }
  const issues: Issue[] = [];
  const grade = await gradeDocument({ service: delta.service, name: delta.read.name, path: delta.target, read: delta.read }, merged);
  if (grade.duplicates.length > 0) {
    issues.push({
      severity: "error",
      code: "schema.id-duplicate",
      subject: delta.service,
      message: `${file} (as merged) — ${duplicateSentence({ service: delta.service, name: delta.read.name, path: delta.target, read: delta.read }, grade.duplicates, merged)}`,
    });
  }
  if (grade.unresolved.length > 0) {
    issues.push({
      severity: "error",
      code: "schema.ref-unresolved",
      subject: delta.service,
      message:
        `${file}: ${grade.unresolved.length} \`$ref\`(s) would resolve to nothing in the docs repo this merge leaves, so the archive would publish a contract no validator can load — ` +
        firstFew(grade.unresolved.map(refSentence)),
      details: grade.unresolved.map(refSentence),
    });
  }
  return issues;
}

/**
 * A reference in a schema this feature does NOT touch that resolves today and
 * would not after the merge — a replacement that drops the `$defs` entry a
 * sibling points into, say. A reference into a document the feature RETIRES is
 * left out: that is the retirement gate's (`schema.remove-consumed`, from
 * `./retired.ts`, which names this same document among the consumers). What
 * remains is a dangling reference this merge writes into a file it never
 * opens, so it is reported here, under the code validate gives it, naming the
 * file that would break.
 */
async function brokenElsewhere(living: SchemaCorpus, merged: SchemaCorpus, deltas: readonly SchemaDelta[]): Promise<Issue[]> {
  const touched = new Set(deltas.map((d) => d.target));
  const retired = new Set(deltas.filter((d) => d.read.kind === "retirement").map((d) => d.target));
  const issues: Issue[] = [];
  for (const doc of merged.docs) {
    if (touched.has(doc.path) || doc.read.kind !== "schema" || doc.read.refs.length === 0) continue;
    const origin = { path: doc.path, json: doc.read.json, ...(doc.read.id === undefined ? {} : { id: doc.read.id }) };
    const before = new Set((await unresolvedRefs(origin, doc.read.refs, living)).map((u) => u.pointer));
    const dropped = [];
    for (const u of await unresolvedRefs(origin, doc.read.refs, merged)) {
      if (before.has(u.pointer)) continue;
      const was = await refTarget(u.ref, origin, living);
      if ("path" in was && retired.has(was.path)) continue;
      dropped.push(u);
    }
    if (dropped.length === 0) continue;
    issues.push({
      severity: "error",
      code: "schema.ref-unresolved",
      subject: doc.service,
      message:
        `${doc.service}/${doc.name} (${relative(merged.docsDir, doc.path).replaceAll("\\", "/")}) references what this feature's replacement takes away — ` +
        `after the merge ${dropped.length} \`$ref\`(s) in it resolve to nothing: ${firstFew(dropped.map(refSentence))}`,
      details: dropped.map(refSentence),
    });
  }
  return issues;
}
