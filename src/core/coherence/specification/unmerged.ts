/**
 * `delta.specification-not-merged`: the feature's additions use a kind, a tag or
 * a custom color the living map does not declare, so `loam archive` cannot merge
 * them.
 *
 * THE FIX IS A FINDING, NOT A MERGE THAT COPIES DECLARATIONS. The archive could
 * have been taught to add the missing declarations to the map's specification
 * instead, and SCHEMA.md's doctrine is what rules that out:
 *
 *  - `architecture/landscape.likec4` is the extending shape's ONE specification
 *    ("Who declares kinds and tags"): a kind is added there, once, by the fleet,
 *    and every extending model borrows it. A delta's specification is the copy
 *    that lets the delta parse alone — context, like the untagged stubs beside
 *    the change, and the archive merges only what carries the feature tag. A
 *    declaration can carry none, so the merge cannot tell the kind this feature
 *    means to introduce from a copy it quoted, and SCHEMA says outright that it
 *    "never copies a `specification` declaration".
 *  - A kind is fleet-wide vocabulary, not a line. Its style draws every edge or
 *    element of it, everywhere, and since LikeC4 1.59.0 its tags are handed to
 *    each one — tags loam grades (`#external`, `#platform`), so a copied
 *    declaration could switch a check off across the fleet at exit 0, which is
 *    the failure `kindTagFindings` exists to refuse. Two features in flight
 *    could also declare the same kind differently; whichever archived first
 *    would decide for the whole map, inside a merge nobody reviews as a
 *    vocabulary change.
 *  - It is the `info` doctrine one axis over: the contract merges never carry a
 *    delta's `info`, and the remedy they print is to edit the living document
 *    in the same change (`openapi.info-not-merged`). The difference is only
 *    that here the merge cannot succeed without it, so this is an error.
 *
 * So the gate says what the archive would refuse, and the line to add — or, for a
 * name another `architecture/` document declares out of the landscape's sight,
 * the declaration to move.
 *
 * ASKED OF THE ARCHIVE'S OWN MERGE. The names come from `planLandscapeMerge`,
 * through the same preview every feature-side gate reads
 * (`../../c4/project/merge/preview.ts`), with the fleet's extending models passed so
 * an addition is judged in the document the archive would really put it in. A
 * second reading beside the merge would be a second opinion about it.
 *
 * It used to run only when it could matter, because the preview parses the
 * living map — a LikeC4 workspace spin the clean path was not to pay — and
 * whether an addition can be missing a declaration is settled from the two
 * files' text (a delta parses alone, so every name it uses is one its own
 * specification declares). It now runs for every feature whose delta parses,
 * and pays that parse, because it also answers the question the text cannot:
 * whether the merge refuses for ANY other reason — an addition it cannot place,
 * two elements bound to different services, a block it cannot carry. Without
 * that, `validate --feature` and `status` called such a feature ready, and a
 * feature with flows filed the refusal as `usecase.flow-invalid`, as if the
 * flows were at fault (a decision taken 2026-10-27, cost accepted: one merged
 * map parse per active feature in `validate --feature`, `--all` and `status`).
 * The archive has a second parse net, over every model the merge routes an
 * addition into, and the prediction runs it too (2026-12-11): one project parse
 * per such model, paid only by a feature whose delta draws inside a service.
 *
 * `delta.element-pending` rides the same preview. A delta drawing an element
 * only another feature in flight introduces is merged on top of that feature
 * (`../../c4/project/merge/pending.ts`), and the ordering is filed here as a
 * gating warning: an error would call a queued dependency a broken delta, and
 * the `c4-api.op-pending` beside it already says the same thing for an
 * operation. A `delta.merge-refused` computed over the stacked map stands
 * beside it; one computed over the living map alone, because a stacked
 * feature's own merge was refused, is not filed — it would blame the element
 * this feature is waiting for.
 *
 * `delta.merge-refused` is a PREDICTION. `loam archive` drops it from its own
 * gate and lets its plan refuse with `merge-failed` and the same reason, the
 * refusal it has always given — the archive is the merge, and its answer is
 * the one a script already branches on.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { LoadedDoc } from "../../c4/likec4.js";
import { projectDocumentsBesideMap } from "../../c4/project/architecture.js";
import { previewMerge, type InFlight } from "../../c4/project/merge/preview.js";
import { modelMergeErrors, modelMergeRefusal } from "../../c4/project/proof/model.js";
import type { ExtendingModel } from "../../c4/splice/contract.js";
import {
  declarationLine,
  undeclaredMessage,
  type UndeclaredName,
} from "../../c4/splice/vocabulary/undeclared.js";
import { repoPath } from "../../envelope/json.js";
import { decodeDocument } from "../../kernel/document-bytes.js";
import type { DocsDir, FeatureDir } from "../../kernel/ids/dirs.js";
import { featurePaths, landscapePath } from "../../repo/paths.js";
import type { Issue } from "../../vocabulary/issue.js";

export interface UnmergedRequest {
  docsDir: DocsDir;
  featureDir: FeatureDir;
  featureId: string;
  /** The caller's memoised LikeC4 read, when it has one — the preview's own reason (`MergePreviewRequest.load`). */
  load?: (path: string) => Promise<LoadedDoc>;
  /** The fleet's extending models, read only when the preview runs. */
  models: () => Promise<ExtendingModel[]>;
}

/**
 * What the archive's own C4 merge would refuse this delta for: one
 * `delta.specification-not-merged` per declaration a document it writes is
 * missing, or one `delta.merge-refused` carrying the reason for any other
 * refusal. The caller asks only of a delta that parsed: an unparseable one is
 * `delta.invalid`, and the preview would refuse it for that reason alone.
 */
export async function mergeRefusalIssues(req: UnmergedRequest): Promise<Issue[]> {
  const deltaPath = featurePaths(req.featureDir).delta;
  const mapPath = landscapePath(req.docsDir);
  // No map, no merge: the archive says so ("no landscape.likec4 — not merged")
  // and `landscape.missing` owns the state.
  if (!existsSync(deltaPath) || !existsSync(mapPath)) return [];
  try {
    await read(deltaPath);
    await read(mapPath);
  } catch {
    // A document this cannot decode is one the preview cannot read either, and
    // the refusal for it belongs to the reader that names the encoding.
    return [];
  }

  // Both halves — the map and every model the archive routes an interior into
  // or creates — because a model splice the archive cannot do is a refusal
  // too, and the service-local flow grader reads the same preview.
  const preview = await previewMerge({
    docsDir: req.docsDir,
    featureDir: req.featureDir,
    featureId: req.featureId,
    ...(req.load === undefined ? {} : { load: req.load }),
    models: await req.models(),
    projectDocuments: () => projectDocumentsBesideMap(req.docsDir),
  });
  const ordering = preview.inFlight === undefined ? [] : orderingIssues(req, deltaPath, preview.inFlight);
  // Two features each waiting on the other: the cycle's refusal is the one
  // that holds, whatever this feature's own merge would say on either map.
  const cycled = (preview.inFlight?.cycle.length ?? 0) > 0;
  if (preview.missing !== undefined) {
    // On either arm: a name only a routed model lacks leaves the map
    // previewable, and the merge reports it beside the content instead of
    // refusing — the same finding, because the fix is the same declaration.
    const byLine = new Map<string, UndeclaredName[]>();
    for (const u of preview.missing) byLine.set(declarationLine(u), [...(byLine.get(declarationLine(u)) ?? []), u]);
    return [
      ...ordering,
      ...[...byLine.values()].map((uses): Issue => ({
      severity: "error",
      code: "delta.specification-not-merged",
      message: undeclaredMessage(uses),
      locations: [
        { path: repoPath(req.docsDir, mapPath), role: "primary" },
        { path: repoPath(req.docsDir, deltaPath), role: "related" },
      ],
      })),
    ];
  }
  if (preview.kind === "planned" && !cycled) {
    // The archive's second parse net: every model the merge routes an addition
    // into is proven beside the merged map before anything is written, and a
    // model that would not parse refuses the archive. The preview is text
    // surgery alone, so without this the gate predicted a clean merge the
    // archive then refused — the commonest case an edge from one product's part
    // to another's, routed into a model that sees no other service's model (a
    // real fleet, 2026-12-11). In the archive's order, so the model it would
    // refuse on is the one named.
    for (const path of preview.routed) {
      const content = preview.models.get(path);
      if (content === undefined) continue;
      const errors = await modelMergeErrors({ docsDir: req.docsDir, landscape: preview.landscape, model: { path, content } });
      if (errors.length > 0) return [...ordering, refused(req, deltaPath, modelMergeRefusal(path, errors))];
    }
    return ordering;
  }
  // A merge refused over the LIVING map, because the stack it waits on could
  // not be built, blames the very element this feature is waiting for.
  if (preview.kind === "planned" || cycled || preview.inFlight?.refused !== undefined) return ordering;
  return [...ordering, refused(req, deltaPath, preview.reason)];
}

/** The ordering's findings: the pending elements, and the refusal of a cycle no order breaks. */
function orderingIssues(req: UnmergedRequest, deltaPath: string, inFlight: InFlight): Issue[] {
  const pending = elementPending(req, deltaPath, inFlight);
  if (inFlight.cycle.length === 0) return [pending];
  const others = inFlight.cycle.join(", ");
  const reason = `this feature and ${others} each draw, as context, an element only the other introduces, so no order of archives merges either — move the shared element into one of them, or drop what needs it from the other`;
  return [pending, refused(req, deltaPath, reason)];
}

/**
 * The ordering, as one finding: what the delta draws that the living map lacks,
 * who introduces it, and the order the archives must run in.
 */
function elementPending(req: UnmergedRequest, deltaPath: string, inFlight: InFlight): Issue {
  const drawn = inFlight.pending.map((p) => `'${p.id}' (${p.featureId})`).join(", ");
  const order = inFlight.after.join(", then ");
  const one = inFlight.after.length === 1;
  const graded =
    inFlight.refused === undefined
      ? `Its documents are graded as if ${order} had archived first`
      : `${inFlight.refused.featureId}'s C4 merge, stacked in that order, is refused (${inFlight.refused.reason}), so nothing this feature draws over that map was graded`;
  return {
    severity: "warn",
    code: "delta.element-pending",
    subject: req.featureId,
    gates: true,
    message:
      `delta.likec4 draws ${drawn} as context, but the living map has no such element — ${one ? "a feature" : "features"} in flight ${one ? "introduces" : "introduce"} it, an ordering dependency rather than a broken delta. ` +
      `${graded}; \`loam archive\` refuses this feature until ${one ? "it has" : "they have"}, and \`--approve\` cannot help, because the merge would land an edge or a flow into an element the map does not have. ` +
      `Archive ${order} first (\`loam dependencies --json\` computes the whole order)`,
    locations: [{ path: repoPath(req.docsDir, deltaPath), role: "primary" }],
  };
}

/** The prediction, carrying the archive's own reason for refusing. */
function refused(req: UnmergedRequest, deltaPath: string, reason: string): Issue {
  return {
    severity: "error",
    code: "delta.merge-refused",
    subject: req.featureId,
    message:
      `\`loam archive\` would refuse this feature's C4 merge (merge-failed) and write nothing: ${reason}. ` +
      "Fix the delta as that says — `--approve` cannot help, because approving does not make the merge possible.",
    locations: [{ path: repoPath(req.docsDir, deltaPath), role: "primary" }],
  };
}

/** A document as the preview reads it — refusing the encodings that decode as empty. */
async function read(path: string): Promise<string> {
  return decodeDocument(await readFile(path), path);
}
