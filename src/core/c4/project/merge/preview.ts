/**
 * What this feature's C4 merge would leave the map saying, computed before
 * anything is written — the merge PREVIEW every feature-side gate grades a
 * document against.
 *
 * It was the second half of `../staged.ts` while staging was its only reader.
 * The phases are distinct and so are their readers: the preview is a pure
 * question about the archive's merge (texts in; the merged landscape, and the
 * service models it routes interior into, out), while the staging copies a tree
 * and parses it. That module's header carries
 * the WHY of grading against the post-merge corpus; this one carries why the
 * preview is the archive's own merge and not a second opinion beside it.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { loadFile, type Elem, type LoadedDoc } from "../../likec4.js";
import { createdServiceModels } from "../../service-model/created/models.js";
import { UndeclaredNamesError, type ExtendingModel, type KindTags, type LandscapePlan } from "../../splice/contract.js";
import { planLandscapeMerge } from "../../splice/landscape-merge.js";
import { spliceModel } from "../../splice/model/merge.js";
import type { ProjectDocument, UndeclaredName } from "../../splice/vocabulary/undeclared.js";
import { decodeDocument } from "../../../kernel/document-bytes.js";
import type { DocsDir, FeatureDir } from "../../../kernel/ids/dirs.js";
import { featurePaths, landscapePath } from "../../../repo/paths.js";
import { inFlightStack, stackedMap, type PendingElement } from "./pending.js";

/** What the merge preview is computed from: the feature, and what the caller already holds. */
export interface MergePreviewRequest {
  docsDir: DocsDir;
  featureDir: FeatureDir;
  /** The feature's id — the tag that selects the delta's own additions. */
  featureId: string;
  /**
   * The caller's memoised LikeC4 read, when it has one. Only `delta.likec4`
   * goes through it, and only to compute the merge preview — but a caller
   * inside `featureCoherence` has already loaded that exact document, and
   * loading one spins a fresh Langium workspace, which
   * `core/coherence/coherence.ts` calls the dominant per-feature cost.
   */
  load?: (path: string) => Promise<LoadedDoc>;
  /**
   * The fleet's extending models — the SAME list `loam archive` merges with.
   * The merge routes a nested addition into the model that owns that service's
   * interior, so a preview computed without this list holds interior the
   * archive will put somewhere else, and every gate resting on the preview
   * grades a map that will never exist (verification 2026-09-04, review C).
   *
   * Optional because it must be INJECTED rather than read here: the shape scan
   * that decides which models extend the map lives in
   * `../service-model/shape.ts`, and that package imports this one — reading it
   * from here would be a package cycle. The reader is
   * `../service-model/fleet/extending.ts`, one level below that scan, and both
   * shipped callers fill this in from it: `core/delta/delta.ts` for the
   * use-case overlay, `core/coherence/coherence.ts` for the deployment one.
   * Omitted, the preview is the pre-routing one — the behaviour every caller
   * had before this field existed, and what a fleet whose models all stand
   * alone gets either way.
   */
  models?: readonly ExtendingModel[];
  /**
   * The `architecture/` project's documents other than the landscape — what
   * the archive proves a routed model beside, so a kind or tag one of them
   * declares serves what the merge routes into that model
   * (`LandscapeMergeRequest.projectDocuments`). A thunk, asked only when the
   * landscape and the models alone leave a name undeclared.
   *
   * INJECTED, as `models` is, and for the same kind of reason: the reader is
   * `projectDocumentsBesideMap` in `../architecture.ts`, and that package
   * imports this one (`../staged.ts` stages this preview), so reading it from
   * here would be a package cycle. `stageMergedProject` fills it in itself, and
   * the two callers that ask this module directly — `core/coherence/specification/`
   * and `core/usecases/delta/service/` — pass the same reader. Omitted, nothing
   * else is read, and a name only such a document declares is reported against
   * the landscape alone: a different `missing` and a different refusal message,
   * never a different map.
   */
  projectDocuments?: () => Promise<readonly ProjectDocument[]>;
}

/**
 * The features in flight this preview was merged on top of, because the delta
 * draws an element only they introduce (`./pending.ts`). Present on every arm
 * a stacked preview can end in, so a reader files the ordering whatever the
 * merge then said.
 */
export interface InFlight {
  /** The elements the delta draws that the living map lacks, each with the feature that introduces it. */
  pending: readonly PendingElement[];
  /** Every feature merged first, in the order the archives must run. */
  after: readonly string[];
  /**
   * Present when one of those merges was refused, stacked in that order: the
   * preview is then the living map alone, which is not the map this feature
   * will land on, so nothing drawn over it says anything about this feature.
   */
  refused?: { featureId: string; reason: string };
  /**
   * The features that wait on THIS one while it waits on them — no order of
   * archives merges either (`./pending.ts`). Empty when there is none.
   */
  cycle: readonly string[];
}

/** What the landscape looks like after this feature's C4 delta is spliced in. */
export type MergedLandscape =
  /**
   * Nothing reaches the map — the delta adds nothing, or there is none, or
   * every addition is routed into a model — and the living landscape stands.
   * `missing` as on `failed`, for what a routed model lacks.
   */
  | { kind: "living"; missing?: readonly UndeclaredName[]; inFlight?: InFlight }
  /** The merge preview, as authored bytes — with `missing` as on `failed`, for what a routed model lacks. */
  | { kind: "merged"; content: string; missing?: readonly UndeclaredName[]; inFlight?: InFlight }
  /** The merge could not be computed; `planLandscape` owns the refusal and says why. */
  | {
      kind: "failed";
      reason: string;
      /**
       * Present when the merge refused because its additions use specification
       * names a document it writes does not declare — the one refusal a feature
       * gate files as a finding of its own (`core/coherence/specification/`).
       */
      missing?: readonly UndeclaredName[];
      inFlight?: InFlight;
    };

/**
 * The merge preview, computed with the SAME function `loam archive` commits
 * with.
 *
 * Reusing `planLandscapeMerge` rather than approximating it is what makes this
 * an answer about the archive rather than a second opinion beside it: an
 * element placed differently, a tag stripped differently, or a splice refused
 * there and allowed here would be a document graded against a map the merge
 * never writes.
 *
 * THE PARITY IS THE MERGE, NOT THE WHOLE GATE, and the two places the sides
 * differ are worth naming rather than leaving for a reader to discover.
 *
 * The first changes no verdict. `planLandscape` runs one check BEFORE it
 * computes the merge and this does not: a delta declaring the feature tag on a
 * specification KIND is refused there, because every element of that kind
 * inherits the tag and the merge would splice the whole document. Such a delta
 * reaches `newEls` here unfiltered, so the preview this grades against is one
 * the archive would never write — but that archive refuses either way, before
 * anything is written.
 *
 * The second changed every verdict about a fleet with extending models, and is
 * why `models` is on the request at all. `planLandscape` names the fleet's
 * extending models, so a nested addition is ROUTED into the model that owns
 * that service's interior and never reaches the map; a request that omits them
 * previews a map holding interior the archive will put somewhere else. A
 * feature-local `usecases/<x>.likec4` whose hop names `<service-fqn>.<container>`
 * then resolved in the preview, passed `usecase.flow-invalid` — the gate whose
 * own message is "the archive would land an architecture/ nothing has checked",
 * and which `--approve` cannot override — and was copied verbatim into
 * `architecture/`, where it resolves against nothing and takes the whole fleet
 * map down (verification 2026-09-04, review C; SCHEMA names that outcome as the
 * thing that must not happen). A caller that leaves `models` out is asking for
 * the pre-routing preview, and gets exactly the answers it got before.
 *
 * A throw is `failed` rather than propagated. Every `LandscapeSpliceError` this
 * can raise is one `planLandscape` raises again — with its own message, its own
 * refusal code, and before anything is written — so throwing here would only
 * decide which of two identical refusals an author reads first. One of them is
 * also handed back as DATA: additions using a specification name a document
 * the merge writes does not declare (`UndeclaredNamesError`). That refusal is
 * the feature gate's to predict — `core/coherence/specification/` files it as
 * `delta.specification-not-merged`, which is what `missing` is for — because
 * nothing else at feature scope could see it, and the archive met it only at a
 * parse net, after `validate --feature` and `loam status` had called the
 * feature ready.
 */
export async function mergedLandscape(req: MergePreviewRequest): Promise<MergedLandscape> {
  const planned = await plannedMerge(req);
  if (planned.kind === "failed") return planned;
  if (planned.kind === "none") return { kind: "living" };
  const { plan } = planned;
  const extra = { ...(plan.undeclared === undefined ? {} : { missing: plan.undeclared }), ...inFlightOf(planned) };
  return plan.content === null ? { kind: "living", ...extra } : { kind: "merged", content: plan.content, ...extra };
}

/** Both halves of the C4 merge as the archive would write them, or the honest refusal to say. */
export type MergePreview =
  /** `missing` and `inFlight` as on `MergedLandscape`'s `failed`. */
  | { kind: "failed"; reason: string; missing?: readonly UndeclaredName[]; inFlight?: InFlight }
  | {
      kind: "planned";
      inFlight?: InFlight;
      /** As on `MergedLandscape`: what a routed model lacks, reported beside the content. */
      missing?: readonly UndeclaredName[];
      /** The merged landscape, or null when the archive leaves the map as it is. */
      landscape: string | null;
      /**
       * Every service model the archive would write, keyed by its repo-relative
       * `/`-separated path: an extending model with the delta's interior spliced
       * in, and a model the archive CREATES — empty, or holding what the delta
       * draws inside the new service. A model the merge does not touch is absent.
       */
      models: ReadonlyMap<string, string>;
      /**
       * The keys of `models` the merge ROUTED an addition into — the ones the
       * archive proves parse beside the merged map before it writes
       * (`../proof/model.ts`). A created model nothing was routed into is
       * written as the archive creates it, unproven, so it is not listed.
       */
      routed: readonly string[];
    };

/**
 * The merge preview with its MODEL half kept, for a reader that grades a
 * document drawn over one service's interior rather than over the map.
 *
 * `stageMergedProject` (`../staged.ts`) needs the map alone, because everything
 * it stages lives under `architecture/`. A flow beside a service's model is
 * read in that service's own project — the map plus the model, for an
 * extending one — so what it must be graded against is the model AFTER the
 * archive routed the delta's interior into it, and for a service the feature
 * creates, the model the archive writes for it
 * (`../../service-model/created/models.ts`). The model texts come from
 * `spliceModel`, the archive's own splice (`commands/archive/plan/landscape.ts`),
 * over the plan the archive's own `planLandscapeMerge` routed — the parity
 * argument above, one document further.
 *
 * NOT THE MODEL'S PARSE NET. The archive proves each merged model parses beside
 * the merged map before it writes (`../proof/model.ts`, which this package may
 * not import — `../staged.ts` imports this one); a reader of this preview runs
 * that net itself, so a model that would not parse reaches it as LikeC4 errors
 * rather than as a verdict here. `delta.merge-refused` runs exactly the
 * archive's net over `routed` (`core/coherence/specification/unmerged.ts`),
 * and the service-local flow grader stages the same pair and parses it.
 *
 * `models` must be supplied for the same reason it exists on the request: a
 * preview without the fleet's extending models routes nothing, and every model
 * here would read as untouched.
 */
export async function previewMerge(req: MergePreviewRequest): Promise<MergePreview> {
  const planned = await plannedMerge(req);
  if (planned.kind === "failed") return planned;
  if (planned.kind === "none") return { kind: "planned", landscape: null, models: new Map(), routed: [] };
  const { plan, created, deltaText, kindTags } = planned;
  const models = new Map<string, string>(created.map((m) => [m.path, m.text]));
  try {
    // The routed shares last, so a created model the delta draws inside is
    // read with its interior rather than as the empty file it starts as.
    for (const additions of plan.models) {
      models.set(additions.model.path, spliceModel({ additions, deltaText, featureId: req.featureId, deltaKindTags: kindTags }));
    }
  } catch (err) {
    return { kind: "failed", reason: err instanceof Error ? err.message : String(err), ...inFlightOf(planned) };
  }
  return {
    kind: "planned",
    landscape: plan.content,
    models,
    routed: plan.models.map((additions) => additions.model.path),
    ...(plan.undeclared === undefined ? {} : { missing: plan.undeclared }),
    ...inFlightOf(planned),
  };
}

/** The archive's landscape plan, computed — or why there is none to compute. */
type PlannedMerge =
  /** No delta or no map: the archive merges nothing into either. */
  | { kind: "none" }
  /** `missing` and `inFlight` as on `MergedLandscape`'s `failed`. */
  | { kind: "failed"; reason: string; missing?: readonly UndeclaredName[]; inFlight?: InFlight }
  | {
      kind: "plan";
      plan: LandscapePlan;
      inFlight?: InFlight;
      /** The models the archive would create, as it creates them, before any routed interior is spliced in. */
      created: readonly ExtendingModel[];
      deltaText: string;
      kindTags: KindTags;
    };

/** The plan both previews read — `mergedLandscape`'s argument applies to it whole. */
async function plannedMerge(req: MergePreviewRequest): Promise<PlannedMerge> {
  const deltaPath = featurePaths(req.featureDir).delta;
  const landscape = landscapePath(req.docsDir);
  if (!existsSync(deltaPath) || !existsSync(landscape)) return { kind: "none" };
  const delta = await (req.load ?? loadFile)(deltaPath);
  if (delta.errors.length > 0) {
    return {
      kind: "failed",
      reason: `delta.likec4 has ${delta.errors.length} parse error(s) — a feature's own documents cannot be graded against a map that does not parse`,
    };
  }
  // The living map, parsed at most once and only when something asks.
  let mapRead: Promise<readonly Elem[]> | undefined;
  const mapElements = () => (mapRead ??= (req.load ?? loadFile)(landscape).then((doc) => doc.elements));
  // The features in flight this delta waits on, merged first (`./pending.ts`).
  const stack = await inFlightStack({
    docsDir: req.docsDir,
    featureId: req.featureId,
    delta,
    mapElements,
    ...(req.load === undefined ? {} : { load: req.load }),
  });
  // The models the archive will CREATE route exactly as the living ones do —
  // a new service's interior lands in its new model, never on the map — so a
  // preview asking for the routing gets them too (`createdServiceModels` says why).
  const created =
    req.models === undefined
      ? []
      : await createdServiceModels({
          docsDir: req.docsDir,
          featureDir: req.featureDir,
          featureId: req.featureId,
          drawn: [...(await mapElements()), ...delta.elements.filter((e) => e.tags.includes(req.featureId))],
        });
  // As `planLandscape` passes it: without the table every edge of a tagged
  // kind is a statement the splice cannot locate, and the preview fails a
  // feature's flows over a merge the archive itself computes.
  const kindTags = delta.specification?.relationshipKindTags ?? {};
  let inFlight: { inFlight?: InFlight } = {};
  try {
    const deltaText = await text(deltaPath);
    const livingText = await text(landscape);
    const stacked =
      stack === undefined
        ? undefined
        : await stackedMap(
            {
              docsDir: req.docsDir,
              landscapeText: livingText,
              mapElements: await mapElements(),
              ...(req.models === undefined ? {} : { models: req.models }),
              ...(req.projectDocuments === undefined ? {} : { projectDocuments: req.projectDocuments }),
            },
            stack.order,
          );
    if (stack !== undefined) {
      const refused = stacked?.kind === "refused" ? { refused: { featureId: stacked.featureId, reason: stacked.reason } } : {};
      inFlight = { inFlight: { pending: stack.pending, after: stack.order.map((f) => f.id), cycle: stack.cycle, ...refused } };
    }
    // The stack's models, not the living ones, where there is a stack: an edge
    // into a stacked service's interior routes into the model its archive creates.
    const base = stacked?.kind === "stacked" ? stacked : undefined;
    const models = req.models === undefined ? undefined : [...(base?.models ?? req.models), ...created];
    const plan = await planLandscapeMerge({
      landscapeText: base?.landscapeText ?? livingText,
      deltaText,
      deltaElements: delta.elements,
      newEls: delta.elements.filter((e) => e.tags.includes(req.featureId)),
      newRels: delta.relationships.filter((r) => r.tags.includes(req.featureId)),
      featureId: req.featureId,
      deltaKindTags: kindTags,
      ...(models === undefined ? {} : { models }),
      // As `planLandscape` passes it, for the model it routes into; and REPORTED
      // rather than refused where only a model lacks a name, because the map
      // this stages parses either way and the flows drawn over it still grade.
      ...(req.projectDocuments === undefined ? {} : { projectDocuments: req.projectDocuments }),
      undeclared: "report",
    });
    // Stacked, the map differs from the living one even where this delta adds
    // nothing to it: "leave the map as it is" would drop what the stack merged.
    const merged = base === undefined || plan.content !== null ? plan : { ...plan, content: base.landscapeText };
    return { kind: "plan", plan: merged, created, deltaText, kindTags, ...inFlight };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { kind: "failed", reason, ...(err instanceof UndeclaredNamesError ? { missing: err.missing } : {}), ...inFlight };
  }
}

/** The `inFlight` field to spread onto an answer, present only when the preview was stacked. */
function inFlightOf(planned: { inFlight?: InFlight }): { inFlight?: InFlight } {
  return planned.inFlight === undefined ? {} : { inFlight: planned.inFlight };
}

/** Read a document loam is about to hand LikeC4, refusing the encodings that decode as empty. */
async function text(path: string): Promise<string> {
  return decodeDocument(await readFile(path), path);
}
