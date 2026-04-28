import type { JiraStoryContext } from '../../shared/types';

// Delegates extraction to the already-running content script via tab messaging.
// Falls back to Jira REST API if DOM scraping returns incomplete data.
export async function handleGetPageContext(payload: {
  tabId: number;
}): Promise<JiraStoryContext | null> {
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

  // Step 2: If DOM extraction returned a key, try to enrich via REST API
  if (domResult?.key && domResult.url) {
    try {
      const enriched = await fetchJiraIssueViaAPI(domResult.url, domResult.key);
      if (enriched) {
        // Step 3: Fetch child work items (Epic children, modern parent links) — these
        // are NOT in `fields.subtasks`, which only covers the classic subtask relation.
        try {
          const children = await fetchChildWorkItems(domResult.url, domResult.key);
          if (children.length > 0) {
            // Merge into subtasks so existing prompt machinery picks them up;
            // de-dupe by key in case the issue has both classic subtasks and children.
            const existing = new Set(
              (enriched.subtasks ?? []).map((s) => s.split(':')[0].trim())
            );
            const merged = [
              ...(enriched.subtasks ?? []),
              ...children.filter((c) => !existing.has(c.split(':')[0].trim())),
            ];
            enriched.subtasks = merged;
          }
        } catch {
          /* child fetch failed — fall through with whatever we have */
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
 * Fetch child work items for a parent issue.
 *
 * Modern Jira: child has `parent = <KEY>`.
 * Legacy Jira (Epic-link custom field): `"Epic Link" = <KEY>`.
 * We try both via JQL OR so either schema works without extra detection.
 *
 * Returns up to 50 children formatted as "KEY: summary".
 */
async function fetchChildWorkItems(pageUrl: string, parentKey: string): Promise<string[]> {
  const origin = getJiraSiteOrigin(pageUrl);
  if (!origin) return [];

  const jql = `parent = ${parentKey} OR "Epic Link" = ${parentKey} ORDER BY created ASC`;
  const params = new URLSearchParams({
    jql,
    // Pull description too so children carry the actual feature spec for Epics
    fields: 'summary,status,issuetype,description',
    maxResults: '50',
  });

  const apiUrl = `${origin}/rest/api/3/search?${params.toString()}`;

  const resp = await fetch(apiUrl, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (!resp.ok) return [];

  const data = await resp.json() as {
    issues?: Array<{
      key?: string;
      fields?: {
        summary?: string;
        status?: { name?: string };
        issuetype?: { name?: string };
        description?: { content?: Array<{ content?: Array<{ text?: string }> }> } | string;
      };
    }>;
  };

  // Cap per-child description size so we don't blow the prompt budget.
  const MAX_DESC_PER_CHILD = 1200;

  return (data.issues ?? [])
    .map((i) => {
      if (!i.key) return '';
      const summary = i.fields?.summary ?? '';
      const status = i.fields?.status?.name;
      const type = i.fields?.issuetype?.name;
      const meta = [type, status].filter(Boolean).join(', ');
      const header = meta ? `${i.key}: ${summary} (${meta})` : `${i.key}: ${summary}`;

      const desc = extractTextFromADF(i.fields?.description).trim();
      if (!desc) return header;
      const trimmed = desc.length > MAX_DESC_PER_CHILD
        ? desc.slice(0, MAX_DESC_PER_CHILD) + '… [truncated]'
        : desc;
      return `${header}\n${trimmed}`;
    })
    .filter(Boolean);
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

  const apiUrl = `${origin}/rest/api/3/issue/${issueKey}?fields=summary,issuetype,description,labels,story_points,customfield_10016,sprint,customfield_10014,comment,issuelinks,status,assignee,priority,components,subtasks`;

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
    description?: { content?: Array<{ content?: Array<{ text?: string }> }> } | string;
    labels?: string[];
    story_points?: number;
    customfield_10016?: number; // story points (Jira Cloud)
    customfield_10014?: string; // epic link (Jira Cloud)
    sprint?: { name?: string };
    status?: { name?: string };
    assignee?: { displayName?: string };
    priority?: { name?: string };
    components?: Array<{ name?: string }>;
    subtasks?: Array<{ key?: string; fields?: { summary?: string } }>;
    comment?: {
      comments?: Array<{ body?: { content?: Array<{ content?: Array<{ text?: string }> }> } | string }>;
    };
    issuelinks?: Array<{
      inwardIssue?: { key?: string; fields?: { summary?: string } };
      outwardIssue?: { key?: string; fields?: { summary?: string } };
    }>;
  };
}

function extractTextFromADF(adf: { content?: Array<{ content?: Array<{ text?: string }> }> } | string | undefined): string {
  if (!adf) return '';
  if (typeof adf === 'string') return adf;
  // Atlassian Document Format — extract text nodes recursively
  const texts: string[] = [];
  function walk(node: unknown): void {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (typeof n.text === 'string') texts.push(n.text);
    if (Array.isArray(n.content)) n.content.forEach(walk);
  }
  walk(adf);
  return texts.join('\n');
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
  };
}
