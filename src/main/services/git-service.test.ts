import { describe, expect, test } from "bun:test";
import { classifyCommitMessage, classifyBranchName } from "./git-classifiers";
import { validateRawGitCommand, ALLOWED_RAW_GIT_COMMANDS } from "./git-command-guard";

describe("classifyCommitMessage", () => {
  test("classifies conventional commit prefixes", () => {
    expect(classifyCommitMessage("feat: new feature")).toBe("feat");
    expect(classifyCommitMessage("fix: bug fix")).toBe("fix");
    expect(classifyCommitMessage("docs: documentation")).toBe("docs");
    expect(classifyCommitMessage("style: styling")).toBe("style");
    expect(classifyCommitMessage("refactor: refactoring")).toBe("refactor");
    expect(classifyCommitMessage("perf: performance")).toBe("perf");
    expect(classifyCommitMessage("test: testing")).toBe("test");
    expect(classifyCommitMessage("chore: chore")).toBe("chore");
    expect(classifyCommitMessage("feat(ui): scoped type")).toBe("feat");
    expect(classifyCommitMessage("revert: revert something")).toBe("revert");
    expect(classifyCommitMessage("Revert \"feat: x\"")).toBe("revert");
    expect(classifyCommitMessage("unknown: unknown type")).toBe("other");
    expect(classifyCommitMessage("no type")).toBe("other");
  });
});

describe("classifyBranchName", () => {
  test("classifies branch names", () => {
    expect(classifyBranchName("main")).toBe("main");
    expect(classifyBranchName("master")).toBe("main");
    expect(classifyBranchName("develop")).toBe("develop");
    expect(classifyBranchName("dev")).toBe("develop");
    expect(classifyBranchName("feature/new-feature")).toBe("feature");
    expect(classifyBranchName("release/v1.0.0")).toBe("release");
    expect(classifyBranchName("hotfix/bug-fix")).toBe("hotfix");
    expect(classifyBranchName("remotes/origin/feature/x")).toBe("feature");
    expect(classifyBranchName("random-branch")).toBe("custom");
  });
});

describe("validateRawGitCommand", () => {
  test("allows whitelisted commands and strips a leading git token", () => {
    const result = validateRawGitCommand("git status --short");
    expect(result).toEqual({ ok: true, args: ["status", "--short"] });
  });

  test("preserves quoted arguments", () => {
    const result = validateRawGitCommand('git commit -m "fix: something"');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.args).toEqual(["commit", "-m", "fix: something"]);
    }
  });

  test("rejects non-whitelisted commands", () => {
    const result = validateRawGitCommand("git config --global user.name evil");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("not allowed");
    expect(ALLOWED_RAW_GIT_COMMANDS.has("config")).toBe(false);
  });

  test("rejects global flag overrides", () => {
    for (const command of [
      "git -c core.sshCommand=evil status",
      "git --config=evil status",
      "git --exec-path=/tmp status",
      "git --work-tree=/tmp status",
      "git --git-dir=/tmp status",
    ]) {
      const result = validateRawGitCommand(command);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
    }
    // Dangerous flags appearing after a whitelisted subcommand are explicitly blocked
    const blocked = validateRawGitCommand("git status --work-tree=/tmp");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain("blocked");
  });

  test("rejects empty commands", () => {
    expect(validateRawGitCommand("   ")).toEqual({ ok: false, error: "Empty command" });
    expect(validateRawGitCommand("git")).toEqual({ ok: false, error: "Empty command" });
  });
});
