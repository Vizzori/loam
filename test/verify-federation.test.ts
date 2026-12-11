/**
 * Federation: the one place ten repositories meet.
 *
 * A fleet's docs repo holds the questions; the answers live in ten service
 * repos, and only the repo that owns a claim can attest it — against its own
 * git HEAD, with evidence inside its own tree. Everything here pins the
 * properties that make that trustworthy rather than merely possible:
 *
 *  - a record with other services' attestations on it is NEVER overwritten by
 *    the legacy all-at-once form. That form answers the whole checklist on one
 *    repo's word, and what it replaced the federated record with looked
 *    perfectly well-formed afterwards — the erasure was undetectable;
 *  - `--service X` is a claim about the repository loam is standing in, so the
 *    repository has to say it is X. `--service` may be omitted there (it is
 *    already written down in loam.json) but omitting it must never fall back to
 *    the all-at-once form;
 *  - a federated write is a PARTIAL write, so it drops answers it cannot bind
 *    to a commit — and it says which, because silence reads as loam losing them;
 *  - federation has to be discoverable from the command itself: the read view
 *    narrows to a service, every claim line names its subject, and the footer
 *    prints the form that will actually work from THIS repo;
 *  - a verification.yaml that exists but will not parse is a third state, not
 *    "no record": it is somebody's answers, and overwriting it silently is how
 *    a fleet loses a week of attestations.
 *
 * And, orthogonally, the two writers that name files after prose: `loam
 * gherkin` must not overwrite another in-flight feature's .feature file, and
 * its slugs must survive a fleet that does not write in ASCII.
 */
import { describe, expect, it, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import {
  citeable,
  coherentFixture,
  makeProject,
  runLoam,
  FEATURE_SPEC,
  LANDSCAPE,
  LIVING_OPENAPI,
  LIVING_SPEC,
  pinFor,
  type Project,
} from "./helpers/harness.js";
import {
  allClaims,
  answersFile,
  type Claim,
  FEAT,
  PAYMENT,
  anyRecord,
  RECORD,
  serviceRecord,
  serviceRepo,
  SPLIT,
} from "./helpers/federated.js";
import { slugOf } from "../src/core/gherkin/emit.js";
import { parseStampedFeature } from "../src/core/gherkin/read.js";
import { gherkinStampLine, scenarioDigest } from "../src/core/gherkin/stamp.js";
import { LOAM_VERSION } from "../src/core/envelope/version.js";
import { parseRequirements } from "../src/core/document/parse.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function project(files: Record<string, string> = coherentFixture()): Promise<Project> {
  const p = await makeProject(files);
  cleanups.push(() => p.destroy());
  // The all-at-once form resolves every agent citation in the repository it
  // records from, so the evidence this file's answer sets cite is made real.
  await citeable(p.workDir, "proof.ts:2");
  return p;
}

const head = (repo: string): string =>
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

/** A cucumber report whose one scenario carries FEATURE_SPEC's digest and ran green. */
function greenReport(): unknown {
  const digest = scenarioDigest(SPLIT, parseRequirements(FEATURE_SPEC)[0]!.scenarios[0]!.lines);
  return [
    {
      uri: "features/loam/split-a-payment.feature",
      name: "Split a payment",
      elements: [
        {
          name: "Split across two payees",
          type: "scenario",
          tags: [{ name: `@loam-digest-${digest}` }],
          // One result per Given/When/Then: a cucumber run is held to the stamped scenario's step count.
          steps: [{ result: { status: "passed" } }, { result: { status: "passed" } }, { result: { status: "passed" } }],
        },
      ],
    },
  ];
}

/** Attest this service's claims from its own repo, the way a service agent does. */
async function attest(p: Project, repo: string, service: string): Promise<Record<string, any>> {
  const local = (await allClaims(p)).filter((c) => c.subject === service);
  const file = await answersFile(repo, local);
  const result = await runLoam(repo, "verify", FEAT, "--service", service, "--record", file, "--json");
  return { result, json: JSON.parse(result.stdout), local };
}

/* ------------------------------------------------------------------ */
/* 1. The legacy form never erases a federated record                  */
/* ------------------------------------------------------------------ */

describe("legacy --record over a federated record", () => {
  it("refuses with record-federated, names the attestors, and leaves the file byte-identical", async () => {
    const p = await project();
    const splitRepo = await serviceRepo(p, SPLIT, "split-work");
    const attested = await attest(p, splitRepo, SPLIT);
    expect(attested.result.code, attested.result.out).toBe(0);

    const before = await p.read(serviceRecord(SPLIT));
    // A complete, well-formed all-at-once answer set — the refusal is about
    // WHAT it would replace, not about the answers being wrong.
    const all = await allClaims(p);
    const file = await answersFile(p.workDir, all, "proof.ts:2", "all.json");

    const res = await runLoam(p.workDir, "verify", FEAT, "--record", file, "--json");
    expect(res.code).toBe(1);
    const err = JSON.parse(res.stdout).error;
    expect(err.code).toBe("record-federated");
    // it names who would be erased, and the form that would not erase them
    expect(err.message).toContain(SPLIT);
    expect(err.message).toContain("--service");
    expect(await p.read(serviceRecord(SPLIT))).toBe(before);
    expect(p.exists(RECORD)).toBe(false);

    // the prose mode refuses identically — no half-written record either way
    const prose = await runLoam(p.workDir, "verify", FEAT, "--record", file);
    expect(prose.code).toBe(1);
    expect(await p.read(serviceRecord(SPLIT))).toBe(before);
    expect(p.exists(RECORD)).toBe(false);
  });

  it("still writes the legacy record when nothing has been attested", async () => {
    const p = await project();
    const all = await allClaims(p);
    const file = await answersFile(p.workDir, all, "proof.ts:2", "all.json");
    const res = await runLoam(p.workDir, "verify", FEAT, "--record", file, "--json");
    expect(res.code, res.out).toBe(0);
    const doc = parse(await p.read(RECORD)) as Record<string, any>;
    expect(doc.schema).toBeUndefined();
    expect(doc.attestations).toBeUndefined();
  });

  it("a schema-1 record's answers are listed, not silently dropped, when federation starts", async () => {
    const p = await project();
    // an all-at-once record answering all four claims...
    const all = await allClaims(p);
    const legacy = await answersFile(p.workDir, all, "proof.ts:2", "all.json");
    expect((await runLoam(p.workDir, "verify", FEAT, "--record", legacy)).code).toBe(0);
    const foreign = all.find((c) => c.subject === PAYMENT)!;

    // ...and then the first federated write, which can carry over nothing that
    // no commit attests
    const splitRepo = await serviceRepo(p, SPLIT, "split-work");
    const attested = await attest(p, splitRepo, SPLIT);
    expect(attested.result.code, attested.result.out).toBe(0);
    expect(attested.json.discarded).toEqual([
      expect.objectContaining({ id: foreign.id, reason: "unattested" }),
    ]);
    expect(attested.json.summary.unanswered).toBe(1);
    // The all-at-once file goes in the same commit: nothing in it can count
    // once a service has a file of its own, and leaving it would be a record
    // on disk that loam silently ignores.
    expect(p.exists(RECORD)).toBe(false);
    expect(attested.json.path).toBe(serviceRecord(SPLIT));
  });

  it("says the same out loud in the human view", async () => {
    const p = await project();
    const all = await allClaims(p);
    expect((await runLoam(p.workDir, "verify", FEAT, "--record", await answersFile(p.workDir, all, "proof.ts:2", "all.json"))).code).toBe(0);
    const foreign = all.find((c) => c.subject === PAYMENT)!;

    const splitRepo = await serviceRepo(p, SPLIT, "split-work");
    const file = await answersFile(splitRepo, all.filter((c) => c.subject === SPLIT));
    const prose = await runLoam(splitRepo, "verify", FEAT, "--service", SPLIT, "--record", file);
    expect(prose.code, prose.out).toBe(0);
    expect(prose.out).toContain("not carried into this record");
    expect(prose.out).toContain(foreign.id);
    expect(prose.out).toContain("must record it again");
  });
});

/* ------------------------------------------------------------------ */
/* 3. --service is a claim about THIS repository                       */
/* ------------------------------------------------------------------ */

describe("--service requires the repository to declare itself", () => {
  it("refuses from a repo that declares no service at all", async () => {
    const p = await project();
    const local = (await allClaims(p)).filter((c) => c.subject === PAYMENT);
    const file = await answersFile(p.workDir, local);
    const res = await runLoam(p.workDir, "verify", FEAT, "--service", PAYMENT, "--record", file, "--json");
    expect(res.code).toBe(1);
    const err = JSON.parse(res.stdout).error;
    expect(err.code).toBe("repository-unavailable");
    expect(err.message).toContain("loam.json");
    expect(anyRecord(p)).toBe(false);
  });

  it("attests from the service's own repo, bound to THAT repo's HEAD", async () => {
    const p = await project();
    const paymentRepo = await serviceRepo(p, PAYMENT, "payment-work");
    const attested = await attest(p, paymentRepo, PAYMENT);
    expect(attested.result.code, attested.result.out).toBe(0);
    expect(attested.json.attestations).toEqual([
      expect.objectContaining({ service: PAYMENT, commit: head(paymentRepo) }),
    ]);
  });

  it("refuses from a repo that declares a different service", async () => {
    const p = await project();
    const web = await serviceRepo(p, "checkout-web", "web-work");
    const local = (await allClaims(p)).filter((c) => c.subject === PAYMENT);
    const file = await answersFile(web, local);
    const res = await runLoam(web, "verify", FEAT, "--service", PAYMENT, "--record", file, "--json");
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).error.code).toBe("service-mismatch");
    expect(anyRecord(p)).toBe(false);
  });

  it("omitting --service in a bound repo federates rather than answering for the fleet", async () => {
    const p = await project();
    const splitRepo = await serviceRepo(p, SPLIT, "split-work");
    const local = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    const file = await answersFile(splitRepo, local);
    const res = await runLoam(splitRepo, "verify", FEAT, "--record", file, "--json");
    expect(res.code, res.out).toBe(0);
    const doc = parse(await p.read(serviceRecord(SPLIT))) as Record<string, any>;
    expect(doc.schema).toBe(2);
    expect(doc.attestations.map((a: Record<string, unknown>) => a.service)).toEqual([SPLIT]);
    expect(doc.summary.unanswered).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* 3b. "This repo" is the repo, not the directory it was typed in      */
/* ------------------------------------------------------------------ */

/**
 * `loam.json` is discovered by walking UP, so a command may legitimately be run
 * from anywhere inside the repository — and every attestation is a statement
 * about the repository, never about the caller's directory. Off `process.cwd()`
 * an agent standing one directory deeper had to spell its evidence relative to
 * that directory to be believed, which is a different claim about a different
 * tree, and one no reviewer holding the repo could re-check. `gherkin` and
 * `vouch` were fixed for the same reason; this is the third site.
 */
describe("recording from a subdirectory of the service repo", () => {
  it("resolves evidence, the --results report and the commit against the repo root", async () => {
    const p = await project();
    const repo = await serviceRepo(p, SPLIT, "split-work");
    const deep = join(repo, "src", "impl");
    await mkdir(deep, { recursive: true });

    const local = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    const scenario = local.filter((c) => c.kind === "scenario.tested");
    expect(scenario).toHaveLength(1);

    // The report and the evidence live at the repo root, spelled the way the
    // repository spells them. Neither exists under the cwd — so a run that
    // resolves either against the cwd cannot succeed by accident.
    await writeFile(join(repo, "report.json"), JSON.stringify(greenReport(), null, 2), "utf8");
    expect(existsSync(join(deep, "report.json"))).toBe(false);
    expect(existsSync(join(deep, "proof.ts"))).toBe(false);

    // The answer set is the caller's own file and stays cwd-relative: nothing
    // on the record points at it, and it is not part of the tree being attested.
    const file = await answersFile(deep, local.filter((c) => c.kind !== "scenario.tested"));

    const res = await runLoam(
      deep, "verify", FEAT, "--service", SPLIT, "--record", file, "--results", "report.json", "--json",
    );
    expect(res.code, res.out).toBe(0);
    const json = JSON.parse(res.stdout);
    expect(json.attestations).toEqual([
      expect.objectContaining({
        service: SPLIT,
        commit: head(repo),
        report: expect.objectContaining({ path: "report.json" }),
      }),
    ]);
    // The report the ROOT holds answered the scenario, so nothing here rests on
    // an agent's word. (The record is still `unverified`: one claim on this
    // checklist belongs to payment-service and no repo has answered it yet.)
    expect(json.attested).toBe(0);

    const doc = parse(await p.read(serviceRecord(SPLIT))) as Record<string, any>;
    expect(
      doc.claims.find((c: Record<string, unknown>) => c.kind === "scenario.tested").answered_by,
    ).toBe("runner");
    const agentAnswered = doc.claims.filter((c: Record<string, unknown>) => c.answered_by === "agent");
    expect(agentAnswered.length).toBeGreaterThan(0);
    expect(agentAnswered.map((c: Record<string, unknown>) => c.evidence)).toEqual(
      agentAnswered.map(() => ["proof.ts:2"]),
    );
  });

  it("refuses evidence that is only real relative to the cwd", async () => {
    const p = await project();
    const repo = await serviceRepo(p, SPLIT, "split-work");
    const deep = join(repo, "src", "impl");
    await mkdir(deep, { recursive: true });
    // A file that exists, is committed, and is spelled as the CWD sees it. The
    // repository spells it `src/impl/local.ts`; `local.ts` is not a path in it.
    await writeFile(join(deep, "local.ts"), "export const local = true;\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync(
      "git",
      ["-c", "user.name=Loam Test", "-c", "user.email=loam@example.test", "commit", "-qm", "local"],
      { cwd: repo },
    );

    const local = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    await writeFile(
      join(deep, "answers.json"),
      JSON.stringify(local.map((c) => ({ id: c.id, verdict: "confirmed", evidence: ["local.ts:1"] }))),
      "utf8",
    );
    const res = await runLoam(deep, "verify", FEAT, "--service", SPLIT, "--record", "answers.json", "--json");
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).error.code).toBe("answers-unevidenced");
    expect(anyRecord(p)).toBe(false);
  });

  it("a refused report path says whether the file is inside the repository, and how to spell it if so", async () => {
    // A walk got the same path-safety sentence for `./build/reports/r.json` (a
    // file inside the repo, spelled with ./) and for `../outside/r.json` (a file
    // that really is outside), and could not tell which problem it had.
    const p = await project();
    const repo = await serviceRepo(p, SPLIT, "split-work");
    await mkdir(join(repo, "build", "reports"), { recursive: true });
    await writeFile(join(repo, "build", "reports", "r.json"), JSON.stringify(greenReport(), null, 2), "utf8");
    await mkdir(join(repo, "..", "outside-reports"), { recursive: true });
    await writeFile(join(repo, "..", "outside-reports", "r.json"), JSON.stringify(greenReport(), null, 2), "utf8");
    const local = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    const file = await answersFile(repo, local.filter((c) => c.kind !== "scenario.tested"));
    const run = async (report: string) => {
      const res = await runLoam(
        repo, "verify", FEAT, "--service", SPLIT, "--record", file, "--results", report, "--json",
      );
      expect(res.code).toBe(1);
      const err = JSON.parse(res.stdout).error;
      expect(err.code).toBe("answers-unreadable");
      return err.message as string;
    };

    const inside = await run("./build/reports/r.json");
    expect(inside).toContain("pass it as build/reports/r.json");
    expect(inside).not.toContain("is outside");

    const outside = await run("../outside-reports/r.json");
    expect(outside).toContain("is outside");
    expect(outside).not.toContain("pass it as");
    expect(anyRecord(p)).toBe(false);
  });

  it("an answer set missing under the cwd but present at the repo root names the two bases", async () => {
    // From a subdirectory a walk spelled both files from the repo root:
    // --results resolved, --record said only ENOENT.
    const p = await project();
    const repo = await serviceRepo(p, SPLIT, "split-work");
    const deep = join(repo, "src");
    await mkdir(deep, { recursive: true });
    await writeFile(join(repo, "report.json"), JSON.stringify(greenReport(), null, 2), "utf8");
    const local = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    await answersFile(repo, local.filter((c) => c.kind !== "scenario.tested"), "proof.ts:2", "answers.json");

    const res = await runLoam(
      deep, "verify", FEAT, "--service", SPLIT, "--record", "answers.json", "--results", "report.json", "--json",
    );
    expect(res.code).toBe(1);
    const err = JSON.parse(res.stdout).error;
    expect(err.code).toBe("answers-unreadable");
    expect(err.message).toContain("--record resolves against the working directory");
    expect(err.message).toContain("pass it as ../answers.json");
    expect(anyRecord(p)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* 4. Federation is discoverable from the command                      */
/* ------------------------------------------------------------------ */

describe("the read view teaches federation", () => {
  it("--service narrows the checklist to that service's claims", async () => {
    const p = await project();
    const res = await runLoam(p.workDir, "verify", FEAT, "--service", PAYMENT, "--json");
    expect(res.code, res.out).toBe(0);
    const json = JSON.parse(res.stdout);
    expect(json.service).toBe(PAYMENT);
    expect(json.claims.map((c: Claim) => c.subject)).toEqual([PAYMENT]);
    expect(json.summary.claims).toBe(1);
    // the full checklist is still reported, so a consumer cannot mistake one
    // service's verdict for the feature's
    expect(json.checklistClaims).toBe(4);
    expect(json.services).toEqual([PAYMENT, SPLIT]);
  });

  it("every claim line names the service that has to answer it", async () => {
    const p = await project();
    const res = await runLoam(p.workDir, "verify", FEAT);
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain(`[${SPLIT}]`);
    expect(res.out).toContain(`[${PAYMENT}]`);
  });

  it("the footer prints the form that works from THIS repo", async () => {
    const p = await project();
    const splitRepo = await serviceRepo(p, SPLIT, "split-work");

    const bound = await runLoam(splitRepo, "verify", FEAT);
    expect(bound.out).toContain(`loam verify ${FEAT} --record answers.json --service ${SPLIT}`);
    expect(bound.out).toContain(`attests only ${SPLIT}'s claims`);
    expect(bound.out).toContain(PAYMENT);

    // from the docs repo there is no repository to attest for, so the footer
    // teaches the shape instead of a service it cannot know
    const unbound = await runLoam(p.workDir, "verify", FEAT);
    expect(unbound.out).toContain("--service <svc>");
    expect(unbound.out).toContain("from its own repository");
  });

  it("answering only your own claims says whose the rest are, not 're-run and answer them'", async () => {
    const p = await project();
    const mine = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    const file = await answersFile(p.workDir, mine, "proof.ts:2", "mine.json");
    const res = await runLoam(p.workDir, "verify", FEAT, "--record", file, "--json");
    expect(res.code).toBe(1);
    const err = JSON.parse(res.stdout).error;
    expect(err.code).toBe("answers-mismatch");
    expect(err.message).toContain(PAYMENT);
    expect(err.message).toContain("--service");
    expect(err.message).not.toContain("answer the claims it lists");
  });

  it("keeps the plain advice when the forgotten claim really is the caller's", async () => {
    // The cross-service message must not fire on an ordinary incomplete answer
    // set: if a claim of a service you already answered for is missing, it IS
    // yours to answer, and being told to go to another repository is a dead end.
    const p = await project();
    const mine = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    const file = await answersFile(p.workDir, mine.slice(1), "proof.ts:2", "partial.json");
    const res = await runLoam(p.workDir, "verify", FEAT, "--record", file, "--json");
    expect(res.code).toBe(1);
    const err = JSON.parse(res.stdout).error;
    expect(err.code).toBe("answers-mismatch");
    expect(err.message).toContain("answer the claims it lists");
  });
});

/* ------------------------------------------------------------------ */
/* 5. Unreadable is not absent                                         */
/* ------------------------------------------------------------------ */

describe("an unreadable verification.yaml", () => {
  const BROKEN = 'feature: FEAT-1\nrecorded: "2026-08-04\nchecklist: [oops\n';

  it("reads as unreadable — with the YAML line — never as 'no verification.yaml'", async () => {
    const p = await project();
    await p.write(RECORD, BROKEN);
    const res = await runLoam(p.workDir, "verify", FEAT, "--json");
    expect(res.code).toBe(1);
    const err = JSON.parse(res.stdout).error;
    expect(err.code).toBe("record-unreadable");
    expect(err.message).toContain(RECORD);
    expect(err.message).toMatch(/line \d+/);

    const prose = await runLoam(p.workDir, "verify", FEAT);
    expect(prose.code).toBe(1);
    expect(prose.out).not.toContain("no features/FEAT-1-split/verification.yaml");
  });

  it("--record over it refuses instead of overwriting what it could not read", async () => {
    const p = await project();
    const all = await allClaims(p);
    const file = await answersFile(p.workDir, all, "proof.ts:2", "all.json");
    await p.write(RECORD, BROKEN);
    const res = await runLoam(p.workDir, "verify", FEAT, "--record", file, "--json");
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).error.code).toBe("record-unreadable");
    expect(await p.read(RECORD)).toBe(BROKEN);
  });

  it("a federated --record refuses over it too — the attestations it holds are unaccounted for", async () => {
    const p = await project();
    const splitRepo = await serviceRepo(p, SPLIT, "split-work");
    const local = (await allClaims(p)).filter((c) => c.subject === SPLIT);
    const file = await answersFile(splitRepo, local);
    await p.write(RECORD, BROKEN);
    const res = await runLoam(splitRepo, "verify", FEAT, "--service", SPLIT, "--record", file, "--json");
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).error.code).toBe("record-unreadable");
    expect(await p.read(RECORD)).toBe(BROKEN);
  });
});

/* ------------------------------------------------------------------ */
/* 2. gherkin never overwrites another feature's in-flight file        */
/* ------------------------------------------------------------------ */

const FILE = "features/loam/authorize-a-payment.feature";

/**
 * A MODIFIED delta of the living "Authorize a payment" requirement. It carries
 * a Based-On pin because delta.baseline-missing now gates archive, and one of
 * these features is archived mid-scenario below — an unpinned MODIFIED
 * requirement would stop that archive before the gherkin behaviour under test
 * is ever reached.
 *
 * `name` renames the living requirement and both deltas together, for the
 * cases below whose point is the file name a requirement's name gives.
 */
function modified(scenario: string, then: string, name = "Authorize a payment"): string {
  return `# payment-service — delta

## MODIFIED Requirements

### Requirement: ${name}
Based-On: ${pinFor(livingSpec(name), name)}
The service SHALL authorize a payment before capture.

Operations: authorizePayment

#### Scenario: Successful authorization
- **Given** a valid card
- **When** authorization is requested
- **Then** the payment is authorized

#### Scenario: ${scenario}
- **Given** a card
- **When** authorization is requested
- **Then** ${then}
`;
}

/** LIVING_SPEC with its one requirement called `name`. */
function livingSpec(name: string): string {
  return LIVING_SPEC.replace("### Requirement: Authorize a payment", `### Requirement: ${name}`);
}

function twoFeatures(name = "Authorize a payment"): Record<string, string> {
  return {
    "architecture/landscape.likec4": LANDSCAPE,
    "services/payment-service/spec.md": livingSpec(name),
    "services/payment-service/openapi.yaml": LIVING_OPENAPI,
    // Each feature states its Why: intent.empty now gates archive, and the
    // scenario below archives FEAT-2 to release its .feature file to FEAT-3.
    "features/FEAT-2-decline/intent.md": `---\nfeature: FEAT-2\nstatus: proposed\n---\n\n# Decline authorization\n\nLet an authorization be declined instead of silently failing.\n`,
    "features/FEAT-2-decline/specs/payment-service/spec.md": modified(
      "Declined authorization",
      "the payment is declined",
      name,
    ),
    "features/FEAT-3-retry/intent.md": `---\nfeature: FEAT-3\nstatus: proposed\n---\n\n# Retry authorization\n\nLet a failed authorization be retried safely.\n`,
    "features/FEAT-3-retry/specs/payment-service/spec.md": modified(
      "Retried authorization",
      "the authorization is retried",
      name,
    ),
  };
}

describe("gherkin feature mode and a file another feature owns", () => {
  async function bound(): Promise<Project> {
    const p = await makeProject(twoFeatures(), { service: PAYMENT });
    cleanups.push(() => p.destroy());
    return p;
  }

  it("refuses rather than reverting the owning feature's wording and digests", async () => {
    const p = await bound();
    expect((await runLoam(p.workDir, "gherkin", "FEAT-2")).code).toBe(0);
    const owned = await readFile(join(p.workDir, FILE), "utf8");
    expect(owned).toContain("@FEAT-2");

    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(res.code).toBe(1);
    const payload = JSON.parse(res.stdout);
    expect(payload.error.code).toBe("gherkin-conflict");
    expect(payload.error.message).toContain("FEAT-2");
    expect(payload.conflicts).toEqual([
      expect.objectContaining({ path: FILE, action: "conflict", inFlight: ["FEAT-2"] }),
    ]);

    // the owning feature's file is untouched: same bytes, same tags, same digests
    expect(await readFile(join(p.workDir, FILE), "utf8")).toBe(owned);
    const stamped = parseStampedFeature(owned)!;
    expect(stamped.tags).toContain("FEAT-2");
    expect(stamped.scenarios.map((s) => s.digest)).toHaveLength(2);

    // prose mode refuses the same way, and writes nothing either
    const prose = await runLoam(p.workDir, "gherkin", "FEAT-3");
    expect(prose.code).toBe(1);
    expect(prose.out).toContain("FEAT-2");
    expect(await readFile(join(p.workDir, FILE), "utf8")).toBe(owned);
  });

  it("a dry run refuses too — the plan is not one loam can carry out", async () => {
    const p = await bound();
    expect((await runLoam(p.workDir, "gherkin", "FEAT-2")).code).toBe(0);
    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--dry-run", "--json");
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).error.code).toBe("gherkin-conflict");
  });

  it("regenerating the OWNING feature is never a conflict with itself", async () => {
    const p = await bound();
    expect((await runLoam(p.workDir, "gherkin", "FEAT-2")).code).toBe(0);
    const again = await runLoam(p.workDir, "gherkin", "FEAT-2", "--json");
    expect(again.code, again.out).toBe(0);
    expect(JSON.parse(again.stdout).files[0].action).toBe("replaced");
  });

  it("once the owning feature archives, the other feature emits normally", async () => {
    const p = await bound();
    expect((await runLoam(p.workDir, "gherkin", "FEAT-2")).code).toBe(0);
    const archived = await runLoam(p.workDir, "archive", "FEAT-2");
    expect(archived.code, archived.out).toBe(0);

    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(res.code, res.out).toBe(0);
    expect(JSON.parse(res.stdout).files[0].action).toBe("replaced");
    const now = await readFile(join(p.workDir, FILE), "utf8");
    expect(now).toContain("@FEAT-3");
    expect(now).not.toContain("@FEAT-2");
  });

  it("an unstamped hand-written file is still replaceable — it is nobody's emission", async () => {
    const p = await bound();
    await mkdir(join(p.workDir, "features", "loam"), { recursive: true });
    await writeFile(join(p.workDir, FILE), "Feature: hand written\n", "utf8");
    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(res.code, res.out).toBe(0);
    expect(JSON.parse(res.stdout).files[0].action).toBe("replaced");
    expect(existsSync(join(p.workDir, FILE))).toBe(true);
  });
});

/**
 * The same file under a name the plan no longer computes. The loam before the
 * `.feature` naming fix folded the й of "Мій платіж" into и, and a feature in
 * flight keeps the file that loam wrote until its own `loam gherkin <FEAT>`
 * moves it. Any change to a requirement's file name between two runs leaves
 * the same state, so the guards are graded on the requirement, not the path.
 */
const UA = "Мій платіж";
const UA_OLD = "features/loam/міи-платіж.feature";
const UA_NEW = "features/loam/мій-платіж.feature";

describe("gherkin and an in-flight file under a name the plan no longer computes", () => {
  async function bound(files: Record<string, string>): Promise<Project> {
    const p = await makeProject(files, { service: PAYMENT });
    cleanups.push(() => p.destroy());
    return p;
  }

  /** FEAT-2's emission, renamed to what the loam before the naming fix called it. */
  async function oldNamed(p: Project): Promise<string> {
    expect((await runLoam(p.workDir, "gherkin", "FEAT-2")).code).toBe(0);
    await rename(join(p.workDir, UA_NEW), join(p.workDir, UA_OLD));
    return readFile(join(p.workDir, UA_OLD), "utf8");
  }

  it("a second feature on the same requirement refuses instead of writing its own file beside it", async () => {
    const p = await bound(twoFeatures(UA));
    const owned = await oldNamed(p);

    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(res.code, res.out).toBe(1);
    const payload = JSON.parse(res.stdout);
    expect(payload.error.code).toBe("gherkin-conflict");
    // The file named is the one that holds FEAT-2's delta, not the empty name FEAT-3 planned.
    expect(payload.conflicts).toEqual([{ path: UA_OLD, action: "conflict", requirement: UA, inFlight: ["FEAT-2"] }]);
    expect(existsSync(join(p.workDir, UA_NEW))).toBe(false);
    expect(await readFile(join(p.workDir, UA_OLD), "utf8")).toBe(owned);
  });

  it("a living run keeps the in-flight file and writes no second copy for the runner", async () => {
    const p = await bound(twoFeatures(UA));
    const owned = await oldNamed(p);

    const res = await runLoam(p.workDir, "gherkin", "--json");
    expect(res.code, res.out).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.files).toEqual([
      expect.objectContaining({ path: UA_OLD, action: "kept", requirement: UA, inFlight: ["FEAT-2"] }),
    ]);
    expect(payload.deleted).toEqual([]);
    expect(existsSync(join(p.workDir, UA_NEW))).toBe(false);
    expect(await readFile(join(p.workDir, UA_OLD), "utf8")).toBe(owned);
    // The text view names the file that stays, under the name it really has.
    const prose = await runLoam(p.workDir, "gherkin");
    expect(prose.out).toContain("keep     міи-платіж.feature");
  });

  it("a living copy already written beside the in-flight file is removed, as any unplanned file is", async () => {
    const p = await bound(twoFeatures(UA));
    // The state the living run before this fix left: the living words under
    // the new name, FEAT-2's delta under the old one, both run by cucumber.
    expect((await runLoam(p.workDir, "gherkin")).code).toBe(0);
    const living = await readFile(join(p.workDir, UA_NEW), "utf8");
    const owned = await oldNamed(p);
    await writeFile(join(p.workDir, UA_NEW), living, "utf8");

    // The requirement is still in scope, so the deletion says what answers for it.
    const dry = await runLoam(p.workDir, "gherkin", "--dry-run");
    expect(dry.out).toContain("delete   мій-платіж.feature  —  the in-flight міи-платіж.feature answers for its requirement");
    const res = await runLoam(p.workDir, "gherkin", "--json");
    expect(res.code, res.out).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.files).toEqual([expect.objectContaining({ path: UA_OLD, action: "kept" })]);
    expect(payload.deleted).toEqual([UA_NEW]);
    expect(existsSync(join(p.workDir, UA_NEW))).toBe(false);
    expect(await readFile(join(p.workDir, UA_OLD), "utf8")).toBe(owned);
  });

  it("the owning feature's own run moves its file to the new name — never a conflict with itself", async () => {
    const p = await bound(twoFeatures(UA));
    await oldNamed(p);

    const res = await runLoam(p.workDir, "gherkin", "FEAT-2", "--json");
    expect(res.code, res.out).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.files).toEqual([expect.objectContaining({ path: UA_NEW, action: "written" })]);
    expect(payload.deleted).toEqual([UA_OLD]);
    // and from there the path guard refuses the second feature as before
    expect(JSON.parse((await runLoam(p.workDir, "gherkin", "FEAT-3", "--json")).stdout).conflicts).toEqual([
      expect.objectContaining({ path: UA_NEW, inFlight: ["FEAT-2"] }),
    ]);
  });

  it("a file a feature archived under the old name is replaced by the next feature's, not run beside it", async () => {
    const p = await bound(twoFeatures(UA));
    await oldNamed(p);
    const archived = await runLoam(p.workDir, "archive", "FEAT-2");
    expect(archived.code, archived.out).toBe(0);

    const dry = await runLoam(p.workDir, "gherkin", "FEAT-3", "--dry-run");
    expect(dry.out).toContain("delete   міи-платіж.feature  —  мій-платіж.feature replaces it for its requirement");
    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(res.code, res.out).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.files).toEqual([expect.objectContaining({ path: UA_NEW, action: "written" })]);
    expect(payload.deleted).toEqual([UA_OLD]);
    expect(existsSync(join(p.workDir, UA_OLD))).toBe(false);
    expect(await readFile(join(p.workDir, UA_NEW), "utf8")).toContain("@FEAT-3");
  });

  it("a living file under the old name is replaced by the feature's own, and another axis's file stays", async () => {
    const p = await bound(twoFeatures(UA));
    // What a living run of the loam before the naming fix left behind.
    expect((await runLoam(p.workDir, "gherkin")).code).toBe(0);
    await rename(join(p.workDir, UA_NEW), join(p.workDir, UA_OLD));
    // Same name, other axis: another requirement, which the feature does not write.
    const arch = "features/loam/arch--міи-платіж.feature";
    const archText = `${gherkinStampLine(LOAM_VERSION)}\n@architecture\nFeature: ${UA}\n`;
    await writeFile(join(p.workDir, arch), archText, "utf8");

    const res = await runLoam(p.workDir, "gherkin", "FEAT-2", "--json");
    expect(res.code, res.out).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.files).toEqual([expect.objectContaining({ path: UA_NEW, action: "written" })]);
    expect(payload.deleted).toEqual([UA_OLD]);
    expect(await readFile(join(p.workDir, arch), "utf8")).toBe(archText);
  });

  it("a file under another spelling of the planned name is not deleted as a second copy of itself", async () => {
    // On a case-insensitive disk (this one, macOS) the capitalised name IS the
    // planned file: judged by string, a living run replaced it and then deleted
    // it, and a feature run refused with `merge-failed`. On a case-sensitive
    // disk it is a second file, and the old copy goes. Either way one file is left.
    const p = await bound(twoFeatures());
    const loamDir = join(p.workDir, "features", "loam");
    const variant = join(loamDir, "Authorize-a-payment.feature");
    const onDisk = async (): Promise<string[]> => (await readdir(loamDir)).filter((n) => n.endsWith(".feature"));
    expect((await runLoam(p.workDir, "gherkin")).code).toBe(0);
    await rename(join(p.workDir, FILE), variant);

    const living = await runLoam(p.workDir, "gherkin", "--json");
    expect(living.code, living.out).toBe(0);
    expect(await onDisk()).toHaveLength(1);

    await rename(join(loamDir, (await onDisk())[0]!), variant);
    const feature = await runLoam(p.workDir, "gherkin", "FEAT-2", "--json");
    expect(feature.code, feature.out).toBe(0);
    const left = await onDisk();
    expect(left).toHaveLength(1);
    expect(await readFile(join(loamDir, left[0]!), "utf8")).toContain("@FEAT-2");
  });

  it("two in-flight files for one requirement: the one under the planned name regenerates, the other refuses", async () => {
    const p = await bound(twoFeatures(UA));
    // The state the old guard let in: FEAT-2's file under the old name and
    // FEAT-3's beside it under the new one.
    expect((await runLoam(p.workDir, "gherkin", "FEAT-3")).code).toBe(0);
    const feat3 = await readFile(join(p.workDir, UA_NEW), "utf8");
    await rm(join(p.workDir, UA_NEW));
    await oldNamed(p);
    await writeFile(join(p.workDir, UA_NEW), feat3, "utf8");

    // FEAT-3 rewrites only the file it already owns: nobody's words revert and
    // no second file appears, so refusing would only block its own delta.
    const own = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(own.code, own.out).toBe(0);
    expect(JSON.parse(own.stdout).files).toEqual([expect.objectContaining({ path: UA_NEW, action: "replaced" })]);
    // FEAT-2's planned name holds FEAT-3's file, so FEAT-2 is the one that waits.
    const other = await runLoam(p.workDir, "gherkin", "FEAT-2", "--json");
    expect(other.code, other.out).toBe(1);
    expect(JSON.parse(other.stdout).conflicts).toEqual([expect.objectContaining({ path: UA_NEW, inFlight: ["FEAT-3"] })]);
    expect(existsSync(join(p.workDir, UA_OLD))).toBe(true);
  });

  it("an architecture requirement of the same name is another requirement, and no conflict", async () => {
    const files = twoFeatures(UA);
    delete files["features/FEAT-2-decline/specs/payment-service/spec.md"];
    files["features/FEAT-2-decline/specs/payment-service/arch.spec.md"] = `# payment-service — arch delta

## ADDED Requirements

### Requirement: ${UA}
The service SHALL record every authorization once.

#### Scenario: Duplicate delivery
- **Given** an authorization
- **When** it is delivered twice
- **Then** exactly one authorization is recorded
`;
    const p = await bound(files);
    expect((await runLoam(p.workDir, "gherkin", "FEAT-2")).code).toBe(0);
    expect(existsSync(join(p.workDir, "features/loam/arch--мій-платіж.feature"))).toBe(true);

    const res = await runLoam(p.workDir, "gherkin", "FEAT-3", "--json");
    expect(res.code, res.out).toBe(0);
    expect(JSON.parse(res.stdout).files).toEqual([expect.objectContaining({ path: UA_NEW, action: "written" })]);
  });

  describe("a feature names its files as the living run numbers them", () => {
    const requirement = (name: string, then: string, id?: string): string =>
      `### Requirement: ${name}\n${id === undefined ? "" : `Requirement-ID: ${id}\n\n`}The service SHALL capture an authorized payment.\n\n#### Scenario: ${then}\n- **Given** an authorized payment\n- **When** capture is requested\n- **Then** ${then}\n`;
    const living = (...reqs: string[]): string =>
      `---\nservice: payment-service\nstatus: draft\n---\n\n# payment-service\n\n## Requirements\n\n${reqs.join("\n")}`;
    const capture = (delta: string, more: Record<string, string> = {}): Promise<Project> =>
      bound({
        ...more,
        "architecture/landscape.likec4": LANDSCAPE,
        "services/payment-service/spec.md": living(
          requirement("Capture a payment", "the payment is captured", "CAP-ONE"),
          requirement("Capture: a payment", "the capture is recorded"),
        ),
        "features/FEAT-4-capture/intent.md": `---\nfeature: FEAT-4\nstatus: proposed\n---\n\n# Capture\n\nRecord every capture.\n`,
        "features/FEAT-4-capture/specs/payment-service/spec.md": `# payment-service — delta\n\n${delta}`,
      });
    const first = "features/loam/capture-a-payment.feature";
    const second = "features/loam/capture-a-payment-2.feature";
    const nameAt = async (p: Project, rel: string): Promise<string | null> =>
      parseStampedFeature(await readFile(join(p.workDir, rel), "utf8"))!.featureName;
    const emit = async (p: Project, ...args: string[]): Promise<{ files: Array<Record<string, unknown>>; deleted: string[] }> => {
      const res = await runLoam(p.workDir, "gherkin", ...args, "--json");
      expect(res.code, res.out).toBe(0);
      return JSON.parse(res.stdout) as { files: Array<Record<string, unknown>>; deleted: string[] };
    };

    it("a requirement the living spec numbers `-2` keeps `-2` in a feature that changes only it", async () => {
      // The feature's own scope holds "Capture: a payment" alone and used to
      // give it the bare name, which overwrote the living "Capture a payment".
      const p = await capture(`## MODIFIED Requirements\n\n${requirement("Capture: a payment", "the capture is recorded once")}`);
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([expect.objectContaining({ path: second, action: "replaced" })]);
      expect(feature.deleted).toEqual([]);
      expect(await nameAt(p, first)).toBe("Capture a payment");

      // While FEAT-4 is in flight each requirement keeps its own file.
      const res = await emit(p);
      expect(res.files).toEqual([
        expect.objectContaining({ path: first, requirement: "Capture a payment" }),
        expect.objectContaining({ path: second, requirement: "Capture: a payment", action: "kept", inFlight: ["FEAT-4"] }),
      ]);
      expect(res.deleted).toEqual([]);
    });

    it("an ADDED requirement whose name slugs like a living one numbers past every living name", async () => {
      const p = await capture(`## ADDED Requirements\n\n${requirement("Capture, a payment", "the capture is audited")}`);
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([expect.objectContaining({ path: "features/loam/capture-a-payment-3.feature", action: "written" })]);
      expect(feature.deleted).toEqual([]);
      expect(await nameAt(p, first)).toBe("Capture a payment");
      expect(await nameAt(p, second)).toBe("Capture: a payment");
    });

    it("a MODIFIED that selects by Requirement-ID writes the file of the requirement it selects, under a new name too", async () => {
      const p = await capture(
        `## MODIFIED Requirements\n\n${requirement("Capture a settled payment", "the settled payment is captured", "CAP-ONE")}`,
      );
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([expect.objectContaining({ path: first, action: "replaced" })]);
      expect(await nameAt(p, first)).toBe("Capture a settled payment");
      expect(await nameAt(p, second)).toBe("Capture: a payment");
    });

    it("refuses rather than number blind when the living spec is not UTF-8, and writes nothing", async () => {
      // Numbered without the living names, the run would take another
      // requirement's file again: the refusal is the living run's own.
      const p = await capture(`## MODIFIED Requirements\n\n${requirement("Capture: a payment", "the capture is recorded once")}`);
      const spec = join(p.docsDir, "services/payment-service/spec.md");
      const text = await readFile(spec, "utf8");
      await writeFile(spec, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]));
      const res = await runLoam(p.workDir, "gherkin", "FEAT-4", "--json");
      expect(res.code, res.out).toBe(1);
      expect(JSON.parse(res.stdout).error.code).toBe("repository-unavailable");
      expect(existsSync(join(p.workDir, "features/loam"))).toBe(false);
    });

    it("a delta that repeats a heading writes two files, never one twice, and the living name holds the words the merge keeps", async () => {
      const p = await capture(
        `## MODIFIED Requirements\n\n${requirement("Capture a payment", "the payment is captured once")}\n${requirement("Capture a payment", "the payment is captured in full")}`,
      );
      const feature = await emit(p, "FEAT-4");
      expect(feature.files.map((f) => f.path)).toEqual(["features/loam/capture-a-payment-3.feature", first]);
      expect(await readFile(join(p.workDir, first), "utf8")).toContain("the payment is captured in full");
    });

    it("a feature file an earlier release named the other requirement's way moves on the feature's own run", async () => {
      // The state an earlier release left: FEAT-4's file for "Capture: a
      // payment" under the bare name, over the living "Capture a payment".
      const p = await capture(`## MODIFIED Requirements\n\n${requirement("Capture: a payment", "the capture is recorded once")}`);
      await emit(p);
      await emit(p, "FEAT-4");
      await rename(join(p.workDir, second), join(p.workDir, first));

      // A living run first keeps that one file for both requirements.
      const before = await emit(p);
      expect(before.files).toEqual([
        expect.objectContaining({ path: first, requirement: "Capture a payment", action: "kept" }),
        expect.objectContaining({ path: first, requirement: "Capture: a payment", action: "kept" }),
      ]);

      // The feature's own run moves it, and the next living run writes the
      // living file it had taken.
      const moved = await emit(p, "FEAT-4");
      expect(moved.files).toEqual([expect.objectContaining({ path: second, action: "written" })]);
      expect(moved.deleted).toEqual([first]);
      const after = await emit(p);
      expect(after.files).toEqual([
        expect.objectContaining({ path: first, requirement: "Capture a payment", action: "written" }),
        expect.objectContaining({ path: second, requirement: "Capture: a payment", action: "kept" }),
      ]);
      expect(await nameAt(p, first)).toBe("Capture a payment");
    });

    it("a copy of the requirement's living file in a subfolder goes when the feature replaces the file under its name", async () => {
      const p = await capture(`## MODIFIED Requirements\n\n${requirement("Capture a payment", "the payment is captured once", "CAP-ONE")}`);
      await emit(p);
      const copy = "features/loam/old/capture-a-payment.feature";
      await mkdir(join(p.workDir, "features/loam/old"), { recursive: true });
      await writeFile(join(p.workDir, copy), await readFile(join(p.workDir, first)));
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([expect.objectContaining({ path: first, action: "replaced" })]);
      expect(feature.deleted).toEqual([copy]);
      expect(existsSync(join(p.workDir, second))).toBe(true);
    });

    it("a heading the delta adds twice: the name the merge gives it holds the last entry's words", async () => {
      const refund = "features/loam/refund-a-payment.feature";
      const p = await capture(
        `## ADDED Requirements\n\n${requirement("Refund a payment", "the refund is first")}\n${requirement("Refund a payment", "the refund is last")}`,
      );
      const feature = await emit(p, "FEAT-4");
      expect(feature.files.map((f) => f.path)).toEqual(["features/loam/refund-a-payment-2.feature", refund]);
      expect(await readFile(join(p.workDir, refund), "utf8")).toContain("the refund is last");
    });

    it("an entry that re-adds the heading an earlier entry renamed numbers past every name, as the merge appends it", async () => {
      // Renamed by Requirement-ID, CAP-ONE answers to its new heading only: the
      // ADDED "Capture a payment" selects nothing and must not take its file.
      const p = await capture(
        `## MODIFIED Requirements\n\n${requirement("Capture a settled payment", "the settled payment is captured", "CAP-ONE")}\n## ADDED Requirements\n\n${requirement("Capture a payment", "the payment is captured again")}`,
      );
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([
        expect.objectContaining({ path: first, requirement: "Capture a settled payment", action: "replaced" }),
        expect.objectContaining({ path: "features/loam/capture-a-payment-3.feature", requirement: "Capture a payment", action: "written" }),
      ]);
      expect(feature.deleted).toEqual([]);
      expect(await nameAt(p, second)).toBe("Capture: a payment");
    });

    it("a requirement the delta removes and also modifies keeps its living name while in flight", async () => {
      // A REMOVED entry never reaches the naming: the MODIFIED selects the living
      // requirement by heading, though the merge appends it after the removal.
      const p = await capture(
        `## REMOVED Requirements\n\n${requirement("Capture a payment", "the payment is captured")}\n## MODIFIED Requirements\n\n${requirement("Capture a payment", "the payment is captured once")}`,
      );
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([expect.objectContaining({ path: first, action: "replaced" })]);
      expect(feature.deleted).toEqual([]);
      expect(await nameAt(p, second)).toBe("Capture: a payment");
    });

    it("an entry written by heading alone keeps the requirement's id, so a later entry still selects it by Requirement-ID", async () => {
      // The merge keeps CAP-ONE's id through the MODIFIED written by heading
      // alone, so the rename by id lands in the same place and its words are
      // the ones kept.
      const p = await capture(
        `## MODIFIED Requirements\n\n${requirement("Capture a payment", "the payment is captured once")}\n${requirement("Capture a settled payment", "the settled payment is captured", "CAP-ONE")}`,
      );
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files.map((f) => [f.path, f.requirement])).toEqual([
        ["features/loam/capture-a-payment-3.feature", "Capture a payment"],
        [first, "Capture a settled payment"],
      ]);
    });

    it("the architecture axis numbers like its living spec too", async () => {
      const archFirst = "features/loam/arch--retries-stay-idempotent.feature";
      const archSecond = "features/loam/arch--retries-stay-idempotent-2.feature";
      const p = await capture("", {
        "services/payment-service/arch.spec.md": living(
          requirement("Retries stay idempotent", "a retry changes nothing"),
          requirement("Retries: stay idempotent", "a retry is recorded"),
        ),
        "features/FEAT-4-capture/specs/payment-service/arch.spec.md": `# payment-service — arch delta\n\n## MODIFIED Requirements\n\n${requirement("Retries: stay idempotent", "a retry is recorded once")}`,
      });
      await emit(p);
      const feature = await emit(p, "FEAT-4");
      expect(feature.files).toEqual([expect.objectContaining({ path: archSecond, action: "replaced" })]);
      expect(await nameAt(p, archFirst)).toBe("Retries stay idempotent");
    });

    it("refuses when the living architecture spec is not UTF-8, and writes nothing", async () => {
      const p = await capture(`## MODIFIED Requirements\n\n${requirement("Capture: a payment", "the capture is recorded once")}`, {
        "services/payment-service/arch.spec.md": living(requirement("Retries stay idempotent", "a retry changes nothing")),
      });
      const spec = join(p.docsDir, "services/payment-service/arch.spec.md");
      const text = await readFile(spec, "utf8");
      await writeFile(spec, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]));
      const res = await runLoam(p.workDir, "gherkin", "FEAT-4", "--json");
      expect(res.code, res.out).toBe(1);
      expect(JSON.parse(res.stdout).error.code).toBe("repository-unavailable");
      expect(existsSync(join(p.workDir, "features/loam"))).toBe(false);
    });

    it("an archive that adds a requirement slugging like an in-flight file leaves the move to the feature's own run", async () => {
      // FEAT-4 numbered its ADDED past the two living names. Another feature's
      // archive then appends a third requirement that slugs alike, and the
      // living numbering plans that one's name onto FEAT-4's file.
      const third = "features/loam/capture-a-payment-3.feature";
      const p = await capture(`## ADDED Requirements\n\n${requirement("Capture; a payment", "the capture is audited")}`);
      await emit(p);
      expect((await emit(p, "FEAT-4")).files).toEqual([expect.objectContaining({ path: third, action: "written" })]);
      const spec = join(p.docsDir, "services/payment-service/spec.md");
      await writeFile(spec, `${await readFile(spec, "utf8")}\n${requirement("Capture, a payment", "the capture is settled")}`);

      // A living run keeps the in-flight file and writes nothing for the new requirement.
      const held = await emit(p);
      expect(held.files).toContainEqual(
        expect.objectContaining({ path: third, requirement: "Capture, a payment", action: "kept", inFlight: ["FEAT-4"] }),
      );
      expect(await nameAt(p, third)).toBe("Capture; a payment");

      // The feature's own run moves its file, and the next living run writes the new requirement's.
      const moved = await emit(p, "FEAT-4");
      expect(moved.files).toEqual([expect.objectContaining({ path: "features/loam/capture-a-payment-4.feature", action: "written" })]);
      expect(moved.deleted).toEqual([third]);
      const after = await emit(p);
      expect(after.files).toContainEqual(expect.objectContaining({ path: third, requirement: "Capture, a payment", action: "written" }));
      expect(await nameAt(p, third)).toBe("Capture, a payment");
    });
  });
});

/* ------------------------------------------------------------------ */
/* 6. Slugs of a fleet that does not write in ASCII                    */
/* ------------------------------------------------------------------ */

describe("requirement slugs outside ASCII", () => {
  it("keeps letters of any script instead of collapsing to 'requirement'", () => {
    expect(slugOf("支付授权")).toBe("支付授权");
    expect(slugOf("決済の認可")).toBe("決済の認可");
    expect(slugOf("Авторизация платежа")).toBe("авторизация-платежа");
    // two different non-Latin names must stay two different files
    expect(slugOf("支付授权")).not.toBe(slugOf("支付退款"));
    // only genuinely nameless input falls back
    expect(slugOf("!!! ??? —")).toBe("requirement");
  });

  it("keeps the letters NFKD splits outside Latin, instead of folding them into other letters", () => {
    // Ukrainian й and ї are letters, not accented и and і: the old fold
    // stripped every mark NFKD produced and filed «Мій платіж» as міи-платіж.
    expect(slugOf("Мій платіж")).toBe("мій-платіж");
    expect(slugOf("Їжак і йогурт")).toBe("їжак-і-йогурт");
    expect(slugOf("Ёлка")).toBe("ёлка");
    // The same fold rewrote kana (dakuten), dropped Devanagari vowel signs
    // and left Hangul as decomposed jamo; the slug is recomposed, so the same
    // name always lands on the same bytes.
    expect(slugOf("パスワード")).toBe("パスワード");
    expect(slugOf("हिन्दी भुगतान")).toBe("हिन्दी-भुगतान");
    expect(slugOf("한국어 결제")).toBe("한국어-결제".normalize("NFC"));
    expect(slugOf("결제".normalize("NFD"))).toBe("결제".normalize("NFC"));
    // a mark on no letter goes with the symbol it decorated
    expect(slugOf("1️⃣ step")).toBe("1-step");
    expect(slugOf("❤️ love")).toBe("love");
  });

  it("names a Ukrainian requirement's file with its own letters", async () => {
    const spec = `---
service: payment-service
status: draft
---

# payment-service

## Requirements

### Requirement: Мій платіж
The service SHALL authorize a payment.

#### Scenario: Звичайна авторизація
- **Given** a valid card
- **When** authorization is requested
- **Then** the payment is authorized

### Requirement: Міи платіж
The service SHALL refund a payment.

#### Scenario: Звичайне повернення
- **Given** a captured payment
- **When** a refund is requested
- **Then** the payment is refunded
`;
    const p = await makeProject(
      { "architecture/landscape.likec4": LANDSCAPE, "services/payment-service/spec.md": spec },
      { service: PAYMENT },
    );
    cleanups.push(() => p.destroy());
    const res = await runLoam(p.workDir, "gherkin", "--json");
    expect(res.code, res.out).toBe(0);
    const names = (JSON.parse(res.stdout).files as Array<{ path: string }>).map((f) => f.path);
    // Two names that differ only in й/и are two requirements, so two files
    // under their own names — not one name and a collision counter.
    expect(names).toContain("features/loam/мій-платіж.feature");
    expect(names).toContain("features/loam/міи-платіж.feature");
    expect(names).not.toContain("features/loam/міи-платіж-2.feature");
    expect(existsSync(join(p.workDir, "features", "loam", "мій-платіж.feature"))).toBe(true);
  });

  it("folds accents so a name cannot collide with itself on a normalising filesystem", () => {
    expect(slugOf("émojis")).toBe("emojis");
    expect(slugOf("Facturación diferida")).toBe("facturacion-diferida");
    // the arch-- axis prefix stays unspellable by a business slug
    expect(slugOf("arch -- retries")).toBe("arch-retries");
  });

  it("emits distinguishable file names for a non-Latin living suite", async () => {
    const spec = `---
service: payment-service
status: draft
---

# payment-service

## Requirements

### Requirement: 支付授权
The service SHALL authorize a payment.

#### Scenario: 正常授权
- **Given** a valid card
- **When** authorization is requested
- **Then** the payment is authorized

### Requirement: 支付退款
The service SHALL refund a payment.

#### Scenario: 正常退款
- **Given** a captured payment
- **When** a refund is requested
- **Then** the payment is refunded
`;
    const p = await makeProject(
      { "architecture/landscape.likec4": LANDSCAPE, "services/payment-service/spec.md": spec },
      { service: PAYMENT },
    );
    cleanups.push(() => p.destroy());
    const res = await runLoam(p.workDir, "gherkin", "--json");
    expect(res.code, res.out).toBe(0);
    const names = (JSON.parse(res.stdout).files as Array<{ path: string }>).map((f) => f.path);
    expect(new Set(names).size).toBe(2);
    expect(names).not.toContain("features/loam/requirement.feature");
    expect(names).toContain("features/loam/支付授权.feature");
    expect(names).toContain("features/loam/支付退款.feature");
  });
});
