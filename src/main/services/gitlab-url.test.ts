import { describe, expect, test } from "bun:test";
import {
  DEFAULT_GITLAB_API_URL,
  normalizeGitLabApiUrl,
} from "../../shared/gitlab-url";

describe("normalizeGitLabApiUrl", () => {
  test("appends /api/v4 to instance URLs", () => {
    expect(normalizeGitLabApiUrl("https://gitlab.com")).toBe(DEFAULT_GITLAB_API_URL);
    expect(normalizeGitLabApiUrl("https://gitlab.com/")).toBe(DEFAULT_GITLAB_API_URL);
    expect(normalizeGitLabApiUrl("https://gitlab.example.com")).toBe(
      "https://gitlab.example.com/api/v4",
    );
    expect(normalizeGitLabApiUrl("gitlab.example.com")).toBe(
      "https://gitlab.example.com/api/v4",
    );
  });

  test("keeps an existing /api/v4 URL and trims trailing paths", () => {
    expect(normalizeGitLabApiUrl("https://gitlab.example.com/api/v4")).toBe(
      "https://gitlab.example.com/api/v4",
    );
    expect(normalizeGitLabApiUrl("https://gitlab.example.com/api/v4/")).toBe(
      "https://gitlab.example.com/api/v4",
    );
    expect(
      normalizeGitLabApiUrl("https://gitlab.com/api/v4/projects/80436201/issues?x=1#top"),
    ).toBe("https://gitlab.com/api/v4");
  });

  test("converts web project URLs to the API base instead of Cloudflare HTML routes", () => {
    expect(normalizeGitLabApiUrl("https://gitlab.com/TainYanTun/GitCanopy")).toBe(
      DEFAULT_GITLAB_API_URL,
    );
    expect(
      normalizeGitLabApiUrl("https://gitlab.com/group/subgroup/project/-/tree/main"),
    ).toBe(DEFAULT_GITLAB_API_URL);
    expect(normalizeGitLabApiUrl("https://gitlab.example.com/team/repo.git")).toBe(
      "https://gitlab.example.com/api/v4",
    );
  });

  test("preserves a relative install root and clears embedded credentials/query", () => {
    expect(normalizeGitLabApiUrl("https://example.com/gitlab")).toBe(
      "https://example.com/gitlab/api/v4",
    );
    expect(
      normalizeGitLabApiUrl("https://user:secret@example.com/gitlab/api/v4/?foo=bar#baz"),
    ).toBe("https://example.com/gitlab/api/v4");
  });

  test("returns undefined for empty or invalid values", () => {
    expect(normalizeGitLabApiUrl(undefined)).toBeUndefined();
    expect(normalizeGitLabApiUrl("   ")).toBeUndefined();
    expect(normalizeGitLabApiUrl("ftp://example.com")).toBeUndefined();
    expect(normalizeGitLabApiUrl("http://")).toBeUndefined();
  });

  test("supports local http instances", () => {
    expect(normalizeGitLabApiUrl("http://localhost:8080")).toBe(
      "http://localhost:8080/api/v4",
    );
  });
});
