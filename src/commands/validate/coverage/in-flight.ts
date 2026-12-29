/**
 * Whether ANOTHER feature in flight covers an architecture object this one
 * draws.
 *
 * Two features over one new service both draw its box, because neither can
 * attach an edge without it, and one of them carries the requirement. The other
 * was told "no arch requirement covers it" about an obligation written, scenario
 * and all, in the directory beside it (a real fleet, 2026-12-30). The finding
 * stands: `c4.uncovered` asks what THIS merge leaves uncovered, and the other
 * feature may never land. Naming it tells the reader which of the two cases
 * they are looking at.
 *
 * BY SERVICE NAME, NEVER BY ID. A delta's ids are its own spelling, and two
 * deltas in flight may use one id for different services, so an id that matches
 * across them proves nothing. A service name is the one spelling that means the
 * same in both, and it is also the one the finding tells the author to write
 * (`./covers-after.ts`). An entry spelled any other way is not reported as
 * coverage: the message is then the one it always was.
 */
import { existsSync } from "node:fs";
import { coversEntries, type CoversEntry } from "../../../core/c4/arch.js";
import type { FleetContext } from "../../../core/fleet-context.js";
import type { DocsDir } from "../../../core/kernel/ids/dirs.js";
import { featureSpecPaths } from "../../../core/repo/paths.js";

/** The requirement of another feature that covers the object. */
export interface CoveredElsewhere {
  feature: string;
  /** Its document, relative to that feature's directory. */
  document: string;
}

/** One `Covers:` entry another feature's merge would land, and where it is written. */
interface OtherEntry extends CoveredElsewhere {
  entry: CoversEntry;
}

export interface OtherCovers {
  /** Who covers the element that stands for this service. */
  element(service: string): Promise<CoveredElsewhere | undefined>;
  /** Who covers the edge between these two services. */
  edge(source: string, target: string): Promise<CoveredElsewhere | undefined>;
}

/**
 * The `Covers:` lines of every other active feature, read at most once and only
 * when a finding asks. First feature by id answers.
 */
export function coversInFlight(docsDir: DocsDir, featureId: string, fleet: FleetContext): OtherCovers {
  let read: Promise<OtherEntry[]> | undefined;
  const find = async (matches: (entry: CoversEntry) => boolean): Promise<CoveredElsewhere | undefined> => {
    const hit = (await (read ??= otherEntries(docsDir, featureId, fleet))).find((o) => matches(o.entry));
    return hit === undefined ? undefined : { feature: hit.feature, document: hit.document };
  };
  return {
    element: (service) => find((c) => c.form === "element" && c.id === service),
    edge: (source, target) => find((c) => c.form === "edge" && c.source === source && c.target === target),
  };
}

async function otherEntries(docsDir: DocsDir, featureId: string, fleet: FleetContext): Promise<OtherEntry[]> {
  const out: OtherEntry[] = [];
  // In order, not at once: the first match is the answer, so the list has to be
  // the same on every run. The reads behind it are the context's memo.
  for (const feature of await fleet.listFeatures(docsDir)) {
    if (feature.id === featureId) continue;
    for (const service of feature.services) {
      const path = featureSpecPaths(feature.dir, service).archSpec;
      if (!existsSync(path)) continue;
      try {
        const reqs = await fleet.readRequirements(path);
        // ADDED and MODIFIED alone, as this feature's own lines are counted: a
        // quote of the living state merges nothing.
        const landing = reqs.filter((r) => r.kind === "ADDED" || r.kind === "MODIFIED");
        out.push(...coversEntries(landing).map((entry) => ({ entry, feature: feature.id, document: `specs/${service}/arch.spec.md` })));
      } catch {
        // Unreadable covers nothing. That feature's own gate names the file, and
        // this one must not fail for it.
      }
    }
  }
  return out;
}
