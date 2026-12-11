/**
 * The body lines of a requirement, as patterns: the key lines (`Requirement-ID:`,
 * `Based-On:`, `Capability:`, `Realizes:`, `Schemas:`) a requirement carries
 * between its heading and its first scenario.
 *
 * Split out of `../spec.ts` when that file passed its line limit. Each pattern
 * is read by more than one module — `../parse.ts` consumes the captures,
 * `./directives.ts` grades the keys that nearly match, `../spec.ts` writes the
 * identity lines back out, and the writers in `commands/` find the line before
 * they append one (migrate-openspec) or rewrite it in place (rebase) — and one
 * spelling here is what keeps them agreeing.
 */
export const REQUIREMENT_ID_LINE_RE = /^\s*Requirement-ID:\s*(.*?)\s*$/i;
export const BASED_ON_LINE_RE = /^\s*Based-On:\s*(.*?)\s*$/i;

/**
 * The `Capability:` body line (also accepted: `Capabilities:`), exactly as the
 * parser reads it — `../parse.ts` consumes the capture, migrate-openspec's
 * materializer tests presence with it before appending its own line. One
 * spelling on purpose: two copies of a grammar is how a "presence" test and
 * the parse quietly stop agreeing about what counts as the line.
 */
export const CAPABILITY_LINE_RE = /^\s*Capabilit(?:y|ies):\s*(.+?)\s*$/i;

/**
 * The `Realizes:` body line. One spelling only — no `Realize:` singular
 * alternative, unlike `Operations?:` and the rest — because the verb already
 * reads correctly for one entry and for six, and the plural forms in the older
 * lines exist to forgive a NOUN that changes shape. A grammar with an
 * alternative nobody needs is one more thing two readers can disagree about.
 */
export const REALIZES_LINE_RE = /^\s*Realizes:\s*(.+?)\s*$/i;

/**
 * The `Schemas:` body line (also `Schema:`, forgiving the noun as
 * `Operations?:` does). Exported because two readers recognise it — the parser
 * and the directive guard — and one spelling is what keeps them agreeing.
 */
export const SCHEMAS_LINE_RE = /^\s*Schemas?:\s*(.+?)\s*$/i;
