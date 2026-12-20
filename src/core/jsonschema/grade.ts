/**
 * The verdicts one schema document and one join token earn against a corpus —
 * computed once here, filed as validate's `Finding`s for the living tree
 * (`commands/validate/service/schemas/`) and as the feature gate's `Issue`s
 * for a feature's deltas (`core/coherence/schemas/`). The two scopes share every rule and differ
 * only in which tree the corpus describes, so a document the gate passes is a
 * document the next `validate --all` passes.
 */
import { relative } from "node:path";
import { nearestIds } from "../repo/entries.js";
import { SCHEMAS_DIR } from "../repo/paths.js";
import { parseSchemaToken, schemaFileName } from "./read.js";
import { unresolvedRefs, type UnresolvedRef } from "./refs.js";
import { type CorpusDoc, type SchemaCorpus } from "./corpus.js";

/** What one document earns: shape problems (`schema.invalid`), `$id` twins, dangling `$ref`s. */
export interface DocumentGrade {
  problems: string[];
  /** The OTHER documents declaring this document's root `$id`. */
  duplicates: CorpusDoc[];
  unresolved: UnresolvedRef[];
}

export async function gradeDocument(doc: CorpusDoc, corpus: SchemaCorpus): Promise<DocumentGrade> {
  const read = doc.read;
  if (read.kind !== "schema") return { problems: read.problems, duplicates: [], unresolved: [] };
  const duplicates = read.id === undefined ? [] : (corpus.declaring.get(read.id) ?? []).filter((d) => d.path !== doc.path);
  // Resolved from the document's place in THIS tree — its living path, even
  // for a delta that has not been merged yet — so a relative reference means
  // what it will mean once the file lands.
  const unresolved = await unresolvedRefs({ path: doc.path, json: read.json, ...(read.id === undefined ? {} : { id: read.id }) }, read.refs, corpus);
  return { problems: read.problems, duplicates, unresolved };
}

/** A document's path as a reader finds it — docs-relative, `/`-separated. */
export function corpusPath(corpus: SchemaCorpus, path: string): string {
  return relative(corpus.docsDir, path).replaceAll("\\", "/");
}

/** The sentence a `$id` collision is reported with, from either side of it. */
export function duplicateSentence(doc: CorpusDoc, others: readonly CorpusDoc[], corpus: SchemaCorpus): string {
  const id = doc.read.kind === "schema" ? doc.read.id : undefined;
  return (
    `${corpusPath(corpus, doc.path)} declares \`$id\` '${id ?? ""}', and so ${others.length === 1 ? "does" : "do"} ` +
    `${others.map((o) => corpusPath(corpus, o.path)).join(", ")} — a \`$ref\` to that URI lands on whichever one a validator loaded first. ` +
    "Give each contract its own `$id`"
  );
}

/**
 * Why a `<service>/<name>` token names no schema, or null when it names one —
 * the reason alone, which a caller spells as `names schema '<token>', but <reason>`.
 *
 * `services` is every service the token may name in this scope — the
 * enumerated fleet, plus the services a feature introduces at feature scope —
 * so a typo in the owner half reads as a typo rather than as a missing file
 * under a directory that was never going to exist.
 */
export function tokenProblem(token: string, corpus: SchemaCorpus, services: ReadonlySet<string>): string | null {
  const t = parseSchemaToken(token);
  if (t === null) {
    return "that is not a schema token — a schema is named `<service>/<name>`, the owning service's id and the file name before `.schema.json`";
  }
  if (!services.has(t.service)) {
    const near = nearestIds(t.service, [...services]);
    return `no service '${t.service}' exists — there is no services/<…>/${t.service}/${near.length === 0 ? "" : ` (did you mean ${near.map((n) => `'${n}/${t.name}'`).join(" or ")}?)`}`;
  }
  if (corpus.named(token) !== undefined) return null;
  const own = corpus.docs.filter((d) => d.service === t.service).map((d) => d.name);
  const near = nearestIds(t.name, own);
  return (
    `${t.service} publishes no schema '${t.name}' — no ${SCHEMAS_DIR}/${schemaFileName(t.name)} in its directory` +
    (near.length === 0 ? "" : ` (did you mean ${near.map((n) => `'${t.service}/${n}'`).join(" or ")}?)`)
  );
}

/** One dangling `$ref` as a message spells it: what it says, where it sits, and why it lands on nothing. */
export function refSentence(u: UnresolvedRef): string {
  return `'${u.ref}' at ${u.pointer} (${u.reason})`;
}

/**
 * The first few of a list, and how many more. A message names its evidence so
 * a reader can act on the line alone; `details` carries the whole list.
 */
export function firstFew(items: readonly string[], shown = 3): string {
  const head = items.slice(0, shown).join("; ");
  return items.length > shown ? `${head}; and ${items.length - shown} more` : head;
}
