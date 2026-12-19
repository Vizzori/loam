/**
 * The confirmations table — the `ok`-severity rows `loam explain` answers for
 * the findings a clean axis reports, interpolated into the /loam-check body
 * (`../check.ts`) right after the schema tables and before the closing
 * paragraph on the warnings an agent cannot close by itself.
 *
 * A module of its own for `./schemas.ts`'s reason: the body sits at the
 * file-size limit, and this table is the one part of it that belongs to no
 * single scope — every row confirms a different axis — so it moves out whole,
 * with its introducing paragraph, which is where `loam explain` reads the
 * rows' scope from (`core/explain/fix-tables.ts`). It moved on the day the
 * use-case tables gained `usecase.dormant-unexplained`; nothing in it changed.
 *
 * The assembly contract is the one every part of a body keeps: this string
 * starts at the first character of its opening line and ends with the blank
 * line that separates it from what follows.
 */
export const CONFIRMATION_FIX_TABLE = `confirmations — the \`ok\`-severity findings a clean axis reports, so silence is
never the signal (\`--errors-only\` hides them from the text view; \`--json\`
always carries them):

| code | what it means | what to do |
|---|---|---|
| \`c4.valid\` (ok) | the service's model.likec4 parses and the C4 axis was actually graded. Its message says HOW the file was read: "extends the fleet map — N elements · M relationships" for a model with no \`specification\` block of its own, parsed together with \`architecture/landscape.likec4\`; the plain wording for one that stands alone. A trailing \` · K tagged flow(s) graded\` says the service's own project declared use cases and they were graded — the one surface a HEALTHY intra-service flow appears on | nothing — it is the confirmation |
| \`delta.valid\` (ok) | the feature's delta.likec4 parses and its tagged change is well-formed | nothing — it is the confirmation |
| \`coherence.ok\` (ok) | the feature's axes agree with each other and with the fleet in flight — nothing gates its archive | nothing — it is the confirmation |
| \`requirements.covered\` (ok) | every requirement carries at least one scenario | nothing — it is the confirmation |
| \`api.covered\` (ok) | every operation in openapi.yaml is governed by some requirement's \`Operations:\` line | nothing — it is the confirmation |
| \`event.covered\` (ok) | the event axis joins clean — every declared message is linked and governed | nothing — it is the confirmation |
| \`spine.resolved\` (ok) | every inbound landscape call into this service resolves to an operation its OpenAPI defines | nothing — it is the confirmation |
| \`landscape.matched\` (ok) | every \`services/<id>/\` resolves to a landscape element and every binding holds | nothing — it is the confirmation |

`;
