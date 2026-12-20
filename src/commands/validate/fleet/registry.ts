/**
 * The repository registry's place in a `validate` run: its own findings on the
 * landscape target, and `repo.unregistered` on each service target.
 *
 * Split in two because the subjects are. A bad entry, a clone placed inside
 * the docs repo, a name nothing declares — those are facts about
 * `architecture/repos.yaml`, the fleet's own file, and `--base` grades them
 * when a branch edits it (`../scope.ts`'s carried rows). A service with no
 * entry is a fact about that SERVICE, so it rides the service's target and a
 * branch that adds a service is graded on it whether or not it touched the
 * registry.
 *
 * One branch breaks that split: the one that edits the file. Creating it owes
 * every service an entry at once, and deleting an entry leaves its service
 * without one, and neither puts any service in scope — so `--base` was green
 * and main went red on the merge. When the file is among the changed paths, the
 * landscape target therefore carries `repo.unregistered` for every service the
 * run grades no target for.
 *
 * Read lazily and at most once: a `validate <FEAT>` run never asks.
 */
import { registryFindings, unregisteredFinding } from "../../../core/checkout/findings.js";
import { readRegistry, reposPath, type RegistryRead } from "../../../core/checkout/registry.js";
import type { LoadedDoc } from "../../../core/c4/likec4.js";
import { elementService } from "../../../core/c4/resolve/service.js";
import { touched, type ValidateScope } from "../../../core/diff/scope/changed-paths.js";
import { repoPath } from "../../../core/envelope/json.js";
import type { DocsDir } from "../../../core/kernel/ids/dirs.js";
import type { FeatureEntry, ServiceEntry } from "../../../core/repo/entries.js";
import type { Finding, TargetReport } from "../../../core/vocabulary/report.js";
import { drawnSystems } from "./census.js";

/** What the landscape target's half of the grade needs from the run. */
export interface FleetRegistryAsk {
  /** The parsed map, or null when the repo draws no fleet. */
  land: LoadedDoc | null;
  /** The run's FULL enumerations, whatever `--base` narrowed them to. */
  services: readonly ServiceEntry[];
  features: readonly FeatureEntry[];
  /** The `--base` narrowing, or null on an unscoped run. */
  scope: ValidateScope | null;
}

export interface RegistryGrades {
  /** What the landscape target carries: the file's own findings, and what `--base` would otherwise miss. */
  fleet(ask: FleetRegistryAsk): Promise<Finding[]>;
  /** The service target with `repo.unregistered` added when it is owed. */
  service(report: TargetReport): Promise<TargetReport>;
}

/**
 * The service ids the map stands for, in the map's own two ways of saying so:
 * an element bound with `metadata { service '<id>' }` at any depth, and a
 * drawn system answering by its title — the census `landscape.*` grades
 * (`./census.ts`), so "on the map" means one thing across the fleet target.
 * Null when there is no map to ask or it did not parse: `landscape.missing` /
 * `landscape.invalid` say so on the same target, and an empty set here would
 * convict every map-only entry of a typo.
 */
function mapServices(land: LoadedDoc | null, declared: ReadonlySet<string>): ReadonlySet<string> | null {
  if (land === null || land.errors.length > 0) return null;
  const bound = land.elements.flatMap((element) => (element.service === undefined ? [] : [element.service]));
  return new Set<string>([...bound, ...drawnSystems(land.elements, declared).map(elementService)]);
}

/**
 * `bound` is the invoking repo's own service. Its target gets no
 * `repo.unregistered`: a service repo's CI grading itself must not go red over
 * an entry only the docs repo can add, and nothing in that repository could
 * fix it. Run from the docs repo, which is bound to none, every service is asked.
 */
export function registryGrades(docsDir: DocsDir, bound: string | undefined): RegistryGrades {
  let read: Promise<RegistryRead> | undefined;
  const registry = (): Promise<RegistryRead> => (read ??= readRegistry(docsDir));
  return {
    async fleet({ land, services, features, scope }) {
      const living = new Set<string>(services.map((entry) => entry.id));
      const declared = new Set<string>([...living, ...features.flatMap((feature) => feature.services)]);
      const own = registryFindings({ docsDir, read: await registry(), declared, mapBound: mapServices(land, living) });
      if (scope === null || !touched(scope, repoPath(docsDir, reposPath(docsDir)))) return own;
      const graded = new Set<string>(scope.services.map((entry) => entry.id));
      for (const id of living) {
        if (graded.has(id) || id === bound) continue;
        const owed = unregisteredFinding(await registry(), id);
        if (owed !== null) own.push(owed);
      }
      return own;
    },
    async service(report) {
      if (report.kind !== "service" || report.id === bound) return report;
      // A name no directory answers to is owed no entry: told to register it,
      // the reader would write the misspelling down a second time.
      if (report.findings.some((finding) => finding.code === "service.unknown")) return report;
      const owed = unregisteredFinding(await registry(), report.id);
      if (owed !== null) report.findings.push(owed);
      return report;
    },
  };
}
