/**
 * When two spellings of a git remote name the same repository.
 *
 * The registry states a remote once, as a human typed it; the clone on disk
 * states it as whoever cloned it typed it — `git@host:team/app.git` against
 * `https://host/team/app`, with or without `.git`, with or without a trailing
 * slash, with or without a user. A comparison of the raw strings would call
 * every second checkout on the fleet a stranger, and a check that cries wolf
 * that often is a check people stop reading.
 *
 * The identity is HOST plus PATH and nothing else. The scheme, the user and the
 * port are how a machine reaches the repository, not which repository it is:
 * `ssh://git@host:2222/team/app` and `https://host/team/app` are one project.
 * The host is lower-cased because DNS is case-insensitive; the path is not,
 * because a forge that serves `Team/App` and `team/app` as two projects is
 * allowed to, and calling them one would hide the clone of the wrong one.
 */

/** Strip what never distinguishes two repositories at the end and the start of a path. */
function trimPath(path: string): string {
  return path.replace(/\/+$/, "").replace(/\.git$/, "").replace(/^\/+/, "");
}

/** A Windows drive path (`C:\repos\app`, `C:/repos/app`) — local, never scp-like `host:path`. */
const DRIVE_PATH = /^[a-zA-Z]:[\\/]/;

/** git's scp-like form: `[user@]host:path`, where the path does not start with `//`. */
const SCP_LIKE = /^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.*)$/;

/** A URL with a scheme — `ssh://`, `https://`, `git://`, `file://`. */
const WITH_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * A remote spelling taken apart: the host (null for a local remote) and the
 * trimmed path. Never throws — a spelling no rule recognises is a local path
 * as written, which is exactly as strict as the person who wrote it.
 */
function splitRemote(remote: string): { host: string | null; path: string } {
  const spelled = remote.trim();
  if (WITH_SCHEME.test(spelled)) {
    try {
      const url = new URL(spelled);
      const path = trimPath(decodeURIComponent(url.pathname));
      return url.protocol === "file:" ? { host: null, path } : { host: url.hostname.toLowerCase(), path };
    } catch {
      // A scheme the URL parser refuses is not a remote it can take apart: it
      // is compared as written, which can only make two spellings DIFFER.
      return { host: null, path: trimPath(spelled) };
    }
  }
  if (DRIVE_PATH.test(spelled)) return { host: null, path: trimPath(spelled.replace(/\\/g, "/")) };
  const scp = SCP_LIKE.exec(spelled);
  // Both groups are mandatory in the pattern, so a match holds both.
  if (scp !== null) return { host: scp[1]!.toLowerCase(), path: trimPath(scp[2]!) };
  return { host: null, path: trimPath(spelled) };
}

/** The comparable identity of a remote spelling: `host/path` for a network remote, the path for a local one. */
export function remoteIdentity(remote: string): string {
  const { host, path } = splitRemote(remote);
  return host === null ? path : `${host}/${path}`;
}

/** Do two remote spellings name one repository? */
export function sameRemote(a: string, b: string): boolean {
  return remoteIdentity(a) === remoteIdentity(b);
}

/**
 * The directory name a clone of `remote` gets by default — what `git clone
 * <remote>` with no target would create: the last path segment, minus `.git`.
 * Null when the remote has no usable last segment (`host:` alone, a bare `/`),
 * which the caller turns into "say --path".
 */
export function cloneDirName(remote: string): string | null {
  const last = splitRemote(remote).path.split("/").filter((part) => part !== "").pop();
  return last === undefined || last === "." || last === ".." ? null : last;
}
