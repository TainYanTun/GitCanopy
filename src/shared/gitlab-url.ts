export const DEFAULT_GITLAB_API_URL = "https://gitlab.com/api/v4";

/**
 * Normalizes a user-supplied GitLab address into an API v4 base URL.
 *
 * Accepts:
 * - instance root: `https://gitlab.example.com` -> `https://gitlab.example.com/api/v4`
 * - API URL: `https://gitlab.example.com/api/v4` (stays as-is)
 * - relative-root install: `https://example.com/gitlab` -> `https://example.com/gitlab/api/v4`
 * - web project/repo URL: `https://gitlab.com/group/project` -> `https://gitlab.com/api/v4`
 *   (and strips any trailing `/api/v4/projects/...` path)
 *
 * Returns undefined for an empty or unparseable value.
 */
export function normalizeGitLabApiUrl(input?: string | null): string | undefined {
  let raw = (input ?? "").trim();
  if (!raw) return undefined;

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return undefined;
  }
  if (!url.hostname) return undefined;

  // Never carry credentials embedded in the URL into API requests.
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";

  const path = url.pathname.replace(/\/+$/, "");
  const apiMarker = "/api/v4";
  const markerIndex = path.toLowerCase().indexOf(apiMarker);

  let apiPath: string;
  if (markerIndex !== -1) {
    apiPath = `${path.slice(0, markerIndex)}${apiMarker}`;
  } else if (!path) {
    apiPath = apiMarker;
  } else {
    // A single segment may be a relative install root (e.g. /gitlab).
    // Two or more segments (or /-/ web routes, .git clones) are a project URL.
    const segments = path.split("/").filter(Boolean);
    const looksLikeProjectUrl =
      path.includes("/-/") || segments.length >= 2 || /\.git$/i.test(path);
    apiPath = looksLikeProjectUrl ? apiMarker : `${path}${apiMarker}`;
  }

  return `${url.origin}${apiPath}`;
}
