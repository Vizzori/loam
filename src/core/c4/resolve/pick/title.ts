/**
 * What a step's title picks when the relationships its endpoints found
 * disagree about the operation — the one job `../steps.ts` gives the title.
 *
 * Split out of `../steps.ts` when that file passed its line limit: the join
 * there decides WHICH relationships back a hop and on which tier; this module
 * only narrows a disagreeing tier by the name a title opens with, and offers
 * the titles that would. It reads relationships and a string and nothing else,
 * which is what lets it sit one level down from the join that calls it.
 */
import { type Rel } from "../../likec4.js";

/**
 * The distinct `op` values across candidates, first-seen order preserved.
 *
 * Absent is a VALUE here, not a gap to skip: a relationship carrying no `op` and
 * one carrying `createOrder` disagree about the operation just as surely as two
 * different ops do, and skipping the absent one would silently promote that
 * disagreement to a confident answer. `includes` rather than a `Set` because a
 * candidate list is the handful of relationships between one pair of endpoints,
 * and it keeps `undefined` comparing the way the rest of this join expects.
 */
export function distinctOps(rels: readonly Rel[]): (string | undefined)[] {
  const out: (string | undefined)[] = [];
  for (const r of rels) if (!out.includes(r.op)) out.push(r.op);
  return out;
}

/**
 * The identifiers a relationship DECLARES — its `metadata { op }`, and the
 * message it `publishes` or `consumes`. An empty value names nothing: `op ''`
 * parses, and every title starts with the empty string.
 */
function declaredNames(rel: Rel): string[] {
  return [rel.op, rel.publishes, rel.consumes].filter((name): name is string => name !== undefined && name !== "");
}

/**
 * What a relationship can be picked by: the names it declares, and — only for
 * a relationship that declares NONE — its own title.
 *
 * The title is otherwise prose nobody wrote to be matched, and a relationship
 * that declares a name is never picked by it: `web -> payments 'Calls
 * authorizePayment'` is picked by `authorizePayment`, and a step titled
 * `Calls authorizePayment` picks nothing. A relationship that declares no name
 * had no way to be picked at all, and that hole was measured on a real fleet
 * (2026-12-11): a library call drawn beside two operation edges between the
 * same two products — `plow -> plumb 'Runs plumb's checks in process, as a
 * library'` next to `submitReview` and `getReview` — left every hop over it
 * contested for good, and the warning's own advice was to open the step's
 * title with an operation the hop does not call. Its title is the one thing it
 * has, so it is what picks it — read exactly as a name is (`opensWith`), case
 * and all, and only from the start of the step's title. Picked, the hop names
 * no operation, so it is graded exactly as when that edge is alone between the
 * pair (`usecase.step-unlinked`, where the target is one of the fleet's
 * services). A blank title names nothing, for the same reason `op ''` does not.
 */
function pickNames(rel: Rel): string[] {
  const declared = declaredNames(rel);
  if (declared.length > 0) return declared;
  return rel.title === undefined || rel.title.trim() === "" ? [] : [rel.title];
}

/**
 * The characters an operation id or a message name is spelled with. A name
 * spelled with these alone ends where the next character is not one of them,
 * so of two such names where one prefixes the other (`order.placed` and
 * `order.placed.v2`, `createOrder` and `createOrder-batch`) one title never
 * picks both. A name spelled with anything else (`orders/create`) still
 * matches, and where it shares a prefix with another candidate's (`orders`) a
 * title opening with the longer one picks both and the hop stays contested —
 * which fails closed rather than guessing.
 */
const NAME_CHARACTER = /[A-Za-z0-9_.-]/;

/** A letter or a digit in any script — what a word of prose starts with. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Does `title` open with `name`, set off as a name rather than as the first
 * word of a sentence?
 *
 * Two conditions after the name. The next character must not continue it, so
 * `createOrderBatch` is not `createOrder`. And the title must end there, or go
 * on with punctuation — `:`, `(`, `,`, a dash — before any further word:
 * `'createOrder — places the order'`, `'getOrder(orderId)'` and a bare
 * `'refundPayment'` name an operation, while `'get the customer's orders'`
 * does not name `get`. The second condition is what keeps a fleet whose
 * operationIds are plain verbs from having its existing prose titles read as
 * picks on the day it upgrades: the first word of a sentence is not an author
 * naming an operation.
 */
function opensWith(title: string, name: string): boolean {
  if (!title.startsWith(name)) return false;
  const rest = title.slice(name.length);
  if (rest === "") return true;
  if (NAME_CHARACTER.test(rest.charAt(0))) return false;
  return !WORD_CHARACTER.test(rest.trimStart().charAt(0));
}

/**
 * The candidates a step's title picks: those that declare the name the title
 * opens with (`opensWith`) — or, for a candidate that declares none, whose own
 * title it opens with (`pickNames`). `[]` when the step has no title or its
 * title opens with no candidate's name.
 *
 * This is how an author says which relationship a hop means when the map joins
 * the pair by several — `orders -> payments 'authorizePayment — authorizes the
 * payment'` against an `authorizePayment` edge and a `refundPayment` one. It
 * exists because every other way to say it is closed, and each was MEASURED at
 * the 1.59.2 pin before this was chosen:
 *
 *  - `metadata { op }` on a step is a parse error (the step accepts title,
 *    `technology`, `description`, `notes`, `navigateTo` and the styling
 *    properties, and no metadata block), and so are tags on a step;
 *  - a step's KIND exists only as the arrow `-[kind]->`, which needs a
 *    `relationship <kind>` in the specification and names a TRANSPORT — the
 *    reserve, read and release calls one caller makes to one provider are one
 *    kind, so a kind cannot tell them apart;
 *  - the repair the warning used to offer alone, drawing the hop between the
 *    elements that carry exactly one candidate, is closed on a fleet flow
 *    wherever those elements are containers an extending model declares: a
 *    hop naming one does not resolve in the `architecture/` project at all
 *    (SCHEMA.md, "What loam grades is still the `architecture/` project
 *    alone"), so between two services drawn as single elements on the map
 *    there was no repair short of changing the map.
 *
 * The title is what is left, and it is the native place: a sequence diagram
 * labels a message with the operation it invokes. The rule is deliberately
 * narrow, because a guessed operation reads exactly like a right one in every
 * rollup built over a flow:
 *
 *  - the title must START with the name, set off from any prose after it by
 *    punctuation — a candidate's name later in the sentence ("reads the order
 *    before release") or as its first word ("read the order") picks nothing,
 *    since a word in a sentence is not an author naming an operation;
 *  - it must be a candidate's DECLARED identifier, matched exactly, case
 *    included — an operationId is case-sensitive, and a relationship's title is
 *    prose nobody wrote to be matched, except where the relationship declares
 *    no identifier at all and its title is the only thing it can be picked by
 *    (`pickNames`);
 *  - it only ever chooses AMONG the candidates the endpoints found, and only
 *    when they disagree: a title can never back an unbacked hop, move a hop to
 *    another tier, or overrule candidates that already agree.
 */
export function pickedByTitle(rels: readonly Rel[], title: string | undefined): Rel[] {
  if (title === undefined) return [];
  return rels.filter((rel) => pickNames(rel).some((name) => opensWith(title, name)));
}

/**
 * A title that WOULD settle a disagreement among `rels` — the step's own
 * `title` behind one candidate's declared name — or `undefined` when no single
 * name does.
 *
 * For the `usecase.step-contested` message, whose example is only worth giving
 * if pasting it clears the warning. So it is tried through `pickedByTitle`
 * itself rather than read off a candidate: a name two disagreeing candidates
 * share, or one the title already opens with to no effect, is skipped instead
 * of offered. Operation ids are tried before message names, because the
 * warning is about operations and the hop is more often a call.
 */
export function pickingTitle(rels: readonly Rel[], title: string | undefined): string | undefined {
  const names = [...rels.map((rel) => rel.op), ...rels.flatMap((rel) => [rel.publishes, rel.consumes])];
  for (const name of names) {
    if (name === undefined || name === "") continue;
    const spelled = title === undefined ? name : `${name} — ${title}`;
    if (distinctOps(pickedByTitle(rels, spelled)).length === 1) return spelled;
  }
  return undefined;
}

/**
 * The titles that pick a candidate declaring no name — that relationship's own
 * title, which is the only thing it can be picked by (`pickNames`) — each
 * offered once, and only where it settles the hop on its own.
 *
 * For the `usecase.step-contested` message, beside `pickingTitle`'s example
 * rather than inside it: that example spells an operation id in front of the
 * author's title, and for the hop that means the edge with no operation —
 * a library call, a process run — it is exactly the wrong line to paste. So
 * the message offers both, and the author knows which edge the hop means.
 */
export function ownTitlePicks(rels: readonly Rel[]): string[] {
  const out: string[] = [];
  for (const rel of rels) {
    if (declaredNames(rel).length > 0 || rel.title === undefined || rel.title.trim() === "") continue;
    if (out.includes(rel.title)) continue;
    if (distinctOps(pickedByTitle(rels, rel.title)).length === 1) out.push(rel.title);
  }
  return out;
}
