/**
 * The families of the docs repo `loam diff` does not read as a change — the
 * `notCompared` list both views print. A module of its own because it is
 * documentation the binary prints, not part of the comparison: `./semantic.ts`
 * is the comparison, and it sat at the file-line limit.
 */
/**
 * What this diff does not compare, said by both views rather than only in a
 * code comment: an empty or quiet diff over a change to `arch.spec.md` read as
 * "nothing changed" (`./semantic.ts`'s `requirementsDiff` says why that axis
 * waits).
 *
 * EVERY family of the docs repo the diff does not read as a change, not only
 * the one with a deferral on record. The list used to name `arch.spec.md`
 * alone, so a branch that drew a new call edge with its `op`, added a
 * capability promise and an arch requirement printed "no fleet-meaningful
 * changes" with that one family disclosed — and the reader took the rest as
 * compared (measured on examples/docs, 2026-12-11).
 *
 * What the diff compares: per service, the `services/<id>/` directory,
 * `spec.md`'s requirements, the OpenAPI operations and the AsyncAPI messages;
 * across services, the `spec.md` or `arch.spec.md` lines that name another
 * service's operation or message (`diff.consumer-*`). The map's edges and the
 * use-case hops are READ, but only to name the consumers of a removal or a
 * modification; `arch.spec.md` is read for its join lines and its
 * readability, never for its requirement inventory. Everything else is in this
 * list — prose, features in flight and the files loam itself writes included —
 * so the list is the complement of that paragraph. The base side classifies
 * `services/` alone (`./base-state.ts`) and the working-tree side reads only
 * `listServices`, which is why the complement is this long.
 *
 * The entries are descriptions, not codes: one leaves the list in the change
 * that teaches the diff to compare it, and the CHANGELOG says so. The order is
 * kept and entries are only appended, so `arch.spec.md requirements` stays
 * first. ROADMAP's `## Later` entry on `loam diff --base` is where comparing
 * each one waits.
 */
export const NOT_COMPARED: readonly string[] = [
  "arch.spec.md requirements",
  "the architecture/ project's elements, edges and deployment",
  "fleet flows (architecture/usecases/)",
  "capability promises (capabilities/, architecture/capabilities.yaml)",
  "obligations and permissions (architecture/obligations.yaml, architecture/permissions.yaml)",
  "service models and service flows (model.likec4, usecases/)",
  "JSON Schemas (schemas/)",
  "health.yaml and steps.yaml",
  "prose (runbook.md, adrs/, glossary/)",
  "features in flight and archived features (features/), verification records included",
  "subsystem placement (subsystem.yaml; a service moved between subsystems diffs unchanged)",
  "UI page-specs (ui/)",
  "files loam writes (AGENTS.md, loam.json, likec4.config.json, the generated views in architecture/)",
];
