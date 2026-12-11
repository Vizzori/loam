/**
 * Every schema document the docs repo holds — living, or as a feature's merge
 * would leave it — read once, and indexed the three ways the axis joins on it:
 * by `<service>/<name>` token, by root `$id`, and by path.
 *
 * One corpus for both scopes because the two questions are one question asked
 * of two trees. `validate` asks it of the tree as it is; the feature gate asks
 * it of the tree the archive would write, which is the living corpus with the
 * feature's documents laid over their living paths — a created schema where
 * none was, a replacement over its namesake, a retirement as an absence. A
 * `$ref` from a delta schema resolves against THAT tree, from the path the
 * document will occupy, so a reference into a sibling the same feature adds
 * resolves, and one into a document it retires does not.
 */
import { readFile } from "node:fs/promises";
import { decodeDocument } from "../kernel/document-bytes.js";
import { type ServiceDir } from "../kernel/ids/dirs.js";
import { servicePathsAt } from "../repo/paths.js";
import { parseSchemaToken, readSchemaFile, schemaFiles, type SchemaRead } from "./read.js";
import { type CorpusJson, type RefCorpus } from "./refs.js";

/** A service as the corpus needs it: its id, and the enumerated directory its `schemas/` sits in. */
export interface ServiceDirRef {
  id: string;
  dir: ServiceDir;
}

/** One schema document at its place in the tree — `path` is where it lives (or will, once merged). */
export interface CorpusDoc {
  service: string;
  name: string;
  path: string;
  read: SchemaRead;
}

export interface SchemaCorpus extends RefCorpus {
  readonly docs: readonly CorpusDoc[];
  /** Root `$id` → every document declaring it; more than one is `schema.id-duplicate`. */
  readonly declaring: ReadonlyMap<string, readonly CorpusDoc[]>;
  /** The document a `<service>/<name>` token names, or undefined when the corpus holds none. */
  named(token: string): CorpusDoc | undefined;
}

/** How a corpus reads: memoised text when the caller has a reader, and the feature's documents to lay over the tree. */
export interface CorpusOptions {
  text?: (path: string) => Promise<string>;
  /** Feature-delta documents, each at its LIVING path; a retirement removes the document there. */
  overlay?: readonly CorpusDoc[];
}

/**
 * Read every service's schemas and index them. Sequential on purpose: the
 * directories are few and small, and the order of `docs` is the order of the
 * enumeration, which is what makes a duplicate `$id`'s message name the same
 * two files on every run.
 */
export async function schemaCorpus(docsDir: string, services: readonly ServiceDirRef[], options: CorpusOptions = {}): Promise<SchemaCorpus> {
  const overlay = new Map((options.overlay ?? []).map((d) => [d.path, d]));
  const docs: CorpusDoc[] = [];
  for (const svc of services) {
    for (const file of (await schemaFiles(servicePathsAt(svc.dir).schemasDir)).files) {
      if (overlay.has(file.path)) continue;
      const text = options.text === undefined ? undefined : await readText(options.text, file.path);
      docs.push({ service: svc.id, name: file.name, path: file.path, read: await readSchemaFile(file, "living", text) });
    }
  }
  for (const doc of overlay.values()) {
    if (doc.read.kind !== "retirement") docs.push(doc);
  }
  return indexed(docsDir, docs, new Set([...overlay.values()].filter((d) => d.read.kind === "retirement").map((d) => d.path)));
}

/**
 * The text of a living schema through the caller's memo, or undefined when the
 * memo refuses it (bytes that are not UTF-8) — `readSchemaFile` then reads the
 * file itself and reports the same refusal as the document's own problem.
 */
async function readText(text: (path: string) => Promise<string>, path: string): Promise<string | undefined> {
  try {
    return await text(path);
  } catch {
    // Unreadable through the memo is graded by the direct read that follows.
    return undefined;
  }
}

function indexed(docsDir: string, docs: CorpusDoc[], retired: ReadonlySet<string>): SchemaCorpus {
  const declaring = new Map<string, CorpusDoc[]>();
  const byPath = new Map<string, CorpusDoc>();
  for (const doc of docs) {
    byPath.set(doc.path, doc);
    if (doc.read.kind !== "schema" || doc.read.id === undefined) continue;
    const list = declaring.get(doc.read.id);
    if (list === undefined) declaring.set(doc.read.id, [doc]);
    else list.push(doc);
  }
  const byId = new Map([...declaring].map(([id, list]) => [id, list[0]!.path]));
  const files = new Map<string, Promise<CorpusJson>>();
  return {
    docsDir,
    docs,
    declaring,
    byId,
    named(token) {
      const t = parseSchemaToken(token);
      return t === null ? undefined : docs.find((d) => d.service === t.service && d.name === t.name);
    },
    json(path) {
      if (retired.has(path)) return Promise.resolve({ kind: "absent" });
      const doc = byPath.get(path);
      if (doc !== undefined) return Promise.resolve(doc.read.kind === "schema" ? { kind: "json", value: doc.read.json } : { kind: "unreadable" });
      // Any other JSON file inside the docs repo — a definitions file a schema
      // splits out without giving it an `$id` — read once per corpus.
      let read = files.get(path);
      if (read === undefined) {
        read = readJson(path);
        files.set(path, read);
      }
      return read;
    },
  };
}

async function readJson(path: string): Promise<CorpusJson> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch {
    // Missing — or a directory, or unreadable — is the same answer to a
    // reference: there is no document at that address.
    return { kind: "absent" };
  }
  try {
    return { kind: "json", value: JSON.parse(decodeDocument(bytes, path)) };
  } catch {
    // Present but not UTF-8 JSON: the reference lands on something no
    // validator can load, which `refs.ts` says in its own words.
    return { kind: "unreadable" };
  }
}
