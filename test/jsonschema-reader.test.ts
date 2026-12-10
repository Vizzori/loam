/**
 * The JSON Schema reader's own rules, one function at a time: which drafts
 * read, which keyword shapes are refused and where, how a join token parses,
 * and how a `$ref` resolves inside the docs repo — the branches the end-to-end
 * suite (`schema-contracts.test.ts`) reaches only through one fixture each.
 */
import { describe, expect, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { draftOf, walkSchema, type Draft } from "../src/core/jsonschema/draft.js";
import { parseSchemaToken, readSchemaFile, schemaFiles } from "../src/core/jsonschema/read.js";
import { unresolvedRefs, type CorpusJson, type RefCorpus, type RefOrigin } from "../src/core/jsonschema/refs.js";
import { firstFew } from "../src/core/jsonschema/grade.js";
import { makeTmpDir } from "./helpers/harness.js";

describe("draftOf", () => {
  it.each([
    ["https://json-schema.org/draft/2020-12/schema", "2020-12"],
    ["https://json-schema.org/draft/2020-12/schema#", "2020-12"],
    ["https://json-schema.org/draft/2019-09/schema", "2019-09"],
    ["http://json-schema.org/draft-07/schema#", "draft-07"],
    ["https://json-schema.org/draft-07/schema", "draft-07"],
  ])("reads %s as %s", (uri, draft) => {
    expect(draftOf(uri)).toBe(draft);
  });

  it.each([["http://json-schema.org/draft-04/schema#"], ["http://json-schema.org/draft-06/schema#"], [42], [undefined]])(
    "refuses %s",
    (value) => {
      expect(draftOf(value)).toBeNull();
    },
  );
});

describe("walkSchema", () => {
  const problems = (schema: Record<string, unknown>, draft: Draft = "2020-12"): string[] => walkSchema(schema, draft).problems;

  it("a clean document has no problems, and its $refs are collected with escaped pointers", () => {
    const walk = walkSchema(
      {
        type: ["object", "null"],
        properties: { "a/b": { $ref: "#/$defs/x" }, "c~d": true },
        patternProperties: { "^x-": { type: "string" } },
        $defs: { x: { type: "integer", minimum: 0, multipleOf: 2 } },
        allOf: [{ required: ["a/b"] }],
        prefixItems: [{ $ref: "other.schema.json" }],
        items: false,
        if: { properties: { k: { const: 1 } } },
        else: { maxProperties: 3 },
        unevaluatedProperties: false,
        dependentSchemas: { a: { required: ["b"] } },
        dependentRequired: { a: ["b"] },
        $anchor: "root",
        uniqueItems: true,
        examples: [{}],
        enum: [1, 2],
        pattern: "^[a-z]+$",
      },
      "2020-12",
    );
    expect(walk.problems).toEqual([]);
    expect(walk.refs).toEqual([
      { pointer: "/properties/a~1b/$ref", ref: "#/$defs/x" },
      { pointer: "/prefixItems/0/$ref", ref: "other.schema.json" },
    ]);
  });

  it.each([
    ["type", { type: "text" }, "/type"],
    ["a repeated type", { type: ["string", "string"] }, "/type"],
    ["an empty type list", { type: [] }, "/type"],
    ["required", { required: [1] }, "/required"],
    ["enum", { enum: "a" }, "/enum"],
    ["examples", { examples: {} }, "/examples"],
    ["multipleOf", { multipleOf: 0 }, "/multipleOf"],
    ["minimum", { minimum: "1" }, "/minimum"],
    ["minLength", { minLength: -1 }, "/minLength"],
    ["maxContains", { maxContains: 1.5 }, "/maxContains"],
    ["title", { title: 3 }, "/title"],
    ["uniqueItems", { uniqueItems: "yes" }, "/uniqueItems"],
    ["pattern", { pattern: "(" }, "/pattern"],
    ["a patternProperties key", { patternProperties: { "(": {} } }, "/patternProperties/("],
    ["an empty allOf", { allOf: [] }, "/allOf"],
    ["properties that is not an object", { properties: [] }, "/properties"],
    ["a subschema that is a number", { properties: { a: 1 } }, "/properties/a"],
    ["$anchor", { $anchor: "1bad" }, "/$anchor"],
    ["dependentRequired", { dependentRequired: { a: "b" } }, "/dependentRequired"],
    ["array items", { items: [{}] }, "/items"],
  ])("refuses a malformed %s, at its pointer", (_what, schema, pointer) => {
    const found = problems(schema);
    expect(found).toHaveLength(1);
    expect(found[0]!.startsWith(`${pointer}:`)).toBe(true);
  });

  it("nested problems carry the full pointer", () => {
    expect(problems({ $defs: { a: { properties: { b: { type: "nope" } } } } })).toEqual([
      expect.stringMatching(/^\/\$defs\/a\/properties\/b\/type: must be one of/),
    ]);
  });

  it("draft-07 reads its own keywords and not the later ones", () => {
    expect(
      problems(
        {
          definitions: { a: { type: "string" } },
          items: [{ type: "string" }, { $ref: "#/definitions/a" }],
          additionalItems: false,
          dependencies: { a: ["b"], c: { required: ["d"] } },
          // Not draft-07 keywords: unread, so not graded.
          $anchor: "1bad",
          dependentRequired: "nonsense",
          $defs: { x: { type: "nope" } },
        },
        "draft-07",
      ),
    ).toEqual([]);
    expect(problems({ dependencies: [] }, "draft-07")).toEqual([expect.stringMatching(/^\/dependencies: must be an object/)]);
    expect(problems({ dependencies: { a: [1] } }, "draft-07")).toEqual([expect.stringMatching(/^\/dependencies\/a: an array here lists/)]);
    expect(problems({ dependencies: { a: { type: "nope" } } }, "draft-07")).toEqual([expect.stringMatching(/^\/dependencies\/a\/type:/)]);
  });

  it("2019-09 still reads array items as tuple validation", () => {
    const walk = walkSchema({ items: [{ $ref: "#/$defs/a" }], $defs: { a: {} } }, "2019-09");
    expect(walk.problems).toEqual([]);
    expect(walk.refs).toEqual([{ pointer: "/items/0/$ref", ref: "#/$defs/a" }]);
  });
});

describe("parseSchemaToken", () => {
  it("splits an owner and a name", () => {
    expect(parseSchemaToken("review-service/review-verdict")).toEqual({ service: "review-service", name: "review-verdict" });
    expect(parseSchemaToken("svc/cli.output-v2")).toEqual({ service: "svc", name: "cli.output-v2" });
  });

  it.each([["review-verdict"], ["a/b/c"], ["svc/Review"], ["/name"], ["svc/"], ["svc/a..b"]])("refuses %s", (token) => {
    expect(parseSchemaToken(token)).toBeNull();
  });
});

describe("schemaFiles and readSchemaFile", () => {
  it("lists named documents, calls a misnamed .json stray, and ignores everything else", async () => {
    const dir = join(await makeTmpDir(), "schemas");
    await mkdir(join(dir, "nested"), { recursive: true });
    for (const name of ["b.schema.json", "a.schema.json", "notes.json", "README.md", "nested/c.schema.json"]) {
      await writeFile(join(dir, name), "{}", "utf8");
    }
    const listing = await schemaFiles(dir);
    expect(listing.files.map((f) => f.name)).toEqual(["a", "b"]);
    expect(listing.stray).toEqual([join(dir, "notes.json")]);
    expect(await schemaFiles(join(dir, "absent"))).toEqual({ files: [], stray: [] });
  });

  it("a retirement is legal only in a delta, and only as the bare marker", async () => {
    const file = { name: "x", path: "x.schema.json" };
    const marker = JSON.stringify({ "x-loam-remove": true });
    expect((await readSchemaFile(file, "delta", marker)).kind).toBe("retirement");
    const living = await readSchemaFile(file, "living", marker);
    expect(living.kind).toBe("unreadable");
    expect(living.problems[0]).toContain("x-loam-remove");
    const padded = await readSchemaFile(file, "delta", JSON.stringify({ "x-loam-remove": true, title: "t" }));
    expect(padded.problems).toHaveLength(1);
  });

  it("names the drafts it reads, and keeps an empty-fragment $id without its '#'", async () => {
    const file = { name: "x", path: "x.schema.json" };
    const none = await readSchemaFile(file, "living", "{}");
    expect(none.kind).toBe("unreadable");
    expect(none.problems[0]).toContain("2020-12, 2019-09 or draft-07");
    const read = await readSchemaFile(
      file,
      "living",
      JSON.stringify({ $schema: "http://json-schema.org/draft-07/schema#", $id: "https://example.test/x.schema.json#" }),
    );
    expect(read.kind === "schema" ? read.id : null).toBe("https://example.test/x.schema.json");
  });
});

describe("unresolvedRefs", () => {
  // Absolute on every host: resolution goes through path.resolve, which adds a drive on Windows.
  const DOCS = resolve("/", "docs");
  const at = (...parts: string[]): string => join(DOCS, ...parts);
  const files = new Map<string, CorpusJson>([
    [at("services", "a", "schemas", "one.schema.json"), { kind: "json", value: { $defs: { "x/y": { $anchor: "deep" }, "p%q": {} }, list: [{}, { $dynamicAnchor: "dyn" }] } }],
    [at("services", "a", "schemas", "broken.schema.json"), { kind: "unreadable" }],
    [at("services", "b", "schemas", "old.schema.json"), { kind: "json", value: { definitions: { t: { $id: "#legacy" } } } }],
  ]);
  const corpus: RefCorpus = {
    docsDir: DOCS,
    byId: new Map([
      ["https://example.test/one.schema.json", at("services", "a", "schemas", "one.schema.json")],
      ["https://example.test/broken.schema.json", at("services", "a", "schemas", "broken.schema.json")],
    ]),
    json: async (path) => files.get(path) ?? { kind: "absent" },
  };
  const origin: RefOrigin = {
    path: at("services", "a", "schemas", "here.schema.json"),
    id: "https://example.test/here.schema.json",
    json: { $defs: { a: [10, 20] }, "~k": 1 },
  };
  const reasons = async (ref: string, from: RefOrigin = origin): Promise<string[]> =>
    (await unresolvedRefs(from, [{ pointer: "/$ref", ref }], corpus)).map((u) => u.reason);

  it.each([
    ["#"],
    ["#/$defs/a/1"],
    ["#/~0k"],
    ["one.schema.json"],
    ["one.schema.json#/$defs/x~1y"],
    ["one.schema.json#/$defs/p%25q"],
    ["one.schema.json#deep"],
    ["one.schema.json#dyn"],
    ["https://example.test/one.schema.json#deep"],
    ["../../b/schemas/old.schema.json#legacy"],
  ])("resolves %s", async (ref) => {
    expect(await reasons(ref)).toEqual([]);
  });

  it.each([
    ["#/$defs/a/2", "this document has nothing at"],
    ["#/$defs/a/01", "this document has nothing at"],
    ["#/$defs/missing", "this document has nothing at"],
    ["#/%E0%A4%A", "this document has nothing at"],
    ["#nowhere", "declares no `$anchor` 'nowhere'"],
    ["one.schema.json#/nope", "services/a/schemas/one.schema.json has nothing at"],
    ["absent.schema.json", "no file at services/a/schemas/absent.schema.json, and no schema declares"],
    ["broken.schema.json", "is the `$id` of services/a/schemas/broken.schema.json, which does not read as JSON"],
    ["https://elsewhere.test/x.json", "a reference outside the docs repo"],
    ["%E0%A4%A.json", "is not a well-formed URI reference"],
  ])("refuses %s", async (ref, reason) => {
    const [found] = await reasons(ref);
    expect(found).toContain(reason);
  });

  it("without an absolute $id, a relative reference is a file path only", async () => {
    const plain: RefOrigin = { path: origin.path, json: {} };
    expect(await reasons("one.schema.json", plain)).toEqual([]);
    expect((await reasons("../../../../outside.json", plain))[0]).toContain("points outside the docs repo");
    const [unreadable] = await reasons("broken.schema.json", plain);
    expect(unreadable).toContain("does not read as JSON");
    const [absent] = await reasons("gone.schema.json", plain);
    expect(absent).not.toContain("declares `$id`");
  });
});

describe("firstFew", () => {
  it("names up to three, then counts the rest", () => {
    expect(firstFew(["a"])).toBe("a");
    expect(firstFew(["a", "b", "c"])).toBe("a; b; c");
    expect(firstFew(["a", "b", "c", "d", "e"])).toBe("a; b; c; and 2 more");
  });
});
