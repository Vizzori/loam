/**
 * Whether the model this merge would leave behind is one LikeC4 can read.
 *
 * The seam that HAS the other document: an extending model is never parsed
 * alone, it is parsed beside the `architecture/` project, and the project the
 * merge must be proven against is the one the archive would leave behind — the
 * merged map, not the living one. `core/c4/splice` is a pure text-to-text
 * computation — texts in, texts out — so proving the result is a separate step.
 *
 * It lived in `commands/archive/plan/model/` while the archive was its only
 * caller, and moved here when it stopped being one: `delta.merge-refused`
 * (`core/coherence/specification/unmerged.ts`) is the feature gate's
 * PREDICTION of the archive's merge, and it read the same merge preview without
 * ever running this net. A delta whose routed model would not parse — an edge
 * from one product's part to another product's part, routed into a model that
 * sees the map and no other service's model — was predicted clean by
 * `validate --feature` and `loam status`, and refused by the archive alone
 * (a real fleet, 2026-12-11). Both now run this function and speak
 * `modelMergeRefusal`'s sentence, so the prediction and the refusal cannot
 * disagree. Not in `../merge/`: it reads `../architecture.ts` and
 * `../load.ts`, and `../staged.ts` imports that package, so the edge back
 * would be a cycle. And a package of its own rather than a file of
 * `core/c4/project/` only because that package already holds five files.
 * Its subject is `../staged.ts`'s — stage `architecture/` with a merged
 * document in place and parse it — and the two belong together the day that
 * package is split.
 *
 * READING the fleet's extending models used to be here too, as the other half
 * of one seam. It moved to `core/c4/service-model/fleet/extending.ts` when the
 * archive stopped being the only reader: `core/c4/project/staged.ts` previews
 * the same merge for every feature-side gate, and `core/` may not import
 * `commands/`. That module's header carries the fail-open the move closes.
 */
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { errorText } from "../../likec4.js";
import { architectureProjectDocuments } from "../architecture.js";
import { asLoadedDoc, loadProject } from "../load.js";
import type { DocsDir } from "../../../kernel/ids/dirs.js";
import { repoPath } from "../../../envelope/json.js";
import { landscapePath } from "../../../repo/paths.js";

export interface ModelProof {
  docsDir: DocsDir;
  /** The merged landscape, or null when this archive leaves the map as it is. */
  landscape: string | null;
  /** The merged model: repo-relative path, and the text the archive would write. */
  model: { path: string; content: string };
}

/**
 * What LikeC4 says about the model this merge would leave, read the way the
 * per-service grade reads it — the `architecture/` project plus this one file.
 *
 * Empty means clean. Anything else refuses the archive at plan time, with
 * nothing written, for the reason the landscape's own parse net exists:
 * splicing is text surgery, and a document that does not parse takes a whole
 * service's grade down (`c4.invalid`) the moment it lands.
 *
 * Errors carry the path the author wrote rather than the staged copy's, and a
 * staging failure is reported as an error rather than swallowed: a merge that
 * could not be proven is not one that passed.
 */
export async function modelMergeErrors(proof: ModelProof): Promise<string[]> {
  const { docsDir, landscape, model } = proof;
  let root: string | undefined;
  try {
    root = await mkdtemp(join(tmpdir(), "loam-model-merge-"));
    const map = resolve(landscapePath(docsDir));
    const authored = new Map<string, string>();
    const staged: string[] = [];
    for (const path of await architectureProjectDocuments(docsDir)) {
      const rel = repoPath(docsDir, path);
      const at =
        landscape !== null && resolve(path) === map
          ? await write(root, rel, landscape)
          : await copy(root, rel, path);
      authored.set(at, rel);
      staged.push(at);
    }
    const at = await write(root, model.path, model.content);
    authored.set(at, model.path);
    staged.push(at);
    const doc = asLoadedDoc(await loadProject(root, staged));
    return doc.errors.map((e) => {
      const where = e.sourceFsPath === undefined ? undefined : authored.get(resolve(e.sourceFsPath));
      return where === undefined ? errorText(e) : `${where} ${errorText(e)}`;
    });
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  } finally {
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  }
}

/**
 * Why the archive refuses a merged model `modelMergeErrors` found errors in —
 * the one sentence the archive's `merge-failed` and the feature gate's
 * `delta.merge-refused` both carry, so the refusal and its prediction read
 * alike.
 */
export function modelMergeRefusal(path: string, errors: readonly string[]): string {
  return (
    `the merged ${path} would not parse (${errors.length} error(s): ${errors.slice(0, 3).join("; ")}) — ` +
    `nothing was written. This model is read inside the architecture/ project — the merged landscape and the ` +
    `other architecture/ documents — and no other service's model, so an addition fits only if every element ` +
    `it names is in that project (a kind, tag or color nothing there declares is refused before this, by name). ` +
    `Most often it is a reference to ANOTHER service's interior, which lives in that service's own model and is ` +
    `not in this project — draw that call service to service on the map instead. Fix the delta, then re-run — ` +
    `unless every error above is in a living architecture/ document and \`landscape.invalid\` says the same: then ` +
    `the living project does not parse without this feature either, and no merge fits into it, so fix that first`
  );
}

/** Mirror one authored document into the staged tree at its docs-relative path. */
async function copy(root: string, rel: string, path: string): Promise<string> {
  const dest = join(root, ...rel.split("/"));
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(path, dest);
  return resolve(dest);
}

/** The same for bytes loam holds rather than a file — the merge previews. */
async function write(root: string, rel: string, content: string): Promise<string> {
  const dest = join(root, ...rel.split("/"));
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, content, "utf8");
  return resolve(dest);
}
