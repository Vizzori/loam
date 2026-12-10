/**
 * The document-contract axis at service scope: the JSON Schemas this service
 * publishes under `schemas/`, and every `<service>/<name>` token that names
 * one, graded against the docs repo as it stands.
 *
 * Its own package beside `../events/` because it is that axis's sibling and
 * not part of it: nothing here joins on a message, nothing there reads a
 * schema. The rules themselves live in `core/jsonschema/` — the feature gate
 * (`core/coherence/schemas/`) asks the same ones of the tree a merge would
 * leave, so this module only decides which documents and which tokens belong
 * to THIS service's report, and how each verdict is spelled.
 *
 * WHERE A TOKEN IS GRADED, so every one is graded exactly once per
 * `validate --all`:
 * - a requirement's `Schemas:` line, on the service whose document carries it —
 *   the author of the line is the one who can fix it;
 * - an edge's `metadata { schema }`, on the service the token names as OWNER
 *   when that is a fleet service — the HTTP spine's rule, where the provider
 *   sees every inbound link to its contract, so a schema's maintainers learn a
 *   rename broke somebody — and otherwise on the service at the edge's source,
 *   or its target when the source is no service of the fleet: a token whose
 *   owner half is a typo has no owner to tell.
 */
import { dirname, relative } from "node:path";
import { type LoadedDoc } from "../../../../core/c4/likec4.js";
import type { FleetContext } from "../../../../core/fleet-context.js";
import type { DocsDir } from "../../../../core/kernel/ids/dirs.js";
import type { DeclaredService, PathableService, RawServiceId } from "../../../../core/kernel/ids/service.js";
import { type Requirement } from "../../../../core/document/spec.js";
import { type ServicePaths } from "../../../../core/repo/paths.js";
import { enumeratedServices } from "../../../../core/repo/service-target.js";
import { type Finding } from "../../../../core/vocabulary/report.js";
import { schemaCorpus } from "../../../../core/jsonschema/corpus.js";
import { duplicateSentence, firstFew, gradeDocument, refSentence, tokenProblem } from "../../../../core/jsonschema/grade.js";
import { plural } from "../../../policy/format.js";
import { parseSchemaToken, schemaFiles } from "../../../../core/jsonschema/read.js";

/** What the service target hands the schema axis. */
export interface SchemaAxis {
  docsDir: DocsDir;
  service: PathableService;
  paths: ServicePaths;
  /** Both spec files' requirements that still govern something — a REMOVED one names nothing. */
  reqs: ReadonlyArray<{ file: string; requirements: readonly Requirement[] }>;
  /** The living landscape, or null when the repo has none. */
  land: LoadedDoc | null;
  /** Its element→service resolver; null exactly when `land` is. */
  landSvcOf: ((id: string) => DeclaredService) | null;
  /** Service directories that exist. */
  known: ReadonlySet<RawServiceId>;
  fleet: FleetContext;
}

export async function schemaAxisFindings(axis: SchemaAxis): Promise<Finding[]> {
  const { docsDir, service, paths, fleet } = axis;
  const me: string = service;
  const known: ReadonlySet<string> = axis.known;
  const listing = await schemaFiles(paths.schemasDir);
  const tokens = [
    ...axis.reqs.flatMap(({ file, requirements }) =>
      requirements.filter((r) => r.kind !== "REMOVED").flatMap((r) => r.schemas.map((token) => ({ token, where: `${file} requirement '${r.name}'` }))),
    ),
    ...edgeTokens(axis, me, known),
  ];
  // Nothing published and nothing named: the axis is opt-in, and a service
  // that has not opted in pays one readdir for it.
  if (listing.files.length === 0 && listing.stray.length === 0 && tokens.length === 0) return [];

  const findings: Finding[] = [];
  const rel = (path: string): string => relative(docsDir, path).replaceAll("\\", "/");
  const services = await enumeratedServices(docsDir, fleet);
  const corpus = await schemaCorpus(docsDir, services.map((s) => ({ id: s.id, dir: s.dir })), { text: (path) => fleet.readText(path) });

  for (const path of listing.stray) {
    findings.push({
      severity: "error",
      code: "schema.invalid",
      subject: service,
      message: `${rel(path)} sits in ${service}'s schemas/ but is not named <name>.schema.json — loam reads it as no contract, so nothing grades it and no token can name it. Rename it, or move it out of schemas/`,
      locations: [{ path: rel(path), role: "primary" }],
    });
  }

  const own = corpus.docs.filter((d) => dirname(d.path) === paths.schemasDir);
  let clean = 0;
  const drafts = new Set<string>();
  for (const doc of own) {
    const grade = await gradeDocument(doc, corpus);
    const at = [{ path: rel(doc.path), role: "primary" as const }];
    if (grade.problems.length > 0) {
      findings.push({
        severity: "error",
        code: "schema.invalid",
        subject: service,
        message: `${rel(doc.path)} is not a JSON Schema loam can read (${service}/${doc.name}) — ${grade.problems[0]}`,
        details: grade.problems,
        locations: at,
      });
    }
    if (grade.duplicates.length > 0) {
      findings.push({ severity: "error", code: "schema.id-duplicate", subject: service, message: duplicateSentence(doc, grade.duplicates, corpus), locations: at });
    }
    if (grade.unresolved.length > 0) {
      findings.push({
        severity: "error",
        code: "schema.ref-unresolved",
        subject: service,
        message:
          `${rel(doc.path)}: ${plural(grade.unresolved.length, "`$ref`")} ${grade.unresolved.length === 1 ? "resolves" : "resolve"} to nothing inside the docs repo, so a consumer compiling ${service}/${doc.name} cannot load it — ` +
          firstFew(grade.unresolved.map(refSentence)),
        details: grade.unresolved.map(refSentence),
        locations: at,
      });
    }
    if (grade.problems.length + grade.duplicates.length + grade.unresolved.length === 0) {
      clean += 1;
      if (doc.read.kind === "schema") drafts.add(doc.read.draft);
    }
  }
  // A stray beside clean documents still leaves the directory unclean: the
  // ok line is a claim about everything in it.
  if (own.length > 0 && clean === own.length && listing.stray.length === 0) {
    findings.push({
      severity: "ok",
      code: "schema.valid",
      subject: service,
      message: `${service}: ${plural(own.length, "schema")} read as JSON Schema ${[...drafts].sort().join(", ")} — every \`$ref\` resolves inside the docs repo`,
    });
  }

  for (const { token, where } of tokens) {
    const problem = tokenProblem(token, corpus, known);
    if (problem === null) continue;
    findings.push({ severity: "error", code: "spine.schema-undefined", subject: service, message: `${service}: ${where} names schema '${token}', but ${problem}` });
  }
  return findings;
}

/**
 * The landscape edges whose `schema` token this service grades (the rule in
 * the header). A map that does not parse grades no edge: the spine already
 * says so once, as `spine.landscape-invalid`, and an edge read out of a broken
 * project is not evidence of anything.
 */
function edgeTokens(axis: SchemaAxis, me: string, known: ReadonlySet<string>): Array<{ token: string; where: string }> {
  const { land, landSvcOf } = axis;
  if (land === null || land.errors.length > 0 || landSvcOf === null) return [];
  const out: Array<{ token: string; where: string }> = [];
  for (const r of land.relationships) {
    if (r.schema === undefined) continue;
    const owner = parseSchemaToken(r.schema)?.service;
    const source: string = landSvcOf(r.source);
    const grader = owner !== undefined && known.has(owner) ? owner : known.has(source) ? source : landSvcOf(r.target);
    if (grader === me) out.push({ token: r.schema, where: `landscape edge ${r.source} -> ${r.target}` });
  }
  return out;
}
