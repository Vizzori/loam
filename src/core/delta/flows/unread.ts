/**
 * What a feature gate says when its own flows could not be read over the map
 * its merge would leave — the clause another finding borrows.
 */
import type { FlowPromises } from "../../usecases/delta/claims.js";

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
