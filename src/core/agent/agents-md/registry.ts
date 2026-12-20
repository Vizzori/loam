/**
 * The repository registry's rows of the `/loam-check` fix table — the file's own
 * findings in the `--all` table of ../workflows/check.ts, interpolated in place
 * ahead of the `subsystem.*` rows, and `repo.unregistered` in the `--service`
 * table, whose scope it is raised in. A module of its own because check.ts sat against the
 * file-line limit, and these rows are one subject: `architecture/repos.yaml`.
 *
 * They are fix-table rows in every sense that matters: `loam explain` parses
 * them out of the shipped /loam-check body (core/explain/fix-tables.ts) and
 * test/codes-drift.test.ts reads them as the documentation of each `repo.*`
 * code. So the grammar is the table's — one row per line, each ending in the
 * newline that closes it, the first starting at the first character.
 */
export const REGISTRY_FIX_ROWS = `| \`repo.registry-invalid\` | \`architecture/repos.yaml\` exists and does not parse, is not UTF-8, holds an alias that does not resolve, or is not a mapping of service id to repository. The file is the switch for \`repo.unregistered\`, so while it is unreadable no service's repository resolves and none is graded as unregistered | fix the file the parser names; or delete it, which switches the registry off and grades the fleet exactly as before it existed |
| \`repo.entry-invalid\` | one entry of \`architecture/repos.yaml\` loam cannot use: the key is not a legal service id, \`remote\` or \`path\` is missing (both are required, nothing is defaulted at read time), \`subdir\` is absolute or steps out with \`..\`, or \`remote\` carries a credential (a user name or token before the host of an http(s) URL), starts with \`-\` or holds white space, or either holds a control character, a double quote, a backtick or \`$(\`. \`subject\` is the key, and the message never repeats the remote. The other entries still count | correct the entry the message names; \`loam repo add\` writes a well-formed one. For a credential, write the URL without it and tell a human: a token that was committed needs revoking |
| \`repo.undeclared\` (warn) | an entry of \`architecture/repos.yaml\` names a service that is neither a directory under \`services/\`, nor carried by a feature in flight, nor bound by any element on the fleet map — a typo, or a service renamed or removed. A service the map binds but nobody has adopted yet is legal: register, then adopt is the normal order | fix the key to the real id, or remove the entry |
| \`repo.path-inside\` | an entry's \`path\` resolves to the docs repo or below it. A clone there is either committed into the docs repo or ignored by it, and an ignored directory is invisible to ripgrep — and so to every agent's code search. A path ABOVE the docs repo is legal (a docs repo living inside its service's repository registers it at \`..\`) | move the clone beside the docs repo and set \`path\` to \`../<repo>\` |
| \`repo.path-absolute\` (warn) | an entry's \`path\` is absolute: it resolves on the machine that wrote it and on no other, and the file is committed | rewrite it relative to the docs repo, e.g. \`../<repo>\` |
`;

/**
 * The one registry row that belongs to a SERVICE target: interpolated into the
 * \`--service <id>\` table, which \`--all\` runs for every service, so
 * \`loam explain\` reports the scope it is actually raised in.
 */
export const REGISTRY_SERVICE_ROW = `| \`repo.unregistered\` | \`architecture/repos.yaml\` exists and a service under \`services/\` has no entry in it — once the registry exists, every declared service names the repository its code lives in. Graded on the service's own target, so a single-service run from the docs repo (\`loam validate <id>\`, \`--service <id>\`) raises it, and so does a \`--base\` run that adds a service. On a \`--base\` run whose branch edits the file — creates it, or deletes an entry — the fleet target carries it for every service out of scope. Not raised on the target of the service a service repo is bound to (its CI could not fix it), nor beside \`service.unknown\`, and never while the file is absent | \`loam repo add <id> --remote <git-url>\` from the docs repo — ask a human for the URL if the code is not to hand; never invent one. \`loam repo list\` lists every service still owed an entry |
`;
