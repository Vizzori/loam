/**
 * Four warnings that name the OTHER feature in flight.
 *
 * Two features in flight over one new product each draw a box the other one
 * describes. `c4-api.op-pending` and `delta.element-pending` always said so.
 * `api.op-unconsumed`, `service.no-requirement-delta`, `c4.uncovered` and
 * `obligation.unapplied` did not: each read this feature and the living docs,
 * and reported as missing what the feature beside it carried. On a real fleet
 * (2026-12-30) seven of seventeen standing warnings were of that kind, and
 * nothing in them told the reader which seven.
 *
 * THE WARNING STAYS, AND THE CODE DOES NOT MOVE. A feature is graded on its
 * own, and the other one may be abandoned. What changes is the sentence, so
 * half of the cases here pin when the other feature is NOT named: a message
 * claiming coverage that is not there is worse than the silence it replaced.
 *
 * The obligation cases go one step further and archive the feature, because
 * "the tag is in its delta" and "the archive puts it on the map" are different
 * facts: the merge routes a new service's interior into that service's model,
 * and the axis reads the map alone.
 */
import { afterEach, describe, expect, it } from "vitest";
import { makeProject, runLoam, type Project } from "./helpers/harness.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

interface JsonFinding {
  severity: string;
  code: string;
  subject?: string;
  message: string;
  details?: string[];
}

const LEDGER = "features/FEAT-1-ledger";
const BILLING = "features/FEAT-2-billing";

const SPECIFICATION = `specification {
  element softwareSystem
  element container
  tag FEAT-1
  tag FEAT-2
  tag obl-outbox
  tag obl-audit
}
`;

const MAP = `${SPECIFICATION}
model {
  checkoutWeb = softwareSystem 'checkout-web' {
    metadata { service 'checkout-web' }
  }
  search = softwareSystem 'search' {
    metadata { service 'search' }
  }

  checkoutWeb -> search 'Looks a product up'
}

views {
  view landscape {
    include *
  }
}
`;

const intent = (id: string): string =>
  `---\nfeature: ${id}\ntitle: ${id}\nstatus: in_progress\nowner: money-team\n---\n\n# ${id}\n\n## Why\nThe fleet needs it.\n`;

const living = (service: string): string => `---\nservice: ${service}\n---\n\n# ${service}\n`;

const box = (id: string, service: string, feature: string, inside = ""): string =>
  `  ${id} = softwareSystem '${service}' {\n    #${feature}\n    metadata { service '${service}' }\n${inside}  }\n`;

const deltaOf = (model: string): string => `${SPECIFICATION}\nmodel {\n${model}}\n`;

const call = (from: string, to: string, tags: string, op = "postEntry"): string =>
  `  ${from} -> ${to} 'Calls ${op}' {\n${tags === "" ? "" : `    ${tags}\n`}    metadata { op '${op}' }\n  }\n`;

const contract = (service: string, op: string, deprecated = false): string => `openapi: 3.1.0
info:
  title: ${service}
  version: "1.0"
paths:
  /entries:
    post:
      operationId: ${op}
${deprecated ? "      deprecated: true\n" : ""}      responses:
        "200":
          description: ok
`;

/** One requirement with one scenario; `section` is the delta heading it sits under. */
const requirement = (service: string, joins: string, section = "ADDED Requirements"): string =>
  `# ${service} — delta\n\n## ${section}\n\n### Requirement: ${service} keeps its word\nThe service SHALL keep its word.\n\n${joins}\n\n#### Scenario: Asked once\n- **Given** a running fleet\n- **When** ${service} is asked\n- **Then** it answers\n`;

/**
 * FEAT-1 brings ledger, with its contract and requirements, and draws billing.
 * FEAT-2 brings billing, and draws ledger and the call into it. Neither is
 * wrong, and neither can be written without the other's box.
 */
function twoFeatures(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "architecture/landscape.likec4": MAP,
    "services/checkout-web/spec.md": living("checkout-web"),
    "services/search/spec.md": living("search"),
    [`${LEDGER}/intent.md`]: intent("FEAT-1"),
    [`${LEDGER}/delta.likec4`]: deltaOf(box("ledger", "ledger", "FEAT-1") + box("billing", "billing", "FEAT-1")),
    [`${LEDGER}/specs/ledger/spec.md`]: requirement("ledger", "Operations: postEntry"),
    [`${LEDGER}/specs/ledger/arch.spec.md`]: requirement("ledger", "Covers: ledger"),
    [`${LEDGER}/specs/ledger/openapi.yaml`]: contract("ledger", "postEntry"),
    [`${BILLING}/intent.md`]: intent("FEAT-2"),
    [`${BILLING}/delta.likec4`]: deltaOf(
      box("ledger", "ledger", "FEAT-2") + box("billing", "billing", "FEAT-2") + call("billing", "ledger", "#FEAT-2"),
    ),
    [`${BILLING}/specs/billing/spec.md`]: requirement("billing", ""),
    [`${BILLING}/specs/billing/arch.spec.md`]: requirement("billing", "Covers: billing, billing -> ledger"),
    ...extra,
  };
}

async function project(files: Record<string, string>): Promise<Project> {
  const p = await makeProject(files);
  cleanups.push(() => p.destroy());
  return p;
}

async function findingsOf(p: Project, ...scope: string[]): Promise<JsonFinding[]> {
  const res = await runLoam(p.workDir, "validate", ...scope, "--json");
  const targets: Array<{ findings: JsonFinding[] }> = JSON.parse(res.stdout).targets ?? [];
  return targets.flatMap((t) => t.findings);
}

/** The one finding of `code` that `feature` earns — alone, because the count is half of what each case pins. */
async function only(files: Record<string, string>, feature: string, code: string): Promise<JsonFinding> {
  const found = (await findingsOf(await project(files), "--feature", feature)).filter((f) => f.code === code);
  expect(found.map((f) => f.message)).toHaveLength(1);
  expect(found[0]!.severity).toBe("warn");
  return found[0]!;
}

/** A file map without some of its entries. */
function without(files: Record<string, string>, ...paths: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([path]) => !paths.includes(path)));
}

/* ------------------------------------------------------------------ */
/* api.op-unconsumed                                                   */
/* ------------------------------------------------------------------ */

describe("api.op-unconsumed names the feature in flight that draws the call", () => {
  const CODE = "api.op-unconsumed";
  const ALONE = "operation 'postEntry' is added to ledger's contract, but no architecture edge consumes it there (provider-only or unmodeled)";

  it("says which feature draws it, and from which service", async () => {
    const { message } = await only(twoFeatures(), "FEAT-1", CODE);
    expect(message).toContain("'postEntry'");
    expect(message).toContain("in-flight FEAT-2");
    expect(message).toContain("billing");
    expect(message).not.toContain("unmodeled");
  });

  it("answers the same under --all, where every delta is already parsed", async () => {
    const all = (await findingsOf(await project(twoFeatures()), "--all")).filter((f) => f.code === CODE);
    expect(all.map((f) => f.message)).toEqual([(await only(twoFeatures(), "FEAT-1", CODE)).message]);
  });

  it.each([
    ["the edge is context, untagged: its merge would not add it", call("billing", "ledger", "")],
    ["the edge calls the same operationId on another service", call("ledger", "billing", "#FEAT-2")],
    ["the edge calls another operation", call("billing", "ledger", "#FEAT-2", "postEntryBatch")],
  ])("stays as it was when %s", async (_why, edge) => {
    const files = twoFeatures({
      [`${BILLING}/delta.likec4`]: deltaOf(box("ledger", "ledger", "FEAT-2") + box("billing", "billing", "FEAT-2") + edge),
    });
    expect((await only(files, "FEAT-1", CODE)).message).toBe(ALONE);
  });

  it("stays as it was when the other delta does not parse, and does not fail this feature for it", async () => {
    const files = twoFeatures({ [`${BILLING}/delta.likec4`]: "model { billing -> 'postEntry' " });
    expect((await only(files, "FEAT-1", CODE)).message).toBe(ALONE);
  });
});

/* ------------------------------------------------------------------ */
/* service.no-requirement-delta                                        */
/* ------------------------------------------------------------------ */

describe("service.no-requirement-delta names the feature in flight that carries the requirements", () => {
  const CODE = "service.no-requirement-delta";
  const ALONE = "new service billing has no requirement delta under specs/";

  it("says which feature carries them, and what archiving this one first would leave", async () => {
    const { message } = await only(twoFeatures(), "FEAT-1", CODE);
    expect(message).toContain("new service billing");
    expect(message).toContain("in-flight FEAT-2");
    expect(message).toContain("specs/billing/");
    expect(message).toContain("archived before FEAT-2");
  });

  it("stays as it was when nobody describes the service", async () => {
    const files = without(twoFeatures(), `${BILLING}/specs/billing/spec.md`, `${BILLING}/specs/billing/arch.spec.md`);
    expect((await only(files, "FEAT-1", CODE)).message).toBe(ALONE);
  });

  it("stays as it was when the other feature's folder holds a contract and no requirement", async () => {
    const files = without(
      twoFeatures({ [`${BILLING}/specs/billing/openapi.yaml`]: contract("billing", "openInvoice") }),
      `${BILLING}/specs/billing/spec.md`,
      `${BILLING}/specs/billing/arch.spec.md`,
    );
    expect((await only(files, "FEAT-1", CODE)).message).toBe(ALONE);
  });
});

/* ------------------------------------------------------------------ */
/* c4.uncovered                                                        */
/* ------------------------------------------------------------------ */

describe("c4.uncovered names the feature in flight whose requirement covers it", () => {
  const CODE = "c4.uncovered";

  it("says which feature's document covers a box, and still offers the line", async () => {
    const { message } = await only(twoFeatures(), "FEAT-1", CODE);
    expect(message).toContain("'billing' (billing)");
    expect(message).toContain("in-flight FEAT-2");
    expect(message).toContain("specs/billing/arch.spec.md");
    expect(message).toContain("'Covers: billing'");
  });

  it("says it for an edge, by the service names both ends survive as", async () => {
    const files = twoFeatures({
      [`${LEDGER}/delta.likec4`]: deltaOf(
        box("ledger", "ledger", "FEAT-1") + box("billing", "billing", "FEAT-1") + call("billing", "ledger", "#FEAT-1"),
      ),
    });
    const found = (await findingsOf(await project(files), "--feature", "FEAT-1")).filter((f) => f.code === CODE);
    const edge = found.find((f) => f.message.startsWith("delta adds edge billing → ledger"));
    expect(edge?.message).toContain("in-flight FEAT-2");
    expect(edge?.message).toContain("'Covers: billing -> ledger'");
  });

  it.each([
    ["the other requirement is a quote of the living state, which merges nothing", requirement("billing", "Covers: billing", "Requirements")],
    ["the other requirement is REMOVED", requirement("billing", "Covers: billing", "REMOVED Requirements")],
    ["the other requirement covers something else", requirement("billing", "Covers: ledger")],
  ])("names nobody when %s", async (_why, archSpec) => {
    const { message } = await only(twoFeatures({ [`${BILLING}/specs/billing/arch.spec.md`]: archSpec }), "FEAT-1", CODE);
    expect(message).toContain("no arch requirement covers it — add 'Covers: billing' to a specs/<svc>/arch.spec.md delta");
    expect(message).not.toContain("in-flight");
  });

  it("does not take a container titled like the other feature's service for that service", async () => {
    const files = twoFeatures({
      [`${LEDGER}/delta.likec4`]: deltaOf(
        box("ledger", "ledger", "FEAT-1", "    bills = container 'billing' {\n      #FEAT-1\n    }\n"),
      ),
    });
    const { message } = await only(files, "FEAT-1", CODE);
    expect(message).toContain("(ledger.bills)");
    expect(message).not.toContain("in-flight");
  });

  it("does not match a box by an id the two deltas happen to share", async () => {
    // An id is a delta's own spelling. FEAT-2 covers its `books`, which is
    // billing; FEAT-1's `books` is another service, and nobody covers that one.
    const files = twoFeatures({
      [`${LEDGER}/delta.likec4`]: deltaOf(box("ledger", "ledger", "FEAT-1") + box("books", "bookshop", "FEAT-1")),
      [`${BILLING}/delta.likec4`]: deltaOf(box("ledger", "ledger", "FEAT-2") + box("books", "billing", "FEAT-2")),
      [`${BILLING}/specs/billing/arch.spec.md`]: requirement("billing", "Covers: books"),
    });
    expect((await only(files, "FEAT-1", CODE)).message).not.toContain("in-flight");
  });
});

/* ------------------------------------------------------------------ */
/* c4-api.op-pending                                                   */
/* ------------------------------------------------------------------ */

describe("c4-api.op-pending says when the operation waited for is already deprecated", () => {
  const CODE = "c4-api.op-pending";
  const PLAIN = "billing calls 'postEntry' on ledger, defined by in-flight FEAT-1 — archive it first";

  it("warns before the archive what c4-api.op-deprecated would say after it", async () => {
    const files = twoFeatures({ [`${LEDGER}/specs/ledger/openapi.yaml`]: contract("ledger", "postEntry", true) });
    const { message } = await only(files, "FEAT-2", CODE);
    expect(message.startsWith(PLAIN)).toBe(true);
    expect(message).toContain("deprecated");
  });

  it("is the sentence it was for an operation that is not", async () => {
    expect((await only(twoFeatures(), "FEAT-2", CODE)).message).toBe(PLAIN);
  });
});

/* ------------------------------------------------------------------ */
/* obligation.unapplied                                                */
/* ------------------------------------------------------------------ */

describe("obligation.unapplied names the features in flight that place an obligation on the map", () => {
  const CODE = "obligation.unapplied";
  const VOCABULARY =
    "obligations:\n  outbox:\n    description: Publishers write through a transactional outbox.\n  audit:\n    description: Every change of money is recorded.\n";
  const flow = (tag: string): string =>
    `views {\n  dynamic view uc_bill {\n    #${tag}\n    title 'A bill is posted'\n    billing -> ledger 'postEntry — posts the bill'\n  }\n}\n`;
  /** FEAT-2 alone, bringing both boxes, so that it can be archived. */
  const oneFeature = (extra: Record<string, string>): Record<string, string> => ({
    ...Object.fromEntries(Object.entries(twoFeatures()).filter(([path]) => !path.startsWith(LEDGER))),
    "architecture/obligations.yaml": VOCABULARY,
    [`${BILLING}/specs/ledger/spec.md`]: requirement("ledger", "Operations: postEntry"),
    [`${BILLING}/specs/ledger/arch.spec.md`]: requirement("ledger", "Covers: ledger"),
    [`${BILLING}/specs/ledger/openapi.yaml`]: contract("ledger", "postEntry"),
    ...extra,
  });
  const drawn = (ledger: string, edgeTags = "#FEAT-2"): string =>
    deltaOf(ledger + box("billing", "billing", "FEAT-2") + call("billing", "ledger", edgeTags));

  /** The finding before FEAT-2 is archived, and the obligations still unapplied after. */
  async function aroundArchive(files: Record<string, string>): Promise<{ before: JsonFinding; after: string[] }> {
    const p = await project(files);
    const before = (await findingsOf(p, "--all")).filter((f) => f.code === CODE);
    expect(before).toHaveLength(1);
    const run = await runLoam(p.workDir, "archive", "FEAT-2");
    expect(run.code, run.out).toBe(0);
    const after = (await findingsOf(p, "--all")).filter((f) => f.code === CODE).flatMap((f) => f.details ?? []);
    return { before: before[0]!, after };
  }

  it("a tag on an edge and a tag on a flow both count, and the archive applies them", async () => {
    const { before, after } = await aroundArchive(
      oneFeature({
        [`${BILLING}/delta.likec4`]: drawn(box("ledger", "ledger", "FEAT-2"), "#FEAT-2 #obl-outbox"),
        [`${BILLING}/usecases/bill.likec4`]: flow("obl-audit"),
      }),
    );
    expect(before.message).toContain("FEAT-2 (audit, outbox)");
    expect(before.message).not.toContain("a decision that was reversed");
    // The payload is what a script reads, and it still lists every id.
    expect(before.details).toEqual(["audit", "outbox"]);
    expect(after).toEqual([]);
  });

  it("tells the ones nobody places from the ones that wait", async () => {
    const { before, after } = await aroundArchive(
      oneFeature({ [`${BILLING}/delta.likec4`]: drawn(box("ledger", "ledger", "FEAT-2"), "#FEAT-2 #obl-outbox") }),
    );
    expect(before.message).toContain("FEAT-2 (outbox)");
    expect(before.message).toContain("a decision that was reversed");
    expect(before.message).toContain("audit");
    expect(after).toEqual(["audit"]);
  });

  it("does not count a tag the archive routes into a service's model, where the axis does not look", async () => {
    const inside = "    store = container 'Store' {\n      #FEAT-2 #obl-outbox\n    }\n";
    const { before, after } = await aroundArchive(
      oneFeature({ [`${BILLING}/delta.likec4`]: drawn(box("ledger", "ledger", "FEAT-2", inside)) }),
    );
    expect(before.message).not.toContain("FEAT-2");
    expect(after).toEqual(["audit", "outbox"]);
  });

  it("is the sentence it was when no feature is in flight", async () => {
    const files = Object.fromEntries(Object.entries(oneFeature({})).filter(([path]) => !path.startsWith("features/")));
    const found = (await findingsOf(await project(files), "--all")).filter((f) => f.code === CODE);
    expect(found.map((f) => f.message)).toEqual([
      "landscape: 2 declared obligation(s) that no `#obl-` tag applies anywhere on the fleet map — " +
        "either a decision that was reversed and left its word behind, or one nobody has placed yet. " +
        "Tag the elements and edges it governs, or drop the declaration; a vocabulary is worth what cites it.",
    ]);
  });
});
