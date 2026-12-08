/**
 * One fault, one spelling, whatever kind of LikeC4 workspace reported it.
 *
 * From likec4 1.61.1 a multi-project workspace reports an import from a project
 * that does not exist as Langium's "the lookup threw" wrapper, where a
 * single-project workspace — and 1.61.0 in both — reports the ordinary
 * unresolved reference. loam reads the same document through both kinds
 * (`validate <svc>` alone, `validate --all` batched), so the rewrite in
 * `src/core/c4/diagnostics/unresolved.ts` restores the one spelling.
 * test/likec4-batch-parity.test.ts proves the two modes agree end to end; this
 * suite pins what the rewrite touches and, as much, what it must leave alone.
 */
import { describe, expect, it } from "vitest";
import { unresolvedImportMessage } from "../src/core/c4/diagnostics/unresolved.js";
import { distinctErrors } from "../src/core/c4/likec4.js";

const WRAPPED = "An error occurred while resolving reference to 'a': Project p0 not found";
const PLAIN = "Could not resolve reference to Element named 'a'.";

describe("an import from an absent project, as a multi-project workspace words it", () => {
  it("is spelled as the single-project workspace spells the same line", () => {
    expect(unresolvedImportMessage(WRAPPED)).toBe(PLAIN);
  });

  it("is recognised with the cause's `Error:` prefix too — the spelling likec4's own log prints", () => {
    expect(unresolvedImportMessage("An error occurred while resolving reference to 'x': Error: Project nope not found")).toBe(
      "Could not resolve reference to Element named 'x'.",
    );
  });

  it("leaves every other message exactly as LikeC4 wrote it", () => {
    for (const message of [
      PLAIN,
      "Imported project not found",
      "Target not resolved",
      // A different thrown cause is a new upstream failure, read as written rather than dressed up.
      "An error occurred while resolving reference to 'a': Cannot read properties of undefined",
      // Anchored: the shape inside a longer message is not the shape.
      `${WRAPPED} (and more)`,
    ]) {
      expect(unresolvedImportMessage(message), message).toBe(message);
    }
  });

  it("collapses with the plain spelling in distinctErrors, so one fault is listed once", () => {
    const errors = distinctErrors([
      { message: WRAPPED, line: 0, sourceFsPath: "/d/m.likec4" },
      { message: PLAIN, line: 0, sourceFsPath: "/d/m.likec4" },
      { message: "Imported project not found", line: 0, sourceFsPath: "/d/m.likec4" },
    ]);
    expect(errors.map((e) => e.message)).toEqual([PLAIN, "Imported project not found"]);
  });

  it("keeps every other field of the diagnostic it rewrites", () => {
    const [error] = distinctErrors([{ message: WRAPPED, line: 3, sourceFsPath: "/d/m.likec4" }]);
    expect(error).toEqual({ message: PLAIN, line: 3, sourceFsPath: "/d/m.likec4" });
  });
});
