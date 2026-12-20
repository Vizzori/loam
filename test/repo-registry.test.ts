/**
 * The repository registry, `architecture/repos.yaml`: `loam repo add|list`,
 * the `repo.*` findings `validate` grades, and doctor's two.
 *
 * The pins that matter most are the switch and its edges. With no registry
 * nothing anywhere changes — the example fleet, every existing fleet, the
 * single-repo trial. With one, every declared service is owed an entry, except
 * on the target of the service a service repo is bound to, whose CI could
 * never fix it. And loam never clones: a missing checkout is a state reported
 * with the clone to make, never an error and never an action.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { coherentFixture, makeProject, runLoam, type Project } from "./helpers/harness.js";
import { checkoutDir, codeRoot, placementOf, reposPath } from "../src/core/checkout/registry.js";
import { cloneCommand, cloneDirName, remoteIdentity, remoteProblem, sameRemote } from "../src/core/checkout/remote.js";

const REMOTE = "git@git.example.test:fleet/payment-service.git";

interface Finding {
  code: string;
  severity: string;
  subject?: string;
  message: string;
}

/** The project as a hub: loam runs IN the docs repo, whose own loam.json says `"docsDir": "."`. */
async function hub(files: Record<string, string> = coherentFixture()): Promise<Project> {
  const p = await makeProject(files);
  await writeFile(join(p.docsDir, "loam.json"), `${JSON.stringify({ docsDir: "." }, null, 2)}\n`, "utf8");
  return p;
}

/** A sibling of the docs repo — where the registry places clones. */
function sibling(p: Project, name: string): string {
  return join(dirname(p.docsDir), name);
}

function git(cwd: string, ...args: string[]): void {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30_000 });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
}

/** A clone-shaped directory: a git repository whose `origin` is `remote`. */
async function fakeClone(dir: string, remote: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "remote", "add", "origin", remote);
}

function findings(stdout: string): Finding[] {
  const payload = JSON.parse(stdout) as { targets?: { findings?: Finding[] }[] };
  return (payload.targets ?? []).flatMap((t) => t.findings ?? []);
}

const repoCodes = (stdout: string): Finding[] => findings(stdout).filter((f) => f.code.startsWith("repo."));

describe("remote identity", () => {
  it("one repository however it is spelled", () => {
    const spellings = [
      "git@git.example.test:fleet/payment-service.git",
      "https://git.example.test/fleet/payment-service",
      "https://user@GIT.example.test/fleet/payment-service.git/",
      "ssh://git@git.example.test:2222/fleet/payment-service.git",
    ];
    for (const spelled of spellings) expect(sameRemote(spelled, REMOTE), spelled).toBe(true);
    expect(remoteIdentity(REMOTE)).toBe("git.example.test/fleet/payment-service");
  });

  it("two repositories stay two — another path, another host, another case of path", () => {
    expect(sameRemote(REMOTE, "git@git.example.test:fleet/payment-ui.git")).toBe(false);
    expect(sameRemote(REMOTE, "git@other.example.test:fleet/payment-service.git")).toBe(false);
    expect(sameRemote(REMOTE, "git@git.example.test:Fleet/Payment-Service.git")).toBe(false);
  });

  it("the directory a default clone gets, and none for a remote with no last segment", () => {
    expect(cloneDirName(REMOTE)).toBe("payment-service");
    expect(cloneDirName("/srv/git/legacy-monolith.git")).toBe("legacy-monolith");
    expect(cloneDirName("C:\\repos\\orders")).toBe("orders");
    expect(cloneDirName("host:")).toBeNull();
  });

  it("refuses a remote that carries a credential, an option or shell syntax, and never repeats it", () => {
    const refused = [
      "https://oauth2:SECRET@git.example.test/fleet/app.git",
      "https://SECRET@git.example.test/fleet/app.git",
      "HTTP://user:SECRET@git.example.test/fleet/app.git",
      "--upload-pack=SECRET",
      "git@git.example.test:fleet/SECRET app.git",
      "git@git.example.test:fleet/SECRET\u0007.git",
      "git@git.example.test:fleet/$(SECRET).git",
      'git@git.example.test:fleet/"SECRET".git',
    ];
    for (const remote of refused) {
      expect(remoteProblem(remote), remote).not.toBeNull();
      expect(remoteProblem(remote), remote).not.toContain("SECRET");
    }
    const accepted = [
      REMOTE,
      "ssh://git@git.example.test:2222/fleet/app.git",
      "https://git.example.test/@scope/app.git",
      "C:\\repos\\orders",
      "//server/repos$/orders.git",
      "/srv/git/legacy-monolith.git",
    ];
    for (const remote of accepted) expect(remoteProblem(remote), remote).toBeNull();
  });

  it("the clone to make is quoted, and no remote can be read as an option", () => {
    expect(cloneCommand(REMOTE, "/work/my fleet/app")).toBe(`git clone -- "${REMOTE}" "/work/my fleet/app"`);
  });
});

describe("a registered path reads the same on every system", () => {
  it("either separator steps out of the docs repo, and a drive path is absolute even on Linux", async () => {
    const p = await hub();
    try {
      expect(placementOf(p.docsDir, "..\\orders")).toBe("ok");
      expect(checkoutDir(p.docsDir, { path: "..\\orders" })).toBe(sibling(p, "orders"));
      expect(codeRoot(p.docsDir, { path: "..\\orders", subdir: "svc\\billing" })).toBe(join(sibling(p, "orders"), "svc", "billing"));
      expect(placementOf(p.docsDir, "services\\orders")).toBe("inside");
      expect(placementOf(p.docsDir, join(p.docsDir, "orders"))).toBe("inside");
      expect(placementOf(p.docsDir, "C:\\clones\\orders")).toBe("absolute");
    } finally {
      await p.destroy();
    }
  });
});

describe("no registry: nothing changes", () => {
  it("validate --all reports no repo.* code and repo list says the registry is off", async () => {
    const p = await hub();
    try {
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      expect(repoCodes(res.stdout)).toEqual([]);
      const list = await runLoam(p.docsDir, "repo", "list", "--json");
      expect(list.code).toBe(0);
      expect(JSON.parse(list.stdout)).toMatchObject({ verb: "list", exists: false, repos: [], unregistered: [] });
    } finally {
      await p.destroy();
    }
  });
});

describe("loam repo add", () => {
  it("creates the registry beside the map with the default sibling path, and names the clone to make", async () => {
    const p = await hub();
    try {
      const res = await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE, "--json");
      expect(res.code).toBe(0);
      const out = JSON.parse(res.stdout) as {
        created: boolean;
        file: string;
        repo: { path: string; checkout: { state: string; dir: string }; clone: { remote: string; into: string } | null };
      };
      expect(out.file).toBe("architecture/repos.yaml");
      expect(out.created).toBe(true);
      expect(out.repo.path).toBe("../payment-service");
      expect(out.repo.checkout.state).toBe("missing");
      expect(out.repo.clone).toEqual({ remote: REMOTE, into: sibling(p, "payment-service") });
      // loam never clones.
      expect(existsSync(sibling(p, "payment-service"))).toBe(false);
      const text = await p.read("architecture/repos.yaml");
      expect(text).toContain("loam never clones");
      expect(text).toContain(`payment-service:\n  remote: ${REMOTE}\n  path: ../payment-service\n`);
    } finally {
      await p.destroy();
    }
  });

  it("adds to an existing file and keeps every comment and entry as written", async () => {
    const p = await hub();
    const before = "# owned by the platform team\ncheckout-web:\n  remote: git@git.example.test:fleet/web.git # the monolith's UI\n  path: ../web\n";
    try {
      await p.write("architecture/repos.yaml", before);
      const res = await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE, "--subdir", "svc", "--json");
      expect(res.code).toBe(0);
      expect(JSON.parse(res.stdout)).toMatchObject({ created: false, repo: { subdir: "svc", checkout: { codeRoot: join(sibling(p, "payment-service"), "svc") } } });
      const after = await p.read("architecture/repos.yaml");
      expect(after.startsWith(before)).toBe(true);
      expect(after).toContain("  subdir: svc\n");
    } finally {
      await p.destroy();
    }
  });

  it("refuses, writing nothing, what it cannot register", async () => {
    const p = await hub();
    try {
      const refusals: [string[], string][] = [
        [["repo", "add", "payment-service"], "invalid-option"],
        [["repo", "add", "--remote", REMOTE], "invalid-option"],
        [["repo", "add", "Bad Id", "--remote", REMOTE], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--path", "code/payment"], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--path", "."], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--path", sibling(p, "payment-service")], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--subdir", "../escape"], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--subdir", "C:\\escape"], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--path", "C:\\clones\\payment"], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--path", "code\\payment"], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", REMOTE, "--path", "../$(touch pwned)"], "invalid-option"],
        [["repo", "add", "payment-service", "--remote", "--upload-pack=touch pwned"], "invalid-option"],
        [["repo", "list", "--remote", REMOTE], "invalid-option"],
        [["repo", "list", "payment-service"], "invalid-option"],
        [["repo", "remove", "payment-service"], "invalid-option"],
      ];
      for (const [args, code] of refusals) {
        const res = await runLoam(p.docsDir, ...args, "--json");
        expect(res.code, args.join(" ")).toBe(1);
        expect(JSON.parse(res.stdout).error.code, args.join(" ")).toBe(code);
      }
      expect(p.exists("architecture/repos.yaml")).toBe(false);
    } finally {
      await p.destroy();
    }
  });

  it("refuses a second entry for one service, and an unreadable registry, leaving the file byte-identical", async () => {
    const p = await hub();
    try {
      await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE);
      const once = await p.read("architecture/repos.yaml");
      const again = await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE, "--json");
      expect(JSON.parse(again.stdout).error.code).toBe("already-exists");
      expect(await p.read("architecture/repos.yaml")).toBe(once);

      await p.write("architecture/repos.yaml", "payment-service: [unclosed\n");
      for (const args of [["repo", "add", "checkout-web", "--remote", REMOTE], ["repo", "list"]]) {
        const res = await runLoam(p.docsDir, ...args, "--json");
        expect(JSON.parse(res.stdout).error.code, args.join(" ")).toBe("config-invalid");
      }
      expect(await p.read("architecture/repos.yaml")).toBe("payment-service: [unclosed\n");
    } finally {
      await p.destroy();
    }
  });
});

describe("what repo add writes", () => {
  it("a path typed with Windows' separator is written with the one every system reads", async () => {
    const p = await hub();
    try {
      const res = await runLoam(p.docsDir, "repo", "add", "orders", "--remote", REMOTE, "--path", "..\\orders", "--subdir", "svc\\billing", "--json");
      expect(res.code, res.stdout).toBe(0);
      expect(JSON.parse(res.stdout)).toMatchObject({ repo: { path: "../orders", subdir: "svc/billing", checkout: { dir: sibling(p, "orders") } } });
      expect(await p.read("architecture/repos.yaml")).toContain("  path: ../orders\n  subdir: svc/billing\n");
    } finally {
      await p.destroy();
    }
  });

  it("keeps the file's line endings, its byte-order mark and a scalar longer than a line", async () => {
    const p = await hub();
    const note = "word ".repeat(40).trim();
    const before = `\uFEFF# ours\r\ncheckout-web:\r\n  remote: 'git@git.example.test:fleet/web.git'\r\n  path: ../web\r\n  note: ${note}\r\n`;
    try {
      await p.write("architecture/repos.yaml", before);
      const res = await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE, "--json");
      expect(res.code, res.stdout).toBe(0);
      expect(await p.read("architecture/repos.yaml")).toBe(`${before}payment-service:\r\n  remote: ${REMOTE}\r\n  path: ../payment-service\r\n`);
    } finally {
      await p.destroy();
    }
  });

  it("refuses a registry that is not UTF-8 rather than write its bytes back changed", async () => {
    const p = await hub();
    const file = reposPath(p.docsDir);
    const latin1 = Buffer.from("# r\u00e9seau\ncheckout-web:\n  remote: git@git.example.test:fleet/web.git\n  path: ../web\n", "latin1");
    try {
      await writeFile(file, latin1);
      const res = await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE, "--json");
      expect(JSON.parse(res.stdout).error.code).toBe("config-invalid");
      expect((await readFile(file)).equals(latin1)).toBe(true);
      const graded = await runLoam(p.docsDir, "validate", "--all", "--json");
      expect(repoCodes(graded.stdout).map((f) => f.code)).toEqual(["repo.registry-invalid"]);
    } finally {
      await p.destroy();
    }
  });

  it("does not call a service a feature in flight introduces a misspelling", async () => {
    const p = await hub();
    try {
      await p.write("features/FEAT-9-v2/specs/payment-servic/spec.md", "# payment-servic\n");
      const introduced = await runLoam(p.docsDir, "repo", "add", "payment-servic", "--remote", REMOTE, "--json");
      expect(JSON.parse(introduced.stdout).warnings).toEqual([]);
      const typo = await runLoam(p.docsDir, "repo", "add", "payment-servce", "--remote", REMOTE, "--json");
      expect(JSON.parse(typo.stdout).warnings).toHaveLength(1);
    } finally {
      await p.destroy();
    }
  });
});

describe("a credential in a remote reaches no output", () => {
  const TOKEN = "glpat-SECRET";
  const LEAKY = `https://oauth2:${TOKEN}@git.example.test/fleet/payment-service.git`;

  /** Run each command both ways and hold every stream of every run to the token's absence. */
  async function silent(p: Project, ...commands: string[][]): Promise<void> {
    for (const args of commands) {
      for (const run of [args, [...args, "--json"]]) {
        const res = await runLoam(p.docsDir, ...run);
        expect(res.stdout + res.stderr, run.join(" ")).not.toContain(TOKEN);
      }
    }
  }

  it("repo add refuses it without repeating it, and writes nothing", async () => {
    const p = await hub();
    try {
      for (const remote of [LEAKY, `https://${TOKEN}@git.example.test/fleet/app.git`, `https://oauth2:${TOKEN}@git.example.test`]) {
        const res = await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", remote, "--json");
        expect(JSON.parse(res.stdout).error.code).toBe("invalid-option");
        await silent(p, ["repo", "add", "payment-service", "--remote", remote]);
      }
      expect(p.exists("architecture/repos.yaml")).toBe(false);
    } finally {
      await p.destroy();
    }
  });

  it("a hand-written one is repo.entry-invalid, and neither it nor a parse error quotes the URL", async () => {
    const p = await hub();
    try {
      await p.write("architecture/repos.yaml", `payment-service:\n  remote: ${LEAKY}\n  path: ../payment-service\n`);
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      expect(repoCodes(res.stdout).map((f) => [f.code, f.subject])).toEqual([["repo.entry-invalid", "payment-service"]]);
      await silent(p, ["validate", "--all"], ["repo", "list"], ["doctor"]);
      // The parser quotes a malformed block-scalar header back.
      await p.write("architecture/repos.yaml", `payment-service: |${LEAKY}\n`);
      await silent(p, ["validate", "--all"], ["repo", "list"], ["doctor"]);
    } finally {
      await p.destroy();
    }
  });

  it("one in a clone's own config is dropped before repo list or doctor names the clone", async () => {
    const p = await hub();
    try {
      await p.write("architecture/repos.yaml", "payment-service:\n  remote: git@git.example.test:fleet/other.git\n  path: ../payment-service\n");
      await fakeClone(sibling(p, "payment-service"), LEAKY);
      await silent(p, ["repo", "list"], ["doctor"]);
      const list = JSON.parse((await runLoam(p.docsDir, "repo", "list", "--json")).stdout) as { repos: { checkout: unknown }[] };
      expect(list.repos[0]?.checkout).toMatchObject({ state: "remote-mismatch", remotes: ["https://git.example.test/fleet/payment-service.git"] });
    } finally {
      await p.destroy();
    }
  });
});

describe("loam repo list", () => {
  it("reports each checkout's state and the services still owed an entry", async () => {
    const p = await hub();
    try {
      await p.write("services/orders/spec.md", "# orders\n");
      await p.write("services/ledger/spec.md", "# ledger\n");
      await p.write("services/billing/spec.md", "# billing\n");
      await p.write(
        "architecture/repos.yaml",
        [
          `payment-service:\n  remote: ${REMOTE}\n  path: ../payment-service`,
          "orders:\n  remote: git@git.example.test:fleet/orders.git\n  path: ../orders",
          "ledger:\n  remote: git@git.example.test:fleet/ledger.git\n  path: ../ledger",
          "billing:\n  remote: git@git.example.test:fleet/billing.git\n  path: ../billing",
          "",
        ].join("\n"),
      );
      // Present, under another spelling of the same remote.
      await fakeClone(sibling(p, "payment-service"), "https://git.example.test/fleet/payment-service");
      // A clone of something else.
      await fakeClone(sibling(p, "orders"), "git@git.example.test:fleet/not-orders.git");
      // A directory that is no clone at all.
      await mkdir(sibling(p, "ledger"), { recursive: true });
      // billing: nothing there.

      const res = await runLoam(p.docsDir, "repo", "list", "--json");
      expect(res.code).toBe(0);
      const out = JSON.parse(res.stdout) as {
        repos: { service: string; checkout: { state: string }; clone: unknown }[];
        unregistered: string[];
      };
      const state = Object.fromEntries(out.repos.map((r) => [r.service, r.checkout.state]));
      expect(state).toEqual({ "payment-service": "present", orders: "remote-mismatch", ledger: "not-checkout", billing: "missing" });
      expect(out.repos.filter((r) => r.clone !== null).map((r) => r.service)).toEqual(["billing"]);
      // checkout-web is drawn on the map but has no directory: not declared, not owed.
      expect(out.unregistered).toEqual([]);

      const human = await runLoam(p.docsDir, "repo", "list");
      expect(human.stdout).toContain(`git clone -- "git@git.example.test:fleet/billing.git" "${sibling(p, "billing")}"`);
    } finally {
      await p.destroy();
    }
  });
});

describe("validate grades the registry once it exists", () => {
  it("every declared service without an entry is repo.unregistered — an error on its own target", async () => {
    const p = await hub();
    try {
      await p.write("services/orders/spec.md", "# orders\n");
      await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE);
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      const owed = repoCodes(res.stdout).filter((f) => f.code === "repo.unregistered");
      expect(owed.map((f) => [f.subject, f.severity])).toEqual([["orders", "error"]]);
      expect(res.code).toBe(1);

      const one = await runLoam(p.docsDir, "validate", "--service", "orders", "--json");
      expect(repoCodes(one.stdout).map((f) => f.code)).toEqual(["repo.unregistered"]);
    } finally {
      await p.destroy();
    }
  });

  it("a name no directory answers to is service.unknown and nothing more — never told to register the typo", async () => {
    const p = await hub();
    try {
      await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE);
      const res = await runLoam(p.docsDir, "validate", "--service", "ghost", "--json");
      expect(findings(res.stdout).map((f) => f.code)).toContain("service.unknown");
      expect(repoCodes(res.stdout)).toEqual([]);
    } finally {
      await p.destroy();
    }
  });

  it("an empty registry is still the switch", async () => {
    const p = await hub();
    try {
      await p.write("architecture/repos.yaml", "# nothing registered yet\n");
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      expect(repoCodes(res.stdout).map((f) => [f.code, f.subject])).toEqual([["repo.unregistered", "payment-service"]]);
    } finally {
      await p.destroy();
    }
  });

  it("a service repo grading itself is never told it is unregistered — only the docs repo can fix that", async () => {
    const p = await makeProject(coherentFixture(), { service: "payment-service" });
    try {
      await p.write("architecture/repos.yaml", "");
      const bound = await runLoam(p.workDir, "validate", "--service", "payment-service", "--json");
      expect(repoCodes(bound.stdout)).toEqual([]);
      await writeFile(join(p.docsDir, "loam.json"), `${JSON.stringify({ docsDir: "." })}\n`, "utf8");
      const fromHub = await runLoam(p.docsDir, "validate", "--service", "payment-service", "--json");
      expect(repoCodes(fromHub.stdout).map((f) => f.code)).toEqual(["repo.unregistered"]);
    } finally {
      await p.destroy();
    }
  });

  it("grades the file's own faults on the fleet target, and an entry it cannot use is not also unregistered", async () => {
    const p = await hub();
    try {
      await p.write("services/orders/spec.md", "# orders\n");
      await p.write("services/ledger/spec.md", "# ledger\n");
      await p.write(
        "architecture/repos.yaml",
        [
          `payment-service:\n  remote: ${REMOTE}\n  path: services/payment-service`,
          "orders:\n  remote: git@git.example.test:fleet/orders.git",
          `ledger:\n  remote: git@git.example.test:fleet/ledger.git\n  path: ${sibling(p, "ledger")}`,
          // Drawn on the map, no directory yet: register-then-adopt, legal.
          "checkout-web:\n  remote: git@git.example.test:fleet/web.git\n  path: ../web",
          "paymnet-service:\n  remote: git@git.example.test:fleet/typo.git\n  path: ../typo",
          "",
        ].join("\n"),
      );
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      const got = repoCodes(res.stdout).map((f) => [f.code, f.subject, f.severity]);
      expect(got).toEqual(expect.arrayContaining([
        ["repo.entry-invalid", "orders", "error"],
        ["repo.path-inside", "payment-service", "error"],
        ["repo.path-absolute", "ledger", "warn"],
        ["repo.undeclared", "paymnet-service", "warn"],
      ]));
      expect(got, JSON.stringify(got)).toHaveLength(4);
    } finally {
      await p.destroy();
    }
  });

  it("an unreadable registry is one error, and no service is convicted of being unregistered over it", async () => {
    const p = await hub();
    try {
      await p.write("architecture/repos.yaml", "payment-service: [unclosed\n");
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      expect(repoCodes(res.stdout).map((f) => f.code)).toEqual(["repo.registry-invalid"]);
    } finally {
      await p.destroy();
    }
  });

  it("aliases that do not resolve or explode are an unreadable registry, never an internal error", async () => {
    const p = await hub();
    const ten = (name: string): string => `[${Array.from({ length: 11 }, () => name).join(", ")}]`;
    const bomb = `a: &a ${ten("x")}\nb: &b ${ten("*a")}\nc: &c ${ten("*b")}\nd: ${ten("*c")}\n`;
    try {
      for (const text of ["orders: *nope\n", bomb]) {
        await p.write("architecture/repos.yaml", text);
        const list = await runLoam(p.docsDir, "repo", "list", "--json");
        expect(JSON.parse(list.stdout).error.code).toBe("config-invalid");
        const graded = await runLoam(p.docsDir, "validate", "--all", "--json");
        expect(repoCodes(graded.stdout).map((f) => f.code)).toEqual(["repo.registry-invalid"]);
        const doctor = JSON.parse((await runLoam(p.docsDir, "doctor", "--json")).stdout) as { findings: { code: string }[] };
        expect(doctor.findings.map((f) => f.code)).toContain("doctor.registry-invalid");
      }
    } finally {
      await p.destroy();
    }
  });

  it("a service a feature in flight introduces is declared, so its entry is no typo", async () => {
    const p = await hub();
    try {
      await p.write("features/FEAT-9-ledger/specs/ledger/spec.md", "# ledger\n");
      const entry = (id: string): string => `${id}:\n  remote: git@git.example.test:fleet/${id}.git\n  path: ../${id}\n`;
      await p.write("architecture/repos.yaml", ["payment-service", "ledger", "lodger"].map(entry).join(""));
      const res = await runLoam(p.docsDir, "validate", "--all", "--json");
      expect(repoCodes(res.stdout).map((f) => [f.code, f.subject])).toEqual([["repo.undeclared", "lodger"]]);
    } finally {
      await p.destroy();
    }
  });

  it("a key no reader reads yet is tolerated like any other, whatever it holds", async () => {
    const p = await hub();
    try {
      await p.write("architecture/repos.yaml", `payment-service:\n  remote: ${REMOTE}\n  path: ../payment-service\n  gherkinDir: 42\n  contracts: none\n`);
      expect(repoCodes((await runLoam(p.docsDir, "validate", "--all", "--json")).stdout)).toEqual([]);
    } finally {
      await p.destroy();
    }
  });

  it("--base owes every service an entry on a branch that creates the registry or deletes from it", async () => {
    const p = await hub();
    const owed = async (): Promise<unknown[]> => {
      const res = await runLoam(p.docsDir, "validate", "--all", "--base", "main", "--json");
      const { targets } = JSON.parse(res.stdout) as { targets: { kind: string; findings: Finding[] }[] };
      expect(res.code, res.stdout).toBe(1);
      return targets.flatMap((t) => t.findings.filter((f) => f.code === "repo.unregistered").map((f) => [t.kind, f.subject]));
    };
    const commit = (message: string): void => {
      git(p.docsDir, "add", "-A");
      git(p.docsDir, "-c", "user.email=base@test.invalid", "-c", "user.name=Base Test", "commit", "-q", "-m", message);
    };
    try {
      await p.write("services/orders/spec.md", "# orders\n");
      git(p.docsDir, "init", "-q", "-b", "main");
      commit("base");
      await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE);
      expect(await owed()).toEqual([["landscape", "orders"]]);

      await runLoam(p.docsDir, "repo", "add", "orders", "--remote", "git@git.example.test:fleet/orders.git");
      commit("every service registered");
      await p.write("architecture/repos.yaml", "orders:\n  remote: git@git.example.test:fleet/orders.git\n  path: ../orders\n");
      expect(await owed()).toEqual([["landscape", "payment-service"]]);

      // In scope on its own account too: its target says it, and the landscape does not repeat it.
      await p.write("services/payment-service/adrs/0001-note.md", "# note\n");
      expect(await owed()).toEqual([["service", "payment-service"]]);
    } finally {
      await p.destroy();
    }
  });

  it("--base grades the file's findings when the branch edits it, and a new service's entry when it adds one", async () => {
    const p = await hub();
    try {
      await runLoam(p.docsDir, "repo", "add", "payment-service", "--remote", REMOTE);
      git(p.docsDir, "init", "-q", "-b", "main");
      git(p.docsDir, "add", "-A");
      git(p.docsDir, "-c", "user.email=base@test.invalid", "-c", "user.name=Base Test", "commit", "-q", "-m", "base");

      await p.write("services/orders/spec.md", "# orders\n");
      const added = await runLoam(p.docsDir, "validate", "--all", "--base", "main", "--json");
      expect(repoCodes(added.stdout).map((f) => [f.code, f.subject])).toEqual([["repo.unregistered", "orders"]]);

      const registry = await p.read("architecture/repos.yaml");
      await p.write("architecture/repos.yaml", `${registry}ghost:\n  remote: git@git.example.test:fleet/ghost.git\n  path: ../ghost\n`);
      const edited = await runLoam(p.docsDir, "validate", "--all", "--base", "main", "--json");
      expect(repoCodes(edited.stdout).map((f) => f.code).sort()).toEqual(["repo.undeclared", "repo.unregistered"]);
    } finally {
      await p.destroy();
    }
  });
});

describe("doctor reads the registry", () => {
  it("names a path holding the wrong tree, and stays silent about one holding nothing", async () => {
    const p = await hub();
    try {
      await p.write("services/orders/spec.md", "# orders\n");
      await p.write(
        "architecture/repos.yaml",
        `payment-service:\n  remote: ${REMOTE}\n  path: ../payment-service\norders:\n  remote: git@git.example.test:fleet/orders.git\n  path: ../orders\n`,
      );
      await fakeClone(sibling(p, "payment-service"), "git@git.example.test:fleet/somebody-else.git");
      const res = await runLoam(p.docsDir, "doctor", "--json");
      const out = JSON.parse(res.stdout) as { findings: { code: string; message: string; fix: string }[] };
      const mine = out.findings.filter((f) => f.code.includes("checkout") || f.code.includes("registry"));
      expect(mine.map((f) => f.code)).toEqual(["doctor.checkout-mismatch"]);
      expect(mine[0]?.message).toContain("payment-service");
      expect(mine[0]?.fix).toContain(`git clone -- "${REMOTE}" "${sibling(p, "payment-service")}"`);

      await writeFile(join(p.docsDir, "architecture/repos.yaml"), "- not a mapping\n", "utf8");
      const broken = JSON.parse((await runLoam(p.docsDir, "doctor", "--json")).stdout) as { findings: { code: string }[] };
      expect(broken.findings.map((f) => f.code)).toContain("doctor.registry-invalid");
      expect(await readFile(join(p.docsDir, "architecture/repos.yaml"), "utf8")).toBe("- not a mapping\n");
    } finally {
      await p.destroy();
    }
  });
});
