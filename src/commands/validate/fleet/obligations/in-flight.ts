/**
 * Which declared obligations a feature in flight would place on the fleet map.
 *
 * An obligation is declared in `architecture/obligations.yaml` directly, under
 * review, and never through a feature, so one introduced together with the
 * change it governs is declared before anything living carries it.
 * `obligation.unapplied` is right about the map then, and used to explain it as
 * "a decision that was reversed" or "one nobody has placed yet", neither of
 * which was so (a real fleet, 2026-12-30: seven of seven waited for one
 * feature, and the vocabulary carried a comment telling readers to ignore the
 * warning).
 *
 * WHAT THE MERGE LANDS, NOT WHAT THE DELTA SAYS. A tag in `delta.likec4` is not
 * yet a tag on the map: the archive routes a new service's interior into that
 * service's own model, and this axis reads the map alone, so an obligation
 * tagged on a container only is as unapplied after the archive as before it.
 * On the fleet above 20 of 21 tagged objects were of that kind, and counting
 * them would have promised an application the archive does not make. So each
 * feature is read through the archive's own merge preview, with its flows and
 * topology beside it, and asked by the same `taggedObjects` the living map is.
 *
 * A preview that cannot be had proves nothing and names nobody: the refusal is
 * that feature's own finding.
 */
import { extendingModels } from "../../../../core/c4/service-model/fleet/extending.js";
import { stageMergedProject } from "../../../../core/c4/project/staged.js";
import { featureDeployments } from "../../../../core/deployment/delta.js";
import type { FleetContext } from "../../../../core/fleet-context.js";
import type { DocsDir } from "../../../../core/kernel/ids/dirs.js";
import { OBLIGATION_TAG_PREFIX } from "../../../../core/obligations/obligations.js";
import type { FeatureEntry } from "../../../../core/repo/entries.js";
import { featurePaths } from "../../../../core/repo/paths.js";
import { featureFlows, USECASE_SUBDIR } from "../../../../core/usecases/delta/flows.js";
import { taggedObjects } from "./applied.js";

/** One feature in flight, and the obligations its archive would apply. */
export interface PlacedInFlight {
  feature: string;
  obligations: string[];
}

export interface PlacedRequest {
  docsDir: DocsDir;
  /** The declared obligations nothing on the living map carries. */
  unapplied: readonly string[];
  /** The enumerated fleet, as `taggedObjects` resolves the living map with it. */
  known: ReadonlySet<string>;
  fleet: FleetContext;
}

/**
 * The features that place them, by id, each obligation under the first feature
 * that does — one name is enough to know it is waiting.
 *
 * One feature at a time and no further than the last unplaced obligation,
 * because a preview is a LikeC4 workspace. A feature whose documents spell none
 * of the tags is not previewed at all.
 */
export async function placedInFlight(req: PlacedRequest): Promise<PlacedInFlight[]> {
  const left = new Set(req.unapplied);
  const out: PlacedInFlight[] = [];
  for (const feature of await req.fleet.listFeatures(req.docsDir)) {
    if (left.size === 0) break;
    const carried = await landedObligations(feature, left, req);
    const obligations = [...left].filter((id) => carried.has(id)).sort();
    if (obligations.length === 0) continue;
    for (const id of obligations) left.delete(id);
    out.push({ feature: feature.id, obligations });
  }
  return out;
}

/** Every obligation the map would carry once this feature's merge has landed. */
async function landedObligations(feature: FeatureEntry, wanted: ReadonlySet<string>, req: PlacedRequest): Promise<ReadonlySet<string>> {
  const documents = [
    ...(await featureFlows(feature.dir)).map((flow) => ({ rel: `${USECASE_SUBDIR}/${flow.rel}`, path: flow.path })),
    ...(await featureDeployments(feature.dir)),
  ];
  const paths = [...(feature.has.delta ? [featurePaths(feature.dir).delta] : []), ...documents.map((d) => d.path)];
  // An unreadable document spells nothing; its own gate reports it.
  const texts = await Promise.all(paths.map((path) => req.fleet.readText(path).catch(() => "")));
  if (![...wanted].some((id) => texts.some((text) => text.includes(`#${OBLIGATION_TAG_PREFIX}${id}`)))) return new Set();
  const staged = await stageMergedProject({
    docsDir: req.docsDir,
    featureDir: feature.dir,
    featureId: feature.id,
    documents,
    load: (path) => req.fleet.loadLikeC4(path),
    models: await extendingModels(req.docsDir, req.fleet),
  });
  if (staged.kind !== "read") return new Set();
  const known = new Set([...req.known, ...feature.services]);
  return new Set(taggedObjects(staged.doc, known).map((t) => t.obligation));
}

/**
 * The sentence `obligation.unapplied` says. The two explanations it always
 * offered are kept for the obligations nobody places, and for those alone.
 */
export function unappliedMessage(unapplied: readonly string[], placed: readonly PlacedInFlight[]): string {
  const waiting = new Set(placed.flatMap((p) => p.obligations));
  const nobody = unapplied.filter((id) => !waiting.has(id));
  const head = `landscape: ${unapplied.length} declared obligation(s) that no \`#${OBLIGATION_TAG_PREFIX}\` tag applies anywhere on the fleet map — `;
  const reversed = "either a decision that was reversed and left its word behind, or one nobody has placed yet. ";
  const remedy = "Tag the elements and edges it governs, or drop the declaration; a vocabulary is worth what cites it.";
  if (placed.length === 0) return head + reversed + remedy;
  const features = placed.map((p) => `${p.feature} (${p.obligations.join(", ")})`).join(", ");
  const inFlight = `in flight, and applied once archived: ${features}. `;
  if (nobody.length === 0) return `${head}all of them ${inFlight}Nothing to tag here until then.`;
  return `${head}${waiting.size} ${inFlight}The other ${nobody.length} (${nobody.join(", ")}): ${reversed}${remedy}`;
}
