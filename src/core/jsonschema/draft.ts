/**
 * Which JSON Schema drafts a document contract may be written in, and the
 * shallow structural check that stands in for a meta-schema validator.
 *
 * WHY A WALK AND NOT A VALIDATOR. loam has three runtime dependencies on
 * purpose, and a JSON Schema implementation (with its meta-schemas, its
 * vocabularies, its regex dialect) would be a fourth for one question: "is
 * this document a schema at all, in the draft it claims". The OpenAPI and
 * AsyncAPI axes answer the same question about their own documents with the
 * same kind of walk over the parsed value (`core/openapi/doc.ts`,
 * `core/asyncapi/read.ts`), and this one follows them: every KNOWN keyword is
 * held to the JSON type its draft gives it, every subschema position is walked,
 * and an unknown keyword is left alone, because every draft reads one as an
 * annotation rather than an error. What a schema SAYS — whether `minimum`
 * belongs below `maximum`, whether a pattern means what its author hoped — is
 * not graded, exactly as nothing inside an OpenAPI schema is.
 *
 * WHY THESE THREE DRAFTS. 2020-12 is the current draft and the one a new
 * contract should be written in; 2019-09 and draft-07 are what most
 * hand-written schemas in the wild still declare, and all three share the
 * shape this walk holds them to — boolean subschemas, numeric
 * `exclusiveMinimum`/`exclusiveMaximum`, `$id` rather than `id`. Draft-04 and
 * draft-06 differ in exactly those places (draft-04's boolean `exclusiveMaximum`
 * reads as a valid number keyword to a 2020-12 validator and silently means
 * something else), so a document declaring one is refused by name rather than
 * graded under rules it does not follow.
 */
import { isRecord } from "../kernel/records.js";

/** A draft loam reads, by its short name. */
export type Draft = "2020-12" | "2019-09" | "draft-07";

/**
 * The `$schema` URIs that select a draft, with an empty trailing fragment
 * stripped before the lookup (`http://json-schema.org/draft-07/schema#` is how
 * draft-07 spells itself). draft-07 is accepted under both schemes because the
 * `https` spelling is how most editors complete it; the two later drafts
 * publish only `https`.
 */
const DRAFTS: ReadonlyMap<string, Draft> = new Map<string, Draft>([
  ["https://json-schema.org/draft/2020-12/schema", "2020-12"],
  ["https://json-schema.org/draft/2019-09/schema", "2019-09"],
  ["http://json-schema.org/draft-07/schema", "draft-07"],
  ["https://json-schema.org/draft-07/schema", "draft-07"],
]);

/** The drafts as one phrase, for messages that have to say what IS accepted. */
export const DRAFT_LIST = "2020-12, 2019-09 or draft-07";

/** The draft a `$schema` value selects, or null for one loam does not read. */
export function draftOf(value: unknown): Draft | null {
  if (typeof value !== "string") return null;
  const uri = value.endsWith("#") ? value.slice(0, -1) : value;
  return DRAFTS.get(uri) ?? null;
}

/** A `$ref` as written, and where it sits — `pointer` is a JSON Pointer into the document. */
export interface RefSite {
  pointer: string;
  ref: string;
}

/** What one walk of a document found: its shape problems, every `$ref` in a schema position. */
export interface SchemaWalk {
  problems: string[];
  refs: RefSite[];
}

const TYPE_NAMES = new Set(["null", "boolean", "object", "array", "number", "integer", "string"]);

/** Keywords whose value is ONE subschema, in every draft read here. */
const ONE_SCHEMA = ["additionalProperties", "contains", "propertyNames", "not", "if", "then", "else"];
/** The same, from 2019-09 on — in draft-07 these are unknown words, and unknown words are annotations. */
const ONE_SCHEMA_2019 = ["unevaluatedItems", "unevaluatedProperties", "contentSchema"];
/** Keywords whose value is an object whose every member is a subschema. */
const SCHEMA_MAP = ["properties", "patternProperties", "definitions"];
const SCHEMA_MAP_2019 = ["$defs", "dependentSchemas"];
/** Keywords whose value is a non-empty array of subschemas. */
const SCHEMA_LIST = ["allOf", "anyOf", "oneOf"];
const NON_NEGATIVE_INTEGER = ["maxLength", "minLength", "maxItems", "minItems", "maxProperties", "minProperties"];
const NON_NEGATIVE_INTEGER_2019 = ["maxContains", "minContains"];
const NUMBER = ["maximum", "exclusiveMaximum", "minimum", "exclusiveMinimum"];
const STRING = ["$id", "$ref", "$comment", "title", "description", "format", "contentEncoding", "contentMediaType"];
const BOOLEAN = ["uniqueItems", "readOnly", "writeOnly", "deprecated"];

/** `$anchor`'s grammar from 2019-09 — a plain name, nothing a URI fragment would have to escape. */
const ANCHOR_RE = /^[A-Za-z_][-A-Za-z0-9._]*$/;

/** One RFC 6901 token, escaped. */
function token(key: string): string {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

/**
 * Walk a whole document as the draft it declares, from its root.
 *
 * Schema positions only: a `$ref` key inside an `enum` member, a `const`, an
 * `examples` entry or an unknown keyword's value is DATA, and treating it as a
 * reference would grade an example payload as if it were a link — the walk
 * never enters those values at all.
 */
export function walkSchema(root: Record<string, unknown>, draft: Draft): SchemaWalk {
  const walk: SchemaWalk = { problems: [], refs: [] };
  visit(root, "", draft, walk);
  return walk;
}

function visit(schema: unknown, at: string, draft: Draft, walk: SchemaWalk): void {
  if (typeof schema === "boolean") return;
  if (!isRecord(schema)) {
    walk.problems.push(`${at || "/"}: a schema is an object or a boolean, not ${describe(schema)}`);
    return;
  }
  const later = draft !== "draft-07";
  const shape = (key: string, ok: boolean, want: string): void => {
    if (Object.hasOwn(schema, key) && !ok) walk.problems.push(`${at}/${token(key)}: must be ${want}, not ${describe(schema[key])}`);
  };
  const val = (key: string): unknown => schema[key];

  for (const key of [...ONE_SCHEMA, ...(later ? ONE_SCHEMA_2019 : []), ...(draft === "2020-12" ? [] : ["additionalItems"])]) {
    if (Object.hasOwn(schema, key)) visit(val(key), `${at}/${token(key)}`, draft, walk);
  }
  for (const key of [...SCHEMA_MAP, ...(later ? SCHEMA_MAP_2019 : [])]) {
    if (!Object.hasOwn(schema, key)) continue;
    const members = val(key);
    if (!isRecord(members)) {
      shape(key, false, "an object of schemas");
      continue;
    }
    for (const [name, sub] of Object.entries(members)) {
      if (key === "patternProperties" && !compiles(name)) {
        walk.problems.push(`${at}/patternProperties/${token(name)}: the key is not a regular expression`);
      }
      visit(sub, `${at}/${token(key)}/${token(name)}`, draft, walk);
    }
  }
  for (const key of [...SCHEMA_LIST, ...(draft === "2020-12" ? ["prefixItems"] : [])]) {
    if (!Object.hasOwn(schema, key)) continue;
    const list = val(key);
    if (!Array.isArray(list) || list.length === 0) {
      shape(key, false, "a non-empty array of schemas");
      continue;
    }
    list.forEach((sub, i) => visit(sub, `${at}/${token(key)}/${i}`, draft, walk));
  }
  itemsKeyword(schema, at, draft, walk);
  if (draft === "draft-07" && Object.hasOwn(schema, "dependencies")) dependencies(val("dependencies"), at, draft, walk);

  shape("type", typeKeyword(val("type")), `one of ${[...TYPE_NAMES].join(", ")}, or a non-empty array of them without repeats`);
  shape("required", Array.isArray(val("required")) && (val("required") as unknown[]).every((v) => typeof v === "string"), "an array of property names");
  shape("enum", Array.isArray(val("enum")), "an array");
  shape("examples", Array.isArray(val("examples")), "an array");
  shape("multipleOf", typeof val("multipleOf") === "number" && (val("multipleOf") as number) > 0, "a number greater than 0");
  for (const key of NUMBER) shape(key, typeof val(key) === "number", "a number");
  for (const key of [...NON_NEGATIVE_INTEGER, ...(later ? NON_NEGATIVE_INTEGER_2019 : [])]) {
    shape(key, Number.isInteger(val(key)) && (val(key) as number) >= 0, "a non-negative integer");
  }
  for (const key of STRING) shape(key, typeof val(key) === "string", "a string");
  for (const key of BOOLEAN) shape(key, typeof val(key) === "boolean", "a boolean");
  shape("pattern", typeof val("pattern") === "string" && compiles(val("pattern") as string), "a string holding a regular expression");
  if (later) {
    shape("$anchor", typeof val("$anchor") === "string" && ANCHOR_RE.test(val("$anchor") as string), "a plain name (letters, digits, `-`, `_`, `.`)");
    shape("dependentRequired", dependentRequired(val("dependentRequired")), "an object of property-name arrays");
  }
  if (typeof val("$ref") === "string") walk.refs.push({ pointer: `${at}/$ref`, ref: val("$ref") as string });
}

/**
 * `items` is the one keyword whose legal shape moved between the drafts read
 * here: an array of schemas is tuple validation in draft-07 and 2019-09, and
 * in 2020-12 that array became `prefixItems` — a 2020-12 validator refuses
 * the old form outright, so a document carrying it would be a contract no
 * consumer can compile.
 */
function itemsKeyword(schema: Record<string, unknown>, at: string, draft: Draft, walk: SchemaWalk): void {
  if (!Object.hasOwn(schema, "items")) return;
  const items = schema["items"];
  if (Array.isArray(items)) {
    if (draft === "2020-12") {
      walk.problems.push(`${at}/items: an array is tuple validation before 2020-12 — in 2020-12 it is spelled \`prefixItems\``);
      return;
    }
    items.forEach((sub, i) => visit(sub, `${at}/items/${i}`, draft, walk));
    return;
  }
  visit(items, `${at}/items`, draft, walk);
}

/** draft-07's `dependencies`: each member a subschema or an array of property names. */
function dependencies(value: unknown, at: string, draft: Draft, walk: SchemaWalk): void {
  if (!isRecord(value)) {
    walk.problems.push(`${at}/dependencies: must be an object, not ${describe(value)}`);
    return;
  }
  for (const [name, dep] of Object.entries(value)) {
    if (Array.isArray(dep)) {
      if (!dep.every((v) => typeof v === "string")) walk.problems.push(`${at}/dependencies/${token(name)}: an array here lists property names`);
      continue;
    }
    visit(dep, `${at}/dependencies/${token(name)}`, draft, walk);
  }
}

function dependentRequired(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every((v) => Array.isArray(v) && v.every((n) => typeof n === "string"));
}

function typeKeyword(value: unknown): boolean {
  if (typeof value === "string") return TYPE_NAMES.has(value);
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((v) => typeof v === "string" && TYPE_NAMES.has(v)) && new Set(value).size === value.length;
}

/**
 * Whether a pattern compiles as an ECMAScript regular expression — WITHOUT the
 * `u` flag, on purpose. The drafts say ECMA-262, and the common real-world
 * spelling `^[a-z0-9\-_]+$` is legal without `u` and a syntax error with it;
 * refusing it would convict schemas every validator in use accepts. A pattern
 * that fails even here is broken for every consumer.
 */
function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    // A SyntaxError is the verdict: the pattern is not a regular expression.
    return false;
  }
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value === "object" ? "an object" : `${typeof value} ${JSON.stringify(value)}`;
}
