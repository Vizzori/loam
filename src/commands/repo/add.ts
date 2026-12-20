/**
 * `loam repo add <service> --remote <url>` — register where one service's code
 * is checked out, creating `architecture/repos.yaml` on first use.
 *
 * It writes the registry and nothing else. It does not clone: the answer says
 * whether the path holds the clone already, and when it does not, names the
 * exact clone to make — which the person or agent running it then runs.
 *
 * Creating the file switches the registry on for the whole fleet: from then on
 * `loam validate` owes every service under `services/` an entry
 * (`repo.unregistered`). The human view says so the first time, because the
 * person who ran one `repo add` did not obviously ask for that.
 */
import { readFile } from "node:fs/promises";
import { closeIds } from "../../core/c4/arch.js";
import { cloneDirName, remoteProblem } from "../../core/checkout/remote.js";
import {
  isAbsoluteAnywhere,
  parseEntry,
  parseRegistry,
  placementOf,
  registryNames,
  registryWith,
  REPOS_FILE,
  reposPath,
  type RepoEntry,
} from "../../core/checkout/registry.js";
import { emitJson, fail } from "../../core/envelope/json.js";
import type { DocsDir } from "../../core/kernel/ids/dirs.js";
import { parseServiceId } from "../../core/kernel/ids/service.js";
import { listFeatures, listServices } from "../../core/repo/repo.js";
import { stageWrites } from "../../core/staging/commit.js";
import { LOCK_WAIT_MS } from "../../core/staging/lock.js";
import { openCommitWindow } from "../../core/staging/recovery/recover.js";
import { commitStaged } from "../../core/staging/txn/transaction.js";
import { repoRow, rowLine } from "./view.js";

export interface AddRequest {
  json: boolean;
  docsDir: DocsDir;
  service: string | undefined;
  flags: { remote?: string; path?: string; subdir?: string };
}

type Refusal = {
  ok: false;
  code: "invalid-option" | "config-invalid" | "already-exists" | "merge-failed" | "rollback-incomplete";
  message: string;
};

/**
 * A path flag as the registry spells one. The file is read on every machine of
 * the fleet, so a path typed with Windows' separator is written with the one
 * every system reads.
 */
function portable(path: string): string {
  return path.replace(/\\/g, "/");
}

/** The entry the flags describe, vetted by the same rules a hand-written one is, or why not. */
function plannedEntry(docsDir: DocsDir, service: string | undefined, flags: AddRequest["flags"]): { ok: true; entry: RepoEntry } | Refusal {
  const usage = "`loam repo add <service> --remote <git-url> [--path <dir>] [--subdir <dir>]`";
  if (service === undefined) return { ok: false, code: "invalid-option", message: `\`repo add\` needs the service id: ${usage}.` };
  const id = parseServiceId(service, "service");
  if (!id.ok) return { ok: false, code: "invalid-option", message: id.problem };
  const remote = flags.remote?.trim() ?? "";
  if (remote === "") return { ok: false, code: "invalid-option", message: `\`repo add\` needs --remote, the git URL ${service}'s code is cloned from: ${usage}.` };
  // Ahead of every message below that would quote the remote: the refusal that
  // matters most is the one for a token in the URL.
  const unfit = remoteProblem(remote);
  if (unfit !== null) return { ok: false, code: "invalid-option", message: `--remote ${unfit}.` };
  const dirName = cloneDirName(remote);
  const path = flags.path === undefined ? (dirName === null ? null : `../${dirName}`) : portable(flags.path);
  if (path === null) return { ok: false, code: "invalid-option", message: `Cannot tell a directory name from --remote '${remote}' — pass --path.` };
  if (isAbsoluteAnywhere(path)) {
    return { ok: false, code: "invalid-option", message: `--path must be relative to the docs repo (e.g. ../${dirName ?? service}): ${REPOS_FILE} is committed, and an absolute path resolves on one machine.` };
  }
  if (placementOf(docsDir, path) === "inside") {
    return {
      ok: false,
      code: "invalid-option",
      message: `--path ${path} lands inside the docs repo. Clones belong beside it (e.g. ../${dirName ?? service}): one inside is either committed into the docs repo or ignored by it, and an ignored one is invisible to every agent's code search.`,
    };
  }
  const parsed = parseEntry(id.id, { remote, path, ...(flags.subdir === undefined ? {} : { subdir: portable(flags.subdir) }) });
  if ("problem" in parsed) return { ok: false, code: "invalid-option", message: parsed.problem };
  return { ok: true, entry: parsed };
}

/**
 * Add `entry` to the registry on disk, inside the docs repo's commit window and
 * through the same journaled transaction every other writer commits through —
 * one file, but a crash between staging and swap must leave the journal that
 * the next writer recovers from, not a temp file nobody owns.
 */
async function writeEntry(docsDir: DocsDir, entry: RepoEntry): Promise<{ ok: true; created: boolean } | Refusal> {
  const file = reposPath(docsDir);
  let current: Buffer | null = null;
  try {
    current = await readFile(file);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // Absent is the first `repo add`; anything else is a file that is there
    // and cannot be read, which no write may paper over.
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      return { ok: false, code: "config-invalid", message: `${REPOS_FILE} cannot be read: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  if (current !== null) {
    const read = parseRegistry(current);
    if (read.kind === "invalid") {
      return { ok: false, code: "config-invalid", message: `${REPOS_FILE} cannot be read: ${read.problem}. Fix it before adding to it — nothing was written.` };
    }
    if (registryNames(read, entry.service)) {
      return { ok: false, code: "already-exists", message: `'${entry.service}' is already registered in ${REPOS_FILE}. Edit its entry there to change it — nothing was written.` };
    }
  }
  // `exclusive` on a create: a registry somebody made out of band since the
  // read above is theirs, and the transaction refuses rather than replace it.
  const staged = await stageWrites([{ path: file, content: registryWith(current?.toString("utf8") ?? null, entry), exclusive: current === null }]);
  // The rerun is the whole registration, so recovering re-runs the same one;
  // spelled here, on a `rerun:` line, where test/staging-txn.test.ts parses it.
  // Quoted, because a path may hold a space and `doctor` prints this to be run.
  const subdir = entry.subdir === undefined ? "" : ` --subdir "${entry.subdir}"`;
  const committed = await commitStaged(
    { root: docsDir, command: "repo", rerun: `loam repo add ${entry.service} --remote "${entry.remote}" --path "${entry.path}"${subdir}`, target: REPOS_FILE },
    staged,
    "registered",
  );
  if (!committed.ok) return { ok: false, code: committed.code, message: committed.message };
  return { ok: true, created: current === null };
}

/** The near-miss warning: a new id one edit away from a declared one is usually a typo. */
async function typoWarnings(docsDir: DocsDir, service: string): Promise<string[]> {
  const known = (await listServices(docsDir)).map((s) => s.id);
  if (known.some((id) => id === service)) return [];
  const close = closeIds(service, known);
  if (close.length === 0) return [];
  // A service a feature in flight introduces has no directory yet and is no
  // misspelling, however close its name is; `repo.undeclared` reads it the same way.
  if ((await listFeatures(docsDir)).some((feature) => feature.services.some((id) => id === service))) return [];
  return [
    `There is no services/${service}/, but the docs repo has ${close.join(", ")}. If '${service}' is a misspelling, ` +
      `remove its entry from ${REPOS_FILE} and register the right id; \`loam validate --all\` reports it as \`repo.undeclared\` until then.`,
  ];
}

export async function runAdd(req: AddRequest): Promise<void> {
  const { json, docsDir } = req;
  const planned = plannedEntry(docsDir, req.service, req.flags);
  if (!planned.ok) return void fail(json, planned.code, planned.message);
  const { entry } = planned;

  const opened = await openCommitWindow(docsDir, LOCK_WAIT_MS);
  if (!opened.ok) return void fail(json, opened.code, opened.message);
  let written: Awaited<ReturnType<typeof writeEntry>>;
  try {
    written = await writeEntry(docsDir, entry);
  } finally {
    await opened.release();
  }
  if (!written.ok) return void fail(json, written.code, written.message);

  const warnings = await typoWarnings(docsDir, entry.service);
  const row = await repoRow(docsDir, entry);
  if (json) {
    emitJson({ command: "repo", verb: "add", file: REPOS_FILE, created: written.created, repo: row, warnings });
    return;
  }
  console.log(`Registered ${entry.service} in ${REPOS_FILE}.`);
  console.log(rowLine(row, entry.service.length));
  for (const warning of warnings) console.log(`  ⚠ ${warning}`);
  if (written.created) {
    console.log(
      `\n${REPOS_FILE} is new, and it switches the registry on: \`loam validate --all\` now reports every service under services/ ` +
        "without an entry as `repo.unregistered`. `loam repo list` shows what is still owed.",
    );
  }
}
