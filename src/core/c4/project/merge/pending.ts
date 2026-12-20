/**
 * The features in flight a delta's merge has to be stacked on — found from the
 * delta itself, before a byte is merged.
 *
 * A delta draws the elements its additions touch, and the ones the living map
 * already holds are plain context: the merge copies none of them, and every
 * edge to one lands beside the element it names. An element the map does NOT
 * hold is context of a different kind when another feature in flight is the
 * one introducing it — feature B calling a service feature A adds. That is an
 * ORDERING dependency, the element-level twin of `c4-api.op-pending`, and the
 * gate used to grade it as a broken delta: the preview merged B onto the living
 * map alone, the edge named an element the map did not have, and the author
 * read `delta.merge-refused` (an error) blaming "untagged context" while the
 * same position one axis over — an operation A defines — earned a warning.
 * Every flow B drew went ungraded with it (a real fleet, 2026-12-11).
 *
 * The answer is the one an ordering asks for: merge A first. `inFlightStack`
 * says which features that is, dependencies before dependants, and
 * `stackedMapText` merges them onto the living map with the archive's own
 * `planLandscapeMerge` — so B is graded against the map A's archive will leave,
 * and `core/coherence/specification/unmerged.ts` files the ordering as
 * `delta.element-pending`. The archive refuses B on that finding until A has
 * really archived: a preview stacked on a merge that has not happened is a
 * grading aid, never permission to land an edge into nothing.
 *
 * ONLY A NEW TOP-LEVEL ELEMENT COUNTS. An absent element under a top-level one
 * the map already holds is interior, and the merge routes interior into that
 * service's model, where a stacked map would not hold it either; such a delta
 * reads exactly as it did. Keeping the test to the top level is also what keeps
 * the scan free on an ordinary delta: one drawing only elements the map holds
 * loads no other feature's delta at all. One drawing an element the map lacks
 * (a typo, or a legacy delta spelling a living service under its own
 * identifier) reads the other deltas' TEXT, and parses only those that spell the
 * missing element's top-level id — a word scan is a superset of a declaration.
 *
 * The stack carries MODELS as well as the map. A service a stacked feature
 * introduces lands on the map as one box, and its interior goes into the model
 * the archive creates for it; an edge this feature draws into that interior
 * routes into the same model, so a stack that kept the map alone refused an
 * edge the real order of archives merges cleanly.
 */
import { readFile } from "node:fs/promises";
import { createdServiceModels } from "../../service-model/created/models.js";
import { spliceModel } from "../../splice/model/merge.js";
import { loadFile, type Elem, type LoadedDoc } from "../../likec4.js";
import type { ExtendingModel } from "../../splice/contract.js";
import { planLandscapeMerge } from "../../splice/landscape-merge.js";
import type { ProjectDocument } from "../../splice/vocabulary/undeclared.js";
import { inOrder } from "../../../kernel/concurrency.js";
import { decodeDocument } from "../../../kernel/document-bytes.js";
import { properAncestorIds } from "../../../kernel/ids/fqn/ancestors.js";
import type { DocsDir, FeatureDir } from "../../../kernel/ids/dirs.js";
import { featurePaths } from "../../../repo/paths.js";
import { listFeatures } from "../../../repo/repo.js";

/** One element a delta draws that only another feature in flight introduces. */
export interface PendingElement {
  /** The element's id, as the delta spells it. */
  id: string;
  /** The feature in flight whose delta introduces it. */
  featureId: string;
}

/** A feature merged ahead of the one being previewed. */
export interface StackedFeature {
  id: string;
  dir: FeatureDir;
  delta: LoadedDoc;
}

/** What a delta waits on, and the order the preview merges it in. */
export interface InFlightStack {
  /** The elements this delta draws that the map lacks and a feature in flight introduces. */
  pending: PendingElement[];
  /** Every feature merged first — dependencies before dependants, each once. */
  order: StackedFeature[];
  /**
   * The features this order cannot be built around, because each draws an
   * element only THIS feature introduces while this one waits on them: no
   * order of archives merges either. Empty when there is none.
   */
  cycle: string[];
}

/**
 * The ids a delta introduces: every element tagged with its feature, and every
 * element nested inside one — the merge carries a tagged block whole, so an
 * untagged child is as new as its parent.
 */
export function introducedIds(elements: readonly Elem[], featureId: string): Set<string> {
  const tagged = new Set(elements.filter((e) => e.tags.includes(featureId)).map((e) => e.id));
  return new Set(elements.filter((e) => tagged.has(e.id) || properAncestorIds(e.id).some((a) => tagged.has(a))).map((e) => e.id));
}

/**
 * The context elements a delta draws under a top-level element the living map
 * does not hold — the only ones another feature's merge could put there. In
 * declaration order, each once.
 */
export function absentContext(elements: readonly Elem[], featureId: string, mapIds: ReadonlySet<string>): string[] {
  const own = introducedIds(elements, featureId);
  return elements.filter((e) => !own.has(e.id) && !mapIds.has(topOf(e.id))).map((e) => e.id);
}

export interface InFlightStackRequest {
  docsDir: DocsDir;
  featureId: string;
  delta: LoadedDoc;
  /** The living landscape's parsed elements, asked for only when the delta draws an element whose top it may lack. */
  mapElements: () => Promise<readonly Elem[]>;
  /** The caller's memoised LikeC4 read (`MergePreviewRequest.load`). */
  load?: (path: string) => Promise<LoadedDoc>;
}

/**
 * The features in flight this delta's merge must be stacked on, or undefined
 * when it draws nothing only one of them introduces. An element two features
 * introduce goes to the first by id — one name to archive first is enough to
 * make progress, as `activeOpAdditions` decides for operations (`loam
 * dependencies` lists both, since both orders are real). Each feature is
 * stacked once; one that waits on THIS feature is a `cycle`, and the merge
 * that cannot be built around it is refused on its own reason.
 */
export async function inFlightStack(req: InFlightStackRequest): Promise<InFlightStack | undefined> {
  const own = introducedIds(req.delta.elements, req.featureId);
  if (req.delta.elements.every((e) => own.has(e.id))) return undefined;
  let mapElements: readonly Elem[];
  try {
    mapElements = await req.mapElements();
  } catch {
    // A map nobody can read is `landscape.invalid`'s to report, and nothing
    // stacks on it: the preview refuses on its own reading, as it always did.
    return undefined;
  }
  const mapIds = new Set(mapElements.map((e) => e.id));
  const wanted = absentContext(req.delta.elements, req.featureId, mapIds);
  if (wanted.length === 0) return undefined;

  const providerOf = await providers(req);
  const pending: PendingElement[] = [];
  for (const id of wanted) {
    const provider = await providerOf(id);
    if (provider !== undefined) pending.push({ id, featureId: provider.id });
  }
  if (pending.length === 0) return undefined;

  const order: StackedFeature[] = [];
  const cycle: string[] = [];
  const seen = new Set<string>([req.featureId]);
  // Sequential on purpose: each step decides what the next one reads, and the
  // stack's order is the answer.
  const visit = async (feature: Pick<StackedFeature, "id" | "delta">): Promise<void> => {
    const needs = absentContext(feature.delta.elements, feature.id, mapIds);
    if (feature.id !== req.featureId && needs.some((id) => own.has(id))) cycle.push(feature.id);
    for (const id of needs) {
      const provider = await providerOf(id);
      if (provider === undefined || seen.has(provider.id)) continue;
      seen.add(provider.id);
      await visit(provider);
      order.push({ id: provider.id, dir: provider.dir, delta: provider.delta });
    }
  };
  await visit({ id: req.featureId, delta: req.delta });
  return { pending, order, cycle };
}

/**
 * Who introduces an element, asked of the other features in flight — whose
 * delta TEXTS are read once, and parsed only when one spells the element's
 * top-level id. Parsed deltas are kept for the next question.
 */
async function providers(req: InFlightStackRequest): Promise<(id: string) => Promise<StackedFeature | undefined>> {
  const load = req.load ?? loadFile;
  const features = (await listFeatures(req.docsDir)).filter((f) => f.id !== req.featureId && f.has.delta);
  const texts = await inOrder(features, (f) => readFile(featurePaths(f.dir).delta, "utf8").catch(() => ""));
  const parsed = new Map<string, Promise<(StackedFeature & { introduces: Set<string> }) | undefined>>();
  const parse = (i: number) => {
    const f = features[i]!;
    let doc = parsed.get(f.id);
    if (doc === undefined) {
      // A delta that does not parse introduces nothing anybody can stack on;
      // its own `delta.invalid` says so.
      doc = load(featurePaths(f.dir).delta).then((delta) =>
        delta.errors.length > 0 ? undefined : { id: f.id, dir: f.dir, delta, introduces: introducedIds(delta.elements, f.id) },
      );
      parsed.set(f.id, doc);
    }
    return doc;
  };
  return async (id) => {
    const spelled = new RegExp(`(?<![\\w-])${topOf(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
    const candidates = texts.flatMap((text, i) => (spelled.test(text) ? [i] : []));
    const docs = await inOrder(candidates, parse);
    const provider = docs.find((d) => d?.introduces.has(id));
    return provider === undefined ? undefined : { id: provider.id, dir: provider.dir, delta: provider.delta };
  };
}

export interface StackRequest {
  docsDir: DocsDir;
  /** The living landscape, as authored. */
  landscapeText: string;
  /** The living landscape's parsed elements — what a stacked feature's created models are decided against. */
  mapElements: readonly Elem[];
  /** As on `MergePreviewRequest`: present, every stacked merge routes interior exactly as the archive will. */
  models?: readonly ExtendingModel[];
  projectDocuments?: () => Promise<readonly ProjectDocument[]>;
}

/** The stack, merged — or which merge in it was refused, and why. */
export type Stacked =
  | {
      kind: "stacked";
      landscapeText: string;
      /** The fleet's models as the stack leaves them — routed interior spliced in, created ones added. Absent when the request named none. */
      models?: ExtendingModel[];
    }
  | { kind: "refused"; featureId: string; reason: string };

/**
 * The living map, and the models beside it, with every stacked feature merged
 * in order — each with the archive's own merge, onto what the ones before it
 * left. A refused merge stops the stack and is named: it may be that feature's
 * own refusal, or only this ORDER's, and the reader cannot grade over either.
 */
export async function stackedMap(req: StackRequest, order: readonly StackedFeature[]): Promise<Stacked> {
  let landscapeText = req.landscapeText;
  const models = req.models === undefined ? undefined : new Map(req.models.map((m) => [m.path, m]));
  for (const feature of order) {
    const newEls = feature.delta.elements.filter((e) => e.tags.includes(feature.id));
    try {
      const created =
        models === undefined
          ? []
          : await createdServiceModels({ docsDir: req.docsDir, featureDir: feature.dir, featureId: feature.id, drawn: [...req.mapElements, ...newEls] });
      const deltaPath = featurePaths(feature.dir).delta;
      const deltaText = decodeDocument(await readFile(deltaPath), deltaPath);
      const deltaKindTags = feature.delta.specification?.relationshipKindTags ?? {};
      const plan = await planLandscapeMerge({
        landscapeText,
        deltaText,
        deltaElements: feature.delta.elements,
        newEls,
        newRels: feature.delta.relationships.filter((r) => r.tags.includes(feature.id)),
        featureId: feature.id,
        deltaKindTags,
        ...(models === undefined ? {} : { models: [...models.values(), ...created] }),
        ...(req.projectDocuments === undefined ? {} : { projectDocuments: req.projectDocuments }),
        undeclared: "report",
      });
      landscapeText = plan.content ?? landscapeText;
      for (const m of created) models?.set(m.path, m);
      for (const additions of plan.models) {
        models?.set(additions.model.path, { ...additions.model, text: spliceModel({ additions, deltaText, featureId: feature.id, deltaKindTags }) });
      }
    } catch (err) {
      return { kind: "refused", featureId: feature.id, reason: err instanceof Error ? err.message : String(err) };
    }
  }
  return { kind: "stacked", landscapeText, ...(models === undefined ? {} : { models: [...models.values()] }) };
}

/** The top-level element an id nests under — the id itself at the top. */
function topOf(id: string): string {
  return properAncestorIds(id).at(-1) ?? id;
}
