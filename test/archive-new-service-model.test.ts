/**
 * A service a feature introduces gets its model from the archive that creates
 * it — empty, extending the map, and holding whatever the delta drew inside the
 * service — instead of landing as a directory with no model and a map box
 * carrying the service's interior.
 *
 * Measured on a real fleet (2026-10), rebuilt here on neutral shapes and on the
 * shipped example: without a model the archive had nowhere to route the new
 * service's containers, so they rode onto the map, and the fleet's next
 * `validate --all` was red (`service.no-model`) over an archive that exited 0.
 * A team that pre-placed an empty extending model got the right result; the
 * archive now does that itself. It does NOT pick a subsystem: the map's group
 * nesting is not a placement the tree may read (SCHEMA.md, "Subsystems"), so the
 * service lands unfiled and the output names the move that files it.
 */
import { describe, expect, it } from "vitest";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSource } from "../src/core/c4/likec4.js";
import { coherentFixture, FEATURE_DELTA, FEATURE_SPEC, LANDSCAPE, makeProject, makeTmpDir, runLoam } from "./helpers/harness.js";

const EXAMPLES = fileURLToPath(new URL("../examples/docs", import.meta.url));
const NEW_MODEL = "services/payment-split-service/model.likec4";
const FEAT101 = "features/FEAT-101-payment-splitting";

interface Finding {
  code: string;
  severity: string;
  message: string;
}

async function findings(dir: string, ...args: string[]): Promise<Finding[]> {
  const run = await runLoam(dir, "validate", ...args, "--json");
  return (JSON.parse(run.stdout) as { targets: Array<{ findings: Finding[] }> }).targets.flatMap((t) => t.findings);
}

/** A copy of the shipped example fleet, optionally edited, removed when `done` runs. */
async function example(): Promise<{ dir: string; read: (rel: string) => Promise<string>; done: () => Promise<void> }> {
  const root = await makeTmpDir("loam-new-model-");
  const dir = join(root, "fleet");
  await cp(EXAMPLES, dir, { recursive: true });
  return {
    dir,
    read: async (rel) => (await readFile(join(dir, rel), "utf8")).replace(/\r\n/g, "\n"),
    done: () => rm(root, { recursive: true, force: true }),
  };
}

describe("a feature whose delta draws nothing inside its new service", () => {
  it("archives the service with an empty extending model, and adds no error to the fleet gate", async () => {
    const p = await makeProject(coherentFixture());
    try {
      // The fixture carries no generated views file, so the gate is red before
      // anything is archived; what the archive owes is not to add to it. It
      // TAKES one away now: the archive renders the views in its own commit
      // (src/commands/archive/views.ts), so `subsystem.views-stale` is gone after.
      const errorsBefore = (await findings(p.workDir, "--all")).filter((f) => f.severity === "error").map((f) => f.code);
      const dry = JSON.parse((await runLoam(p.workDir, "archive", "FEAT-1", "--dry-run", "--json")).stdout) as {
        ok: boolean;
        warnings: Finding[];
        plan: Array<{ path: string; action: string }>;
      };
      expect(dry.ok).toBe(true);
      expect(dry.warnings.map((w) => w.code)).not.toContain("service.no-model");
      expect(dry.plan).toContainEqual(expect.objectContaining({ path: NEW_MODEL, action: "create" }));

      const res = await runLoam(p.workDir, "archive", "FEAT-1");
      expect(res.code).toBe(0);
      expect(res.out).toContain(`created ${NEW_MODEL} — empty`);
      const model = await p.read(NEW_MODEL);
      expect(model).toContain("`loam archive FEAT-1` created it with the service");
      expect(model.endsWith("model {\n}\n")).toBe(true);
      // A flat tree: every service is unfiled there, and that is never news.
      expect(res.out).not.toContain("loam subsystem move");

      const after = await findings(p.workDir, "--all");
      expect(errorsBefore).toContain("subsystem.views-stale");
      expect(after.filter((f) => f.severity === "error").map((f) => f.code)).toEqual(
        errorsBefore.filter((code) => code !== "subsystem.views-stale"),
      );
      expect(after.find((f) => f.code === "c4.valid" && f.message.startsWith("payment-split-service:"))).toBeDefined();
    } finally {
      await p.destroy();
    }
  });

  it("leaves a service with a model of its own alone", async () => {
    // A pre-placed model makes the service enumerated: not created, not written.
    const authored = "model {\n  // drawn by the team before the archive\n}\n";
    const p = await makeProject({ ...coherentFixture(), [NEW_MODEL]: authored });
    try {
      expect((await runLoam(p.workDir, "archive", "FEAT-1")).code).toBe(0);
      expect(await p.read(NEW_MODEL)).toBe(authored);
    } finally {
      await p.destroy();
    }
  });
});

/**
 * An edge drawn from a COMPONENT of the new service to another service's
 * top-level element. A new service's containers carry no feature tag of their
 * own — LikeC4 does not inherit tags — so the routing walk stopped at the
 * container: the container and its component went into the new model, the
 * component's edge stayed on the map, and the merged map could not resolve its
 * source. `delta.merge-refused` and then `merge-failed`, for an edge that drawn
 * from the container one level up merged cleanly (a real fleet, 2026-12-11,
 * which flattened every part of two products into containers to get past it).
 */
describe("an edge from a component inside a new service", () => {
  const landscape = LANDSCAPE.replace("  element person\n", "  element person\n  element container\n  element component\n");
  const delta = (source: string): string => `specification {
  element softwareSystem
  element container
  element component
  tag FEAT-1
}

model {
  paymentService = softwareSystem 'payment-service'
  paymentSplitService = softwareSystem 'payment-split-service' {
    #FEAT-1
    description 'Splits a payment across payees'
    api = container 'api' {
      handler = component 'split handler'
    }
  }
  ${source} -> paymentService 'Authorizes each share' {
    #FEAT-1
  }
  paymentService -> paymentSplitService 'Calls createSplit' {
    #FEAT-1
    metadata { op 'createSplit' }
  }
}
`;

  for (const source of ["paymentSplitService.api", "paymentSplitService.api.handler"]) {
    it(`routes into the new service's model from ${source.split(".").length === 2 ? "the container" : "the component"}, and the gate predicts no refusal`, async () => {
      expect(landscape).toContain("element component");
      const p = await makeProject({
        ...coherentFixture(),
        "architecture/landscape.likec4": landscape,
        "features/FEAT-1-split/delta.likec4": delta(source),
      });
      try {
        const gate = await findings(p.workDir, "--feature", "FEAT-1");
        expect(gate.filter((f) => f.severity === "error").map((f) => f.code)).toEqual([]);

        const res = await runLoam(p.workDir, "archive", "FEAT-1");
        expect(res.out).not.toContain("merge-failed");
        expect(res.code).toBe(0);
        const model = await p.read(NEW_MODEL);
        expect(model).toContain(`${source} -> paymentService 'Authorizes each share'`);
        expect(model).toContain("handler = component 'split handler'");
        // The map keeps the box and the service-to-service call, never the interior.
        const map = await p.read("architecture/landscape.likec4");
        expect(map).not.toContain("handler");
        expect(map).not.toContain("Authorizes each share");

        const after = await findings(p.workDir, "--all");
        expect(after.filter((f) => f.severity === "error" && (f.code.startsWith("c4.") || f.code.startsWith("landscape.")))).toEqual([]);
      } finally {
        await p.destroy();
      }
    }, 60_000);
  }
});

/**
 * An edge between two products' PARTS. It is routed into the source product's
 * model, which is read beside the map and no other service's model, so the
 * archive refuses it — by design, and its message says to draw the call service
 * to service. What was wrong is that the feature gate never said so: its
 * prediction read the merge preview without the archive's second parse net, the
 * one over routed models, so `validate --feature` and `loam status` called the
 * feature ready and the refusal arrived only from `loam archive` (a real fleet,
 * 2026-12-11, found by archiving a scratch copy).
 */
describe("an edge from one new service's container to another's", () => {
  const landscape = LANDSCAPE.replace("  element person\n", "  element person\n  element container\n");
  const delta = `specification {
  element softwareSystem
  element container
  tag FEAT-1
}

model {
  paymentService = softwareSystem 'payment-service'
  paymentSplitService = softwareSystem 'payment-split-service' {
    #FEAT-1
    description 'Splits a payment across payees'
    api = container 'api'
  }
  ledgerService = softwareSystem 'ledger-service' {
    #FEAT-1
    description 'Keeps the ledger'
    writer = container 'writer'
  }
  paymentSplitService.api -> ledgerService.writer 'Records each share' {
    #FEAT-1
  }
  paymentService -> paymentSplitService 'Calls createSplit' {
    #FEAT-1
    metadata { op 'createSplit' }
  }
}
`;

  it("is predicted by the feature gate with the archive's own reason, and the archive refuses it the same way", async () => {
    expect(landscape).toContain("element container");
    const p = await makeProject({
      ...coherentFixture(),
      "architecture/landscape.likec4": landscape,
      "features/FEAT-1-split/delta.likec4": delta,
      "features/FEAT-1-split/specs/ledger-service/spec.md": FEATURE_SPEC.replace(/payment-split-service/g, "ledger-service").replace(
        /^Operations:.*$/m,
        "",
      ),
    });
    try {
      const refused = (await findings(p.workDir, "--feature", "FEAT-1")).filter((f) => f.code === "delta.merge-refused");
      expect(refused).toHaveLength(1);
      expect(refused[0]?.severity).toBe("error");
      expect(refused[0]?.message).toContain(`the merged ${NEW_MODEL} would not parse`);
      expect(refused[0]?.message).toContain("draw that call service to service on the map instead");

      const res = await runLoam(p.workDir, "archive", "FEAT-1", "--json");
      expect(res.code).toBe(1);
      const archived = JSON.parse(res.stdout) as { error: { code: string; message: string } };
      expect(archived.error.code).toBe("merge-failed");
      // One reason, word for word: the prediction carries the refusal's sentence.
      expect(archived.error.message.startsWith("archive FEAT-1 failed: the merged ")).toBe(true);
      expect(refused[0]?.message).toContain(archived.error.message.slice("archive FEAT-1 failed: ".length));
      expect(p.exists(NEW_MODEL)).toBe(false);
    } finally {
      await p.destroy();
    }
  }, 60_000);
});

/**
 * The OWNER of a service the archive creates. intent.md's `owner:` answers for
 * the change, and a service the change brings into being has no other owner on
 * record — so the living spec.md and arch.spec.md the archive writes for it took
 * none, `frontmatter.field-missing` fired on both at once, and the archive said
 * the living docs were complete and current over them (QUICKSTART walk,
 * 2026-10-28).
 */
describe("a service the archive creates is owned by the feature that introduced it", () => {
  const OWNED_INTENT = `---\nfeature: FEAT-1\nstatus: proposed\nowner: team-payments\n---\n\n# Split payments\n\nLet a payment be split across payees.\n`;
  const ARCH_DELTA = `# payment-split-service — architecture delta for FEAT-1

## ADDED Requirements

### Requirement: Answers within two seconds
Requirement-ID: SPLIT-ARCH-LATENCY

The service SHALL answer a split request within two seconds.

Covers: payment-split-service

#### Scenario: A split is answered in time
- **Given** a running payment-split-service
- **When** a split is requested
- **Then** it answers within two seconds
`;

  it("writes intent.md's owner into the new service's spec.md and arch.spec.md, and validate asks for none", async () => {
    const files = coherentFixture();
    files["features/FEAT-1-split/intent.md"] = OWNED_INTENT;
    files["features/FEAT-1-split/specs/payment-split-service/arch.spec.md"] = ARCH_DELTA;
    const p = await makeProject(files);
    try {
      const res = await runLoam(p.workDir, "archive", "FEAT-1");
      expect(res.code, res.out).toBe(0);
      for (const doc of ["spec.md", "arch.spec.md"]) {
        expect(await p.read(`services/payment-split-service/${doc}`)).toContain("\nowner: team-payments\n");
      }
      expect(res.out).toContain("owner (from intent.md)");
      const missing = (await findings(p.workDir, "--all")).filter(
        (f) => f.code === "frontmatter.field-missing" && f.message.startsWith("payment-split-service:"),
      );
      expect(missing).toEqual([]);
    } finally {
      await p.destroy();
    }
  });

  it("a delta that names its own owner keeps it — the delta is the closer statement about the document", async () => {
    const files = coherentFixture();
    files["features/FEAT-1-split/intent.md"] = OWNED_INTENT;
    files["features/FEAT-1-split/specs/payment-split-service/spec.md"] = `---\nowner: team-ledger\n---\n\n${FEATURE_SPEC}`;
    const p = await makeProject(files);
    try {
      expect((await runLoam(p.workDir, "archive", "FEAT-1")).code).toBe(0);
      const spec = await p.read("services/payment-split-service/spec.md");
      expect(spec).toContain("\nowner: team-ledger\n");
      expect(spec).not.toContain("team-payments");
    } finally {
      await p.destroy();
    }
  });

  it("a service that existed before the feature is never given the feature's owner", async () => {
    // checkout-web is on disk and was never adopted: its first spec.md is the
    // feature's slice, and who owns checkout-web is not the feature author's to say.
    const files = coherentFixture();
    files["features/FEAT-1-split/intent.md"] = OWNED_INTENT;
    files["services/checkout-web/model.likec4"] = "model {\n}\n";
    files["features/FEAT-1-split/specs/checkout-web/spec.md"] = FEATURE_SPEC.replaceAll("payment-split-service", "checkout-web").replace(
      "Operations: createSplit\n\n",
      "",
    );
    const p = await makeProject(files);
    try {
      expect((await runLoam(p.workDir, "archive", "FEAT-1", "--approve")).code).toBe(0);
      const spec = await p.read("services/checkout-web/spec.md");
      expect(spec).toContain("adoption: partial");
      expect(spec).not.toContain("owner:");
    } finally {
      await p.destroy();
    }
  });
});

describe("a model goes to a service the merged map draws, and nowhere else", () => {
  const LEDGER_SPEC = FEATURE_SPEC.replace("# payment-split-service — delta for FEAT-1", "# ledger-service — delta for FEAT-1").replace(
    "Operations: createSplit\n\n",
    "",
  );

  it("not to a service the delta only quotes, which the merge lands nowhere", async () => {
    // A quoted element the map lacks is merged nowhere: a model for it would
    // extend nothing (review, 2026-10-22: two landscape.service-unmodelled).
    const files = coherentFixture();
    files["features/FEAT-1-split/delta.likec4"] = FEATURE_DELTA.replace(
      "  paymentService = softwareSystem 'payment-service'\n",
      "  paymentService = softwareSystem 'payment-service'\n  ledger = softwareSystem 'ledger-service'\n",
    );
    files["features/FEAT-1-split/specs/ledger-service/spec.md"] = LEDGER_SPEC;
    const p = await makeProject(files);
    try {
      const res = await runLoam(p.workDir, "archive", "FEAT-1", "--approve", "--json");
      expect(res.code, res.stdout).toBe(0);
      expect(p.exists("services/ledger-service/spec.md")).toBe(true);
      expect(p.exists("services/ledger-service/model.likec4")).toBe(false);
      expect(p.exists(NEW_MODEL), "the tagged service still gets its own").toBe(true);
      const warnings = (JSON.parse(res.stdout) as { warnings: Array<{ code: string; subject?: string; message: string }> }).warnings;
      expect(warnings.find((w) => w.code === "service.no-model" && w.subject === "ledger-service")?.message).toContain(
        "this archive creates services/ledger-service/",
      );
    } finally {
      await p.destroy();
    }
  });

  it("to a service the living map already draws, though the delta never names it", async () => {
    const files = coherentFixture();
    files["architecture/landscape.likec4"] = LANDSCAPE.replace(
      "  customer -> checkoutWeb 'Uses'\n",
      "  ledger = softwareSystem 'ledger-service'\n\n  customer -> checkoutWeb 'Uses'\n",
    );
    files["features/FEAT-1-split/specs/ledger-service/spec.md"] = LEDGER_SPEC;
    const p = await makeProject(files);
    try {
      const res = await runLoam(p.workDir, "archive", "FEAT-1", "--approve", "--json");
      expect(res.code, res.stdout).toBe(0);
      expect(p.exists("services/ledger-service/model.likec4")).toBe(true);
      expect((JSON.parse(res.stdout) as { warnings: Array<{ code: string }> }).warnings.map((w) => w.code)).not.toContain("service.no-model");
    } finally {
      await p.destroy();
    }
  });

  it("and a requirement delta that creates nothing claims no directory", async () => {
    // A REMOVED-only delta for a service nobody has: the spec merge writes
    // nothing, so there is no directory to say "this archive creates".
    const files = coherentFixture();
    files["features/FEAT-1-split/specs/void-service/spec.md"] = "# void-service delta\n\n## REMOVED Requirements\n\n### Requirement: Old thing\n";
    const p = await makeProject(files);
    try {
      const res = await runLoam(p.workDir, "archive", "FEAT-1", "--approve", "--json");
      expect(res.code, res.stdout).toBe(0);
      expect(p.exists("services/void-service")).toBe(false);
      const subjects = (JSON.parse(res.stdout) as { warnings: Array<{ code: string; subject?: string }> }).warnings
        .filter((w) => w.code === "service.no-model")
        .map((w) => w.subject);
      expect(subjects).not.toContain("void-service");
    } finally {
      await p.destroy();
    }
  });
});

describe("the shipped example: FEAT-101 introduces payment-split-service with an `api` container", () => {
  it("routes the container into the new model, keeps the map free of it, and names the move that files the service", async () => {
    const f = await example();
    try {
      const res = await runLoam(f.dir, "archive", "FEAT-101");
      expect(res.code).toBe(0);
      expect(res.out).toContain(`architecture: created ${NEW_MODEL} — +1 element(s), +0 relationship(s)`);
      expect(res.out).toContain("loam subsystem move payment-split-service --into <subsystem>");

      const model = await f.read(NEW_MODEL);
      expect(model).toContain("  extend marketplace.paymentSplitService {\n    api = container 'api' {\n      technology 'Spring Boot'\n    }\n  }\n");
      const map = await f.read("architecture/landscape.likec4");
      expect(map).toContain("paymentSplitService = softwareSystem 'payment-split-service'");
      expect(map).not.toContain("api = container 'api'");
      expect((await loadSource(map)).errors).toEqual([]);

      // The archive's own views file follows; then the fleet it left is clean.
      expect((await runLoam(f.dir, "subsystem", "sync")).code).toBe(0);
      const all = await findings(f.dir, "--all");
      expect(all.filter((x) => x.severity === "error"), JSON.stringify(all.filter((x) => x.severity === "error"))).toEqual([]);
      expect(all.find((x) => x.code === "c4.valid" && x.message.startsWith("payment-split-service:"))).toBeDefined();

      // A create, so the snapshot undoes it by deleting.
      expect((await runLoam(f.dir, "unarchive", "FEAT-101")).code).toBe(0);
      expect(existsSync(join(f.dir, NEW_MODEL))).toBe(false);
    } finally {
      await f.done();
    }
  });

  it("the feature gate previews the same routing: a flow hop into the new container is refused before the archive", async () => {
    // Graded against a map that still held `api`, the hop resolved, the gate
    // passed, and the archive copied a flow naming a container the map no
    // longer holds into architecture/usecases/.
    const f = await example();
    try {
      await mkdir(join(f.dir, FEAT101, "usecases"), { recursive: true });
      await writeFile(
        join(f.dir, FEAT101, "usecases", "split.likec4"),
        "views {\n  dynamic view split {\n    #cap-order-notifications\n    marketplace.checkoutWeb -> marketplace.paymentSplitService.api 'Splits the payment'\n  }\n}\n",
        "utf8",
      );
      const all = await findings(f.dir, "--feature", "FEAT-101");
      expect(all.map((x) => x.code)).toContain("usecase.flow-invalid");
    } finally {
      await f.done();
    }
  });
});
