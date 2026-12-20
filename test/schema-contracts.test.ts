/**
 * Standalone JSON Schema documents as first-class contracts, end to end
 * through the real CLI — and the worked example of the axis.
 *
 * review-service publishes the JSON document it writes when it finishes a
 * review, `services/review-service/schemas/review-verdict.schema.json`, and
 * ci-runner reads it: the fleet map's edge carries
 * `metadata { schema 'review-service/review-verdict' }`, and ci-runner's
 * requirement says `Schemas: review-service/review-verdict`. The verdict's
 * findings are a second schema of the same service, reached by a relative
 * `$ref`, and an anchor inside it, so the reference resolver is exercised on
 * the path a real contract takes.
 *
 * Then a feature changes the contract the only way the axis allows — whole
 * files under `features/<FEAT>/specs/<svc>/schemas/` — and the archive copies
 * the bytes it graded, which `unarchive` restores byte for byte.
 */
import { describe, expect, it } from "vitest";
import { makeProject, runLoam, treeHashes } from "./helpers/harness.js";

interface Finding {
  code: string;
  severity: string;
  message: string;
  subject?: string;
}

const LANDSCAPE = `specification {
  element softwareSystem
}

model {
  reviewService = softwareSystem 'review-service' {
    description 'Reviews a change and writes a verdict'
  }
  ciRunner = softwareSystem 'ci-runner' {
    description 'Runs the pipeline and gates the merge on the verdict'
  }

  reviewService -> ciRunner 'Hands over the review verdict' {
    metadata { schema 'review-service/review-verdict' }
  }
}

views {
  view landscape {
    include *
  }
}
`;

const json = (value: unknown): string => JSON.stringify(value, null, 2) + "\n";

const VERDICT = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.example.test/review-service/review-verdict.schema.json",
  title: "Review verdict",
  type: "object",
  required: ["verdict", "findings"],
  properties: {
    verdict: { enum: ["approve", "request-changes"] },
    findings: { type: "array", items: { $ref: "finding.schema.json#/$defs/finding" } },
    severity: { $ref: "finding.schema.json#severity" },
    summary: { $ref: "#/$defs/summary" },
  },
  $defs: { summary: { type: "string", maxLength: 2000 } },
};

const FINDING = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.example.test/review-service/finding.schema.json",
  $defs: {
    finding: {
      type: "object",
      required: ["path", "message"],
      properties: { path: { type: "string" }, line: { type: "integer", minimum: 1 }, message: { type: "string" } },
    },
    severity: { $anchor: "severity", enum: ["info", "warn", "error"] },
  },
};

const spec = (service: string, body: string): string => `---
service: ${service}
status: verified
owner: team-review
---

# ${service}

## Requirements

${body}`;

const REVIEW_SPEC = spec(
  "review-service",
  `### Requirement: Write a review verdict
The service SHALL write one verdict document per reviewed change.

Schemas: review-service/review-verdict

#### Scenario: A review finishes
- **Given** a reviewed change
- **When** the review finishes
- **Then** a verdict document is written
`,
);

const runnerSpec = (token: string): string =>
  spec(
    "ci-runner",
    `### Requirement: Gate the merge on the review verdict
The service SHALL refuse a merge whose verdict requests changes.

Schemas: ${token}

#### Scenario: Changes requested
- **Given** a verdict requesting changes
- **When** the pipeline reaches the merge step
- **Then** the merge is refused
`,
  );

/** A standalone per-service model, one container — the smallest one validate grades clean. */
const model = (fqn: string, title: string): string => `specification {
  element softwareSystem
  element container
}

model {
  ${fqn} = softwareSystem '${title}' {
    app = container 'app'
  }
}

views {
  view of ${fqn} {
    include *
  }
}
`;

function fleet(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "architecture/landscape.likec4": LANDSCAPE,
    "services/review-service/model.likec4": model("reviewService", "review-service"),
    "services/ci-runner/model.likec4": model("ciRunner", "ci-runner"),
    "services/review-service/spec.md": REVIEW_SPEC,
    "services/review-service/schemas/review-verdict.schema.json": json(VERDICT),
    "services/review-service/schemas/finding.schema.json": json(FINDING),
    "services/ci-runner/spec.md": runnerSpec("review-service/review-verdict"),
    ...extra,
  };
}

function findings(stdout: string): Finding[] {
  const payload = JSON.parse(stdout) as { targets: Array<{ findings: Finding[] }> };
  return payload.targets.flatMap((t) => t.findings);
}

const ofCode = (all: Finding[], code: string): Finding[] => all.filter((f) => f.code === code);

async function serviceFindings(workDir: string, service: string): Promise<Finding[]> {
  return findings((await runLoam(workDir, "validate", "--service", service, "--json")).stdout);
}

const SCHEMA_CODES = [
  "schema.invalid",
  "schema.id-duplicate",
  "schema.ref-unresolved",
  "schema.remove-target-missing",
  "schema.remove-consumed",
  "spine.schema-undefined",
];

describe("the worked example: one service publishes a verdict schema, another consumes it", () => {
  it("validates clean, and says what it graded", async () => {
    const p = await makeProject(fleet());
    try {
      const publisher = await runLoam(p.workDir, "validate", "--service", "review-service", "--json");
      expect(publisher.code).toBe(0);
      const own = findings(publisher.stdout);
      expect(own.filter((f) => SCHEMA_CODES.includes(f.code))).toEqual([]);
      const valid = ofCode(own, "schema.valid");
      expect(valid).toHaveLength(1);
      expect(valid[0]!.severity).toBe("ok");
      expect(valid[0]!.message).toContain("2 schemas");
      expect(valid[0]!.message).toContain("2020-12");

      const consumer = await runLoam(p.workDir, "validate", "--service", "ci-runner", "--json");
      expect(consumer.code).toBe(0);
      expect(ofCode(findings(consumer.stdout), "spine.schema-undefined")).toEqual([]);
      // ci-runner publishes nothing, and that is never graded.
      expect(ofCode(findings(consumer.stdout), "schema.valid")).toEqual([]);
    } finally {
      await p.destroy();
    }
  });

  it("show lists what the service publishes, in text and as an additive --json key", async () => {
    const p = await makeProject(fleet());
    try {
      const text = await runLoam(p.workDir, "show", "review-service");
      expect(text.code).toBe(0);
      expect(text.out).toMatch(/✓ schemas\/\s+2 schemas/);
      expect(text.out).toContain(
        "✓ review-verdict  2020-12  https://schemas.example.test/review-service/review-verdict.schema.json",
      );
      const payload = JSON.parse((await runLoam(p.workDir, "show", "review-service", "--json")).stdout);
      expect(payload.schemas).toEqual([
        {
          name: "finding",
          path: "schemas/finding.schema.json",
          valid: true,
          draft: "2020-12",
          id: "https://schemas.example.test/review-service/finding.schema.json",
        },
        {
          name: "review-verdict",
          path: "schemas/review-verdict.schema.json",
          valid: true,
          draft: "2020-12",
          id: "https://schemas.example.test/review-service/review-verdict.schema.json",
        },
      ]);
    } finally {
      await p.destroy();
    }
  });

  it("the adopt brief names the slot, optional, and finds it taken once a schema is there", async () => {
    const p = await makeProject(fleet());
    try {
      const res = await runLoam(p.workDir, "adopt", "--service", "review-service", "--json");
      const target = (JSON.parse(res.stdout).targets as Array<{ artifact: string; exists: boolean; required: boolean; path: string }>)
        .find((t) => t.artifact === "schemas/<name>.schema.json");
      expect(target).toMatchObject({ exists: true, required: false, path: "services/review-service/schemas/" });
    } finally {
      await p.destroy();
    }
  });
});

describe("validate grades the documents themselves", () => {
  const draft07 = { $schema: "http://json-schema.org/draft-07/schema#", type: "object" };
  it.each([
    ["does not parse", "review-verdict.schema.json", "{ not json"],
    ["declares no $schema", "review-verdict.schema.json", json({ type: "object" })],
    ["declares a draft loam does not read", "review-verdict.schema.json", json({ $schema: "http://json-schema.org/draft-04/schema#" })],
    ["has a keyword of the wrong shape", "review-verdict.schema.json", json({ ...draft07, required: "verdict" })],
    ["has a pattern that does not compile", "review-verdict.schema.json", json({ ...draft07, pattern: "([a-z" })],
    ["uses array items under 2020-12", "review-verdict.schema.json", json({ ...VERDICT, properties: { a: { items: [{}] } } })],
    ["is a list rather than an object", "review-verdict.schema.json", json([1, 2])],
    ["carries a retirement marker in the living tree", "review-verdict.schema.json", json({ "x-loam-remove": true })],
    ["is misnamed", "Review_Verdict.schema.json", json(draft07)],
    ["is a stray .json file", "notes.json", json(draft07)],
  ])("schema.invalid when a document %s", async (_what, file, content) => {
    const p = await makeProject(
      fleet({ [`services/review-service/schemas/${file}`]: content, "services/ci-runner/spec.md": runnerSpec("review-service/finding") }),
    );
    try {
      const res = await runLoam(p.workDir, "validate", "--service", "review-service", "--json");
      expect(res.code).toBe(1);
      const invalid = ofCode(findings(res.stdout), "schema.invalid");
      expect(invalid.length).toBeGreaterThan(0);
      expect(invalid[0]!.severity).toBe("error");
      expect(ofCode(findings(res.stdout), "schema.valid")).toEqual([]);
    } finally {
      await p.destroy();
    }
  });

  it("names the drafts it reads when it refuses one", async () => {
    const p = await makeProject(
      fleet({ "services/review-service/schemas/finding.schema.json": json({ $schema: "http://json-schema.org/draft-06/schema#" }) }),
    );
    try {
      const [invalid] = ofCode(await serviceFindings(p.workDir, "review-service"), "schema.invalid");
      expect(invalid!.message).toContain("2020-12");
      expect(invalid!.message).toContain("draft-07");
    } finally {
      await p.destroy();
    }
  });

  it("draft-07 and 2019-09 documents read, with their own keywords", async () => {
    const p = await makeProject(
      fleet({
        "services/review-service/schemas/legacy.schema.json": json({
          $schema: "http://json-schema.org/draft-07/schema#",
          definitions: { tag: { $id: "#tag", type: "string" } },
          dependencies: { a: ["b"] },
          items: [{ type: "string" }],
          properties: { t: { $ref: "#tag" }, u: { $ref: "#/definitions/tag" } },
        }),
        "services/review-service/schemas/middle.schema.json": json({
          $schema: "https://json-schema.org/draft/2019-09/schema",
          dependentRequired: { a: ["b"] },
          $defs: { x: { $anchor: "x", type: "integer" } },
          properties: { x: { $ref: "#x" } },
        }),
      }),
    );
    try {
      const all = await serviceFindings(p.workDir, "review-service");
      expect(all.filter((f) => SCHEMA_CODES.includes(f.code))).toEqual([]);
      const [valid] = ofCode(all, "schema.valid");
      expect(valid!.message).toContain("4 schemas");
      expect(valid!.message).toContain("draft-07");
      expect(valid!.message).toContain("2019-09");
    } finally {
      await p.destroy();
    }
  });

  it("schema.id-duplicate when two documents across the fleet share a root $id", async () => {
    const p = await makeProject(
      fleet({ "services/ci-runner/schemas/pipeline-job.schema.json": json({ ...FINDING, title: "a copy" }) }),
    );
    try {
      const res = await runLoam(p.workDir, "validate", "--service", "ci-runner", "--json");
      expect(res.code).toBe(1);
      const [dup] = ofCode(findings(res.stdout), "schema.id-duplicate");
      expect(dup!.message).toContain(FINDING.$id);
      expect(dup!.message).toContain("services/review-service/schemas/finding.schema.json");
    } finally {
      await p.destroy();
    }
  });

  it.each([
    ["a JSON Pointer to nothing", "#/$defs/missing"],
    ["an anchor nobody declares", "finding.schema.json#nope"],
    ["a file that is not there", "./absent.schema.json"],
    ["a file outside the docs repo", "../../../../outside.schema.json"],
    ["a URI no published schema claims", "https://elsewhere.example.test/x.schema.json"],
  ])("schema.ref-unresolved for %s", async (_what, ref) => {
    const p = await makeProject(
      fleet({
        "services/review-service/schemas/review-verdict.schema.json": json({
          ...VERDICT,
          properties: { ...VERDICT.properties, broken: { $ref: ref } },
        }),
      }),
    );
    try {
      const res = await runLoam(p.workDir, "validate", "--service", "review-service", "--json");
      expect(res.code).toBe(1);
      const [unresolved] = ofCode(findings(res.stdout), "schema.ref-unresolved");
      expect(unresolved!.message).toContain(ref);
      expect(unresolved!.message).toContain("/properties/broken");
    } finally {
      await p.destroy();
    }
  });

  it("a $ref by another schema's $id resolves across services", async () => {
    const p = await makeProject(
      fleet({
        "services/ci-runner/schemas/pipeline-job.schema.json": json({
          $schema: "https://json-schema.org/draft/2020-12/schema",
          $id: "https://schemas.example.test/ci-runner/pipeline-job.schema.json",
          properties: { lastVerdict: { $ref: VERDICT.$id } },
        }),
      }),
    );
    try {
      const all = await serviceFindings(p.workDir, "ci-runner");
      expect(all.filter((f) => SCHEMA_CODES.includes(f.code))).toEqual([]);
      expect(ofCode(all, "schema.valid")).toHaveLength(1);
    } finally {
      await p.destroy();
    }
  });
});

describe("the join: who names a schema, and what an unresolved name reports", () => {
  it.each([
    ["a misspelt name", "review-service/review-verdikt", "review-verdict"],
    ["an unknown service", "review-servise/review-verdict", "review-service"],
    ["a token without its owner", "review-verdict", "<service>/<name>"],
  ])("spine.schema-undefined for %s on a requirement", async (_what, token, hint) => {
    const p = await makeProject(fleet({ "services/ci-runner/spec.md": runnerSpec(token) }));
    try {
      const res = await runLoam(p.workDir, "validate", "--service", "ci-runner", "--json");
      expect(res.code).toBe(1);
      const [undefinedRef] = ofCode(findings(res.stdout), "spine.schema-undefined");
      expect(undefinedRef!.message).toContain(token);
      expect(undefinedRef!.message).toContain(hint);
    } finally {
      await p.destroy();
    }
  });

  it("spine.schema-undefined for an edge naming a schema its owner does not publish", async () => {
    const p = await makeProject(
      fleet({ "architecture/landscape.likec4": LANDSCAPE.replace("review-service/review-verdict", "review-service/summary") }),
    );
    try {
      const res = await runLoam(p.workDir, "validate", "--service", "review-service", "--json");
      expect(res.code).toBe(1);
      const [edge] = ofCode(findings(res.stdout), "spine.schema-undefined");
      expect(edge!.message).toContain("review-service/summary");
    } finally {
      await p.destroy();
    }
  });
});

const INTENT = (id: string): string => `---
feature: ${id}
status: proposed
---

# Change the review verdict

The verdict gains a field, and a summary document joins it.
`;

const VERDICT_V2 = { ...VERDICT, properties: { ...VERDICT.properties, reviewer: { type: "string" } } };
const SUMMARY = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.example.test/review-service/review-summary.schema.json",
  type: "object",
  properties: { verdict: { $ref: VERDICT.$id } },
};
const RETIRE = json({ "x-loam-remove": true });

const featureCodes = async (workDir: string, id: string): Promise<{ code: number; all: Finding[] }> => {
  const res = await runLoam(workDir, "validate", "--feature", id, "--json");
  return { code: res.code, all: findings(res.stdout) };
};

describe("a feature changes a schema by whole files, and archive copies the bytes", () => {
  it("create and replace: validate → archive → unarchive is a round trip", async () => {
    const p = await makeProject(
      fleet({
        "features/FEAT-7-verdict/intent.md": INTENT("FEAT-7"),
        "features/FEAT-7-verdict/specs/review-service/schemas/review-verdict.schema.json": json(VERDICT_V2),
        "features/FEAT-7-verdict/specs/review-service/schemas/review-summary.schema.json": json(SUMMARY),
      }),
    );
    try {
      const graded = await featureCodes(p.workDir, "FEAT-7");
      expect(graded.all.filter((f) => SCHEMA_CODES.includes(f.code))).toEqual([]);
      // A schema-only service delta is a change, and owes no requirement.
      expect(ofCode(graded.all, "delta.no-requirements")).toEqual([]);
      expect(ofCode(graded.all, "delta.changes-nothing")).toEqual([]);
      expect(graded.code).toBe(0);

      const status = JSON.parse((await runLoam(p.workDir, "status", "FEAT-7", "--json")).stdout);
      const specRow = (status.artifacts as Array<{ id: string; service: string | null; required: boolean }>).find(
        (a) => a.id === "spec" && a.service === "review-service",
      );
      expect(specRow?.required, "a schema-only service delta owes no spec.md").toBe(false);

      const pristine = await treeHashes(p.docsDir);
      const archive = await runLoam(p.workDir, "archive", "FEAT-7", "--json");
      expect(archive.code).toBe(0);
      const plan = (JSON.parse(archive.stdout).plan as Array<{ path: string; action: string }>).map((w) => `${w.action} ${w.path}`);
      expect(plan).toContain("update services/review-service/schemas/review-verdict.schema.json");
      expect(plan).toContain("create services/review-service/schemas/review-summary.schema.json");
      expect(await p.read("services/review-service/schemas/review-verdict.schema.json")).toBe(json(VERDICT_V2));
      expect(await p.read("services/review-service/schemas/review-summary.schema.json")).toBe(json(SUMMARY));
      expect((await runLoam(p.workDir, "validate", "--service", "review-service")).code).toBe(0);

      expect((await runLoam(p.workDir, "unarchive", "FEAT-7")).code).toBe(0);
      expect(await treeHashes(p.docsDir), "unarchive must be a byte-for-byte round trip").toEqual(pristine);
    } finally {
      await p.destroy();
    }
  });

  it("the archive prints what it did to each schema", async () => {
    const p = await makeProject(
      fleet({
        "features/FEAT-7-verdict/intent.md": INTENT("FEAT-7"),
        "features/FEAT-7-verdict/specs/review-service/schemas/review-summary.schema.json": json(SUMMARY),
      }),
    );
    try {
      const res = await runLoam(p.workDir, "archive", "FEAT-7");
      expect(res.code).toBe(0);
      expect(res.out).toContain("schema: review-service/review-summary — created");
    } finally {
      await p.destroy();
    }
  });

  it("a retirement nobody depends on removes the living file, and unarchive brings it back", async () => {
    const p = await makeProject(
      fleet({
        "services/review-service/schemas/unused.schema.json": json({ $schema: "http://json-schema.org/draft-07/schema#" }),
        "features/FEAT-9-tidy/intent.md": INTENT("FEAT-9"),
        "features/FEAT-9-tidy/specs/review-service/schemas/unused.schema.json": RETIRE,
      }),
    );
    try {
      expect((await featureCodes(p.workDir, "FEAT-9")).code).toBe(0);
      const pristine = await treeHashes(p.docsDir);
      const res = await runLoam(p.workDir, "archive", "FEAT-9");
      expect(res.code).toBe(0);
      expect(res.out).toContain("schema: review-service/unused — retired");
      expect(p.exists("services/review-service/schemas/unused.schema.json")).toBe(false);
      expect((await runLoam(p.workDir, "unarchive", "FEAT-9")).code).toBe(0);
      expect(await treeHashes(p.docsDir)).toEqual(pristine);
    } finally {
      await p.destroy();
    }
  });

  it.each([
    ["a requirement and an edge name it", "review-verdict", "ci-runner"],
    ["another living schema $refs it", "finding", "review-verdict.schema.json"],
  ])("schema.remove-consumed when %s, and the archive refuses", async (_what, name, consumer) => {
    const p = await makeProject(
      fleet({
        "features/FEAT-8-retire/intent.md": INTENT("FEAT-8"),
        [`features/FEAT-8-retire/specs/review-service/schemas/${name}.schema.json`]: RETIRE,
      }),
    );
    try {
      const graded = await featureCodes(p.workDir, "FEAT-8");
      expect(graded.code).toBe(1);
      const [consumed] = ofCode(graded.all, "schema.remove-consumed");
      expect(consumed!.message).toContain(`review-service/${name}`);
      expect(consumed!.message).toContain(consumer);
      const before = await treeHashes(p.docsDir);
      const res = await runLoam(p.workDir, "archive", "FEAT-8", "--json");
      expect(res.code).toBe(1);
      expect(JSON.parse(res.stdout).error.code).toBe("not-coherent");
      expect(await treeHashes(p.docsDir), "a refused archive writes nothing").toEqual(before);
    } finally {
      await p.destroy();
    }
  });

  it("a retirement the same feature also takes off the consumer's requirement is not consumed", async () => {
    const p = await makeProject(
      fleet({
        "architecture/landscape.likec4": LANDSCAPE.replace(/\n {2}reviewService -> ciRunner[\s\S]*?\n {2}\}\n/, "\n"),
        "features/FEAT-8-retire/intent.md": INTENT("FEAT-8"),
        "features/FEAT-8-retire/specs/review-service/schemas/review-verdict.schema.json": RETIRE,
        "features/FEAT-8-retire/specs/review-service/spec.md": `# review-service — delta for FEAT-8

## REMOVED Requirements

### Requirement: Write a review verdict
`,
        "features/FEAT-8-retire/specs/ci-runner/spec.md": `# ci-runner — delta for FEAT-8

## REMOVED Requirements

### Requirement: Gate the merge on the review verdict
`,
      }),
    );
    try {
      const graded = await featureCodes(p.workDir, "FEAT-8");
      expect(ofCode(graded.all, "schema.remove-consumed")).toEqual([]);
      // finding.schema.json is still $ref'd by nothing retired, and the
      // verdict's own refs left with it.
      expect(ofCode(graded.all, "schema.ref-unresolved")).toEqual([]);
    } finally {
      await p.destroy();
    }
  });

  it("schema.remove-target-missing refuses, and --approve does not pierce it", async () => {
    const p = await makeProject(
      fleet({
        "features/FEAT-8-retire/intent.md": INTENT("FEAT-8"),
        "features/FEAT-8-retire/specs/review-service/schemas/ghost.schema.json": RETIRE,
      }),
    );
    try {
      const [missing] = ofCode((await featureCodes(p.workDir, "FEAT-8")).all, "schema.remove-target-missing");
      expect(missing!.severity).toBe("error");
      const before = await treeHashes(p.docsDir);
      const approved = await runLoam(p.workDir, "archive", "FEAT-8", "--approve");
      expect(approved.code).toBe(1);
      expect(approved.out).toContain("--approve does not override");
      expect(await treeHashes(p.docsDir)).toEqual(before);
    } finally {
      await p.destroy();
    }
  });

  it.each([
    ["does not parse", "{ nope"],
    ["is a malformed retirement", json({ "x-loam-remove": true, type: "object" })],
  ])("an invalid delta that %s is schema.invalid, and --approve does not pierce it", async (_what, content) => {
    const p = await makeProject(
      fleet({
        "features/FEAT-8-bad/intent.md": INTENT("FEAT-8"),
        "features/FEAT-8-bad/specs/review-service/schemas/review-verdict.schema.json": content,
        "features/FEAT-8-bad/specs/review-service/schemas/notes.json": "{}\n",
      }),
    );
    try {
      const invalid = ofCode((await featureCodes(p.workDir, "FEAT-8")).all, "schema.invalid");
      expect(invalid).toHaveLength(2);
      const before = await treeHashes(p.docsDir);
      const approved = await runLoam(p.workDir, "archive", "FEAT-8", "--approve");
      expect(approved.code).toBe(1);
      expect(approved.out).toContain("--approve does not override");
      expect(await treeHashes(p.docsDir)).toEqual(before);
    } finally {
      await p.destroy();
    }
  });

  it("a replacement that drops what an untouched schema $refs is graded in the merged tree", async () => {
    const { $defs: _dropped, ...findingWithoutDefs } = FINDING;
    const p = await makeProject(
      fleet({
        "features/FEAT-10-narrow/intent.md": INTENT("FEAT-10"),
        "features/FEAT-10-narrow/specs/review-service/schemas/finding.schema.json": json(findingWithoutDefs),
      }),
    );
    try {
      const graded = await featureCodes(p.workDir, "FEAT-10");
      expect(graded.code).toBe(1);
      const broken = ofCode(graded.all, "schema.ref-unresolved");
      expect(broken.length).toBeGreaterThan(0);
      expect(broken[0]!.message).toContain("review-verdict.schema.json");
    } finally {
      await p.destroy();
    }
  });

  it("a requirement delta naming a schema the merge would not leave is spine.schema-undefined", async () => {
    const p = await makeProject(
      fleet({
        "features/FEAT-11-gate/intent.md": INTENT("FEAT-11"),
        "features/FEAT-11-gate/specs/ci-runner/spec.md": `# ci-runner — delta for FEAT-11

## ADDED Requirements

### Requirement: Read the review summary
The service SHALL read the review summary.

Schemas: review-service/review-summary

#### Scenario: A summary arrives
- **Given** a summary
- **When** the pipeline reads it
- **Then** it is shown
`,
      }),
    );
    try {
      const graded = await featureCodes(p.workDir, "FEAT-11");
      expect(graded.code).toBe(1);
      const [undefinedRef] = ofCode(graded.all, "spine.schema-undefined");
      expect(undefinedRef!.message).toContain("review-service/review-summary");

      // The same feature carrying the schema it names is coherent.
      await p.write("features/FEAT-11-gate/specs/review-service/schemas/review-summary.schema.json", json(SUMMARY));
      const fixed = await featureCodes(p.workDir, "FEAT-11");
      expect(ofCode(fixed.all, "spine.schema-undefined")).toEqual([]);
    } finally {
      await p.destroy();
    }
  });
});
