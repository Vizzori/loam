/**
 * The document-contract axis's fix tables — the rows `loam explain` answers
 * for the JSON Schema codes, interpolated into the /loam-check body
 * (`../check.ts`) right before its confirmations table.
 *
 * A module of its own because the body it belongs to sits at the file-size
 * limit, and these rows are one axis's whole vocabulary: the service-scope
 * table grades `services/<id>/schemas/` as it stands, the feature-scope table
 * grades `features/<FEAT>/specs/<svc>/schemas/` against the tree the archive
 * would leave. Each table keeps its own introducing paragraph, because that is
 * where `loam explain` reads a row's scope from (`core/explain/fix-tables.ts`)
 * and `schema.invalid` means a different file in each.
 *
 * The assembly contract is the one every part of a body keeps: this string
 * starts at the first character of its opening line and ends with the blank
 * line that separates it from what follows.
 */
export const SCHEMA_FIX_TABLES = `\`--service <id>\` — JSON Schemas under \`schemas/\`:

| code | what it means | what to do |
|---|---|---|
| \`schema.invalid\` | a document under \`schemas/\` is not a schema loam can read: it does not parse as JSON, its root is not an object, its file name is not \`<name>.schema.json\` with \`<name>\` lowercase words joined by \`-\` or \`.\`, its \`$schema\` is absent or names a draft other than 2020-12, 2019-09 or draft-07, or a keyword has the wrong shape (\`required\` that is not a list of names, a \`pattern\` that does not compile, array-form \`items\` under 2020-12) — or a living file carries the feature-only \`x-loam-remove\` marker. \`details\` lists every problem with its JSON Pointer | fix the document at the pointer the finding names; a misnamed or stray \`.json\` file is renamed or moved out of \`schemas/\` |
| \`schema.id-duplicate\` | two documents in the docs repo declare the same root \`$id\` — a \`$ref\` to that URI lands on whichever one a validator loaded first | give each contract its own \`$id\` |
| \`schema.ref-unresolved\` | a \`$ref\` resolves to nothing INSIDE the docs repo: a JSON Pointer to no member, an anchor nobody declares (\`$anchor\`, \`$dynamicAnchor\`, draft-07's \`$id: '#name'\`), a relative file that is absent, not JSON or outside the docs repo, or an absolute URI no published schema declares as its \`$id\`. loam never fetches a URL, so a reference to a schema somewhere else is a contract the docs repo does not hold | point the reference at what exists, or publish the schema it means in the docs repo with that \`$id\` |
| \`spine.schema-undefined\` | a \`<service>/<name>\` token names no published schema: a requirement's \`Schemas:\` line (graded on the service that carries it), or an edge's \`metadata { schema }\` (graded on the owner the token names, else the edge's source service). The message names the nearest schema or service when one is close | correct the token, or publish \`services/<owner>/schemas/<name>.schema.json\` |
| \`schema.valid\` (ok) | every document in the service's \`schemas/\` reads as JSON Schema in a draft loam reads, has a unique \`$id\` and resolves every \`$ref\` inside the docs repo; the message names the drafts | nothing — it is the confirmation |

\`--feature <FEAT-id>\` — schema deltas, graded as merged:

| code | what it means | what to do |
|---|---|---|
| \`schema.invalid\` (never overridable) | a delta document is not a schema the archive can copy — the service-scope reasons, or a retirement marker carrying anything beside \`"x-loam-remove": true\`, or a \`.json\` file not named \`<name>.schema.json\`. \`--approve\` does not override it: the archive would publish a contract nothing can read | fix the document, or write the bare marker |
| \`schema.remove-target-missing\` (never overridable) | a retirement names a schema the service does not publish — the archive would remove nothing while reporting a retirement | check the file name against \`services/<svc>/schemas/\` |
| \`schema.id-duplicate\` | a created or replaced document's root \`$id\` is already declared by another schema the merge leaves in place | give it its own \`$id\` |
| \`schema.ref-unresolved\` | a \`$ref\` in a delta document resolves to nothing in the merged tree — or a replacement takes away what an UNTOUCHED living schema \`$ref\`s, so that schema breaks without this feature touching it | fix the reference, or keep what the other schema points at (or carry its update in this feature) |
| \`schema.remove-consumed\` | the feature retires a schema something still names after the merge: an edge's \`metadata { schema }\`, a living requirement's \`Schemas:\` line this feature does not remove or rewrite, or another living schema's \`$ref\`. Fails closed: a map that does not parse, or a spec that does not read, counts as a consumer | move every consumer off it in this feature — the message names the first ones, \`details\` all of them — or archive with \`--approve\` |
| \`spine.schema-undefined\` | a requirement delta's \`Schemas:\` line, or a tagged edge's \`metadata { schema }\`, names a schema the merged tree would not publish | publish it in this feature (\`specs/<owner>/schemas/<name>.schema.json\`), or correct the token |

`;
