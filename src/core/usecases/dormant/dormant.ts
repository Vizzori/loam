/**
 * A dormant flow: a use case that is still drawn, whose code still exists, and
 * that production no longer runs.
 *
 * THE EVIDENCE IT CAME FROM. A team kept one flow diagram per service and,
 * before rewriting a service in another language, checked each of its fifteen
 * flows against a day of production logs, the broker's message counters and the
 * code of the service that should have sent the commands. Nine had not run for
 * years — the sender had stopped long ago — and the rewrite ported only the six
 * that were alive. The diagram kept the nine, marked unused WITH THE REASON, so
 * the next reader did not have to re-derive the verdict (Habr, article 1120968,
 * 2026-12-16). Before this module, loam had no way to say that: every graded
 * flow read as a live business sequence to every brief, and an agent planning a
 * change across the service would carry nine dead sequences into the work as if
 * each were a promise somebody depended on.
 *
 * THE SPELLING IS A TAG PLUS A LINE, because LikeC4 offers nothing else on a
 * view. `metadata` inside a `dynamic view` is a hard parse error (measured at the
 * 1.61.1 pin, as it is on a step — `../../c4/parsed/dynamic-views.ts`), so the
 * mark is `#dormant` among the view's tags and the reason is a `Dormant: <why>`
 * line in its `description`. Both halves are visible where people look: the
 * renderer shows the tag and the description, so the verdict travels with the
 * diagram rather than living in a file beside it. The line is read the way the
 * requirement body lines are (`../../document/grammar/lines.ts`): its own line,
 * leading space ignored, the key matched without regard to case.
 *
 * THE TAG IS THE ONLY SWITCH. A `Dormant:` line in the description of a view
 * that does not carry the tag is prose, and nothing reads it — two switches for
 * one state are two chances to disagree about it. The tag is not a reserved
 * prefix either: it opts nothing in (`isUseCase` in `../fleet.ts` is unchanged),
 * so on a view that is not a use case it marks a picture nothing grades, and
 * that is the author's business.
 *
 * WHAT DORMANCY DOES NOT CHANGE. A dormant flow is still held to the model hop
 * by hop, and its `#req-` tags still resolve: the code it draws still exists, so
 * a hop no relationship backs is as wrong about the architecture as it was the
 * day before somebody noticed the traffic had stopped. Dormancy is a fact about
 * PRODUCTION, which loam never sees — it is an authored claim, recorded with the
 * evidence an author names, exactly as `attested` is in the verification record
 * and never upgraded into anything stronger. What changes is what a reader is
 * told: a brief that lists the flow says it is dormant and why, so a person
 * or an agent planning work over the service reads the verdict before deciding
 * to port, extend or retire it.
 */
import type { ParsedView } from "../../c4/parsed/dynamic-views.js";
import type { Finding } from "../../vocabulary/report.js";

/** The tag that marks a use case dormant. A whole tag name, not a prefix. */
export const DORMANT_TAG = "dormant";

/**
 * The description line that says why: `Dormant: <why, since when, and how that
 * is known>`. One spelling, shared by the reader and every message that tells
 * an author what to write.
 */
export const DORMANT_LINE_RE = /^\s*Dormant:\s*(.*?)\s*$/i;

/**
 * A dormant flow's verdict as a brief carries it.
 *
 * `reason` is `null` when the view carries the tag and no non-empty `Dormant:`
 * line — not omitted, because "dormant, and nobody said why" is a different
 * thing for a reader to act on than a flow that is not dormant at all, and a
 * consumer testing `dormant?.reason` must not be able to confuse the two.
 */
export interface Dormancy {
  reason: string | null;
}

/** The first non-empty `Dormant:` line of a description, or `null`. */
function reasonIn(description: string | undefined): string | null {
  if (description === undefined) return null;
  for (const line of description.split(/\r?\n/)) {
    const reason = DORMANT_LINE_RE.exec(line)?.[1];
    // An EMPTY line is skipped rather than answered: `Dormant:` with nothing
    // after it is the form an author leaves while still finding out, and a
    // second line further down that does say why must not be hidden behind it.
    if (reason !== undefined && reason.length > 0) return reason;
  }
  return null;
}

/** Whether a view is marked dormant, and why — `null` when it is not marked. */
export function dormancy(view: Pick<ParsedView, "tags" | "description">): Dormancy | null {
  if (!view.tags.includes(DORMANT_TAG)) return null;
  return { reason: reasonIn(view.description) };
}

/**
 * The `dormant` key a brief spreads into a flow it lists — present only on a
 * dormant flow, so every payload built before this module existed keeps
 * exactly the keys it had for a flow that is not.
 */
export function dormantKey(view: Pick<ParsedView, "tags" | "description">): { dormant?: Dormancy } {
  const verdict = dormancy(view);
  return verdict === null ? {} : { dormant: verdict };
}

/**
 * The verdict as a printed brief states it under the flow's own line, or
 * nothing for a live flow. One spelling for every text view that lists a flow:
 * a reader who learned the line in `loam context` must find the same one where
 * `loam delta` asks for a flow to be redrawn.
 */
export function dormantLines(flow: { dormant?: Dormancy }, pad: string): string[] {
  if (flow.dormant === undefined) return [];
  return [`${pad}DORMANT — ${flow.dormant.reason ?? "no reason given (usecase.dormant-unexplained)"}`];
}

/**
 * `usecase.dormant-unexplained` — a flow tagged `#dormant` that says nowhere why.
 *
 * A WARNING, and it never gates: the document is legal and every other grade
 * over it stands. What the tag without a reason costs is the thing the mark
 * exists to save — the next reader has to re-derive the verdict, and cannot tell
 * a flow somebody checked against production from one somebody guessed was
 * unused. `where` is the scope's own spelling of the view (`../place.ts`), so
 * the fleet, a service and a feature each name the file the way their other
 * findings do.
 */
export function dormantFindings(view: ParsedView, where: string): Finding[] {
  const verdict = dormancy(view);
  if (verdict === null || verdict.reason !== null) return [];
  return [
    {
      severity: "warn",
      code: "usecase.dormant-unexplained",
      subject: view.id,
      message:
        `${where} is tagged #${DORMANT_TAG} and its description has no \`Dormant:\` line saying why. ` +
        "Add one — `Dormant: <why, since when, and the evidence>`, e.g. `Dormant: the shop stopped sending " +
        "ReturnCommand in 2023 (a day of prod logs and the broker's counters, 2026-12)` — or drop the tag if the flow runs. " +
        "The reason is that one line: text on the next line is not read. " +
        "Every brief that lists the flow carries the reason, so whoever plans work over this service reads it before " +
        "deciding to port, extend or retire the flow.",
    },
  ];
}
