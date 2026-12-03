/**
 * `loam repo <verb>` — the docs repo's registry of where each service's code is
 * checked out (`architecture/repos.yaml`, `core/checkout/registry.ts`).
 *
 * ONE registration with the verbs dispatched inside the action, deliberately
 * not Commander subcommands — `commands/subsystem/subsystem.ts` says why: the
 * command-count guard in test/agents.test.ts would read nested subcommands as
 * one command and count them as several. The option superset is declared once
 * and a flag on a verb that does not read it is refused, because a silently
 * ignored `--remote` on `list` is a registration that did not happen.
 */
import type { Command } from "commander";
import { configOrRefuse, fail } from "../../core/envelope/json.js";
import { DocsRepoUnavailableError } from "../../core/repo/state.js";
import { docsRepoReady, reportDocsRepoError } from "../policy/gate.js";
import { runAdd } from "./add.js";
import { runList } from "./list.js";

interface RepoOptions {
  remote?: string;
  path?: string;
  subdir?: string;
  json?: boolean;
}

const VERBS = ["add", "list"] as const;

/** Why this invocation mixes a verb with an argument or flag it does not read, or null. */
function misuse(verb: (typeof VERBS)[number], service: string | undefined, opts: RepoOptions): string | null {
  if (verb === "add") return null;
  if (service !== undefined) return `\`repo list\` takes no service id — it lists every registered repository.`;
  for (const [flag, value] of [["--remote", opts.remote], ["--path", opts.path], ["--subdir", opts.subdir]] as const) {
    if (value !== undefined) return `${flag} belongs to \`repo add\`.`;
  }
  return null;
}

export function registerRepo(program: Command): void {
  program
    .command("repo")
    .description("Register where each service's code is checked out beside the docs repo, and see what is cloned here")
    .argument("<verb>", VERBS.join(" | "))
    .argument("[service]", "add: the service id to register")
    .option("--remote <url>", "add: the git URL the service's code is cloned from")
    .option("--path <dir>", "add: where the clone sits, relative to the docs repo (default ../<repository name>)")
    .option("--subdir <dir>", "add: the service's directory inside the clone, when one repository holds several services")
    .option("--json", "emit the machine contract instead of the human view")
    .action(async (verb: string, service: string | undefined, opts: RepoOptions) => {
      const json = opts.json === true;
      const known = VERBS.find((v) => v === verb);
      if (known === undefined) return void fail(json, "invalid-option", `Unknown verb '${verb}'. Expected: ${VERBS.join(" | ")}.`);
      const wrong = misuse(known, service, opts);
      if (wrong !== null) return void fail(json, "invalid-option", wrong);
      const config = await configOrRefuse(json);
      if (config === null) return;
      // "services": both verbs read the declared set — `list` for what is
      // unregistered, `add` for the near-miss warning — and a directory with no
      // services/ is not a docs repo to register anything in.
      if (!docsRepoReady(json, config.docsDir, "services")) return;
      try {
        if (known === "add") await runAdd({ json, docsDir: config.docsDir, service, flags: opts });
        else await runList(json, config.docsDir);
      } catch (err) {
        if (!(err instanceof DocsRepoUnavailableError)) throw err;
        reportDocsRepoError(json, err);
      }
    });
}
