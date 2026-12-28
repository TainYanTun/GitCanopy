/**
 * Security guard for commands executed through the raw Git command palette.
 * Kept pure (no Electron / filesystem imports) so it can be unit-tested.
 */

export const ALLOWED_RAW_GIT_COMMANDS = new Set([
  "status",
  "log",
  "fetch",
  "pull",
  "push",
  "checkout",
  "branch",
  "stash",
  "tag",
  "commit",
  "add",
  "diff",
  "reset",
  "restore",
  "switch",
  "merge",
  "rebase",
  "cherry-pick",
  "revert",
  "clean",
  "remote",
  "show",
  "rev-parse",
  "ls-files",
  "ls-tree",
]);

export type RawCommandValidation =
  | { ok: true; args: string[] }
  | { ok: false; error: string };

/**
 * Git config keys the renderer is allowed to read/write. Arbitrary keys such as
 * core.sshCommand or core.hooksPath can execute programs, so the IPC surface
 * must stay limited to the identity and GitCanopy project settings it needs.
 */
export const ALLOWED_GLOBAL_GIT_CONFIG_KEYS = new Set(["user.name", "user.email"]);

export const ALLOWED_LOCAL_GIT_CONFIG_KEYS = new Set([
  "user.name",
  "user.email",
  "gitcanopy.gitlabProjectId",
  "gitcanopy.gitlabProjectPath",
]);

export function isAllowedGitConfigKey(scope: "global" | "local", key: string): boolean {
  if (typeof key !== "string" || !key) return false;
  return scope === "global"
    ? ALLOWED_GLOBAL_GIT_CONFIG_KEYS.has(key)
    : ALLOWED_LOCAL_GIT_CONFIG_KEYS.has(key);
}

export function validateRawGitCommand(command: string): RawCommandValidation {
  // Basic sanitization: split by spaces but respect quotes
  const args = command
    .trim()
    .split(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((arg) => arg.replace(/^"|"$/g, ""));

  // If command starts with 'git', remove it
  if (args[0] === "git") {
    args.shift();
  }

  if (args.length === 0 || !args[0]) {
    return { ok: false, error: "Empty command" };
  }

  const subcommand = args[0];
  if (!ALLOWED_RAW_GIT_COMMANDS.has(subcommand)) {
    return { ok: false, error: `Security Error: Command '${subcommand}' is not allowed.` };
  }

  // Block global configuration/path overrides and options that can execute
  // commands, read files outside the repository, or write arbitrary files.
  // Git options are interpreted after the subcommand too, so scan every token.
  const hasDangerousFlags = args.some((arg) => {
    if (arg === "-c") return true;
    if (/^--(?:config(?:-env)?|exec-path|work-tree|git-dir)(?:=|$)/.test(arg)) return true;

    // Command execution through remotes, rebase, or external diff drivers.
    if (/^--(?:upload-pack|receive-pack|exec)(?:=|$)/.test(arg)) return true;
    if (/^--ext-diff(?:=|$)/.test(arg)) return true;

    // Arbitrary output file writes (git log/show/diff/stash support --output).
    if (/^--output(?:=|$)/.test(arg)) return true;

    // Reading pathspecs from, or diffing, files outside the repository.
    if (/^--(?:pathspec-from-file|no-index)(?:=|$)/.test(arg)) return true;

    // File-backed commit/tag messages can exfiltrate arbitrary local files.
    if (subcommand === "commit" || subcommand === "tag") {
      if (/^-[^-]*F/.test(arg) || /^--file(?:=|$)/.test(arg)) return true;
    }

    // Rebase --exec / -x runs an arbitrary shell command for each commit.
    if (subcommand === "rebase" && /^-[^-]*x/.test(arg)) return true;

    return false;
  });

  if (hasDangerousFlags) {
    return { ok: false, error: "Security Error: Global or unsafe flag overrides are blocked." };
  }

  return { ok: true, args };
}
