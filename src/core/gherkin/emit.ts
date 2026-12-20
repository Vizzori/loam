/**
 * A requirement set as a `.feature` file: what gets written where, and what the
 * text says.
 *
 * The plan is separate from the render because the two answer to different
 * owners — where a suite lands is the service repository's layout question
 * (`./stamp.ts` owns the root), while what a scenario reads like is the
 * requirement's. Every emitted scenario carries the digest tag the claim
 * checklist matches on, which is why nothing here may reword a scenario body.
 */
import { type Requirement } from "../document/spec.js";
import { featureKeywordLines, scenarioGherkin } from "../vocabulary/steps.js";
import { existsSync } from "node:fs";
import { featureSpecPaths, SPEC_AXES, type SpecAxis } from "../repo/paths.js";
import { locateServicePaths } from "../repo/service-target.js";
import type { FeatureEntry } from "../repo/entries.js";
import type { FleetContext } from "../fleet-context.js";
import type { DocsDir } from "../kernel/ids/dirs.js";
import type { PathableService } from "../kernel/ids/service.js";
import { pathSlug } from "../kernel/text/slug.js";
import { type ScenarioAxis } from "./digest.js";
import { gherkinStampLine, scenarioDigest, scenarioDigestTag } from "./stamp.js";

/** What an emission plan is made from: the requirements of each spec axis. */
export type ByAxis = Array<{ axis: SpecAxis; reqs: Requirement[] }>;

/** The axis label the machine contract speaks. */
export function axisLabel(axis: SpecAxis): "business" | "arch" {
  return axis.key === "archSpec" ? "arch" : "business";
}

/**
 * A requirement name as a file name: `pathSlug`'s rule (core/kernel/text/
 * slug.ts), which `loam new` names a feature directory by too.
 *
 * That rule keeps letters of every script, not `[a-z0-9]`, because an
 * ASCII-only slug is not a slug of a non-Latin fleet — it is the empty string.
 * Every requirement written in Chinese, Japanese, Korean, Greek, Cyrillic or
 * Hebrew slugged to nothing, fell back to `requirement`, and the whole
 * service's suite came out as `requirement.feature`, `requirement-2.feature`,
 * … : file names that name nothing, in the one place the mapping is supposed to
 * be legible. Its module says why Latin accents fold and nothing else does.
 *
 * A name the rule leaves empty (all punctuation or emoji) falls back to
 * "requirement" and lets the collision counter number it. Runs collapse to a
 * SINGLE hyphen, which is what keeps the `arch--` prefix an axis marker no
 * business slug can spell.
 */
export function slugOf(name: string): string {
  const s = pathSlug(name);
  return s.length > 0 ? s : "requirement";
}

export interface PlannedFeature {
  /** File name under `<gherkinDir>/loam/` — flat, never a subdirectory. */
  fileName: string;
  axis: SpecAxis;
  requirement: Requirement;
  /** One digest per scenario, in scenario order — what the stamps say. */
  digests: string[];
  /**
   * Names of scenarios that yielded ZERO steps — numbered-step or prose-only
   * legacy bodies. Their `Scenario:` blocks are description-only: cucumber
   * runs them vacuously green, while `--results` (which requires at least one
   * passed step) can never confirm them — so the emission must say so out
   * loud, and the fix is rewording the spec bullets, never editing the file.
   */
  stepless: string[];
  /**
   * Names of scenarios whose markdown table could not be read as `Examples`, or
   * that hold rows at the margin after the one that was — see
   * `ScenarioGherkin.malformedExamples`. The rows stay in the description and
   * the file is valid Gherkin, so nothing downstream can notice: the emission
   * (and `loam validate`) is the only place this is visible at all.
   */
  malformedExamples: string[];
  /**
   * Names of scenarios that wrote a fenced block or an indented table where it
   * could not become a step argument, or a line under a step that is not one —
   * see `ScenarioGherkin.strandedBlocks`. The text survives as description, so
   * the file is valid Gherkin and the document still reads correctly; what is
   * gone is the ARGUMENT, or the rest of the step's sentence.
   */
  strandedBlocks: string[];
  /**
   * Description lines Gherkin reads as a tag, a step, a scenario or a rule —
   * see `ScenarioGherkin.keywordLines`. Unlike the three lists above these
   * name the LINE, because one line is what the author rewords, and a line in
   * the requirement's own text carries no `scenario`: it sits in the `Feature:`
   * description, where a quoted `@Transactional` refuses the file just the same.
   */
  keywordLines: KeywordLine[];
  content: string;
}

/** One description line Gherkin will not read as description, and where it is. */
export interface KeywordLine {
  /** The scenario whose description holds it; absent for the requirement's own text. */
  scenario?: string;
  line: string;
}

/** What one requirement renders to, beside the file's text. */
type Rendered = Pick<PlannedFeature, "content" | "digests" | "stepless" | "malformedExamples" | "strandedBlocks" | "keywordLines">;

/**
 * The emission plan for one scope: one `.feature` per requirement.
 *
 * File naming is the mapping's contract, so it is spelled here once:
 * `<slug>.feature` for the business axis, `arch--<slug>.feature` for the
 * architecture axis — flat and diffable, and collision-proof across axes
 * because slugs collapse punctuation runs to a single hyphen, so no business
 * slug can ever begin `arch--`. Two requirements slugging identically are
 * disambiguated in document order: the first keeps the bare slug, later ones
 * take `-2`, `-3`, … (counting up past any name that already owns the suffix).
 * `opts.living` makes a feature scope number like the living one (`fileNames`).
 * Without it a feature scope numbers its delta alone, which only a caller that
 * reads `content` and never `fileName` may use.
 *
 * Tags ride the `Feature:` line and are inherited by every scenario in the
 * file: `@<FEAT>` in feature mode (living emissions carry no feature tag),
 * `@architecture` on the arch axis.
 *
 * `opts.service` is the suite's owner and salts every digest stamp — the same
 * service `loam verify` files the matching claims under. Required, not
 * defaulted: an emission that guessed it would stamp tags no claim matches.
 */
export function planEmission(
  byAxis: ByAxis,
  opts: { service: string; featureTag?: string; version: string; living?: ByAxis },
): PlannedFeature[] {
  const out: PlannedFeature[] = [];
  for (const { axis, reqs } of byAxis) {
    const living = opts.living?.find((l) => l.axis.key === axis.key)?.reqs;
    for (const { requirement: r, fileName } of fileNames(axis, reqs, living)) {
      const tags = [
        ...(opts.featureTag === undefined ? [] : [`@${opts.featureTag}`]),
        ...(axis.key === "archSpec" ? ["@architecture"] : []),
      ];
      const rendered = renderFeature(r, { tags, version: opts.version }, opts.service, axisLabel(axis));
      out.push({ fileName, axis, requirement: r, ...rendered });
    }
  }
  return out;
}

/**
 * One axis's file names, paired with the requirements they are for, in
 * `reqs` order. The axis prefix keeps the two axes apart, so each axis
 * numbers on its own.
 *
 * Without `living` this is the scope numbering itself, which is the living
 * run's. A feature scope cannot number only its own delta. The `-2` counter
 * depends on which names come first, so "Authorize a payment!" took the bare
 * `authorize-a-payment.feature` in a feature that changes only it. In the
 * living suite that file belongs to "Authorize a payment", and the feature
 * run overwrote it. So a feature scope numbers every living requirement first
 * and gives each of its own the name of the living requirement it selects.
 * Selection follows the merge (`../document/apply.ts`, which points back
 * here): the `Requirement-ID` when the delta gives one, the exact heading
 * otherwise, the first match either way. That holds for ADDED as well, which
 * the merge lets replace an existing requirement. Like the merge, it selects
 * among the requirements as the delta's earlier ADDED and MODIFIED entries
 * left them: renamed by an earlier entry, a requirement answers to its new
 * heading only, and one an earlier entry appended can be selected too. A
 * REMOVED entry never reaches it (the caller keeps ADDED and MODIFIED only),
 * so a requirement the delta both removes and changes keeps its living name
 * here, where the merge drops it or appends it again. A requirement that
 * selects nothing numbers on past every living name. That is where the merge
 * appends it, and no living requirement holds that name when the run reads
 * the living spec.
 *
 * Nothing refuses a delta that selects one requirement twice. Each entry
 * still gets a file of its own, so the run never writes one file twice. The
 * requirement's name goes to the LAST entry, whose words the merge keeps in
 * its place, and the earlier ones number past every other name.
 *
 * The numbering is the living one as the feature's run reads it. Any
 * archive, this feature's own included, that adds, removes or renames a
 * requirement in the same `-N` sequence (one that slugs alike, or whose own
 * slug is a numbered name of it, as "Capture a payment 2" holds
 * `capture-a-payment-2.feature`) can renumber it. After this feature's own
 * archive, the next living run renames the files. While the feature is in
 * flight, only its next `loam gherkin <FEAT>` moves its file: a living run
 * keeps an in-flight file under the name it has. When another feature's
 * archive has given that name to another requirement, the living run keeps
 * the file for that requirement too, writes nothing for it and deletes a
 * file it had under another name (`gherkin.missing`), until this feature's
 * run or archive and the living run after it.
 */
function fileNames(
  axis: SpecAxis,
  reqs: Requirement[],
  living: Requirement[] | undefined,
): Array<{ requirement: Requirement; fileName: string }> {
  const prefix = axis.key === "archSpec" ? "arch--" : "";
  const used = new Set<string>();
  const next = (name: string): string => {
    const base = prefix + slugOf(name);
    let fileName = `${base}.feature`;
    for (let n = 2; used.has(fileName); n += 1) fileName = `${base}-${n}.feature`;
    used.add(fileName);
    return fileName;
  };
  if (living === undefined) return reqs.map((r) => ({ requirement: r, fileName: next(r.name) }));
  // One slot per requirement of the spec the merge is building: its file
  // name, the heading and id it carries after the entries read so far, and
  // the entry that holds it. The id never changes: an entry that selects by
  // Requirement-ID selects an equal one, and an entry written by heading
  // alone keeps the requirement's id, as the merge's `inheritedId` does.
  type Slot = { name: string; readonly id: Requirement["id"]; fileName: string; holder?: Requirement };
  const slots: Slot[] = living.map((l) => ({ name: l.name, id: l.id, fileName: next(l.name) }));
  for (const r of reqs) {
    const slot = slots.find((s) => (r.id === undefined ? s.name === r.name : s.id === r.id));
    if (slot === undefined) {
      slots.push({ name: r.name, id: r.id, fileName: next(r.name), holder: r });
    } else {
      slot.name = r.name;
      slot.holder = r;
    }
  }
  const held = new Map<Requirement, string>();
  for (const s of slots) if (s.holder !== undefined) held.set(s.holder, s.fileName);
  return reqs.map((r) => ({ requirement: r, fileName: held.get(r) ?? next(r.name) }));
}

/**
 * One requirement as one `.feature` file: `Feature:` is the requirement name,
 * its body text (Operations:/Covers: lines included — they are part of what
 * the requirement says) becomes the feature description, and each scenario
 * renders under its `@loam-digest-…` tag — the tag line sits directly above
 * the `Scenario:` keyword, where Gherkin puts scenario-level tags, so the
 * runner attaches it to the scenario and carries it into the JSON report.
 * Deterministic to the byte.
 *
 * `service` is the owner of the suite being written, and it salts every digest
 * — the same service `loam verify` files the matching claims under. The two
 * have to be the same string or the stamps this writes match no claim at all.
 */
/** What the emitted file is stamped with, beside the requirement it renders. */
export interface Stamp {
  tags: string[];
  version: string;
}

export function renderFeature(
  r: Requirement,
  stamp: Stamp,
  service: string,
  axis: ScenarioAxis = "business",
): Rendered {
  const { tags, version } = stamp;
  const lines: string[] = [gherkinStampLine(version)];
  if (tags.length > 0) lines.push(tags.join(" "));
  lines.push(`Feature: ${r.name}`);
  const text = r.text.join("\n").trim();
  if (text.length > 0) {
    lines.push("");
    for (const l of text.split("\n")) lines.push(l.length > 0 ? `  ${l}` : "");
  }
  const digests: string[] = [];
  const stepless: string[] = [];
  const malformedExamples: string[] = [];
  const strandedBlocks: string[] = [];
  const keywordLines: KeywordLine[] = featureKeywordLines(r.text).map((line) => ({ line }));
  for (const s of r.scenarios) {
    // The digest hashes the WHOLE body, table rows included, so a changed cell
    // is a changed scenario: `gherkin.stale` fires on an edited case exactly as
    // it does on an edited step, and the claim it answers moves with it. It is
    // also why a change to THIS renderer moves no digest: the hash is over the
    // markdown source, so a suite generated before a grammar change keeps its
    // stamps and grades `gherkin.current` until somebody regenerates it.
    const digest = scenarioDigest(service, s.lines, axis);
    digests.push(digest);
    const shape = scenarioGherkin(s.lines);
    const { description, steps, examples } = shape;
    if (steps.length === 0) stepless.push(s.name);
    if (shape.malformedExamples) malformedExamples.push(s.name);
    if (shape.strandedBlocks) strandedBlocks.push(s.name);
    for (const line of shape.keywordLines) keywordLines.push({ scenario: s.name, line });
    // The keyword is the whole difference between one case and twenty: cucumber
    // expands an outline into one report element per row, each carrying this
    // scenario's tag, and `runnerAnswers` confirms the claim only when every
    // one of them passed.
    lines.push("", `  ${scenarioDigestTag(digest)}`, `  ${examples === null ? "Scenario" : "Scenario Outline"}: ${s.name}`);
    for (const d of description) lines.push(`    ${d}`);
    for (const st of steps) {
      lines.push(`    ${st.text}`);
      // Gherkin puts a step's argument UNDER the step, indented past it, and
      // permits at most one of each kind. Docstring first, so a step carrying
      // both reads request-then-expectation.
      if (st.docstring !== undefined) {
        lines.push(`      """${st.docstring.contentType ?? ""}`);
        // A payload containing its own `"""` would close the block early and
        // silently move the rest of the request body into the step list.
        for (const l of st.docstring.lines) lines.push(l.length === 0 ? "" : `      ${l.replace(/"""/g, '\\"\\"\\"')}`);
        lines.push('      """');
      }
      if (st.table !== undefined) for (const row of st.table) lines.push(`      ${tableRow(row, st.table)}`);
    }
    if (examples !== null) {
      lines.push("", "    Examples:");
      for (const row of [examples.header, ...examples.rows]) lines.push(`      ${tableRow(row, [examples.header, ...examples.rows])}`);
    }
  }
  return { content: lines.join("\n") + "\n", digests, stepless, malformedExamples, strandedBlocks, keywordLines };
}

/**
 * One table row — an `Examples` case or a step's data table — with columns
 * padded to the widest cell in that table.
 *
 * Padding is cosmetic to cucumber and deliberate here: these files are read in
 * review as often as they are run, and an unaligned twenty-row matrix is where
 * a wrong cell hides. Deterministic to the byte, like everything else the
 * emitter writes — the widths come from the table alone.
 *
 * ESCAPING IS NOT COSMETIC. Gherkin's table grammar ends a cell at `|`, so a
 * cell containing one silently becomes two cells and every row after it
 * disagrees with the header; `\` and a literal newline are the same class. The
 * escapes go on before the padding is measured, because the emitted width is
 * the escaped width — measuring the raw cell produced columns that drifted by
 * one character per escape.
 */
function tableRow(row: string[], all: readonly string[][]): string {
  const esc = (c: string): string => c.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, "\\n");
  const widths = row.map((_, i) => Math.max(...all.map((r) => esc(r[i] ?? "").length)));
  return `| ${row.map((c, i) => esc(c).padEnd(widths[i]!)).join(" | ")} |`;
}

/**
 * The requirement set per axis exactly as `loam gherkin` takes it — the living
 * specs minus REMOVED, or one feature's ADDED and MODIFIED for this service —
 * so the edit check re-emits from the same input the writer read.
 */
export async function emissionInput(
  ctx: { docsDir: DocsDir; service: PathableService; fleet: FleetContext },
  feature?: FeatureEntry,
): Promise<ByAxis> {
  const paths =
    feature === undefined
      ? await locateServicePaths(ctx.docsDir, ctx.service, ctx.fleet)
      : featureSpecPaths(feature.dir, ctx.service);
  const keep = (r: Requirement): boolean =>
    feature === undefined ? r.kind !== "REMOVED" : r.kind === "ADDED" || r.kind === "MODIFIED";
  const out: ByAxis = [];
  for (const axis of SPEC_AXES) {
    const path = paths[axis.key];
    out.push({ axis, reqs: existsSync(path) ? (await ctx.fleet.readRequirements(path)).filter(keep) : [] });
  }
  return out;
}
