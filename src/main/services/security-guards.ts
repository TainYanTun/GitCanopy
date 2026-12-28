import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

/**
 * Security helpers shared by the Electron main process and tests.
 */

/** Only ordinary web URLs may be handed to the OS browser. */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * True when `candidate` resolves to the same path as `parent` or a descendant
 * of it. Uses path.relative so sibling directories with a shared string prefix
 * (e.g. /repo-evil vs /repo) are rejected.
 */
export function isPathWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Resolves `candidate` inside `root` while following symlinks for every path
 * component that already exists. Returns null when the path is outside the
 * real root, traverses a symlink out of it, or is otherwise unresolvable.
 *
 * Works for targets that do not exist yet (e.g. a conflict-resolution file):
 * the nearest existing ancestor is resolved and checked instead of trusting a
 * lexical path through a symlinked directory.
 */
export function resolveContainedPath(root: string, candidate: string): string | null {
  if (typeof root !== 'string' || typeof candidate !== 'string') return null;
  if (!root || !candidate || root.includes('\0') || candidate.includes('\0')) return null;

  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(resolvedRoot, candidate);
  if (!isPathWithin(resolvedRoot, resolvedCandidate)) return null;

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(resolvedRoot);
  } catch {
    return null;
  }

  let current = resolvedCandidate;
  const suffix: string[] = [];

  // Bound the ancestor walk; filesystem paths are far shallower than this.
  for (let depth = 0; depth < 1024; depth += 1) {
    let exists = true;
    try {
      fs.lstatSync(current);
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        exists = false;
      } else {
        // ENOTDIR, EACCES, ELOOP, etc. - do not guess.
        return null;
      }
    }

    if (exists) {
      let realCurrent: string;
      try {
        realCurrent = fs.realpathSync(current);
      } catch {
        // A broken or looping symlink exists here: refuse rather than walking
        // past it and later writing through it.
        return null;
      }
      if (!isPathWithin(realRoot, realCurrent)) return null;
      return suffix.length > 0
        ? path.join(realCurrent, ...suffix.reverse())
        : realCurrent;
    }

    const parent = path.dirname(current);
    if (parent === current) return null;
    suffix.push(path.basename(current));
    current = parent;
  }
  return null;
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Refs, branch/tag names and stash selectors are passed as positional Git
 * arguments. Git treats a leading dash as an option, so reject those values
 * (and control characters) before they reach `spawn`.
 */
export function isSafeGitRef(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 1024 &&
    !value.startsWith('-') &&
    !hasControlCharacter(value)
  );
}

export function assertSafeGitRef(value: unknown, label: string): string {
  if (!isSafeGitRef(value)) {
    throw new Error(`Security Error: Invalid ${label}.`);
  }
  return value;
}

/**
 * Derives a single, traversal-safe directory name from a clone URL. Handles
 * https/ssh/file URLs and scp-like `git@host:group/repo.git` syntax while
 * rejecting `.`/`..` and stripping characters that are path separators or
 * invalid on Windows.
 */
export function extractRepoNameFromUrl(url: string): string {
  if (typeof url !== 'string' || !url.trim()) {
    throw new Error('Could not determine a safe repository name from the URL.');
  }

  const trimmed = url.trim();
  let pathPart = trimmed;

  try {
    pathPart = new URL(trimmed).pathname;
  } catch {
    // scp-like syntax without a slash after the host: user@host:repo.git
    const colon = trimmed.lastIndexOf(':');
    const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    if (colon > slash) pathPart = trimmed.slice(colon + 1);
  }

  const withoutTrailingSeparators = pathPart.replace(/[\\/]+$/, '');
  let lastSegment = withoutTrailingSeparators.split(/[\\/]/).pop() || '';

  try {
    lastSegment = decodeURIComponent(lastSegment);
  } catch {
    // Keep the undecoded segment; sanitization below still applies.
  }

  let name = lastSegment
    .replace(/\.git$/i, '')
    .trim()
    .replace(/[<>:"/\\|?*]/g, '-')
    .split('')
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 0x20 || code === 0x7f ? '-' : char;
    })
    .join('')
    .replace(/[. ]+$/g, '');

  if (!name || name === '.' || name === '..') {
    throw new Error('Could not determine a safe repository name from the URL.');
  }
  if (name.startsWith('-')) {
    name = `_${name.slice(1)}`;
  }
  return name.slice(0, 128);
}

/**
 * The renderer may only navigate to its own entry document in production and
 * to the Vite dev server in development.
 */
export function isAppNavigationAllowed(
  navigationUrl: string,
  appIndexPath: string,
  dev: boolean,
  devOrigin: string = 'http://localhost:3000',
): boolean {
  try {
    const parsed = new URL(navigationUrl);
    if (dev) return parsed.origin === devOrigin;
    if (parsed.protocol !== 'file:') return false;
    return path.resolve(fileURLToPath(parsed)) === path.resolve(appIndexPath);
  } catch {
    return false;
  }
}
