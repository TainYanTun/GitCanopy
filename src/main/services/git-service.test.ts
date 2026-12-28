import { describe, expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { classifyCommitMessage, classifyBranchName } from "./git-classifiers";
import { validateRawGitCommand, ALLOWED_RAW_GIT_COMMANDS, isAllowedGitConfigKey } from "./git-command-guard";
import {
  assertSafeGitRef,
  extractRepoNameFromUrl,
  isAppNavigationAllowed,
  isPathWithin,
  isSafeExternalUrl,
  isSafeGitRef,
  resolveContainedPath,
} from "./security-guards";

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

  test("rejects flags that can execute commands or access files outside the repository", () => {
    for (const command of [
      "git fetch --upload-pack=/tmp/evil origin",
      "git pull --upload-pack=/tmp/evil origin main",
      "git push --receive-pack=/tmp/evil origin main",
      "git push --exec=/tmp/evil origin main",
      "git rebase --exec=/tmp/evil main",
      "git rebase -x /tmp/evil main",
      "git rebase -ix /tmp/evil main",
      "git log --output=/tmp/leak",
      "git show --output=/tmp/leak HEAD",
      "git stash show --output=/tmp/leak",
      "git diff --no-index /etc/passwd /dev/null",
      "git add --pathspec-from-file=/etc/passwd",
      "git diff --ext-diff",
      "git commit -F /etc/passwd",
      "git commit --file=/etc/passwd",
      "git tag -F /etc/passwd v1",
      "git tag --file=/etc/passwd v1",
    ]) {
      const result = validateRawGitCommand(command);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("blocked");
    }
  });

  test("still allows safe options with similar names", () => {
    for (const command of [
      "git clean -xdf",
      "git diff --output-indicator-new=+",
      "git log --output-indicator-new=+ -1",
      "git tag -a v1 -m release",
      "git fetch origin",
      "git push --force-with-lease origin main",
      "git stash show -p stash@{0}",
    ]) {
      const result = validateRawGitCommand(command);
      expect(result.ok).toBe(true);
    }
  });

  test("rejects empty commands", () => {
    expect(validateRawGitCommand("   ")).toEqual({ ok: false, error: "Empty command" });
    expect(validateRawGitCommand("git")).toEqual({ ok: false, error: "Empty command" });
  });
});

describe("isAllowedGitConfigKey", () => {
  test("allowlists only identity keys globally and project keys locally", () => {
    expect(isAllowedGitConfigKey("global", "user.name")).toBe(true);
    expect(isAllowedGitConfigKey("global", "user.email")).toBe(true);
    expect(isAllowedGitConfigKey("global", "core.sshCommand")).toBe(false);
    expect(isAllowedGitConfigKey("global", "core.hooksPath")).toBe(false);
    expect(isAllowedGitConfigKey("local", "gitcanopy.gitlabProjectId")).toBe(true);
    expect(isAllowedGitConfigKey("local", "gitcanopy.gitlabProjectPath")).toBe(true);
    expect(isAllowedGitConfigKey("local", "core.sshCommand")).toBe(false);
    expect(isAllowedGitConfigKey("global", "")).toBe(false);
  });
});

describe("security guards", () => {
  test("isSafeExternalUrl accepts only http and https", () => {
    expect(isSafeExternalUrl("https://github.com/a/b")).toBe(true);
    expect(isSafeExternalUrl("http://localhost:3000")).toBe(true);
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeExternalUrl("smb://host/share")).toBe(false);
    expect(isSafeExternalUrl("not a url")).toBe(false);
  });

  test("isPathWithin rejects sibling-prefix and parent escapes", () => {
    expect(isPathWithin("/repo", "/repo/src/index.ts")).toBe(true);
    expect(isPathWithin("/repo", "/repo")).toBe(true);
    expect(isPathWithin("/repo", "/repo-evil/secret")).toBe(false);
    expect(isPathWithin("/repo", "/repo/../other/file")).toBe(false);
    expect(isPathWithin("/repo", "../outside.png")).toBe(false);
  });

  test("isAppNavigationAllowed pins production navigation to the app index", () => {
    const index = "/app/dist/renderer/index.html";
    expect(isAppNavigationAllowed("file:///app/dist/renderer/index.html", index, false)).toBe(true);
    expect(isAppNavigationAllowed("file:///app/dist/renderer/index.html#/commit", index, false)).toBe(true);
    expect(isAppNavigationAllowed("file:///tmp/evil.html", index, false)).toBe(false);
    expect(isAppNavigationAllowed("https://example.com", index, false)).toBe(false);
    expect(isAppNavigationAllowed("http://localhost:3000/", "/x", true)).toBe(true);
    expect(isAppNavigationAllowed("http://localhost:3001/", "/x", true)).toBe(false);
  });
});

describe("Git argument validation", () => {
  test("isSafeGitRef rejects option-like refs and control characters", () => {
    expect(isSafeGitRef("main")).toBe(true);
    expect(isSafeGitRef("HEAD~1")).toBe(true);
    expect(isSafeGitRef("stash@{0}")).toBe(true);
    expect(isSafeGitRef("--output=/tmp/x")).toBe(false);
    expect(isSafeGitRef("-F")).toBe(false);
    expect(isSafeGitRef("main\n--exec=x")).toBe(false);
    expect(isSafeGitRef("")).toBe(false);
    expect(isSafeGitRef("   ")).toBe(false);
    expect(isSafeGitRef(null as any)).toBe(false);
    expect(() => assertSafeGitRef("--exec=evil", "tag name")).toThrow(/Invalid tag name/);
    expect(assertSafeGitRef("v1.4.2", "tag name")).toBe("v1.4.2");
  });

  test("extractRepoNameFromUrl derives a safe single path segment", () => {
    expect(extractRepoNameFromUrl("https://github.com/TainYanTun/GitCanopy.git")).toBe("GitCanopy");
    expect(extractRepoNameFromUrl("https://github.com/TainYanTun/GitCanopy/")).toBe("GitCanopy");
    expect(extractRepoNameFromUrl("https://github.com/TainYanTun/GitCanopy.git?x=1#y")).toBe("GitCanopy");
    expect(extractRepoNameFromUrl("git@github.com:TainYanTun/GitCanopy.git")).toBe("GitCanopy");
    expect(extractRepoNameFromUrl("ssh://git@example.com/group/sub/repo.git")).toBe("repo");
    expect(extractRepoNameFromUrl("https://example.com/org/my%20repo.git")).toBe("my repo");
    expect(() => extractRepoNameFromUrl("https://example.com/org/..")).toThrow(/safe repository name/);
    expect(() => extractRepoNameFromUrl("https://example.com/org/%2e%2e")).toThrow(/safe repository name/);
    expect(() => extractRepoNameFromUrl("https://example.com/")).toThrow(/safe repository name/);
    expect(() => extractRepoNameFromUrl("   ")).toThrow(/safe repository name/);
  });
});

describe("resolveContainedPath", () => {
  test("resolves real paths and rejects traversal and symlink escapes", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gitcanopy-guard-"));
    try {
      const repo = path.join(tempRoot, "repo");
      const outside = path.join(tempRoot, "outside");
      fs.mkdirSync(repo);
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
      fs.writeFileSync(path.join(repo, "inside.txt"), "inside");

      const realRepo = fs.realpathSync(repo);
      const realOutside = fs.realpathSync(outside);

      expect(resolveContainedPath(repo, "inside.txt")).toBe(path.join(realRepo, "inside.txt"));
      expect(resolveContainedPath(repo, "new-dir/new-file.txt")).toBe(
        path.join(realRepo, "new-dir", "new-file.txt"),
      );
      expect(resolveContainedPath(repo, "../outside/secret.txt")).toBeNull();
      expect(resolveContainedPath(repo, "/etc/passwd")).toBeNull();

      if (process.platform !== "win32") {
        fs.symlinkSync(path.join(realOutside, "secret.txt"), path.join(repo, "link.txt"));
        fs.symlinkSync(realOutside, path.join(repo, "linkdir"));
        fs.symlinkSync(path.join(realOutside, "does-not-exist"), path.join(repo, "dangling"));

        expect(resolveContainedPath(repo, "link.txt")).toBeNull();
        expect(resolveContainedPath(repo, "linkdir/secret.txt")).toBeNull();
        expect(resolveContainedPath(repo, "linkdir/new-file.txt")).toBeNull();
        expect(resolveContainedPath(repo, "dangling")).toBeNull();
      }
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
