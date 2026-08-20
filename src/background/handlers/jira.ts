import type { JiraStoryContext } from '../../shared/types';
import { extractTextFromADF, type ADF } from './jira-adf';
import { pickGitLink } from './git-links';
import { fetchGitHubPrByUrl } from './github';
import { fetchGitLabMrByUrl } from './gitlab';
import {
  fetchChildWorkItems,
  fetchParentIssue,
  hydrateLinkedIssues,
  fetchRemoteContext,
} from './jira-related';

// Delegates extraction to the already-running content script via tab messaging.
// Falls back to Jira REST API if DOM scraping returns incomplete data.
export async function handleGetPageContext(
  payload: { tabId: number },
  tokens?: { githubPat?: string | null; gitlabPat?: string | null }
): Promise<JiraStoryContext | null> {
  const { tabId } = payload;

  // Step 1: Try DOM extraction via content script
  let domResult: JiraStoryContext | null = null;
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'REFRESH_CONTEXT',
    }) as { success: boolean; data: JiraStoryContext | null } | undefined;
    domResult = response?.data ?? null;
  } catch {
    // Content script not injected on this tab (non-Jira page)
  }

  // Step 2: If DOM extraction returned a key, enrich via REST API
  if (domResult?.key && domResult.url) {
    try {
      const enriched = await fetchJiraIssueViaAPI(domResult.url, domResult.key);
      if (enriched) {
        const origin = getJiraSiteOrigin(domResult.url);
        if (origin) {
          // Step 3: Pull related context. Each source fails independently — a
          // missing permission on one must not cost us the others, so these run
          // concurrently and every rejection degrades to empty.
          const [children, parentIssue, linkedIssues, remote] = await Promise.all([
            fetchChildWorkItems(origin, domResult.key).catch(() => []),
            enriched.parentKey ? fetchParentIssue(origin, enriched.parentKey).catch(() => undefined) : Promise.resolve(undefined),
            hydrateLinkedIssues(origin, enriched.linkedIssues ?? []).catch(() => enriched.linkedIssues ?? []),
            fetchRemoteContext(origin, domResult.key).catch(() => ({ confluencePages: [], remoteLinks: [], remoteLinkUrls: [] })),
          ]);

          enriched.subtasks = mergeChildren(enriched.subtasks ?? [], children);
          enriched.parentIssue = parentIssue;
          enriched.linkedIssues = linkedIssues;
          enriched.confluencePages = remote.confluencePages;
          enriched.remoteLinks = remote.remoteLinks;

          // Step 4: If the issue references exactly one PR/MR on an allowed
          // host, pull its diff in as code context. Failure is non-fatal: the
          // story is still usable without code.
          const link = pickGitLink({
            remoteLinkUrls: remote.remoteLinkUrls,
            description: enriched.description ?? domResult.description,
            comments: enriched.comments,
          });
          if (link) {
            const fetched = await (link.platform === 'github'
              ? fetchGitHubPrByUrl(link.url, tokens?.githubPat)
              : fetchGitLabMrByUrl(link.url, tokens?.gitlabPat)
            ).catch(() => null);
            if (fetched?.codeContext) {
              enriched.codeContext = { ...fetched.codeContext, sourceUrl: link.url };
            }
          }
        }
        return mergeContexts(domResult, enriched);
      }
    } catch {
      // REST API not available (no auth cookie, CORS, etc.) — use DOM result as-is
    }
  }

  return domResult;
}

/**
 * Merge classic subtasks with JQL-fetched children, keyed by issue key.
 *
 * Children carry descriptions; `fields.subtasks` carries titles only. A subtask
 * has `parent` set, so it appears in BOTH lists — and the richer entry must
 * win. The previous order kept whichever came first, which was always the
 * title-only one, silently discarding descriptions already fetched.
 */
function mergeChildren(classicSubtasks: string[], children: string[]): string[] {
  const keyOf = (line: string): string => line.split(':')[0].trim();
  const byKey = new Map<string, string>();

  for (const line of classicSubtasks) byKey.set(keyOf(line), line);
  // Children overwrite: same key, more content.
  for (const line of children) byKey.set(keyOf(line), line);

  return [...byKey.values()];
}

// Extract Jira site origin from a Jira URL
function getJiraSiteOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith('.atlassian.net')) {
      return u.origin;
    }
  } catch { /* invalid URL */ }
  return null;
}

// Fetch issue data from Jira Cloud REST API v3 using the browser's existing auth cookie
async function fetchJiraIssueViaAPI(
  pageUrl: string,
  issueKey: string
): Promise<Partial<JiraStoryContext> | null> {
  const origin = getJiraSiteOrigin(pageUrl);
  if (!origin) return null;

  const apiUrl = `${origin}/rest/api/3/issue/${issueKey}?fields=summary,issuetype,description,labels,story_points,customfield_10016,sprint,customfield_10014,comment,issuelinks,status,assignee,priority,components,subtasks,parent`;

  const resp = await fetch(apiUrl, {
    credentials: 'include', // use existing Jira auth cookie
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (!resp.ok) return null;

  const data = await resp.json() as JiraAPIResponse;
  return parseJiraAPIResponse(data, issueKey, pageUrl);
}

interface JiraAPIResponse {
  fields: {
    summary?: string;
    issuetype?: { name?: string };
    description?: ADF;
    labels?: string[];
    story_points?: number;
    customfield_10016?: number; // story points (Jira Cloud)
    customfield_10014?: string; // epic link (Jira Cloud)
    parent?: { key?: string };  // modern parent / Epic link
    sprint?: { name?: string };
    status?: { name?: string };
    assignee?: { displayName?: string };
    priority?: { name?: string };
    components?: Array<{ name?: string }>;
    subtasks?: Array<{ key?: string; fields?: { summary?: string } }>;
    comment?: {
      comments?: Array<{ body?: ADF }>;
    };
    issuelinks?: Array<{
      inwardIssue?: { key?: string; fields?: { summary?: string } };
      outwardIssue?: { key?: string; fields?: { summary?: string } };
    }>;
  };
}


function parseJiraAPIResponse(
  data: JiraAPIResponse,
  issueKey: string,
  pageUrl: string
): Partial<JiraStoryContext> {
  const f = data.fields;
  const typeRaw = f.issuetype?.name ?? 'Story';
  const type: JiraStoryContext['type'] = typeRaw.includes('Epic')
    ? 'Epic'
    : typeRaw.includes('Bug')
      ? 'Bug'
      : typeRaw.includes('Task')
        ? 'Task'
        : 'Story';

  const description = extractTextFromADF(f.description);

  const comments = (f.comment?.comments ?? [])
    .map((c) => extractTextFromADF(c.body))
    .filter(Boolean)
    .slice(0, 5);

  const linkedIssues = (f.issuelinks ?? [])
    .map((link) => {
      const issue = link.inwardIssue ?? link.outwardIssue;
      return issue ? `${issue.key}: ${issue.fields?.summary ?? ''}` : '';
    })
    .filter(Boolean);

  const subtasks = (f.subtasks ?? [])
    .map((s) => `${s.key}: ${s.fields?.summary ?? ''}`)
    .filter(Boolean);

  const components = (f.components ?? [])
    .map((c) => c.name ?? '')
    .filter(Boolean);

  return {
    key: issueKey,
    title: f.summary ?? '',
    type,
    description,
    labels: f.labels ?? [],
    storyPoints: f.customfield_10016 ?? f.story_points,
    sprint: f.sprint?.name,
    epicLink: f.customfield_10014,
    // Prefer the modern parent field; fall back to the legacy Epic-link key.
    parentKey: f.parent?.key ?? f.customfield_10014,
    comments,
    linkedIssues,
    url: pageUrl,
    assignee: f.assignee?.displayName,
    status: f.status?.name,
    priority: f.priority?.name,
    components,
    subtasks,
  };
}

// Merge DOM-scraped data with API data. API wins for structured fields; DOM wins for already-parsed AC.
function mergeContexts(
  dom: JiraStoryContext,
  api: Partial<JiraStoryContext>
): JiraStoryContext {
  return {
    key: dom.key,
    title: api.title || dom.title,
    type: api.type ?? dom.type,
    description: api.description || dom.description,
    acceptanceCriteria: dom.acceptanceCriteria, // DOM parses AC from description text; keep that
    labels: (api.labels?.length ? api.labels : dom.labels),
    storyPoints: api.storyPoints ?? dom.storyPoints,
    sprint: api.sprint ?? dom.sprint,
    epicLink: api.epicLink ?? dom.epicLink,
    comments: (api.comments?.length ? api.comments : dom.comments),
    linkedIssues: (api.linkedIssues?.length ? api.linkedIssues : dom.linkedIssues),
    url: dom.url,
    assignee: api.assignee,
    status: api.status,
    priority: api.priority,
    components: api.components,
    subtasks: api.subtasks,
    parentKey: api.parentKey,
    parentIssue: api.parentIssue,
    confluencePages: api.confluencePages,
    remoteLinks: api.remoteLinks,
  };
}
