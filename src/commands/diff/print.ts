/**
 * Human rendering for `loam diff` — per-service blocks with the shared
 * severity glyphs, victims as detail lines, one summary line. The JSON side
 * lives in `diff.ts` beside the envelope; this module owns only the text.
 */
import { SEVERITY_MARK } from "../../core/vocabulary/report.js";
import { type FleetDiff, type ServiceDiff } from "../../core/diff/semantic.js";
import { NOT_COMPARED } from "../../core/diff/not-compared.js";

function printService(s: ServiceDiff): void {
  console.log(`\n${s.id} — ${s.change}`);
  if (s.ambiguous !== undefined) {
    console.log(
      `  ⚠ service identity ambiguous — claimed by ${s.ambiguous.join(" and ")}; ` +
        `findings for this service are suspended, not empty`,
    );
  }
  for (const u of s.unreadable) {
    // Suspension is not silence: the reader must see that this axis was not
    // graded, or an unreadable file reads as "nothing changed here".
    console.log(`  ⚠ ${u.side}: ${u.path} could not be read — ${u.error}; findings on this axis are suspended, not empty`);
  }
  for (const f of s.findings) {
    console.log(`  ${SEVERITY_MARK[f.severity]} ${f.code}: ${f.message}`);
    for (const d of f.details ?? []) console.log(`    - ${d}`);
  }
}

/**
 * One family per line: the entries carry their own commas (`capabilities/,
 * architecture/capabilities.yaml`), and thirteen of them on the one parenthesised
 * line the single `arch.spec.md` entry used to fit on is a line nobody reads
 * to the end — which is the whole job of the list.
 */
function printNotCompared(indent: string): void {
  console.log(`${indent}not compared — this diff says nothing about:`);
  for (const family of NOT_COMPARED) console.log(`${indent}  - ${family}`);
}

export function printDiff(diff: FleetDiff, base: { ref: string; commit: string }): void {
  console.log(`diff vs ${base.ref} (${base.commit.slice(0, 12)})`);
  const changed = diff.services.filter((s) => s.change !== "unchanged");
  if (changed.length === 0) {
    console.log("  no fleet-meaningful changes");
    printNotCompared("  ");
    return;
  }
  for (const s of changed) printService(s);
  const sum = diff.summary;
  console.log(
    `\n${sum.added} added · ${sum.removed} removed · ${sum.modified} modified · ${sum.deprecated} deprecated` +
      (sum.unreadable > 0 ? ` · ${sum.unreadable} unreadable` : "") +
      (diff.breaking ? " · BREAKING" : ""),
  );
  printNotCompared("");
}
