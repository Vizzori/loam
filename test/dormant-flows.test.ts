/**
 * A dormant flow — `#dormant` on a use case, and a `Dormant:` line saying why.
 *
 * What is pinned here is every place the verdict has to arrive, because a mark
 * that reaches one brief and not the next is the half-told state the feature
 * exists to end: an agent reading `loam delta` for a hop would port a service
 * sequence `loam context` had already called dead. So the reader is pinned on
 * its own (`dormancy`, the line grammar, the only switch being the tag), then
 * the one finding at each scope that grades flows — the service, the fleet and
 * a feature's own flows — and then the payload key in `loam context` and in a
 * hop's inside in `loam delta`.
 *
 * Through the real CLI over the packaged example fleet, copied to a temp dir as
 * `./examples.test.ts` copies it: the example already draws a fleet flow, a
 * service flow and the hop join between them, which is exactly the surface a
 * dormant flow has to travel. Each case writes the documents it needs and puts
 * back what it changed, so no case depends on another's order.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTmpDir, runLoam } from "./helpers/harness.js";
import { dormancy, dormantFindings, dormantKey } from "../src/core/usecases/dormant/dormant.js";
import { asIssue } from "../src/core/usecases/grade/feature.js";
import type { ParsedView } from "../src/core/c4/parsed/dynamic-views.js";

const EXAMPLES = fileURLToPath(new URL("../examples/docs", import.meta.url));

const LANDSCAPE = "architecture/landscape.likec4";
const FLEET_FLOW = "architecture/usecases/order-notification.likec4";
const SERVICE_FLOW = "services/order-service/usecases/place-order.likec4";
const FEATURE_SPEC = "features/FEAT-112-retire-order-v1/specs/order-service/spec.md";
const FEATURE_FLOW = "features/FEAT-112-retire-order-v1/usecases/legacy-notify.likec4";

/** A delta that rewords ORD-PLACE, the promise the service flow claims. */
const MODIFIES_ORD_PLACE = `## MODIFIED Requirements

### Requirement: Place an order

Requirement-ID: ORD-PLACE
The service SHALL accept an order for a basket and announce it.

Operations: createOrder
Publishes: order.OrderPlaced

#### Scenario: A basket becomes an order
- **Given** a customer with a basket
- **When** \`createOrder\` is called
- **Then** the order is stored
`;

const REASON = "checkout-web moved to the v2 order API in 2025-03; no POST /orders in a day of prod logs (2026-12-17)";

function view(tags: string[], description?: string): ParsedView {
  return { id: "uc_x", tags, steps: [], ...(description === undefined ? {} : { description }) };
}

describe("the reader — the tag is the switch, the line is the reason", () => {
  it("is null on a view without the tag, whatever its description says", () => {
    expect(dormancy(view(["req-A"], `Dormant: ${REASON}`))).toBeNull();
    expect(dormantKey(view(["req-A"]))).toEqual({});
  });

  it("reads the first non-empty `Dormant:` line, leading space ignored and the key in any case", () => {
    const description = `Places an order.\n  dormant:   \n  DORMANT: ${REASON}  \nDormant: a second reason`;
    expect(dormancy(view(["dormant", "req-A"], description))).toEqual({ reason: REASON });
  });

  it("answers `reason: null` — not absence — on a tagged view that says nowhere why", () => {
    expect(dormancy(view(["dormant"]))).toEqual({ reason: null });
    expect(dormancy(view(["dormant"], "Places an order."))).toEqual({ reason: null });
    expect(dormantKey(view(["dormant"]))).toEqual({ dormant: { reason: null } });
  });

  it("raises one warning for the tag without a reason, and none once the line is there", () => {
    const findings = dormantFindings(view(["dormant"]), "use case 'uc_x'");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: "warn", code: "usecase.dormant-unexplained", subject: "uc_x" });
    expect(findings[0]?.message).toContain("use case 'uc_x' is tagged #dormant");
    expect(dormantFindings(view(["dormant"], `Dormant: ${REASON}`), "x")).toEqual([]);
    expect(dormantFindings(view(["req-A"]), "x")).toEqual([]);
  });

  it("is an IssueCode the feature gate carries, as a warning that never gates", () => {
    // `asIssue` throws on a code it has no IssueCode for — which is what every
    // feature carrying a reasonless dormant flow would have hit.
    const [issue] = asIssue(dormantFindings(view(["dormant"]), "x")[0]!);
    expect(issue).toMatchObject({ code: "usecase.dormant-unexplained", severity: "warn" });
    expect(issue?.gates).toBeUndefined();
  });
});

interface JsonFinding {
  severity: string;
  code: string;
  subject?: string;
  locations?: Array<{ path: string; role: string }>;
}

let root: string;
let workDir: string;
let docsDir: string;
const original = new Map<string, string>();

async function edit(rel: string, change: (text: string) => string): Promise<void> {
  const path = join(docsDir, rel);
  const before = await readFile(path, "utf8");
  if (!original.has(rel)) original.set(rel, before);
  const after = change(before);
  expect(after, `${rel} did not change`).not.toBe(before);
  await writeFile(path, after, "utf8");
}

async function restore(): Promise<void> {
  for (const [rel, text] of original) await writeFile(join(docsDir, rel), text, "utf8");
  original.clear();
  await rm(join(docsDir, FEATURE_FLOW), { force: true });
}

/** Adds `#dormant` to the first tag line of the view, and `lines` to its description. */
function markDormant(text: string, firstTag: string, reason?: string): string {
  let out = text.replace(`    #${firstTag}\n`, `    #${firstTag} #dormant\n`);
  if (reason !== undefined) {
    out = out.replace(/(\n    description ')([^'\n]*)'/, (_m, head: string, body: string) => `${head}\n      ${body}\n      Dormant: ${reason}\n    '`);
  }
  return out;
}

async function json<T>(...args: string[]): Promise<{ code: number; payload: T; out: string }> {
  const res = await runLoam(workDir, ...args, "--json");
  return { code: res.code, payload: JSON.parse(res.stdout) as T, out: res.out };
}

function findingsOf(payload: { targets: Array<{ findings: JsonFinding[] }> }, code: string): JsonFinding[] {
  return payload.targets.flatMap((t) => t.findings).filter((f) => f.code === code);
}

beforeAll(async () => {
  root = await makeTmpDir();
  workDir = join(root, "work");
  docsDir = join(root, "docs");
  await mkdir(workDir, { recursive: true });
  await cp(EXAMPLES, docsDir, { recursive: true });
  await writeFile(join(workDir, "loam.json"), JSON.stringify({ docsDir }, null, 2) + "\n", "utf8");
  // The example declares every tag its flows carry in the landscape's one
  // specification block; `dormant` is declared there too, as a fleet would.
  const landscape = await readFile(join(docsDir, LANDSCAPE), "utf8");
  await writeFile(join(docsDir, LANDSCAPE), landscape.replace("  tag obl-outbox\n", "  tag obl-outbox\n  tag dormant\n"), "utf8");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("usecase.dormant-unexplained at every scope that grades flows", () => {
  it("a service's own flow: warned, filed under the flow's file, and silent once the line says why", async () => {
    try {
      await edit(SERVICE_FLOW, (t) => markDormant(t, "req-ORD-PLACE"));
      const bare = await json<{ ok: boolean; targets: Array<{ findings: JsonFinding[] }> }>("validate", "--service", "order-service");
      expect(bare.code, bare.out).toBe(0);
      const [finding] = findingsOf(bare.payload, "usecase.dormant-unexplained");
      expect(finding).toMatchObject({ severity: "warn", subject: "order_service_uc_place_order" });
      expect(finding?.locations?.[0]).toEqual({ path: SERVICE_FLOW, role: "primary" });

      await restore();
      await edit(SERVICE_FLOW, (t) => markDormant(t, "req-ORD-PLACE", REASON));
      const explained = await json<{ targets: Array<{ findings: JsonFinding[] }> }>("validate", "--service", "order-service");
      expect(explained.code, explained.out).toBe(0);
      expect(findingsOf(explained.payload, "usecase.dormant-unexplained")).toEqual([]);
      // Dormancy suspends no grade: the flow is the same use case it was.
      expect(findingsOf(explained.payload, "usecase.step-unbacked")).toEqual([]);
    } finally {
      await restore();
    }
  }, 120_000);

  it("a fleet flow: warned by `validate --all`, filed under architecture/usecases/", async () => {
    try {
      await edit(FLEET_FLOW, (t) => markDormant(t, "cap-order-notifications"));
      const res = await json<{ ok: boolean; targets: Array<{ findings: JsonFinding[] }> }>("validate", "--all");
      expect(res.code, res.out).toBe(0);
      const found = findingsOf(res.payload, "usecase.dormant-unexplained");
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: "warn", subject: "uc_order_notification" });
      expect(found[0]?.locations?.[0]).toEqual({ path: FLEET_FLOW, role: "primary" });
    } finally {
      await restore();
    }
  }, 120_000);

  it("a feature's own flow: the feature gate reports it as a warning that does not gate", async () => {
    try {
      await mkdir(dirname(join(docsDir, FEATURE_FLOW)), { recursive: true });
      await writeFile(
        join(docsDir, FEATURE_FLOW),
        "views {\n  dynamic view uc_legacy_notify {\n    #suite-smoke #dormant\n    title 'Legacy notification'\n" +
          "    marketplace.orderService -> kafka.orderEvents 'announces OrderPlaced'\n  }\n}\n",
        "utf8",
      );
      const res = await json<{ ok: boolean; targets: Array<{ findings: Array<JsonFinding & { gates?: boolean }> }> }>(
        "validate",
        "--feature",
        "FEAT-112",
      );
      expect(res.code, res.out).toBe(0);
      const found = findingsOf(res.payload, "usecase.dormant-unexplained") as Array<JsonFinding & { gates?: boolean }>;
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: "warn", gates: false });
    } finally {
      await restore();
    }
  }, 120_000);
});

interface ContextFlow {
  id: string;
  tags: string[];
  dormant?: { reason: string | null };
}

describe("every brief that lists the flow carries the verdict", () => {
  it("`loam context` carries `dormant` on a dormant fleet flow, prints it, and adds nothing to a live one", async () => {
    try {
      const live = await json<{ useCaseSteps: ContextFlow[] }>("context", "order-service");
      expect(live.code, live.out).toBe(0);
      const flow = live.payload.useCaseSteps.find((f) => f.id === "uc_order_notification");
      expect(flow).toBeDefined();
      expect("dormant" in flow!).toBe(false);

      await edit(FLEET_FLOW, (t) => markDormant(t, "cap-order-notifications"));
      const dead = await json<{ useCaseSteps: ContextFlow[] }>("context", "order-service");
      expect(dead.code, dead.out).toBe(0);
      const marked = dead.payload.useCaseSteps.find((f) => f.id === "uc_order_notification");
      expect(marked?.dormant).toEqual({ reason: null });
      expect(marked?.tags).toContain("dormant");

      const text = await runLoam(workDir, "context", "order-service");
      expect(text.code, text.out).toBe(0);
      expect(text.stdout).toContain("DORMANT — no reason given (usecase.dormant-unexplained)");
    } finally {
      await restore();
    }
  }, 120_000);

  it("`loam delta` carries the reason on the service flow inside the hop it unfolds", async () => {
    try {
      await edit(SERVICE_FLOW, (t) => markDormant(t, "req-ORD-PLACE", REASON));
      const res = await json<{
        useCases: { flows: Array<{ steps: Array<{ inside?: { state: string; flows?: Array<{ id: string; dormant?: { reason: string | null } }> } }> }> };
      }>("delta", "FEAT-112", "--service", "order-service");
      expect(res.code, res.out).toBe(0);
      const inner = res.payload.useCases.flows
        .flatMap((f) => f.steps)
        .flatMap((s) => (s.inside?.state === "joined" ? (s.inside.flows ?? []) : []))
        .filter((f) => f.id === "order_service_uc_place_order");
      expect(inner.length).toBeGreaterThan(0);
      for (const flow of inner) expect(flow.dormant).toEqual({ reason: REASON });
    } finally {
      await restore();
    }
  }, 120_000);

  it("`loam context` marks the flow under the capability it claims too, in the payload and in the text", async () => {
    try {
      await edit(FLEET_FLOW, (t) => markDormant(t, "cap-order-notifications"));
      const res = await json<{ capabilities: Array<{ useCases: ContextFlow[] }> }>("context", "notification-service");
      expect(res.code, res.out).toBe(0);
      const flows = res.payload.capabilities.flatMap((c) => c.useCases).filter((f) => f.id === "uc_order_notification");
      expect(flows.length).toBeGreaterThan(0);
      for (const flow of flows) expect(flow.dormant).toEqual({ reason: null });

      const text = await runLoam(workDir, "context", "notification-service");
      const lines = text.stdout.split("\n");
      const at = lines.findIndex((l) => l.startsWith("  - flow: ") && l.includes("[uc_order_notification]"));
      expect(lines[at + 1]).toBe("    DORMANT — no reason given (usecase.dormant-unexplained)");
    } finally {
      await restore();
    }
  }, 120_000);

  it("`loam delta` says so where it asks for the flow to be redrawn, in the payload and in the text", async () => {
    try {
      await edit(SERVICE_FLOW, (t) => markDormant(t, "req-ORD-PLACE", REASON));
      // MODIFYING the promise the flow claims is what puts the flow in `redraw`.
      await edit(FEATURE_SPEC, (t) => `${t.trimEnd()}\n\n${MODIFIES_ORD_PLACE}`);
      const res = await json<{ useCases: { redraw: ContextFlow[] } }>("delta", "FEAT-112", "--service", "order-service");
      expect(res.code, res.out).toBe(0);
      const redraw = res.payload.useCases.redraw.find((f) => f.id === "order_service_uc_place_order");
      expect(redraw?.dormant).toEqual({ reason: REASON });

      const text = await runLoam(workDir, "delta", "FEAT-112", "--service", "order-service");
      const asked = text.stdout.slice(text.stdout.indexOf("Flows of order-service this change makes untrue:")).split("\n");
      expect(asked[1]).toContain("[order_service_uc_place_order]");
      expect(asked[2]).toBe(`    DORMANT — ${REASON}`);
    } finally {
      await restore();
    }
  }, 120_000);

  it("`loam status <FEAT>` prints it beside a fleet flow the feature's services are in", async () => {
    try {
      await edit(FLEET_FLOW, (t) => markDormant(t, "cap-order-notifications"));
      const text = await runLoam(workDir, "status", "FEAT-112");
      expect(text.code, text.out).toBe(0);
      const lines = text.stdout.split("\n");
      const at = lines.findIndex((l) => l.includes("[uc_order_notification]"));
      expect(at).toBeGreaterThan(-1);
      expect(lines[at + 1]).toBe("      DORMANT — no reason given (usecase.dormant-unexplained)");
    } finally {
      await restore();
    }
  }, 120_000);
});
