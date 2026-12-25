export type CommitType =
  | "feat"
  | "fix"
  | "docs"
  | "style"
  | "refactor"
  | "perf"
  | "test"
  | "chore"
  | "revert"
  | "other";

export type BranchType = "main" | "develop" | "feature" | "release" | "hotfix" | "custom";

const CONVENTIONAL_TYPES: CommitType[] = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "chore",
  "revert",
];

/**
 * Classifies a commit subject using Conventional Commits prefixes.
 * Pure helper so it can be unit-tested without an Electron runtime.
 */
export function classifyCommitMessage(message: string): CommitType {
  if (message.toLowerCase().startsWith("revert")) return "revert";

  const match = message.match(/^(\w+)(?:\(.+\))?:/);
  if (!match) return "other";

  const type = match[1].toLowerCase() as CommitType;
  return CONVENTIONAL_TYPES.includes(type) ? type : "other";
}

/**
 * Classifies a branch name (local or remote-qualified) into a semantic bucket.
 */
export function classifyBranchName(name: string): BranchType {
  // Clean name by removing remotes/ and origin/ prefixes for classification
  const cleanName = name
    .replace(/^remotes\//, "")
    .replace(/^origin\//, "")
    .replace(/^[^/]+\//, (match) => {
      // If it still looks like a remote (e.g., 'upstream/'), remove it
      const commonRemotes = ["origin/", "upstream/", "github/"];
      return commonRemotes.includes(match) ? "" : match;
    });

  if (cleanName === "main" || cleanName === "master") return "main";
  if (cleanName === "develop" || cleanName === "dev") return "develop";
  if (cleanName.startsWith("feature/")) return "feature";
  if (cleanName.startsWith("release/")) return "release";
  if (cleanName.startsWith("hotfix/")) return "hotfix";
  return "custom";
}
