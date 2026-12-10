/**
 * The schemas a FEATURE brings: `features/<FEAT>/specs/<svc>/schemas/<name>.schema.json`.
 *
 * Whole-file identity, the way a service's own flows travel
 * (`core/usecases/delta/service/`) and NOT the way its OpenAPI does. A JSON
 * Schema has no slots a merge could walk — no operation, no message, no
 * channel — and a contract assembled from two authors' keywords is a contract
 * neither of them wrote. So a delta document is the whole new file:
 *
 * - a name the service does not publish yet CREATES `schemas/<name>.schema.json`;
 * - a name it does publish REPLACES that file, byte for byte;
 * - a document holding exactly `{ "x-loam-remove": true }` RETIRES it.
 *
 * The archive copies the bytes it graded and nothing else (`commands/archive/plan/contracts/schemas.ts`);
 * the feature gate grades them first against the tree the copy would leave
 * (`core/coherence/schemas/`).
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { FleetContext } from "../../fleet-context.js";
import type { DocsDir, FeatureDir } from "../../kernel/ids/dirs.js";
import type { RawServiceId } from "../../kernel/ids/service.js";
import { featureSpecPaths } from "../../repo/paths.js";
import { locateServicePaths } from "../../repo/service-target.js";
import { readSchemaFile, schemaFileName, schemaFiles, type SchemaRead } from "../read.js";

/** One schema document a feature carries, and where its merge lands. */
export interface SchemaDelta {
  service: RawServiceId;
  /** As read from the feature's `specs/<svc>/schemas/` — `read.path` is the feature's file. */
  read: SchemaRead;
  /** The living path the merge writes, or removes: `<service dir>/schemas/<name>.schema.json`. */
  target: string;
  /** Whether a living file sits at `target` today — a replacement or a retirement, against a creation. */
  living: boolean;
}

/** Every schema document a feature carries, and the misnamed `.json` files beside them. */
export interface FeatureSchemas {
  deltas: SchemaDelta[];
  stray: string[];
}

/**
 * Read a feature's schema deltas, service by service in the order given.
 * Where each lands is resolved through the enumeration, so a service filed
 * into a subsystem receives its schema in the directory it actually lives in,
 * and a service the feature introduces receives it where the archive
 * materialises it — `services/<id>/`, unfiled.
 */
export async function featureSchemaDeltas(
  docsDir: DocsDir,
  featureDir: FeatureDir,
  services: readonly RawServiceId[],
  fleet?: FleetContext,
): Promise<FeatureSchemas> {
  const out: FeatureSchemas = { deltas: [], stray: [] };
  for (const service of services) {
    const listing = await schemaFiles(featureSpecPaths(featureDir, service).schemasDir);
    out.stray.push(...listing.stray);
    if (listing.files.length === 0) continue;
    const livingDir = (await locateServicePaths(docsDir, service, fleet)).schemasDir;
    for (const file of listing.files) {
      const target = join(livingDir, schemaFileName(file.name));
      out.deltas.push({ service, read: await readSchemaFile(file, "delta"), target, living: existsSync(target) });
    }
  }
  return out;
}

/**
 * Does the feature carry at least one schema document for this service? The
 * question `carriesServiceFlows` asks for flows, asked of schemas, and for the
 * same reason: a schema-only service delta is a delta every gate grades and
 * none asks a requirement of — so `loam status` must not call the service's
 * spec owed and the authoring gate must not call its untouched spec.md an
 * empty change. On DOCUMENTS as the gate grades them: any `.json` file counts,
 * a misnamed one included, because `schema.invalid` grades that one too.
 */
export function carriesSchemaDeltas(featureDir: FeatureDir, service: RawServiceId): boolean {
  // Synchronous because its readers are: status builds its rows in one pass.
  // An unreadable directory carries nothing a gate could read.
  try {
    return readdirSync(featureSpecPaths(featureDir, service).schemasDir).some((entry) => entry.endsWith(".json"));
  } catch {
    return false;
  }
}
