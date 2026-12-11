/**
 * Does a schema's `$ref` land on something INSIDE the docs repo?
 *
 * A document contract is only as complete as what it references: a consumer
 * that compiles `verdict.schema.json` needs every document behind its `$ref`s,
 * and a reference into nowhere is a schema no validator will load. So every
 * `$ref` in a schema position resolves here, against the corpus the docs repo
 * holds — never the network. loam makes no network calls, and a contract that
 * only compiles with a fetch is a contract the docs repo does not actually
 * hold.
 *
 * THE RESOLUTION RULE, in the order a JSON Schema validator applies it:
 *
 * 1. The URI half is split from the fragment at the first `#`.
 * 2. An empty URI half is the document itself.
 * 3. Otherwise it is resolved against the document's root `$id` when that is
 *    an absolute URI (or taken as written when it is one itself), and looked
 *    up among the root `$id`s every schema in the docs repo declares — that is
 *    how a schema names another by identity, the way its consumers will.
 * 4. A relative URI half no `$id` answers is a FILE path, relative to the
 *    referencing document, and must name a JSON file inside the docs repo —
 *    the convention for a schema split across files that declare no `$id`.
 *    An absolute URI no `$id` answers is unresolved: it points outside.
 * 5. The fragment is a JSON Pointer when it starts with `/`, walked over the
 *    target's own members; any other fragment is a plain name, matched against
 *    the `$anchor`s (and draft-07's `$id: "#name"`) anywhere in the target.
 *
 * What is NOT followed, said so the boundary reads as a decision: an `$id`
 * nested inside a subschema does not change the base URI here (loam resolves
 * against the document's root `$id` alone), and `$dynamicRef`/`$recursiveRef`
 * are not graded — both are machinery for meta-schemas and recursive
 * extension, not for the data contracts this axis exists for.
 */
import { dirname, relative, resolve } from "node:path";
import { isPathInside } from "../kernel/path-safety.js";
import { isRecord } from "../kernel/records.js";
import { type RefSite } from "./draft.js";

/** A JSON document as a corpus reads the tree: there and parsed, there and not JSON, or not there. */
export type CorpusJson = { kind: "json"; value: unknown } | { kind: "unreadable" } | { kind: "absent" };

/** What resolution reads: the docs root, the `$id` index, and any JSON file by absolute path. */
export interface RefCorpus {
  docsDir: string;
  /** Root `$id` (empty fragment stripped) → the path of the schema document declaring it. */
  byId: ReadonlyMap<string, string>;
  json(path: string): Promise<CorpusJson>;
}

/** The referencing document: where it is, and the base its root `$id` gives it. */
export interface RefOrigin {
  path: string;
  id?: string;
  json: unknown;
}

/** One `$ref` that lands nowhere, and why. */
export interface UnresolvedRef extends RefSite {
  reason: string;
}

/** Every `$ref` of `origin` that does not resolve inside the docs repo. */
export async function unresolvedRefs(origin: RefOrigin, refs: readonly RefSite[], corpus: RefCorpus): Promise<UnresolvedRef[]> {
  const out: UnresolvedRef[] = [];
  for (const site of refs) {
    const reason = await resolveRef(site.ref, origin, corpus);
    if (reason !== null) out.push({ ...site, reason });
  }
  return out;
}

/**
 * Where a `$ref` lands: the absolute path of the document it points into, or
 * the reason it lands nowhere. Exported for the retirement gate, which asks
 * whether a reference that resolves TODAY points into the document a feature
 * takes away.
 */
export async function refTarget(
  ref: string,
  origin: RefOrigin,
  corpus: RefCorpus,
): Promise<{ path: string; json: unknown; fragment: string } | { reason: string }> {
  const hash = ref.indexOf("#");
  const uri = hash < 0 ? ref : ref.slice(0, hash);
  const fragment = hash < 0 ? "" : ref.slice(hash + 1);
  if (uri === "") return { path: origin.path, json: origin.json, fragment };

  const absolute = absoluteUri(uri, origin.id);
  if (absolute !== null) {
    const declared = corpus.byId.get(absolute);
    if (declared !== undefined) {
      const read = await corpus.json(declared);
      if (read.kind === "json") return { path: declared, json: read.value, fragment };
      return { reason: `'${absolute}' is the \`$id\` of ${rel(corpus, declared)}, which does not read as JSON` };
    }
    if (URL.canParse(uri)) return { reason: `no schema in the docs repo declares \`$id\` '${absolute}' — a reference outside the docs repo is a contract it does not hold` };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // A malformed percent-escape names no file: report it as written.
    return { reason: `'${uri}' is not a well-formed URI reference` };
  }
  const path = resolve(dirname(origin.path), decoded);
  if (!isPathInside(corpus.docsDir, path)) return { reason: `'${uri}' points outside the docs repo` };
  const read = await corpus.json(path);
  if (read.kind === "absent") {
    return { reason: `no file at ${rel(corpus, path)}${absolute === null ? "" : `, and no schema declares \`$id\` '${absolute}'`}` };
  }
  if (read.kind === "unreadable") return { reason: `${rel(corpus, path)} does not read as JSON` };
  return { path, json: read.value, fragment };
}

async function resolveRef(ref: string, origin: RefOrigin, corpus: RefCorpus): Promise<string | null> {
  const target = await refTarget(ref, origin, corpus);
  if ("reason" in target) return target.reason;
  if (target.fragment === "") return null;
  const where = target.path === origin.path ? "this document" : rel(corpus, target.path);
  if (target.fragment.startsWith("/")) {
    return pointerResolves(target.json, target.fragment) ? null : `${where} has nothing at \`#${target.fragment}\``;
  }
  return anchors(target.json).has(target.fragment) ? null : `${where} declares no \`$anchor\` '${target.fragment}'`;
}

/** The URI a reference names, made absolute against a root `$id` that is absolute; null when it stays relative. */
function absoluteUri(uri: string, base: string | undefined): string | null {
  if (URL.canParse(uri)) return stripFragment(new URL(uri).href);
  if (base !== undefined && URL.canParse(base)) return stripFragment(new URL(uri, base).href);
  return null;
}

function stripFragment(href: string): string {
  const hash = href.indexOf("#");
  return hash < 0 ? href : href.slice(0, hash);
}

/** Walk an RFC 6901 pointer (percent-decoded first, as a URI fragment is) over own members only. */
function pointerResolves(json: unknown, fragment: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    // A malformed escape is a pointer that addresses nothing.
    return false;
  }
  let at: unknown = json;
  for (const raw of decoded.split("/").slice(1)) {
    const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(at)) {
      if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= at.length) return false;
      at = at[Number(key)];
    } else if (isRecord(at) && Object.hasOwn(at, key)) {
      at = at[key];
    } else {
      return false;
    }
  }
  return true;
}

/** Every plain-name anchor a document declares, at any depth. */
function anchors(json: unknown): Set<string> {
  const out = new Set<string>();
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(visit);
      return;
    }
    if (!isRecord(v)) return;
    for (const key of ["$anchor", "$dynamicAnchor"]) {
      if (typeof v[key] === "string") out.add(v[key] as string);
    }
    const id = v["$id"];
    if (typeof id === "string" && id.startsWith("#") && id.length > 1) out.add(id.slice(1));
    Object.values(v).forEach(visit);
  };
  visit(json);
  return out;
}

function rel(corpus: RefCorpus, path: string): string {
  return relative(corpus.docsDir, path).replaceAll("\\", "/");
}
