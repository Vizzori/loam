/**
 * What a feature gate says when its own flows could not be read over the map
 * its merge would leave — the clause another finding borrows.
 */
import type { FlowPromises } from "../../usecases/delta/claims.js";
import { undeclaredTag } from "../../usecases/service/grade.js";

/**
 * The cause clause `capability.uncovered` prints when the flow half went
 * unchecked — a CLAUSE, which is what `FlowCorpus.why` promises.
 *
 * An unreadable corpus used to hand over its raw errors: the parser's text, or
 * the whole message of the merge refusal. Spliced into "the flow half of the
 * join was NOT checked — …, so a `#req-` claim could not be resolved either
 * way", the refusal's own remedy ("Declare `relationship calls` … in this
 * change or before it") read as the reason a claim could NOT resolve, and the
 * finding repeated in full the one printed right beside it. That finding is
 * where the errors belong; this clause only points at it.
 */
export function unreadWhy(kept: Exclude<FlowPromises, { kind: "read" }>): string {
  if (kept.kind === "ungraded") return kept.why;
  return kept.unmerged === true
    ? "this feature's C4 delta does not merge, so no flow was read over the map it would leave (the refusal beside this finding says why)"
    : "this feature's flows did not read over the map its merge would leave (`usecase.flow-invalid`, beside this finding, names each error)";
}

/**
 * The repair `usecase.flow-invalid` appends when a feature's flow carries a tag
 * nothing declares — in the MESSAGE, because `loam archive` prints only that.
 *
 * LikeC4's own words are a bare "Could not resolve reference to Tag named …",
 * and a walk had to find out alone where the declaration goes. A feature's
 * flows are read with the LIVING `architecture/` documents, so the declaration
 * belongs in the map's `specification`, in the same change: delta.likec4's is
 * graded for the C4 merge only (`delta.specification-not-merged`) and never
 * reaches the flows, and the archive does not merge it into the map.
 */
export function flowTagHint(errors: readonly string[]): string {
  const name = errors.map(undeclaredTag).find((found) => found !== undefined);
  return name === undefined
    ? ""
    : ` A flow can carry only a tag the specification it is read with declares: declare \`tag ${name}\` in ` +
        "architecture/landscape.likec4's `specification { }` block, in this same change — one written in this " +
        "feature's delta.likec4 never reaches its flows, and the archive does not merge it into the map either.";
}
