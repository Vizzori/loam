/**
 * The plan against what is already on disk: which files are orphans, which are
 * written, replaced, kept, or owned by another feature.
 *
 * A module of its own because it is the only part of `loam gherkin` that
 * DELETES, and the reasoning that makes deletion safe is all here: a candidate
 * is an orphan only when its containing directory really resolves inside the
 * owned root, and a root that does not resolve proves nothing about what lives
 * beneath it, so nothing is collected. Leaving an orphan behind is
 * self-repairing — `loam validate` grades it and the next run removes it — and a
 * deletion taken on an unproven path is not.
 *
 * The in-flight exemption is here for the same reason: files are named by
 * requirement slug in both modes, so a MODIFIED requirement's living emission
 * always collides with the active feature's file, and replacing it reverted the
 * delta's wording mid-flight with its digest stamps destroyed. The exemption and
 * the conflict refusal find that file by the requirement it renders as well as
 * by its name, because the name does not stay put; {@link reconcile} says why.
 */
import { existsSync, realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { axisLabel, type PlannedFeature } from "../../core/gherkin/emit.js";
import { parseStampedFeature, requirementKey, stampedAxis, type StampedFeature } from "../../core/gherkin/read.js";
import { featureFilesUnder } from "../../core/gherkin/stamp.js";
import { isPathInside, resolveInside } from "../../core/kernel/path-safety.js";

/**
 * The run's scope as ONE value, not a mode with an id lying beside it that only
 * one of the modes ever fills in: the emission tag, the orphan filter, the
 * overwrite rule and the conflict refusal all want the feature id exactly when
 * the run is a feature run. A union states that; two variables could only be
 * asserted to agree.
 */
export type Scope = { mode: "living" } | { mode: "feature"; featureId: string };

export type Emission = PlannedFeature & { path: string };

/**
 * The row's shape follows its action instead of carrying every field any action
 * might want: only a kept or a conflicting row has read the file that is
 * already there, and only a conflicting one has owners. Held as one flat row
 * with optional fields, every reader had to assert what the writer three lines
 * up already knew.
 *
 * A kept or conflicting row's `path` is the file that holds the other
 * feature's delta. That is usually the planned path, but not always: the file
 * may sit under a name the plan no longer computes, and then `path` and
 * `fileName` name different files.
 */
export type ActionRow =
  | (Emission & { action: "written" })
  // A replaced row carries the exact bytes it was graded against, so the
  // commit can prove the file did not move between the grading and the swap —
  // planning and committing must compare the same read, or a mismatch is
  // buried instead of refused.
  | (Emission & { action: "replaced"; raw: Buffer })
  | (Emission & { action: "kept"; kept: StampedFeature })
  | (Emission & { action: "conflict"; kept: StampedFeature; owners: string[] });

export type Action = ActionRow["action"];

/** Where the suite lives: the owned root, inside the service repository. */
export interface EmissionRoot {
  root: string;
  repoDir: string;
}

/**
 * A file the run deletes, with the bytes its grading read: the commit compares
 * them before deleting. `beside` is set when the file goes because another
 * file answers for its requirement, and it is that file's path, so the
 * deletion can say why it happens. In living mode it is the in-flight file
 * kept under another name. In feature mode it is the file this run writes.
 */
export interface Orphan {
  path: string;
  raw: Buffer;
  beside?: string;
}

export interface Reconciliation {
  orphans: Orphan[];
  actions: ActionRow[];
  /** Non-empty only in feature mode; one entry refuses the whole emission. */
  conflicts: Extract<ActionRow, { action: "conflict" }>[];
}

/**
 * One `.feature` file of the owned suite, as the walk read it. The orphan scan
 * and the in-flight lookup judge these bytes. A planned path is read again
 * once `resolveInside` has cleared it, and a replaced row carries that read.
 */
interface SuiteFile {
  path: string;
  /** Root-relative and `/`-separated: how a planned file name is spelled. */
  name: string;
  raw: Buffer;
  /** Null for a file without loam's stamp, which renders no requirement and owns nothing. */
  stamped: StampedFeature | null;
}

/** A file that answers to another feature's delta, and the features it answers to. */
interface Held {
  path: string;
  kept: StampedFeature;
  owners: string[];
}

export async function reconcile(
  plan: PlannedFeature[],
  where: EmissionRoot,
  scope: Scope,
  activeIds: ReadonlySet<string>,
): Promise<Reconciliation> {
  const { root, repoDir } = where;
  // Check the final file as well as the owned root: a pre-planted
  // `<slug>.feature` symlink must not turn writeFile into an overwrite
  // outside the repository. The UnsafePathError is left to escape: the one
  // caller (./gherkin.ts) refuses it as `invalid-option`, and a catch here
  // could only rethrow it. Every planned path is cleared BEFORE the suite is
  // read, because the walk reads each file through its link. A planned name
  // linked to an unreadable or oversized file outside the repo has to be
  // refused as unsafe, not crash the read as an internal error.
  const targets = plan.map((f) => ({
    f,
    path: resolveInside(repoDir, relative(repoDir, join(root, f.fileName)), `gherkin file '${f.fileName}'`),
  }));
  const suite = await readOwnedSuite(root);
  // Who a stamped file answers to, other than this run. Living mode owns no
  // feature, so every in-flight tag counts. A feature run leaves out its own
  // id, so regenerating a file it owns is never a conflict with itself.
  const ownersOf = (file: StampedFeature): string[] =>
    file.tags.filter((t) => activeIds.has(t) && (scope.mode === "living" || t !== scope.featureId));
  const held = (path: string, kept: StampedFeature): Held | null => {
    const owners = ownersOf(kept);
    return owners.length > 0 ? { path, kept, owners } : null;
  };
  // Each requirement that another feature in flight holds, wherever its file
  // sits. The first file in path order answers for the requirement. Two
  // in-flight files for one requirement are a state these guards exist to
  // prevent, and naming one of them is enough to stop the run.
  const inFlight = new Map<string, Held>();
  for (const f of suite) {
    if (f.stamped === null || f.stamped.featureName === null) continue;
    const key = requirementKey(stampedAxis(f.stamped), f.stamped.featureName);
    const h = held(f.path, f.stamped);
    if (h !== null && !inFlight.has(key)) inFlight.set(key, h);
  }

  // The in-flight exemption guards the OVERWRITE path too, not only the
  // orphan scan below: files are named by requirement slug in both modes,
  // so a MODIFIED requirement's living emission always collides with the
  // active feature's file — and replacing it reverted the delta's wording
  // mid-flight, feature tag and new digest stamps destroyed, invisibly
  // (the reverted file grades current against the living spec). A planned
  // path whose existing content is stamped and tagged with a feature still
  // in flight is KEPT and reported as such; it answers to its feature's
  // delta until the feature archives, and then living regeneration
  // replaces it normally.
  //
  // FEATURE mode has the same collision and cannot solve it by keeping:
  // two features in flight against one requirement slug want the same
  // file, and whichever runs second used to `replace` — silently reverting
  // the other feature's wording, feature tag and digest stamps, so its
  // `verify --results` could never confirm a scenario again. Nothing loam
  // can write is right here (the file holds ONE feature's delta), so the
  // run refuses and names the owner: the two features have to be sequenced,
  // or the requirement renamed.
  //
  // Both guards used to look at the planned path ONLY, and the name the
  // plan computes is not the name the owner's file has. A file is named by
  // the loam that wrote it as much as by its requirement: the `.feature`
  // naming fix moved "Мій платіж" from `міи-платіж.feature` to
  // `мій-платіж.feature`, and an archive that adds, removes or renames a
  // requirement slugging alike can renumber the living suite under a feature
  // that numbered like it (`../../core/gherkin/emit.ts`). A feature in
  // flight keeps the name its own last run gave it. Finding nothing at the
  // planned path, a second feature wrote its own file beside the owner's
  // instead of refusing (exit 0 where it was 1), and a living run wrote the
  // living words beside the in-flight file, so cucumber ran the requirement
  // against both. A planned file whose own path has no owner is therefore
  // also looked up in `inFlight`, by axis and `Feature:` name, the pair its
  // file name is derived from.
  //
  // The planned path is still checked first, on its own terms: whatever
  // in-flight file sits there is kept or refused whichever requirement it
  // renders, because overwriting it is the one outcome that destroys a
  // delta.
  //
  // What living mode does with an in-flight file under another name follows
  // the same-name case, which must not depend on how a path is spelled:
  // KEEP it, report the file that stays (its real path, not the planned
  // one), and do NOT write the planned path. While the feature is in flight
  // the suite then holds one file for the requirement, its delta's — what it
  // holds when the names agree. Writing the planned path as well was the
  // defect itself. A file already under the planned name is left unplanned,
  // and it goes the way every unplanned file of a living run goes: it is an
  // orphan. Only a living emission or an unstamped file can be there, since
  // an in-flight one would have been kept where it is, and removing it
  // repairs a suite the old guard let the living words into. The feature's
  // own `loam gherkin <FEAT>` moves its file to the planned name, the old
  // name being that run's orphan; after the archive, a living run writes it.
  //
  // A FEATURE run whose planned path already holds its OWN emission
  // regenerates it, even when another feature in flight holds the same
  // requirement under another name. That state, two in-flight files for one
  // requirement, is what the old guard let in. Rewriting the file this run
  // already owns reverts nobody's words and adds no second file, and
  // refusing would leave the feature unable to regenerate its own delta until
  // the other one archives. The other feature's run is the one that refuses,
  // because its planned path holds this feature's file. Archiving either one
  // settles it.
  const actions: ActionRow[] = [];
  // Living mode only: each planned name this run neither writes nor keeps,
  // mapped to the path of the in-flight file that holds its requirement.
  const heldElsewhere = new Map<string, string>();
  for (const { f, path } of targets) {
    const raw = existsSync(path) ? await readFile(path) : null;
    // An unstamped file is nobody's delta — it owns nothing, so it is
    // replaced like any other, which is what the empty owner list used to
    // say the long way round.
    const existing = raw === null ? null : parseStampedFeature(raw.toString("utf8"));
    const ownHere = scope.mode === "feature" && existing !== null && existing.tags.includes(scope.featureId);
    const owner =
      (existing === null ? null : held(path, existing)) ??
      (ownHere ? null : inFlight.get(requirementKey(axisLabel(f.axis), f.requirement.name))) ??
      null;
    if (owner !== null) {
      if (scope.mode === "living" && owner.path !== path) heldElsewhere.set(f.fileName, owner.path);
      actions.push(
        scope.mode === "living"
          ? { ...f, path: owner.path, action: "kept", kept: owner.kept }
          : { ...f, path: owner.path, action: "conflict", kept: owner.kept, owners: owner.owners },
      );
      continue;
    }
    actions.push(raw === null ? { ...f, path, action: "written" } : { ...f, path, action: "replaced", raw });
  }

  // Orphans of THIS scope, inside loam/ and nowhere else. Feature mode owns
  // its own emissions: stamped files carrying this feature's tag whose
  // file is no longer in the plan (a requirement renamed or dropped, or a
  // name the naming rule moved). Living mode owns the whole suite — any
  // .feature not in the plan goes — EXCEPT files tagged with a feature still
  // in flight: those answer to their feature's delta until it archives, and
  // `loam gherkin <FEAT>` is their regeneration. In living mode a name held
  // elsewhere is not in the plan, and the orphan under it names the kept
  // file it was standing beside.
  //
  // A feature run also deletes, for each requirement it writes, a stamped
  // file for that requirement under another name that no feature in flight
  // holds: a living emission, or the file of a feature that archived or was
  // abandoned before its own run moved it. When the names agree, the run
  // replaces that file. Under two names it used to leave it, and cucumber ran
  // the requirement against both texts until the next living run deleted the
  // stale one. This is `replaced` for a file that moved, so it deletes nothing
  // the same-name case keeps, with one exception. Two living requirements
  // that share a heading (`delta.living-duplicate-requirement`, which no
  // delta applies to predictably) share a key too, so the second one's `-2`
  // file goes as well, and the next living run writes it back. A file in
  // flight is never one of these: it is a conflict, and the run refuses. A
  // file under a name this run plans is rewritten by its own row, so it is
  // never one either.
  //
  // "Under a name this run plans" has to mean the same FILE, not the same
  // string. On a case-insensitive disk (Windows, macOS by default)
  // `Authorize-a-payment.feature` IS the planned `authorize-a-payment.feature`,
  // and so is a symlink an author keeps under an old name. Judged by string,
  // a run replaced the planned file and then deleted it under its other
  // spelling. A living run emptied the requirement's file that way at exit 0.
  // A feature run, whose delete re-checks the bytes, refused with a
  // `merge-failed` that blamed a file "appeared after planning", and every
  // later run refused the same way while the link stayed. So a suite file
  // that is the very file a replaced row rewrites is never an orphan.
  const rewrites = new Map<string, string>();
  const rewritten = new Set<string>();
  for (const a of actions) {
    if (a.action !== "written" && a.action !== "replaced") continue;
    rewrites.set(requirementKey(axisLabel(a.axis), a.requirement.name), a.path);
    const id = a.action === "replaced" ? fileIdentity(a.path) : null;
    if (id !== null) rewritten.add(id);
  }
  const planned = new Set(plan.map((f) => f.fileName).filter((n) => !heldElsewhere.has(n)));
  const orphans: Orphan[] = [];
  for (const f of suite) {
    if (planned.has(f.name)) continue;
    const id = rewritten.size === 0 ? null : fileIdentity(f.path);
    if (id !== null && rewritten.has(id)) continue;
    if (scope.mode === "feature") {
      if (f.stamped === null) continue;
      if (f.stamped.tags.includes(scope.featureId)) {
        orphans.push({ path: f.path, raw: f.raw });
        continue;
      }
      if (f.stamped.featureName === null || f.stamped.tags.some((t) => activeIds.has(t))) continue;
      const beside = rewrites.get(requirementKey(stampedAxis(f.stamped), f.stamped.featureName));
      if (beside !== undefined) orphans.push({ path: f.path, raw: f.raw, beside });
    } else {
      if (f.stamped !== null && f.stamped.tags.some((t) => activeIds.has(t))) continue;
      const beside = heldElsewhere.get(f.name);
      orphans.push(beside === undefined ? { path: f.path, raw: f.raw } : { path: f.path, raw: f.raw, beside });
    }
  }

  // All or nothing: one conflicting file refuses the whole emission, so a
  // half-written suite can never be the state an agent has to reason about.
  // Only a feature run can conflict — living mode keeps the in-flight file
  // rather than refusing — and standing inside that scope is also how the
  // message names the feature without asserting there is one.
  const conflicts = scope.mode === "feature"
    ? actions.filter((a): a is Extract<ActionRow, { action: "conflict" }> => a.action === "conflict")
    : [];

  return { orphans, actions, conflicts };
}

/**
 * Which file a path is, as the filesystem counts files: device and inode,
 * following a link. Null when the answer could not tell two files apart.
 * Some filesystems report inode 0 for every file. A file with a second hard
 * link is one inode under two names, and the commit's rename-over splits them
 * apart, so the other name is a stale copy after all and must stay deletable.
 */
function fileIdentity(path: string): string | null {
  try {
    const s = statSync(path, { bigint: true });
    return s.ino === 0n || s.nlink !== 1n ? null : `${s.dev}:${s.ino}`;
  } catch {
    return null;
  }
}

/**
 * Every `.feature` under the owned root that is really inside it, with the
 * bytes it holds: the orphan scan deletes from this list and the in-flight
 * lookup reads it, so both judge the same files.
 *
 * "Inside loam/" has to hold after the links are resolved, not merely in the
 * spelling of the path. `featureFilesUnder` FOLLOWS symlinks and recurses with
 * the LINK's path, so a planted `<gherkinDir>/loam/sub -> /outside` hands back
 * candidates that read as ours while `unlink` resolves them and destroys files
 * that were never in this repo. Planned names are flat, so nothing nested is
 * ever spared by being planned, and deletion is the one irreversible thing this
 * command does: a file belongs to the suite only when its CONTAINING directory
 * really resolves inside the owned root. The write path refuses the same attack
 * for the same reason.
 *
 * The candidate FILE is deliberately NOT resolved. A symlinked .feature sitting
 * directly in loam/ is loam's to remove — unlinking it takes the link and leaves
 * its target alone — so only the directory chain has to be ours.
 *
 * A root that does not resolve — absent, dangling, or vanished mid-run — proves
 * nothing about what lives beneath it, so the suite is empty. Leaving an orphan
 * behind is self-repairing (`loam validate` grades it `gherkin.orphaned` and the
 * next run removes it); a deletion taken on an unproven path is not.
 */
async function readOwnedSuite(root: string): Promise<SuiteFile[]> {
  const realOrNull = (p: string): string | null => {
    try {
      return realpathSync(p);
    } catch {
      return null;
    }
  };
  const rootReal = realOrNull(root);
  if (rootReal === null) return [];
  const out: SuiteFile[] = [];
  for (const path of await featureFilesUnder(root)) {
    const holder = realOrNull(dirname(path));
    if (holder === null || !isPathInside(rootReal, holder)) continue;
    const raw = await readFile(path);
    const name = relative(root, path).split(/[\\/]/).join("/");
    out.push({ path, name, raw, stamped: parseStampedFeature(raw.toString("utf8")) });
  }
  return out;
}
