/**
 * What the findings about a called operation tell the author to do: the two
 * `op-undefined` ones what to write, and where, and `c4-api.op-pending` what the
 * wait will bring (`pendingCallNote`, which carries its own reason).
 *
 * `c4-api.op-undefined` and `spec-api.op-undefined` used to stop at the fact —
 * "<svc>'s OpenAPI does not define it" — and a FEAT-130 walk could not tell
 * which file that meant: `loam new --touches` scaffolds no `openapi.yaml`, so
 * the feature's own contract delta was a file nobody had seen. The remedy names
 * it by its docs-relative path.
 *
 * Neither drops the other reading. An edge's op has no did-you-mean, so a typo
 * is as likely as a missing endpoint ("or correct the edge's op"). And a
 * `spec.md` `Operations:` line names its OWN service's operations, so the same
 * finding on a caller usually means a provider's line was filed under the
 * caller (SCHEMA.md: a dependency is named in the caller's `arch.spec.md`).
 */
import { repoPath } from "../../envelope/json.js";
import type { DocsDir, FeatureDir } from "../../kernel/ids/dirs.js";
import type { PendingOperation } from "../pending.js";

/** The tail of `c4-api.op-undefined`: the contract delta that adds the op, and what creating it owes. */
export function undefinedCallRemedy(docsDir: DocsDir, featureDir: FeatureDir, target: string, touched: boolean): string {
  const specs = `${repoPath(docsDir, featureDir)}/specs/${target}`;
  return (
    ` — add it to ${specs}/openapi.yaml (the operations this feature adds to ${target}'s contract), or correct the edge's op` +
    (touched ? "" : `; that folder makes ${target} a service this feature touches, so it owes ${specs}/spec.md too`)
  );
}

/** The tail of `spec-api.op-undefined`: the contract delta, or the requirement the line belongs to. */
export function undefinedGovernedRemedy(docsDir: DocsDir, featureDir: FeatureDir, svc: string): string {
  return (
    ` — add it to ${repoPath(docsDir, featureDir)}/specs/${svc}/openapi.yaml, or correct the line. In spec.md, ` +
    `\`Operations:\` names ${svc}'s OWN operations: if it is one ${svc} calls on another service, govern it on ` +
    `that service's requirement — the edge already records the call, and ${svc}'s arch.spec.md may name it as a dependency`
  );
}

/**
 * The tail of `c4-api.op-pending` when the operation waited for is deprecated in
 * the contract that will bring it.
 *
 * `c4-api.op-deprecated` reads the LIVING contract, so the author was told
 * "archive it first" and nothing more, and learned the operation was on its way
 * out only once the wait was over (a real fleet, 2026-12-30: two operations
 * that answer 501, kept in a contract until their callers go).
 */
export function pendingCallNote(op: PendingOperation): string {
  return op.deprecated
    ? `. ${op.feature}'s contract already marks it deprecated, so this is new consumption of an operation on its way out: prefer the replacement operation`
    : "";
}
