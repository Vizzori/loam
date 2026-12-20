/**
 * The release preflight's lockfile check, on this checkout's own lockfile and
 * on a copy stripped the way npm on Windows stripped cafb4d8's.
 *
 * 0.2.0-alpha.8 never published: its tag's `npm ci` refused a lockfile from
 * which the version-bump sync had dropped the dependencies of another
 * platform's optional package, and `release:check` had passed it because it
 * read only the lockfile's version fields. The fixture below rebuilds that
 * shape on this checkout's own lockfile rather than committing a 100 KB copy
 * of the broken one — a real optional package of it declaring a dependency
 * that only it needs and that has no entry — so the test keeps meaning the same
 * thing after the dependency tree moves. It used to find such a package in the
 * tree and strip its dependencies; that stopped finding one at rolldown 1.4,
 * whose wasm32 binding no longer carries the `@emnapi/*` packages cafb4d8 lost,
 * which is why the stripped result is now stated rather than searched for.
 */
import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// eslint-disable-next-line -- a .mjs module; vitest transforms it fine.
import { lockfileInSync, missingFromLock } from "../scripts/lockfile-check.mjs";
import { makeTmpDir } from "./helpers/harness.js";

const ROOT = join(import.meta.dirname, "..");

/** The dependency the fixture's optional package lost — named so no real lockfile can hold it. */
const STRIPPED = "@loam-fixture/stripped-runtime";

interface LockEntry {
  optional?: boolean;
  dependencies?: Record<string, string>;
}

/** This checkout's manifest and lockfile, copied into a fresh directory. */
async function copyOfCheckout(): Promise<string> {
  const dir = await makeTmpDir("loam-lockfile-check-test-");
  await copyFile(join(ROOT, "package.json"), join(dir, "package.json"));
  await copyFile(join(ROOT, "package-lock.json"), join(dir, "package-lock.json"));
  return dir;
}

describe("release:check asks npm whether it will install the lockfile", () => {
  it("accepts the lockfile this checkout ships", async () => {
    const dir = await copyOfCheckout();
    try {
      expect(await lockfileInSync(dir)).toEqual({ ok: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("refuses one whose optional package lost its dependencies — cafb4d8's shape — and names them", async () => {
    const dir = await copyOfCheckout();
    try {
      const path = join(dir, "package-lock.json");
      const lock = JSON.parse(await readFile(path, "utf8")) as { packages: Record<string, LockEntry> };
      // Another platform's binding whose own dependency's entry is gone — what
      // the Windows sync left. Only the optional package names the dependency,
      // so only a check that reads optional packages' edges can see it missing.
      const found = Object.entries(lock.packages).find(([, entry]) => entry.optional === true);
      expect(found, "the lockfile no longer holds an optional package").toBeDefined();
      const [optionalPath, optional] = found!;
      expect(lock.packages[`node_modules/${STRIPPED}`]).toBeUndefined();
      optional.dependencies = { ...optional.dependencies, [STRIPPED]: "1.0.0" };
      await writeFile(path, JSON.stringify(lock, null, 2) + "\n", "utf8");

      const verdict = await lockfileInSync(dir);
      expect(verdict.ok).toBe(false);
      const detail = (verdict as { detail: string }).detail;
      expect(detail).toContain("in sync");
      expect(detail).toContain(`Missing: ${STRIPPED}@ from lock file (required by ${optionalPath})`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// The refusal above must not depend on which npm answers: npm 10 (Node 22.22.3)
// installed cafb4d8's lockfile while npm 11 refused it, and CI run 38047258912
// went red on the difference. These pin the structural walk that runs first.
describe("missingFromLock reads the lockfile the way Node resolves it", () => {
  it("finds a dependency hoisted to the root, or nested under an enclosing package", () => {
    expect(
      missingFromLock({
        packages: {
          "": {},
          "node_modules/a": { dependencies: { b: "^1", c: "^1" } },
          "node_modules/a/node_modules/b": { dependencies: { c: "^1" } },
          "node_modules/c": {},
        },
      }),
    ).toEqual([]);
  });

  it("names cafb4d8's shape: an optional package's dependency and a required peer, both absent", () => {
    expect(
      missingFromLock({
        packages: {
          "": {},
          "node_modules/binding": { optional: true, dependencies: { core: "^1" } },
          "node_modules/runtime": { peerDependencies: { core: "^1" } },
        },
      }),
    ).toEqual([
      { name: "core", requiredBy: "node_modules/binding" },
      { name: "core", requiredBy: "node_modules/runtime" },
    ]);
  });

  it("skips optional peers and workspace links, and never lets a sibling's private copy satisfy another package", () => {
    expect(
      missingFromLock({
        packages: {
          "": {},
          "node_modules/x": { peerDependencies: { y: "^1" }, peerDependenciesMeta: { y: { optional: true } } },
          "node_modules/p/node_modules/q": {},
          "node_modules/r": { dependencies: { q: "^1" } },
          "node_modules/ws": { link: true, dependencies: { nowhere: "^1" } },
        },
      }),
    ).toEqual([{ name: "q", requiredBy: "node_modules/r" }]);
  });
});
