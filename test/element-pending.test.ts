/**
 * A feature that draws an element another feature in flight introduces is
 * waiting on that feature, not broken.
 *
 * Measured on a real fleet (2026-12-11), rebuilt on the harness fixture: FEAT-1
 * introduces payment-split-service, and FEAT-2 adds a ledger that reads from
 * it, drawing payment-split-service as untagged context because its delta has
 * to parse alone. The gate merged FEAT-2 onto the living map, where the element
 * does not exist yet, and filed `delta.merge-refused` — an error that blamed
 * the "untagged context" — while the same position one axis over, an operation
 * FEAT-1 defines, earned the `c4-api.op-pending` warning. Every flow FEAT-2
 * drew went ungraded with it, and `loam dependencies` saw no order between the
 * two. The author's workaround was to co-tag the element with both features.
 *
 * Now the preview is merged on top of FEAT-1, the ordering is one gating
 * warning, the flows are graded against the map FEAT-1's archive leaves, and the
 * archive refuses FEAT-2 until FEAT-1 has really landed.
 */
import { describe, expect, it } from "vitest";
import { coherentFixture, LANDSCAPE, makeProject, runLoam } from "./helpers/harness.js";

interface Finding {
  code: string;
  severity: string;
  gates?: boolean;
  message: string;
}

async function findings(dir: string, ...args: string[]): Promise<Finding[]> {
  const run = await runLoam(dir, "validate", ...args, "--json");
  return (JSON.parse(run.stdout) as { targets: Array<{ findings: Finding[] }> }).targets.flatMap((t) => t.findings);
}

const FEAT2_DELTA = `specification {
  element softwareSystem
  tag FEAT-2
}

model {
  // context: payment-split-service is introduced by FEAT-1, still in flight
  paymentSplitService = softwareSystem 'payment-split-service'
  ledgerService = softwareSystem 'ledger-service' {
    #FEAT-2
    description 'Keeps the ledger'
  }
  ledgerService -> paymentSplitService 'Reads the splits' {
    #FEAT-2
  }
}
`;

const FEAT2_SPEC = `# ledger-service — delta for FEAT-2

## ADDED Requirements

### Requirement: Record a split
The service SHALL record every split it reads.

#### Scenario: A split is recorded
- **Given** a split exists
- **When** the ledger reads it
- **Then** the split is recorded
`;

function fixture(flow: string): Record<string, string> {
  return {
    ...coherentFixture(),
    "features/FEAT-2-ledger/intent.md": `---\nfeature: FEAT-2\nstatus: proposed\n---\n\n# Ledger\n\nRecord every split.\n`,
    "features/FEAT-2-ledger/delta.likec4": FEAT2_DELTA,
    "features/FEAT-2-ledger/specs/ledger-service/spec.md": FEAT2_SPEC,
    "features/FEAT-2-ledger/usecases/journey.likec4": `views {\n  dynamic view uc_ledger {\n    ${flow}\n  }\n}\n`,
  };
}

describe("a feature drawing an element another feature in flight introduces", () => {
  it("is one gating warning naming that feature — never delta.merge-refused — and its flows are graded on the stacked map", async () => {
    const p = await makeProject(fixture("ledgerService -> paymentSplitService 'reads the splits'"));
    try {
      const all = await findings(p.workDir, "--feature", "FEAT-2");
      expect(all.map((f) => f.code)).not.toContain("delta.merge-refused");
      expect(all.map((f) => f.code)).not.toContain("usecase.flow-invalid");
      const pending = all.filter((f) => f.code === "delta.element-pending");
      expect(pending, JSON.stringify(all)).toHaveLength(1);
      expect(pending[0]).toMatchObject({ severity: "warn", gates: true });
      expect(pending[0]?.message).toContain("'paymentSplitService' (FEAT-1)");
      expect(pending[0]?.message).toContain("graded as if FEAT-1 had archived first");
      expect(pending[0]?.message).toContain("Archive FEAT-1 first");

      const deps = JSON.parse((await runLoam(p.workDir, "dependencies", "--json")).stdout) as {
        order: string[];
        edges: Array<{ from: string; to: string; reasons: unknown[] }>;
      };
      expect(deps.order).toEqual(["FEAT-1", "FEAT-2"]);
      expect(deps.edges).toContainEqual({ from: "FEAT-2", to: "FEAT-1", reasons: [{ kind: "element", element: "paymentSplitService" }] });
    } finally {
      await p.destroy();
    }
  }, 60_000);

  it("grades the flows for real: a step naming nothing on the stacked map is still flow-invalid", async () => {
    const p = await makeProject(fixture("ledgerService -> paymentSplitServis 'reads the splits'"));
    try {
      const codes = (await findings(p.workDir, "--feature", "FEAT-2")).map((f) => f.code);
      expect(codes).toContain("usecase.flow-invalid");
      expect(codes).toContain("delta.element-pending");
      expect(codes).not.toContain("delta.merge-refused");
    } finally {
      await p.destroy();
    }
  }, 60_000);

  it("is refused by the archive until that feature has archived — --approve included — and then archives clean", async () => {
    const p = await makeProject(fixture("ledgerService -> paymentSplitService 'reads the splits'"));
    try {
      for (const approve of [[], ["--approve"]]) {
        const res = await runLoam(p.workDir, "archive", "FEAT-2", ...approve, "--json");
        expect(res.code).toBe(1);
        const refused = JSON.parse(res.stdout) as { error: { code: string }; issues: Array<{ code: string; overridable: boolean }> };
        expect(refused.error.code).toBe("not-coherent");
        expect(refused.issues).toContainEqual(expect.objectContaining({ code: "delta.element-pending", overridable: false }));
        expect(await p.read("architecture/landscape.likec4")).toBe(LANDSCAPE);
      }

      expect((await runLoam(p.workDir, "archive", "FEAT-1")).code).toBe(0);
      const after = await findings(p.workDir, "--feature", "FEAT-2");
      expect(after.map((f) => f.code)).not.toContain("delta.element-pending");
      const res = await runLoam(p.workDir, "archive", "FEAT-2");
      expect(res.code, res.out).toBe(0);
      const map = await p.read("architecture/landscape.likec4");
      expect(map).toContain("ledgerService -> paymentSplitService 'Reads the splits'");
      const fleet = (await findings(p.workDir, "--all")).filter((f) => f.severity === "error");
      expect(fleet.filter((f) => /^(c4|landscape|usecase|delta)\./.test(f.code)), JSON.stringify(fleet)).toEqual([]);
    } finally {
      await p.destroy();
    }
  }, 120_000);
});

/**
 * The stack carries the models a stacked archive creates. FEAT-1 introduces
 * payment-split-service WITH an `api` container, which its archive routes into
 * the service's new model rather than onto the map; FEAT-2's edge into that
 * container routes into the same model. A stack that kept the map alone placed
 * the edge on a map with no `.api` and refused it, though the real order of
 * archives merges it cleanly (review of the first fix, 2026-12-11).
 */
describe("an edge into the interior of a service another feature in flight introduces", () => {
  const landscape = LANDSCAPE.replace("  element person\n", "  element person\n  element container\n");
  const feat1 = `specification {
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
  paymentService -> paymentSplitService 'Calls createSplit' {
    #FEAT-1
    metadata { op 'createSplit' }
  }
}
`;
  const feat2 = `specification {
  element softwareSystem
  element container
  tag FEAT-2
}

model {
  paymentSplitService = softwareSystem 'payment-split-service' {
    api = container 'api'
  }
  ledgerService = softwareSystem 'ledger-service' {
    #FEAT-2
    description 'Keeps the ledger'
  }
  ledgerService -> paymentSplitService.api 'Reads the splits' {
    #FEAT-2
  }
}
`;

  it("is pending, never merge-refused, and archives once the other feature has", async () => {
    expect(landscape).toContain("element container");
    const p = await makeProject({
      // A map-level flow: one naming `.api` would be graded against the map, where
      // the archive never puts a routed container, and is refused either way.
      ...fixture("ledgerService -> paymentSplitService 'reads the splits'"),
      "architecture/landscape.likec4": landscape,
      "features/FEAT-1-split/delta.likec4": feat1,
      "features/FEAT-2-ledger/delta.likec4": feat2,
    });
    try {
      const codes = (await findings(p.workDir, "--feature", "FEAT-2")).map((f) => f.code);
      expect(codes).toContain("delta.element-pending");
      expect(codes).not.toContain("delta.merge-refused");
      const all = await findings(p.workDir, "--feature", "FEAT-2");
      expect(codes, JSON.stringify(all.filter((f) => f.severity !== "ok"))).not.toContain("usecase.flow-invalid");

      expect((await runLoam(p.workDir, "archive", "FEAT-1")).code).toBe(0);
      const res = await runLoam(p.workDir, "archive", "FEAT-2");
      expect(res.code, res.out).toBe(0);
      expect(await p.read("services/payment-split-service/model.likec4")).toContain("ledgerService -> paymentSplitService.api 'Reads the splits'");
    } finally {
      await p.destroy();
    }
  }, 120_000);
});

/**
 * Two features each drawing the element only the other introduces: no order of
 * archives merges either. Before the cycle was named, each got one gating
 * warning telling its author to archive the other first, and no error at all.
 */
describe("two features each waiting on the element the other introduces", () => {
  const feat1 = `specification {
  element softwareSystem
  tag FEAT-1
}

model {
  ledgerService = softwareSystem 'ledger-service'
  paymentSplitService = softwareSystem 'payment-split-service' {
    #FEAT-1
    description 'Splits a payment across payees'
  }
  paymentSplitService -> ledgerService 'Records each split' {
    #FEAT-1
  }
}
`;

  it("is a delta.merge-refused naming the cycle, on both sides", async () => {
    const p = await makeProject({
      ...fixture("ledgerService -> paymentSplitService 'reads the splits'"),
      "features/FEAT-1-split/delta.likec4": feat1,
    });
    try {
      for (const [mine, other] of [["FEAT-1", "FEAT-2"], ["FEAT-2", "FEAT-1"]] as const) {
        const all = await findings(p.workDir, "--feature", mine);
        const refused = all.filter((f) => f.code === "delta.merge-refused");
        expect(refused, JSON.stringify(all)).toHaveLength(1);
        expect(refused[0]?.severity).toBe("error");
        expect(refused[0]?.message).toContain(`this feature and ${other} each draw, as context, an element only the other introduces`);
        expect(all.map((f) => f.code)).toContain("delta.element-pending");
      }
    } finally {
      await p.destroy();
    }
  }, 120_000);
});
