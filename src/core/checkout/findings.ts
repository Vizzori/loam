/**
 * What `loam validate` says about the registry — the committed facts only.
 *
 * Every finding here is about `architecture/repos.yaml` as it is written, and
 * none is about what is cloned on the machine running the check: a CI job that
 * checks out only the docs repo must reach the same verdict as a laptop with
 * every service beside it. Whether a clone is present is `probe.ts`'s question,
 * asked by `loam repo list` and `loam doctor`.
 *
 * The rule at the centre is `repo.unregistered`: once the registry exists,
 * a service declared under `services/` without an entry is an ERROR. "Once it
 * exists" is the whole of the switch — a fleet with no registry is graded
 * exactly as before, which is what keeps every existing fleet, the example
 * fleet and the single-repo trial green on upgrade.
 */
import { type DocsDir } from "../kernel/ids/dirs.js";
import type { Finding, FindingLocation } from "../vocabulary/report.js";
import { placementOf, registryNames, REPOS_FILE, type RegistryRead } from "./registry.js";

const AT: FindingLocation[] = [{ path: REPOS_FILE, role: "primary" }];

/** What the fleet-level grade needs: the registry read, and the two sets that declare a service. */
export interface RegistryGradeInput {
  docsDir: DocsDir;
  read: RegistryRead;
  /**
   * Every service the docs repo holds documents for: each one under
   * `services/`, at any depth, and each one a feature in flight carries a
   * `specs/<id>/` for. The second half is what a service being introduced has
   * until its feature archives, and registering it early is not a typo.
   */
  declared: ReadonlySet<string>;
  /**
   * Every service id the fleet map stands for — an element bound with
   * `metadata { service '<id>' }`, or a drawn system answering by its title —
   * or null when the map could not be read, which makes "nothing declares it"
   * unknowable for an entry with no directory, so `repo.undeclared` stays
   * silent rather than guess.
   */
  mapBound: ReadonlySet<string> | null;
}

/**
 * The registry's own findings — the file and its entries — for the landscape
 * target, which is the fleet's own subject. `repo.unregistered` is not here:
 * it belongs to the service it names (`unregisteredFinding`), and which target
 * carries it is the run's to decide (`commands/validate/fleet/registry.ts`).
 */
export function registryFindings(input: RegistryGradeInput): Finding[] {
  const { docsDir, read, declared, mapBound } = input;
  if (read.kind === "absent") return [];
  if (read.kind === "invalid") {
    return [{
      severity: "error",
      code: "repo.registry-invalid",
      message: `${REPOS_FILE} cannot be read: ${read.problem} — no service's repository can be resolved until it parses, and every one is owed an entry while the file exists. Fix the file, or delete it to switch the registry off.`,
      locations: AT,
    }];
  }
  const findings: Finding[] = read.problems.map((p) => ({
    severity: "error",
    code: "repo.entry-invalid",
    subject: p.key,
    message: `${REPOS_FILE}: ${p.problem}.`,
    locations: AT,
  }));
  for (const entry of read.entries) {
    const placement = placementOf(docsDir, entry.path);
    if (placement === "inside") {
      findings.push({
        severity: "error",
        code: "repo.path-inside",
        subject: entry.service,
        message:
          `${REPOS_FILE}: '${entry.service}' is placed at ${entry.path}, inside the docs repo. A clone there is either committed into it or ignored by it, ` +
          `and an ignored one is invisible to ripgrep — and so to every agent's code search. Put the clone beside the docs repo (e.g. ../${entry.service}).`,
        locations: AT,
      });
    } else if (placement === "absolute") {
      findings.push({
        severity: "warn",
        code: "repo.path-absolute",
        subject: entry.service,
        message: `${REPOS_FILE}: '${entry.service}' is placed at the absolute path ${entry.path}, which exists on one machine; the file is committed. Write it relative to the docs repo (e.g. ../${entry.service}).`,
        locations: AT,
      });
    }
    // Bound on the map, or carried by a feature, without a directory yet is the
    // normal order — register, then adopt or archive — so only a name NOTHING
    // declares is the typo case.
    if (mapBound !== null && !declared.has(entry.service) && !mapBound.has(entry.service)) {
      findings.push({
        severity: "warn",
        code: "repo.undeclared",
        subject: entry.service,
        message: `${REPOS_FILE} registers '${entry.service}', which is neither a directory under services/, nor carried by a feature in flight, nor bound by any element on the fleet map — a typo, or a service that was renamed or removed.`,
        locations: AT,
      });
    }
  }
  return findings;
}

/**
 * `repo.unregistered` for one declared service, or null. Null whenever the
 * registry cannot say — absent (the switch is off) or unreadable (already
 * `repo.registry-invalid`, once) — and when it names the service even in an
 * entry it could not use, which `repo.entry-invalid` already reports.
 */
export function unregisteredFinding(read: RegistryRead, service: string): Finding | null {
  if (read.kind !== "loaded" || registryNames(read, service)) return null;
  return {
    severity: "error",
    code: "repo.unregistered",
    subject: service,
    message:
      `'${service}' has no entry in ${REPOS_FILE} — while that file exists, every service under services/ names the repository its code lives in. ` +
      `Run \`loam repo add ${service} --remote <git-url>\`.`,
    locations: AT,
  };
}
