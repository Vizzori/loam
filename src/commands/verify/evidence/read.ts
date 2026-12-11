/**
 * A report file as an artifact: resolved, read, digested, parsed — the
 * plumbing `--results` and `--contract-results` share, extracted from
 * `../results.ts` when the contract path became its second consumer. One
 * spelling on purpose: the two flags must agree byte-for-byte about what "the
 * file loam read" means, because both pins end up on the same record making
 * the same promise.
 *
 * `repoDir` is set in federated mode, and there the report must be a file
 * INSIDE the repository being attested, resolved by the same rules as evidence
 * (`portablePathOf` then `resolveInside`): an attestation says "at this
 * commit, in this repository", and a report living somewhere else answers for
 * a run nobody standing here can find. The legacy all-at-once form binds to no
 * repository at all, so it takes the path as spelled — its looser contract,
 * unchanged.
 *
 * Every refusal is `answers-unreadable` with the failing fact named — a path
 * that is a directory arrives here as the read's own EISDIR, a file that is
 * not UTF-8 is refused by name rather than parsed through U+FFFD substitution
 * (JSON.parse's "unexpected token" over bytes nobody wrote is a message that
 * sends the caller hunting a typo that is not there), and broken JSON carries
 * the parser's message. Never `internal`: the file is the caller's, so the
 * refusal must name the file.
 */
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { isPathInside, resolvePortableFileInside } from "../../../core/kernel/path-safety.js";

export type ReportArtifactRead =
  | {
      ok: true;
      /** The path as the caller spelled it — what goes on the record. */
      spelled: string;
      /** Full sha256 of the exact bytes read. */
      digest: string;
      /** ISO-8601 mtime of the report file. */
      mtime: string;
      /** The parsed JSON document, for the format reader to grade. */
      doc: unknown;
    }
  | { ok: false; code: "answers-unreadable"; message: string };

/**
 * `shapes` is the sentence naming what the flag accepts, appended when the file
 * is not JSON at all. A JUnit XML report handed to `--results` used to die
 * with the parser's own "Unexpected token '<' … is not valid JSON" — true, and
 * no help to somebody whose runner speaks XML: the refusal has to say which
 * shapes ARE read, because one of them exists precisely for that runner.
 */
export async function readReportArtifact(
  spelled: string,
  repoDir: string | undefined,
  label: string,
  shapes: string,
): Promise<ReportArtifactRead> {
  const refuse = (message: string): ReportArtifactRead => ({ ok: false, code: "answers-unreadable", message });
  let path: string;
  if (repoDir === undefined) {
    path = resolve(process.cwd(), spelled);
  } else {
    try {
      path = resolvePortableFileInside(repoDir, spelled, label);
    } catch (err) {
      return refuse(misplaced(spelled, repoDir, err instanceof Error ? err.message : String(err)));
    }
  }

  let bytes: Buffer;
  let mtime: Date;
  try {
    bytes = await readFile(path);
    mtime = (await stat(path)).mtime;
  } catch (err) {
    return refuse(`Cannot read ${spelled} as a ${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isUtf8(bytes)) {
    return refuse(`Cannot read ${spelled} as a ${label}: the file is not valid UTF-8`);
  }
  let doc: unknown;
  const text = bytes.toString("utf8");
  try {
    doc = JSON.parse(text);
  } catch (err) {
    const what = text.trimStart().startsWith("<") ? "it is XML (a JUnit report?), not JSON" : "it is not JSON";
    return refuse(
      `Cannot read ${spelled} as a ${label}: ${what} (${err instanceof Error ? err.message : String(err)}). ${shapes}`,
    );
  }
  return {
    ok: true,
    spelled,
    digest: createHash("sha256").update(bytes).digest("hex"),
    mtime: mtime.toISOString(),
    doc,
  };
}

/**
 * Which problem a refused federated report path has, said in the caller's
 * terms. Path safety refuses `./build/r.json` (a file inside the repository,
 * spelled with ./) and `../outside/r.json` (a file that really is outside)
 * with the same spelling rule, and a walk could not tell which one it had. The
 * path is read the way the caller's shell meant it — against the working
 * directory — then either re-spelled relative to the repo root or named as
 * outside it. A spelling that is already canonical keeps path safety's own
 * reason (a symlink that leaves the repository, say).
 */
function misplaced(spelled: string, repoDir: string, why: string): string {
  const meant = resolve(process.cwd(), spelled);
  const asRepo = relative(repoDir, meant).split(sep).join("/");
  const head = `Cannot answer from ${spelled}: `;
  if (!isPathInside(repoDir, meant)) {
    return (
      head +
      `${meant} is outside ${repoDir}, the repository this attestation binds to. A federated attestation ` +
      "rests on a report inside it — write or copy the report there (build/reports/, say) and give its path " +
      `relative to the repo root; the record pins its sha256 (${why}).`
    );
  }
  if (asRepo !== "" && asRepo !== spelled) {
    return (
      head +
      `a report path is spelled relative to the repo root ${repoDir}, with forward slashes and no ./ or .. ` +
      `segments — pass it as ${asRepo} (${why}).`
    );
  }
  return (
    head +
    `${why}. A federated attestation rests on a report inside the repository it attests — give the path ` +
    "relative to the repo root."
  );
}
