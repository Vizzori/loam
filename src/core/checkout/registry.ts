/**
 * The repository registry, `architecture/repos.yaml`: which repository holds
 * each service's code, and where that repository is checked out.
 *
 * The binding used to run one way only. Each service repo commits a loam.json
 * pointing AT the docs repo, so the docs repo could not say where any code
 * lived, and everything that reads code — vouching, generated Gherkin, a
 * `sources` list — ran from inside that code's own checkout, with a different
 * path layout on every machine. The registry is the other direction, stated
 * once in the fleet's own repository, so a person or an agent standing in the
 * docs repo can reach every service's code from there.
 *
 * What it is NOT: a clone list loam acts on. loam never clones, fetches or
 * pulls. It states the remote and the path, and whoever works here clones the
 * one they need. That keeps loam a tool with no network calls, and it keeps the
 * file a statement of where code IS, never of what loam did.
 *
 * Paths are committed RELATIVE to the docs repo, for the reason loam.json's
 * `docsDir` is: an absolute path resolves on exactly one machine. They point
 * OUTSIDE the docs repo — the checkouts are its siblings — because a clone
 * inside a gitignored directory of the docs repo is invisible to ripgrep, and
 * so to every agent's code search. An ancestor is legal: a docs repo that lives
 * inside its one service's repository (the single-repo trial, loam's own
 * `meta/docs`) registers that service at `..`.
 *
 * The file is the switch. While it is absent nothing anywhere changes; once it
 * exists, every service under `services/` owes it an entry (`repo.unregistered`,
 * graded in `core/checkout/findings.ts`).
 */
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { Document, parseDocument } from "yaml";
import { parseServiceId, type ServiceId } from "../kernel/ids/service.js";
import type { DocsDir } from "../kernel/ids/dirs.js";
import { isPathInside } from "../kernel/path-safety.js";
import { isRecord } from "../kernel/records.js";

/** The registry's docs-relative spelling, for messages and finding locations. */
export const REPOS_FILE = "architecture/repos.yaml";

/**
 * The fleet's repository registry — where each service's code is checked out.
 * Beside the map rather than at the root because `architecture/` is the
 * landscape target's directory: a `--base` run grades the registry exactly
 * when a branch edits it, the way it grades the vocabularies beside it.
 */
export function reposPath(docsDir: DocsDir): string {
  return join(docsDir, "architecture", "repos.yaml");
}

/** One service's repository, as the registry states it. */
export interface RepoEntry {
  readonly service: ServiceId;
  /** The URL its code is cloned from. Compared by identity (`remote.ts`), never as a raw string. */
  readonly remote: string;
  /** Where the clone sits, relative to the docs repo root as written — normally `../<name>`. */
  readonly path: string;
  /** The service's directory inside the clone, when one repository holds several services. */
  readonly subdir?: string;
  /** Where its Gherkin lives, relative to the service's code root — loam.json's field, for the hub. */
  readonly gherkinDir?: string;
  /** Where its build writes its contracts, relative to the code root — loam.json's field, for the hub. */
  readonly contracts?: { readonly openapi?: string };
}

/** An entry the registry names but loam cannot use, and why. */
export interface EntryProblem {
  readonly key: string;
  readonly problem: string;
}

/**
 * Everything a read of the registry can come back as. A bad ENTRY does not make
 * the file unreadable: the others are still stated facts, and refusing all of
 * them over one typo would make every service unregistered at once.
 */
export type RegistryRead =
  | { kind: "absent" }
  | { kind: "invalid"; problem: string }
  | { kind: "loaded"; entries: RepoEntry[]; problems: EntryProblem[] };

/** The comment a new registry file opens with — the three rules a hand editor needs. */
const HEADER = [
  " Where each service's code is checked out. Paths are relative to this docs repo",
  " and point outside it (normally ../<repo>). loam never clones: whoever works here",
  " clones each remote at its path. While this file exists, every service under",
  " services/ needs an entry here (repo.unregistered).",
].join("\n");

/** A string with something in it, or null. */
function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** A relative path that stays below where it starts: no absolute form, no `..` step. */
function staysBelow(path: string): boolean {
  return !isAbsolute(path) && !path.split(/[\\/]/).includes("..");
}

/** The optional string fields, checked to shape — as loam.json's are, and for its reason. */
function optionalFields(key: string, raw: Record<string, unknown>): Omit<RepoEntry, "service" | "remote" | "path"> | EntryProblem {
  const out: { subdir?: string; gherkinDir?: string; contracts?: { openapi?: string } } = {};
  if (raw.subdir !== undefined) {
    const subdir = nonEmpty(raw.subdir);
    if (subdir === null || !staysBelow(subdir)) {
      return { key, problem: `'${key}': \`subdir\` must be a relative path inside the clone, with no '..' step` };
    }
    out.subdir = subdir;
  }
  if (raw.gherkinDir !== undefined) {
    const gherkinDir = nonEmpty(raw.gherkinDir);
    if (gherkinDir === null) return { key, problem: `'${key}': \`gherkinDir\` must be a non-empty string when present` };
    out.gherkinDir = gherkinDir;
  }
  if (raw.contracts !== undefined) {
    const openapi = isRecord(raw.contracts) ? raw.contracts.openapi : null;
    if (!isRecord(raw.contracts) || (openapi !== undefined && nonEmpty(openapi) === null)) {
      return { key, problem: `'${key}': \`contracts\` must be a mapping with an optional \`openapi\` path` };
    }
    if (typeof openapi === "string") out.contracts = { openapi };
  }
  return out;
}

/** One entry of the mapping, or the reason it cannot be used — also how `repo add` vets what it is about to write. */
export function parseEntry(key: string, raw: unknown): RepoEntry | EntryProblem {
  const id = parseServiceId(key, `${REPOS_FILE} key`);
  if (!id.ok) return { key, problem: id.problem };
  if (!isRecord(raw)) return { key, problem: `'${key}' must be a mapping with \`remote\` and \`path\`` };
  const remote = nonEmpty(raw.remote);
  if (remote === null) return { key, problem: `'${key}': \`remote\` must be the URL its code is cloned from` };
  // Required, never defaulted at read time: what a reader of the file sees is
  // the whole of where the code is. `loam repo add` writes the default out.
  const path = nonEmpty(raw.path);
  if (path === null) return { key, problem: `'${key}': \`path\` must say where the clone sits, relative to the docs repo (e.g. ../${key})` };
  const optional = optionalFields(key, raw);
  if ("problem" in optional) return optional;
  return { service: id.id, remote, path, ...optional };
}

/** Parse the registry's text. Never throws: every way it can be wrong is a value. */
export function parseRegistry(text: string): Exclude<RegistryRead, { kind: "absent" }> {
  // Default options keep `uniqueKeys`, so one service stated twice is a parse
  // error rather than a silent last-one-wins.
  const doc = parseDocument(text);
  const error = doc.errors[0];
  if (error !== undefined) return { kind: "invalid", problem: error.message.split("\n")[0] ?? error.message };
  const value: unknown = doc.toJS();
  // An empty file, or one holding only its comments, registers nothing — and
  // is still the switch: every service is then owed an entry.
  if (value === null || value === undefined) return { kind: "loaded", entries: [], problems: [] };
  if (!isRecord(value)) return { kind: "invalid", problem: "it must be a mapping of service id to its repository" };
  const entries: RepoEntry[] = [];
  const problems: EntryProblem[] = [];
  for (const [key, raw] of Object.entries(value)) {
    const parsed = parseEntry(key, raw);
    if ("problem" in parsed) problems.push(parsed);
    else entries.push(parsed);
  }
  return { kind: "loaded", entries, problems };
}

/** Read the docs repo's registry. Never throws. */
export async function readRegistry(docsDir: DocsDir): Promise<RegistryRead> {
  let text: string;
  try {
    text = await readFile(reposPath(docsDir), "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // Not there — no file, or no architecture/ directory to hold one — is the
    // switch in its off position, not a fault.
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
    return { kind: "invalid", problem: err instanceof Error ? err.message : String(err) };
  }
  return parseRegistry(text);
}

/** The entry for `service`, when the registry has a usable one. */
export function entryFor(read: RegistryRead, service: string): RepoEntry | undefined {
  return read.kind === "loaded" ? read.entries.find((entry) => entry.service === service) : undefined;
}

/** Does the registry NAME `service` at all — usable or not? */
export function registryNames(read: RegistryRead, service: string): boolean {
  if (read.kind !== "loaded") return false;
  return read.entries.some((entry) => entry.service === service) || read.problems.some((p) => p.key === service);
}

/**
 * Where a registered path lands relative to the docs repo:
 * `inside` (the docs repo itself or below it — refused, see the banner),
 * `absolute` (resolves, but only on one machine), or `ok`.
 */
export function placementOf(docsDir: DocsDir, path: string): "ok" | "absolute" | "inside" {
  if (isPathInside(docsDir, resolve(docsDir, path))) return "inside";
  return isAbsolute(path) ? "absolute" : "ok";
}

/** The clone's directory on this machine. */
export function checkoutDir(docsDir: DocsDir, entry: Pick<RepoEntry, "path">): string {
  return resolve(docsDir, entry.path);
}

/** The service's code root on this machine: the clone, or its `subdir`. */
export function codeRoot(docsDir: DocsDir, entry: Pick<RepoEntry, "path" | "subdir">): string {
  const dir = checkoutDir(docsDir, entry);
  return entry.subdir === undefined ? dir : join(dir, entry.subdir);
}

/** The entry as the file spells it: required fields first, optional ones only when set. */
function entryRecord(entry: RepoEntry): Record<string, unknown> {
  return {
    remote: entry.remote,
    path: entry.path,
    ...(entry.subdir === undefined ? {} : { subdir: entry.subdir }),
    ...(entry.gherkinDir === undefined ? {} : { gherkinDir: entry.gherkinDir }),
    ...(entry.contracts === undefined ? {} : { contracts: entry.contracts }),
  };
}

/**
 * The registry's text with `entry` added at the end. `current` is the file as
 * it is (null when there is none) and must already have read as `loaded`: an
 * edit through the YAML document keeps every comment and every other entry
 * exactly as the people who wrote them spelled them.
 */
export function registryWith(current: string | null, entry: RepoEntry): string {
  const fresh = current === null || current.trim() === "";
  const doc = fresh ? new Document({}) : parseDocument(current);
  if (fresh) doc.commentBefore = HEADER;
  doc.set(entry.service, entryRecord(entry));
  return doc.toString();
}
