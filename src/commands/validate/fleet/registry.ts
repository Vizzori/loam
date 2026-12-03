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
 * registry. What `--base` cannot see is a branch that only deletes an entry:
 * no service target is in scope, and the landscape grades only the file's
 * own findings — the unscoped `--all` is what catches it.
 *
 * Read lazily and at most once: a `validate <FEAT>` run never asks.
 */
import { registryFindings, unregisteredFinding } from "../../../core/checkout/findings.js";
import { readRegistry, type RegistryRead } from "../../../core/checkout/registry.js";
import type { LoadedDoc } from "../../../core/c4/likec4.js";
import { elementService } from "../../../core/c4/resolve/service.js";
import type { DocsDir } from "../../../core/kernel/ids/dirs.js";
import type { ServiceEntry } from "../../../core/repo/entries.js";
import type { Finding, TargetReport } from "../../../core/vocabulary/report.js";
import { drawnSystems } from "./census.js";

export interface RegistryGrades {
  /** The registry file's own findings, for the landscape target. */
  fleet(land: LoadedDoc | null, declared: readonly ServiceEntry[]): Promise<Finding[]>;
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
    async fleet(land, declared) {
      const ids = new Set<string>(declared.map((entry) => entry.id));
      return registryFindings({ docsDir, read: await registry(), declared: ids, mapBound: mapServices(land, ids) });
    },
    async service(report) {
      if (report.kind !== "service" || report.id === bound) return report;
      const owed = unregisteredFinding(await registry(), report.id);
      if (owed !== null) report.findings.push(owed);
      return report;
    },
  };
}
