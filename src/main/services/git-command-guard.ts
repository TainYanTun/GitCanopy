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

  // Block global configuration overrides and path overrides
  const hasDangerousFlags = args.some(
    (arg) =>
      arg === "-c" ||
      arg.startsWith("--config") ||
      arg.startsWith("--exec-path") ||
      arg.startsWith("--work-tree") ||
      arg.startsWith("--git-dir"),
  );

  if (hasDangerousFlags) {
    return { ok: false, error: "Security Error: Global flag overrides are blocked." };
  }

  return { ok: true, args };
}
