/**
 * `api.op-unconsumed` — an operation this feature adds that no edge it adds
 * onto the operation's own service consumes.
 *
 * Keyed by service, as governance is: an operationId is unique only inside one
 * contract. An edge ANOTHER feature in flight draws does not answer the
 * question, because this feature is graded on what it merges and the other one
 * may be abandoned. It does change what the reader should do, though. The
 * warning used to say "provider-only or unmodeled" about a call the feature
 * beside it drew, and `c4-api.op-pending` over there was naming this very
 * contract (a real fleet, 2026-12-30): one ordering, told twice, once falsely.
 */
import type { PathableService } from "../../kernel/ids/service.js";
import type { Issue } from "../../vocabulary/issue.js";
import type { Lookups } from "../lookups.js";

export interface UnconsumedRequest {
  /** The operations this feature's own contract deltas add, by service. */
  added: ReadonlyMap<PathableService, ReadonlySet<string>>;
  /** The operations its tagged edges call, by the service they land on. */
  consumedAt: ReadonlyMap<string, ReadonlySet<string>>;
  calledInFlight: Lookups["calledInFlight"];
}

export async function unconsumedOperationIssues(req: UnconsumedRequest): Promise<Issue[]> {
  const issues: Issue[] = [];
  for (const [svc, ops] of req.added) {
    for (const op of ops) {
      if (req.consumedAt.get(svc)?.has(op) === true) continue;
      const elsewhere = await req.calledInFlight(svc, op);
      issues.push({
        severity: "warn",
        code: "api.op-unconsumed",
        message:
          `operation '${op}' is added to ${svc}'s contract, but no architecture edge ` +
          (elsewhere === undefined
            ? "consumes it there (provider-only or unmodeled)"
            : `of this feature consumes it there — in-flight ${elsewhere.feature} draws the call, from ${elsewhere.caller}`),
      });
    }
  }
  return issues;
}
