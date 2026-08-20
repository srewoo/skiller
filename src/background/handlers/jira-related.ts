import { extractTextFromADF, stripStorageMarkup, capText, isValidIssueKey, type ADF } from './jira-adf';

// ─── Related-context fetchers ────────────────────────────────────────────────
//
// Every request rides the browser's existing Atlassian session cookie
// (`credentials: 'include'`), so no PAT is needed and Confluence works on the
// same origin as Jira. Each fetcher is independently failure-tolerant: a
// missing permission or a removed endpoint yields empty context, never a
// broken run.

const TIMEOUT_MS = 8_000;

/** Per-source caps, sized so a full pull stays inside a Standard-depth budget. */
export const LIMITS = {
  childDescChars: 1_200,
  maxChildren: 50,
  parentDescChars: 1_500,
  maxLinkedHydrated: 5,
  linkedDescChars: 800,
  maxConfluencePages: 3,
  confluenceChars: 2_000,
  maxRemoteLinks: 10,
} as const;

async function jiraGet<T>(url: string): Promise<T | null> {
  try {
    const resp = await fetch(url, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

// ─── 1 + 2. Child work items ─────────────────────────────────────────────────

interface SearchResponse {
  issues?: Array<{
    key?: string;
    fields?: {
      summary?: string;
      status?: { name?: string };
      issuetype?: { name?: string };
      description?: ADF;
    };
  }>;
}

function formatIssueBlock(
  key: string,
  summary: string | undefined,
  meta: Array<string | undefined>,
  description: string,
  maxChars: number
): string {
  const metaStr = meta.filter(Boolean).join(', ');
  const header = metaStr ? `${key}: ${summary ?? ''} (${metaStr})` : `${key}: ${summary ?? ''}`;
  const desc = capText(description, maxChars);
  return desc ? `${header}\n${desc}` : header;
}

/**
 * Children of an issue: modern `parent = KEY` plus the legacy Epic-link field,
 * OR-ed so either schema works without detection.
 *
 * Jira Cloud replaced `GET /rest/api/3/search` with `/rest/api/3/search/jql`.
 * We try the new endpoint first and fall back, so this keeps working on
 * instances at either end of that migration instead of silently returning [].
 */
export async function fetchChildWorkItems(origin: string, parentKey: string): Promise<string[]> {
  if (!isValidIssueKey(parentKey)) return [];

  const jql = `parent = ${parentKey} OR "Epic Link" = ${parentKey} ORDER BY created ASC`;
  const params = new URLSearchParams({
    jql,
    fields: 'summary,status,issuetype,description',
    maxResults: String(LIMITS.maxChildren),
  });

  const data =
    (await jiraGet<SearchResponse>(`${origin}/rest/api/3/search/jql?${params}`)) ??
    (await jiraGet<SearchResponse>(`${origin}/rest/api/3/search?${params}`));

  return (data?.issues ?? [])
    .filter((i) => i.key)
    .map((i) =>
      formatIssueBlock(
        i.key as string,
        i.fields?.summary,
        [i.fields?.issuetype?.name, i.fields?.status?.name],
        extractTextFromADF(i.fields?.description),
        LIMITS.childDescChars
      )
    );
}

// ─── 3. Parent / Epic (upward context) ───────────────────────────────────────

interface IssueResponse {
  key?: string;
  fields?: {
    summary?: string;
    status?: { name?: string };
    issuetype?: { name?: string };
    description?: ADF;
  };
}

/**
 * The parent or Epic holds the feature intent a child story assumes. Without
 * it the planner only ever sees one slice of the work.
 */
export async function fetchParentIssue(origin: string, parentKey: string): Promise<string | undefined> {
  if (!isValidIssueKey(parentKey)) return undefined;

  const data = await jiraGet<IssueResponse>(
    `${origin}/rest/api/3/issue/${parentKey}?fields=summary,status,issuetype,description`
  );
  if (!data?.fields) return undefined;

  return formatIssueBlock(
    data.key ?? parentKey,
    data.fields.summary,
    [data.fields.issuetype?.name, data.fields.status?.name],
    extractTextFromADF(data.fields.description),
    LIMITS.parentDescChars
  );
}

// ─── 4. Linked issues, hydrated with their descriptions ──────────────────────

/**
 * `fields.issuelinks` gives only key + summary. A bare title tells the planner
 * almost nothing, so fetch the description for the first N links.
 *
 * @param links `KEY: summary` strings, already extracted from issuelinks.
 */
export async function hydrateLinkedIssues(origin: string, links: string[]): Promise<string[]> {
  if (!links.length) return [];

  const hydrated = await Promise.all(
    links.slice(0, LIMITS.maxLinkedHydrated).map(async (link) => {
      const key = link.split(':')[0].trim();
      if (!isValidIssueKey(key)) return link;

      const data = await jiraGet<IssueResponse>(
        `${origin}/rest/api/3/issue/${key}?fields=summary,status,issuetype,description`
      );
      const description = extractTextFromADF(data?.fields?.description);
      if (!description.trim()) return link; // nothing gained — keep the original line

      return formatIssueBlock(
        key,
        data?.fields?.summary,
        [data?.fields?.issuetype?.name, data?.fields?.status?.name],
        description,
        LIMITS.linkedDescChars
      );
    })
  );

  // Links past the cap keep their title-only form rather than disappearing.
  return [...hydrated, ...links.slice(LIMITS.maxLinkedHydrated)];
}

// ─── 5. Confluence pages linked from the issue ───────────────────────────────

interface RemoteLink {
  object?: { url?: string; title?: string };
  application?: { type?: string; name?: string };
}

interface ConfluenceContent {
  title?: string;
  body?: { storage?: { value?: string } };
}

/** Confluence Cloud page ids appear as /pages/<id>/ or ?pageId=<id>. */
export function extractConfluencePageId(url: string): string | null {
  return url.match(/\/pages\/(\d+)/)?.[1] ?? url.match(/[?&]pageId=(\d+)/)?.[1] ?? null;
}

function isConfluenceLink(link: RemoteLink): boolean {
  const url = link.object?.url ?? '';
  return url.includes('/wiki/') || (link.application?.type ?? '').includes('confluence');
}

/**
 * Read Confluence pages attached to the issue as remote links.
 *
 * `/rest/api/3/issue/{key}/remotelink` is the only place these appear — none of
 * the issue `fields` mention them. Confluence Cloud shares the `*.atlassian.net`
 * origin, so the existing host permission and session cookie already cover it.
 */
export interface RemoteContext {
  /** Confluence pages with their body text pulled in. */
  confluencePages: string[];
  /**
   * Every other remote link, as "Title — URL". Not fetched: a link may point
   * anywhere, and following arbitrary URLs from a ticket is a separate
   * decision with its own auth and injection implications. Naming them still
   * tells the model that a PR, design, or dashboard exists.
   */
  remoteLinks: string[];
  /**
   * Raw remote-link URLs in Jira's own order (oldest first). Kept separate from
   * the display strings so the git-link picker can resolve "most recently
   * added" without re-parsing formatted text.
   */
  remoteLinkUrls: string[];
}

/** Title + URL for a link we deliberately do not follow. */
function describeLink(link: RemoteLink): string {
  const url = link.object?.url ?? '';
  const title = link.object?.title?.trim() || link.application?.name?.trim() || 'Untitled link';
  return url ? `${title} — ${url}` : title;
}

/**
 * Read the issue's remote links, hydrating Confluence pages and naming the rest.
 *
 * One request serves both: `/remotelink` is the only place these appear, and
 * fetching it twice for two callers would double the cost for no gain.
 */
export async function fetchRemoteContext(origin: string, issueKey: string): Promise<RemoteContext> {
  const empty: RemoteContext = { confluencePages: [], remoteLinks: [], remoteLinkUrls: [] };
  if (!isValidIssueKey(issueKey)) return empty;

  const links = await jiraGet<RemoteLink[]>(`${origin}/rest/api/3/issue/${issueKey}/remotelink`);
  if (!links?.length) return empty;

  const confluenceLinks = links.filter(isConfluenceLink).slice(0, LIMITS.maxConfluencePages);

  // Everything that is not a hydrated Confluence page — PRs, MRs, designs,
  // dashboards. Previously these were dropped entirely.
  const remoteLinks = links
    .filter((l) => !isConfluenceLink(l))
    .slice(0, LIMITS.maxRemoteLinks)
    .map(describeLink)
    .filter((l) => l !== 'Untitled link');

  const remoteLinkUrls = links
    .map((l) => l.object?.url ?? '')
    .filter(Boolean);

  const pages = await Promise.all(
    confluenceLinks.map(async (link) => {
      const url = link.object?.url ?? '';
      const title = link.object?.title ?? 'Untitled page';
      const pageId = extractConfluencePageId(url);

      // Not a page URL we can resolve (space home, blog, Server-style path) —
      // the title and URL are still a useful signal for the model.
      if (!pageId) return `${title}\n${url}`;

      const content = await jiraGet<ConfluenceContent>(
        `${origin}/wiki/rest/api/content/${pageId}?expand=body.storage`
      );
      const raw = content?.body?.storage?.value;
      if (!raw) return `${title}\n${url}`;

      const text = capText(stripStorageMarkup(raw), LIMITS.confluenceChars);
      return `${content.title ?? title} (${url})\n${text}`;
    })
  );

  return { confluencePages: pages.filter(Boolean), remoteLinks, remoteLinkUrls };
}

/** Confluence pages only. Retained for callers that do not need remote links. */
export async function fetchConfluencePages(origin: string, issueKey: string): Promise<string[]> {
  return (await fetchRemoteContext(origin, issueKey)).confluencePages;
}
