/**
 * A green run of a hand-edited generated scenario is not evidence for the
 * scenario the spec holds.
 *
 * The runner answers a `scenario.tested` claim by digest, and a digest is a
 * tag: weaken `Then the answer is 409 with code "copy-held"` to `Then the
 * answer is 409` under the same tag, and cucumber passes the weaker test, the
 * step count still matches, and `--results` used to confirm the claim the spec
 * states in full. The suite is re-emitted in memory and compared
 * (`core/gherkin/stale.ts`'s `generatedEdits`, the same comparison behind
 * `gherkin.edited` in `loam validate`), and every runner confirmation whose
 * scenario differs from its emission is withdrawn to `unconfirmed`, with a note
 * that names the file and the regeneration. Total over the answers handed in,
 * like `contractAnswers` beside it: an answer it has no reason to touch comes
 * back as it went in.
 *
 * A file another loam version stamped is withheld the same way when its text
 * is not what this loam emits — `gherkin.other-version`, where an emitter
 * change and a hand edit read alike. Once only same-version files were
 * compared, so rewriting the stamp line to an older version switched this
 * whole check off for the file, and an edited scenario under it was confirmed.
 * A file the two emitters agree on reads clean whatever its stamp, so a
 * release that left the emitter alone withholds nothing.
 *
 * Step definitions are outside this by nature: they are the team's code, and
 * loam reads no code.
 *
 * A spec the comparison cannot decode is a refusal, not a pass: answering
 * from a suite nobody could check is the silence this module exists to end,
 * and `loam gherkin` refuses the same bytes the same way.
 */
import { NotUtf8DocumentError } from "../../kernel/document-bytes.js";
import { LOAM_VERSION } from "../../envelope/version.js";
import { generatedEdits, type GeneratedEdit, type SuiteContext } from "../../gherkin/stale.js";
import { scenarioDigestTag } from "../../gherkin/stamp.js";
import { type Answer } from "../answers.js";
import { type Claim } from "../checklist.js";

export async function withdrawEdited(
  answers: Answer[],
  claims: readonly Claim[],
  suite: SuiteContext,
): Promise<{ ok: true; answers: Answer[] } | { ok: false; message: string }> {
  let edits: GeneratedEdit[];
  try {
    edits = await generatedEdits(suite);
  } catch (err) {
    if (!(err instanceof NotUtf8DocumentError)) throw err;
    return { ok: false, message: `Cannot check the generated suite for hand edits: ${err.message}` };
  }
  if (edits.length === 0) return { ok: true, answers };
  const editedAt = new Map<string, { rel: string; regen: string; stampedBy: string }>();
  for (const e of edits) {
    const regen = e.owner === null ? `loam gherkin --service ${suite.service}` : `loam gherkin ${e.owner}`;
    for (const d of e.digests) editedAt.set(d, { rel: e.rel, regen, stampedBy: e.stampedBy });
  }
  const digestOf = new Map(claims.map((c) => [c.id, c.digest]));
  const withdrawn = answers.map((a): Answer => {
    const digest = digestOf.get(a.id);
    const edit = digest === undefined ? undefined : editedAt.get(digest);
    if (a.verdict !== "confirmed" || digest === undefined || edit === undefined) return a;
    return {
      id: a.id,
      verdict: "unconfirmed",
      evidence: [],
      note:
        edit.stampedBy === LOAM_VERSION
          ? `${scenarioDigestTag(digest)} in ${edit.rel} was edited by hand — the run tested the edited words, not the spec's. ` +
            `\`${edit.regen}\` restores them; run the suite again and record from that report`
          : `${scenarioDigestTag(digest)} in ${edit.rel} is stamped by loam v${edit.stampedBy} and is not what loam v${LOAM_VERSION} emits — ` +
            "an emitter change or an edit by hand, and the run tested those words, not the spec's. " +
            `\`${edit.regen}\` regenerates it; run the suite again and record from that report`,
      answered_by: a.answered_by,
    };
  });
  return { ok: true, answers: withdrawn };
}
