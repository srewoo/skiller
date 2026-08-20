/**
 * Finds a GitHub PR / GitLab MR link on a Jira issue so its diff can be pulled
 * in as code context.
 *
 * ── Why this is deliberately narrow ──────────────────────────────────────────
 *
 * Following a URL that arrived inside untrusted ticket text turns ticket content
 * into an *action*. Three constraints bound the blast radius:
 *
 *  1. HOST ALLOWLIST — only github.com and gitlab.com, both already in
 *     `host_permissions`. A link to any other host is ignored outright, so a
 *     description cannot make the extension call an arbitrary server.
 *  2. PR/MR ONLY — a repo root, a file view, or a linked *issue* is not code
 *     for this purpose. Repo roots are low signal (the planner's own repo rules
 *     say so) and an issue link is just more prose.
 *  3. ONE LINK — the single most recently added. Merging several diffs produces
 *     a picture matching no actual change.
 *
 * Not bounded here, by explicit product decision: the PAT in Settings is used
 * for whatever repo the link names. A link added by someone else can therefore
 * reach a private repo that token can read.
 */

/** The only hosts a ticket link may cause a fetch to. */
export const ALLOWED_GIT_HOSTS = ['github.com', 'gitlab.com'] as const;

export interface GitLink {
  platform: 'github' | 'gitlab';
  /** Normalised URL to fetch. */
  url: string;
  /** Where it came from — reported to the user so the source is never a mystery. */
  origin: 'remote-link' | 'description' | 'comment';
}

/**
 * Host check on a parsed URL. Compares the hostname exactly (or as a
 * subdomain), never with `includes()` — `github.com.evil.test` must not pass.
 */
function hostOf(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;

  const host = parsed.hostname.toLowerCase();
  for (const allowed of ALLOWED_GIT_HOSTS) {
    if (host === allowed || host.endsWith(`.${allowed}`)) return allowed;
  }
  return null;
}

/**
 * Recognise a PR/MR URL on an allowed host. Returns null for every other
 * shape — repo roots, file views, issues, and anything off-host.
 */
export function parseGitLink(url: string, origin: GitLink['origin']): GitLink | null {
  const host = hostOf(url);
  if (!host) return null;

  if (host === 'github.com' && /\/pull\/\d+/.test(url)) {
    return { platform: 'github', url, origin };
  }
  if (host === 'gitlab.com' && /\/-\/merge_requests\/\d+/.test(url)) {
    return { platform: 'gitlab', url, origin };
  }
  return null;
}

/** Pull candidate URLs out of free text. */
function urlsIn(text: string): string[] {
  return text.match(/https:\/\/[^\s<>()[\]"'`]+/g) ?? [];
}

export interface GitLinkSources {
  /** Remote-link URLs in Jira's own order — oldest first, newest last. */
  remoteLinkUrls?: string[];
  description?: string;
  comments?: string[];
}

/**
 * Pick the one link to follow: the most recently added.
 *
 * Remote links win over free text — attaching a link to the issue is a
 * deliberate act, while a URL in a description is often historical background.
 * Jira returns remote links oldest-first, so the last one is the newest.
 *
 * Free text has no timestamp, so "most recent" degrades to the last occurrence:
 * comments (newest last) before the description, since a comment linking a PR
 * is almost always more current than the original write-up.
 */
export function pickGitLink(sources: GitLinkSources): GitLink | null {
  const remote = (sources.remoteLinkUrls ?? [])
    .map((u) => parseGitLink(u, 'remote-link'))
    .filter((l): l is GitLink => l !== null);
  if (remote.length) return remote[remote.length - 1];

  const fromComments = (sources.comments ?? [])
    .flatMap((c) => urlsIn(c))
    .map((u) => parseGitLink(u, 'comment'))
    .filter((l): l is GitLink => l !== null);
  if (fromComments.length) return fromComments[fromComments.length - 1];

  const fromDescription = urlsIn(sources.description ?? '')
    .map((u) => parseGitLink(u, 'description'))
    .filter((l): l is GitLink => l !== null);
  if (fromDescription.length) return fromDescription[fromDescription.length - 1];

  return null;
}
