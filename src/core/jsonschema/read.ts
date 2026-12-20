/**
 * The document-contract axis on disk: where a service's JSON Schemas live, what
 * one is called, how the rest of the corpus names it, and what reading one
 * yields.
 *
 * A JSON Schema here is a CONTRACT a service publishes for a JSON document
 * that is neither a request nor a message — a CLI's `--json` output, a verdict
 * file, a job or config file another program writes or reads. The service
 * that owns the shape keeps it at `services/<svc>/schemas/<name>.schema.json`,
 * and the rest of the corpus names it `<svc>/<name>`: an edge's
 * `metadata { schema '<svc>/<name>' }`, a requirement's `Schemas:` line. The
 * owner is IN the token, unlike an operationId or a message name, because the
 * names that suit a document contract — `config`, `report`, `job` — are exactly
 * the ones two products both have, and a bare name would turn the second one
 * into a contested join the first one never chose.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeDocument } from "../kernel/document-bytes.js";
import { isRecord } from "../kernel/records.js";
import { DRAFT_LIST, draftOf, walkSchema, type Draft, type RefSite } from "./draft.js";

/** What a schema document's file name ends with — the name is what comes before it. */
export const SCHEMA_SUFFIX = ".schema.json";
/** The one key a feature-delta document carries to retire the living schema of its name. */
export const REMOVE_KEY = "x-loam-remove";

/**
 * A schema's name: lowercase words joined by `-` or `.`. The name is half of
 * every join token and a file name besides, so it is held to a grammar that
 * spells the same on every filesystem and inside a LikeC4 string.
 */
const NAME_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

/** A `<service>/<name>` token, split. Membership of the service is the caller's question. */
export interface SchemaToken {
  service: string;
  name: string;
}

/** Split a join token, or null when it is not `<service>/<name>` with a legal name. */
export function parseSchemaToken(token: string): SchemaToken | null {
  const m = /^([^/\s]+)\/([^/\s]+)$/.exec(token);
  if (m === null || !NAME_RE.test(m[2]!)) return null;
  return { service: m[1]!, name: m[2]! };
}

/** The file name a schema of this name lives in. */
export function schemaFileName(name: string): string {
  return `${name}${SCHEMA_SUFFIX}`;
}

/** One schema file in a `schemas/` directory, by the name its file spells. */
export interface SchemaFile {
  name: string;
  path: string;
}

/** What a `schemas/` directory holds: the schema files, and the `.json` files misnamed beside them. */
export interface SchemaListing {
  files: SchemaFile[];
  /** `.json` files that do not end in `.schema.json` — loam reads none of them as a contract. */
  stray: string[];
}

/**
 * The schema files directly inside `dir`, sorted by name. Absent is empty: a
 * service with no `schemas/` publishes no document contract, which is the
 * ordinary case and never a finding. Sub-directories and non-JSON files are
 * not read — a directory of example instances or a README beside the schemas
 * is legitimate — but a `.json` file that is not named `*.schema.json` is
 * returned as `stray`, because it reads to a person as a contract loam grades
 * and is one nothing grades.
 */
export async function schemaFiles(dir: string): Promise<SchemaListing> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    // Not there (or not a directory) reads as no schemas: the directory is
    // opt-in, and its absence is the common, healthy case.
    return { files: [], stray: [] };
  }
  const files: SchemaFile[] = [];
  const stray: string[] = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(".json")) continue;
    if (e.name.endsWith(SCHEMA_SUFFIX)) files.push({ name: e.name.slice(0, -SCHEMA_SUFFIX.length), path: join(dir, e.name) });
    else stray.push(join(dir, e.name));
  }
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  stray.sort();
  return { files, stray };
}

/**
 * One schema document as read: a contract with its draft, root `$id` and
 * `$ref`s; a retirement marker (feature deltas only); or nothing loam can
 * grade. `problems` non-empty on a `schema` means `schema.invalid` — the
 * document parsed but is not a schema in the draft it declares.
 */
export type SchemaRead =
  | {
      kind: "schema";
      name: string;
      path: string;
      draft: Draft;
      /** The root `$id` with an empty trailing fragment stripped, when the document declares one. */
      id?: string;
      json: Record<string, unknown>;
      refs: RefSite[];
      problems: string[];
    }
  | { kind: "retirement"; name: string; path: string; problems: string[] }
  | { kind: "unreadable"; name: string; path: string; problems: string[] };

/** Where a read happens — a living `schemas/` directory, or a feature delta's, where a retirement is legal. */
export type ReadScope = "living" | "delta";

/**
 * Read one schema file. `text` is handed in when the caller already holds the
 * bytes decoded (a `FleetContext` memo); otherwise the file is read here,
 * through the one decoder that refuses bytes that are not UTF-8 rather than
 * substituting U+FFFD for them.
 */
export async function readSchemaFile(file: SchemaFile, scope: ReadScope, text?: string): Promise<SchemaRead> {
  const { name, path } = file;
  let json: unknown;
  try {
    json = JSON.parse(text ?? decodeDocument(await readFile(path), path));
  } catch (err) {
    return { kind: "unreadable", name, path, problems: [`does not read as JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const problems: string[] = [];
  if (!NAME_RE.test(name)) {
    problems.push(`'${name}' is not a schema name — lowercase letters and digits, words joined by \`-\` or \`.\`; it is half of the \`<service>/<name>\` token every join spells`);
  }
  if (!isRecord(json)) {
    return { kind: "unreadable", name, path, problems: [...problems, "the document is not a JSON object — a contract has to declare its `$schema`, which only an object can"] };
  }
  if (Object.hasOwn(json, REMOVE_KEY)) {
    if (scope === "living") {
      problems.push(`\`${REMOVE_KEY}\` is a feature-delta marker — in a living schema it retires nothing and travels to every consumer as a keyword`);
    } else {
      const extra = Object.keys(json).filter((k) => k !== REMOVE_KEY);
      if (json[REMOVE_KEY] !== true) problems.push(`\`${REMOVE_KEY}\` retires a schema only as \`true\``);
      if (extra.length > 0) problems.push(`a retirement carries nothing but \`${REMOVE_KEY}: true\` — found ${extra.map((k) => `\`${k}\``).join(", ")} beside it`);
      return { kind: "retirement", name, path, problems };
    }
  }
  const draft = draftOf(json["$schema"]);
  if (draft === null) {
    const said = typeof json["$schema"] === "string" ? `declares \`${json["$schema"]}\`` : "declares no `$schema`";
    return {
      kind: "unreadable",
      name,
      path,
      problems: [...problems, `${said} — a contract names its draft, and loam reads ${DRAFT_LIST} (\`https://json-schema.org/draft/2020-12/schema\` for a new one)`],
    };
  }
  const walk = walkSchema(json, draft);
  const rawId = json["$id"];
  const id = typeof rawId === "string" && rawId.length > 0 ? (rawId.endsWith("#") ? rawId.slice(0, -1) : rawId) : undefined;
  return {
    kind: "schema",
    name,
    path,
    draft,
    ...(id === undefined ? {} : { id }),
    json,
    refs: walk.refs,
    problems: [...problems, ...walk.problems],
  };
}
