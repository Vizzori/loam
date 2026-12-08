/**
 * An import from a project that does not exist, spelled the way LikeC4 spells
 * every other unresolved reference — `unresolvedImportMessage`, applied by
 * `../likec4.ts`'s `distinctErrors` to every diagnostic any loader reads.
 *
 * likec4 1.61.1 changed how a MULTI-project workspace answers
 * `import { a } from 'p0'` when no project `p0` exists: its projects manager
 * now throws `Project p0 not found` from inside the scope lookup, and Langium
 * reports the exception as `An error occurred while resolving reference to
 * 'a': Project p0 not found`. A single-project workspace — `loadFile`,
 * `loadSource` — still answers `Could not resolve reference to Element named
 * 'a'.`, and 1.61.0 answered that in both (it only logged the lookup miss as a
 * warning). Reproduced with plain `likec4 validate` on two folders, so the
 * divergence is LikeC4's, not loam's staging.
 *
 * loam parses one document in either kind of workspace depending on the
 * command — `validate <svc>` loads it alone, `validate --all` through the
 * shared batch — so without this the same fault printed two ways, which is what
 * test/likec4-batch-parity.test.ts exists to refuse. And the readers that know
 * an unresolved reference by LikeC4's spelling (`../navigation/unplaced.ts`,
 * the model and use-case graders) would miss it in one of the two.
 *
 * Only this exact shape is rewritten: Langium's wrapper around a THROWN error,
 * with the projects manager's own "not found" as the cause — the one cause an
 * import from an absent project produces. The reference it names is the
 * import's, and an import names an Element: the type the single-project
 * workspace reports for the same line. Any other thrown cause passes through
 * as LikeC4 wrote it, so a new upstream failure is still read, not masked.
 * Measured at the 1.61.1 pin.
 */

/** Langium's "the scope lookup threw" wrapper, with the projects manager's miss as the cause. */
const PROJECT_NOT_FOUND = /^An error occurred while resolving reference to '([^']*)': (?:Error: )?Project \S+ not found$/;

/** The message as a single-project workspace spells the same fault; any other message unchanged. */
export function unresolvedImportMessage(message: string): string {
  const match = PROJECT_NOT_FOUND.exec(message);
  // The name group is mandatory in the pattern, so a match holds it.
  return match === null ? message : `Could not resolve reference to Element named '${match[1]!}'.`;
}
