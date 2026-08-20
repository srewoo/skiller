import type { JiraStoryContext, ChangedFile, CodeContext } from '../../shared/types';

// ─── URL Parsing ─────────────────────────────────────────────────────────────

interface GitLabUrlInfo {
  type: 'mr' | 'issue' | 'file' | 'repo';
  fullPath: string;
  projectId: string; // URL-encoded path for API
  number?: number;
}

function parseGitLabUrl(url: string): GitLabUrlInfo | null {
  // MR or Issue page
  const itemMatch = url.match(
    /gitlab\.com\/(.+?)\/-\/(?:merge_requests|issues)\/(\d+)/
  );
  if (itemMatch) {
    const fullPath = itemMatch[1];
    const isMR = url.includes('/merge_requests/');
    return {
      type: isMR ? 'mr' : 'issue',
      fullPath,
      projectId: encodeURIComponent(fullPath),
      number: parseInt(itemMatch[2], 10),
    };
  }

  // File view page: gitlab.com/:group/:project/-/blob/:ref/:path
  const fileMatch = url.match(
    /gitlab\.com\/(.+?)\/-\/blob\//
  );
  if (fileMatch) {
    const fullPath = fileMatch[1];
    return {
      type: 'file',
      fullPath,
      projectId: encodeURIComponent(fullPath),
    };
  }

  // Repo page
  const repoMatch = url.match(
    /gitlab\.com\/(.+?)(?:\/(?:-\/.*)?)?$/
  );
  if (repoMatch) {
    const fullPath = repoMatch[1].replace(/\/$/, '');
    if (fullPath.includes('/') && !fullPath.startsWith('-') && !fullPath.startsWith('explore')) {
      return {
        type: 'repo',
        fullPath,
        projectId: encodeURIComponent(fullPath),
      };
    }
  }

  return null;
}

// ─── GitLab API Helpers ──────────────────────────────────────────────────────

async function gitlabFetch<T>(
  path: string,
  pat: string | null
): Promise<T | null> {
  const url = `https://gitlab.com/api/v4${path}`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (pat) {
    headers['PRIVATE-TOKEN'] = pat;
  }

  const resp = await fetch(url, {
    headers,
    credentials: pat ? 'omit' : 'include', // fall back to browser auth cookie without PAT
    signal: AbortSignal.timeout(8000),
  });

  if (!resp.ok) return null;
  return resp.json() as Promise<T>;
}

// ─── GitLab API Response Types ───────────────────────────────────────────────

interface GitLabMR {
  title?: string;
  description?: string;
  state?: string;
  source_branch?: string;
  target_branch?: string;
  labels?: string[];
  assignee?: { name?: string; username?: string };
  reviewers?: Array<{ name?: string; username?: string }>;
  milestone?: { title?: string };
}

interface GitLabMRChange {
  changes?: Array<{
    old_path?: string;
    new_path?: string;
    new_file?: boolean;
    renamed_file?: boolean;
    deleted_file?: boolean;
    diff?: string;
  }>;
}

interface GitLabPipeline {
  status?: string;
  ref?: string;
}

interface GitLabIssue {
  title?: string;
  description?: string;
  state?: string;
  labels?: string[];
  assignee?: { name?: string; username?: string };
  milestone?: { title?: string };
}

interface GitLabTreeItem {
  path?: string;
  type?: string;
}

// ─── MR Context via API ──────────────────────────────────────────────────────

async function fetchMRContext(
  info: GitLabUrlInfo,
  pat: string | null
): Promise<Partial<JiraStoryContext> | null> {
  const iid = info.number;
  if (!iid) return null;

  // Fetch MR details, changes, and pipelines in parallel
  const [mr, changes, pipelines] = await Promise.all([
    gitlabFetch<GitLabMR>(
      `/projects/${info.projectId}/merge_requests/${iid}`,
      pat
    ),
    gitlabFetch<GitLabMRChange>(
      `/projects/${info.projectId}/merge_requests/${iid}/changes`,
      pat
    ),
    gitlabFetch<GitLabPipeline[]>(
      `/projects/${info.projectId}/merge_requests/${iid}/pipelines`,
      pat
    ),
  ]);

  if (!mr) return null;

  // Parse changed files from diff response
  const changedFiles: ChangedFile[] = (changes?.changes ?? []).map((c) => {
    const path = c.new_path ?? c.old_path ?? '';
    const status: ChangedFile['status'] = c.new_file
      ? 'added'
      : c.deleted_file
        ? 'deleted'
        : c.renamed_file
          ? 'renamed'
          : 'modified';

    // Count additions/deletions from the diff
    let additions = 0;
    let deletions = 0;
    if (c.diff) {
      for (const line of c.diff.split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) additions++;
        if (line.startsWith('-') && !line.startsWith('---')) deletions++;
      }
    }

    return { path, status, additions, deletions, patch: c.diff };
  });

  // Build full diff from changed file patches
  const diff = changedFiles
    .filter((f) => f.patch)
    .map((f) => `--- a/${f.path}\n+++ b/${f.path}\n${f.patch}`)
    .join('\n\n');

  // Pipeline status — use the latest pipeline
  const ciStatus = pipelines?.[0]?.status;

  const codeContext: CodeContext = {
    changedFiles: changedFiles.map(({ patch: _patch, ...rest }) => rest),
    diff: diff || undefined,
  };

  return {
    key: `${info.fullPath}!${iid}`,
    title: mr.title ?? '',
    type: 'MR',
    platform: 'gitlab',
    description: mr.description ?? '',
    labels: mr.labels ?? [],
    status: mr.state,
    baseBranch: mr.target_branch,
    headBranch: mr.source_branch,
    assignee: mr.assignee?.name ?? mr.assignee?.username,
    reviewers: (mr.reviewers ?? [])
      .map((r) => r.name ?? r.username ?? '')
      .filter(Boolean),
    milestone: mr.milestone?.title,
    ciStatus: ciStatus ?? undefined,
    repo: info.fullPath,
    codeContext,
    url: `https://gitlab.com/${info.fullPath}/-/merge_requests/${iid}`,
  };
}

// ─── Issue Context via API ───────────────────────────────────────────────────

async function fetchIssueContext(
  info: GitLabUrlInfo,
  pat: string | null
): Promise<Partial<JiraStoryContext> | null> {
  const iid = info.number;
  if (!iid) return null;

  const issue = await gitlabFetch<GitLabIssue>(
    `/projects/${info.projectId}/issues/${iid}`,
    pat
  );

  if (!issue) return null;

  return {
    key: `${info.fullPath}#${iid}`,
    title: issue.title ?? '',
    type: 'Issue',
    platform: 'gitlab',
    description: issue.description ?? '',
    labels: issue.labels ?? [],
    status: issue.state,
    assignee: issue.assignee?.name ?? issue.assignee?.username,
    milestone: issue.milestone?.title,
    repo: info.fullPath,
    url: `https://gitlab.com/${info.fullPath}/-/issues/${iid}`,
  };
}

// ─── Repo Context via API ────────────────────────────────────────────────────

async function fetchRepoContext(
  info: GitLabUrlInfo,
  pat: string | null,
  branch?: string
): Promise<Partial<JiraStoryContext> | null> {
  const ref = branch ?? 'main';

  // Fetch tree and key files in parallel
  const [tree, packageJson, ciConfig] = await Promise.all([
    gitlabFetch<GitLabTreeItem[]>(
      `/projects/${info.projectId}/repository/tree?recursive=true&per_page=100`,
      pat
    ),
    gitlabFetch<string>(
      `/projects/${info.projectId}/repository/files/${encodeURIComponent('package.json')}/raw?ref=${ref}`,
      pat
    ).catch(() => null),
    gitlabFetch<string>(
      `/projects/${info.projectId}/repository/files/${encodeURIComponent('.gitlab-ci.yml')}/raw?ref=${ref}`,
      pat
    ).catch(() => null),
  ]);

  // Try to find OpenAPI spec
  const openApiPaths = [
    'openapi.yaml', 'openapi.yml', 'openapi.json',
    'swagger.yaml', 'swagger.yml', 'swagger.json',
    'docs/openapi.yaml', 'docs/openapi.yml',
  ];
  let openApiSpec: string | undefined;
  if (tree) {
    const treePaths = tree.map((t) => t.path ?? '');
    for (const specPath of openApiPaths) {
      if (treePaths.includes(specPath)) {
        const spec = await gitlabFetch<string>(
          `/projects/${info.projectId}/repository/files/${encodeURIComponent(specPath)}/raw?ref=${ref}`,
          pat
        ).catch(() => null);
        if (spec) {
          openApiSpec = typeof spec === 'string' ? spec : JSON.stringify(spec);
          break;
        }
      }
    }
  }

  const repoTree = tree
    ? tree
        .map((t) => `${t.type === 'tree' ? 'd' : 'f'} ${t.path}`)
        .join('\n')
    : undefined;

  const codeContext: CodeContext = {
    repoTree,
    ciConfig: typeof ciConfig === 'string' ? ciConfig : undefined,
    openApiSpec,
    techStack: parseTechStack(packageJson),
  };

  // Fetch core source files from the tree
  const CORE_PATTERNS = [
    /^src\/(?:index|main|app|server)\.[jt]sx?$/i,
    /^(?:index|main|app|server)\.[jt]sx?$/i,
    /^lib\/[^/]+\.[jt]sx?$/i,
    /^src\/api\/[^/]+\.[jt]sx?$/i,
  ];
  const MAX_CORE = 8;
  const MAX_FILE_SIZE = 8000;

  if (tree) {
    const corePaths = tree
      .filter((t) => t.type !== 'tree' && t.path && CORE_PATTERNS.some((p) => p.test(t.path!)))
      .map((t) => t.path!)
      .slice(0, MAX_CORE);

    if (corePaths.length > 0) {
      const corePromises = corePaths.map(async (filePath) => {
        const content = await gitlabFetch<string>(
          `/projects/${info.projectId}/repository/files/${encodeURIComponent(filePath)}/raw?ref=${ref}`,
          pat
        ).catch(() => null);
        if (!content || typeof content !== 'string') return null;
        return {
          path: filePath,
          content: content.length > MAX_FILE_SIZE ? content.slice(0, MAX_FILE_SIZE) + '\n... [truncated]' : content,
        };
      });

      const coreFiles = (await Promise.all(corePromises)).filter(
        (f): f is { path: string; content: string } => f !== null
      );

      if (coreFiles.length > 0) {
        codeContext.fileContents = {
          ...codeContext.fileContents,
          ...Object.fromEntries(coreFiles.map((f) => [f.path, f.content])),
        };
      }
    }
  }

  return {
    key: info.fullPath,
    type: 'Repo',
    platform: 'gitlab',
    repo: info.fullPath,
    codeContext,
    url: `https://gitlab.com/${info.fullPath}`,
  };
}

function parseTechStack(packageJson: unknown): string[] | undefined {
  if (!packageJson || typeof packageJson !== 'string') return undefined;

  try {
    const pkg = JSON.parse(packageJson) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    };
    return Object.keys(allDeps);
  } catch {
    return undefined;
  }
}

// ─── Merge DOM + API Contexts ────────────────────────────────────────────────

function mergeContexts(
  dom: JiraStoryContext,
  api: Partial<JiraStoryContext>
): JiraStoryContext {
  return {
    key: dom.key,
    title: api.title || dom.title,
    type: api.type ?? dom.type,
    platform: 'gitlab',
    description: api.description || dom.description,
    acceptanceCriteria: dom.acceptanceCriteria, // DOM parses AC from description text; keep that
    labels: api.labels?.length ? api.labels : dom.labels,
    storyPoints: api.storyPoints ?? dom.storyPoints,
    sprint: api.sprint ?? dom.sprint,
    epicLink: api.epicLink ?? dom.epicLink,
    comments: api.comments?.length ? api.comments : dom.comments,
    linkedIssues: api.linkedIssues?.length ? api.linkedIssues : dom.linkedIssues,
    url: dom.url,
    assignee: api.assignee ?? dom.assignee,
    status: api.status ?? dom.status,
    priority: api.priority ?? dom.priority,
    components: api.components ?? dom.components,
    subtasks: api.subtasks ?? dom.subtasks,
    repo: api.repo ?? dom.repo,
    baseBranch: api.baseBranch ?? dom.baseBranch,
    headBranch: api.headBranch ?? dom.headBranch,
    reviewers: api.reviewers?.length ? api.reviewers : dom.reviewers,
    ciStatus: api.ciStatus ?? dom.ciStatus,
    milestone: api.milestone ?? dom.milestone,
    codeContext: mergeCodeContext(dom.codeContext, api.codeContext),
  };
}

function mergeCodeContext(
  dom: CodeContext | undefined,
  api: CodeContext | undefined
): CodeContext | undefined {
  if (!dom && !api) return undefined;
  if (!dom) return api;
  if (!api) return dom;

  return {
    diff: api.diff ?? dom.diff,
    changedFiles: api.changedFiles?.length ? api.changedFiles : dom.changedFiles,
    fileContents: { ...dom.fileContents, ...api.fileContents },
    repoTree: api.repoTree ?? dom.repoTree,
    ciConfig: api.ciConfig ?? dom.ciConfig,
    openApiSpec: api.openApiSpec ?? dom.openApiSpec,
    testFiles: api.testFiles ?? dom.testFiles,
    techStack: api.techStack ?? dom.techStack,
  };
}

// ─── Main Handler ────────────────────────────────────────────────────────────

// Delegates extraction to the already-running content script via tab messaging.
// Falls back to GitLab REST API v4 if DOM scraping returns incomplete data.
/** Fetch MR context from a URL alone — see fetchGitHubPrByUrl. */
export async function fetchGitLabMrByUrl(
  url: string,
  pat?: string | null
): Promise<Partial<JiraStoryContext> | null> {
  const info = parseGitLabUrl(url);
  if (!info || info.type !== 'mr' || !info.number) return null;
  return fetchMRContext(info, pat ?? null);
}

export async function handleGetGitLabContext(
  payload: { tabId: number },
  pat?: string | null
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
    // Content script not injected on this tab (non-GitLab page)
  }

  // Step 2: Determine GitLab URL info for API enrichment
  let tabUrl: string | undefined;
  try {
    const tab = await chrome.tabs.get(tabId);
    tabUrl = tab.url;
  } catch {
    // Tab may not be accessible
  }

  const urlInfo = tabUrl ? parseGitLabUrl(tabUrl) : null;

  // Step 3: If we have URL info, try to enrich via REST API (pat passed from background)
  if (urlInfo) {
    try {
      const resolvedPat = pat ?? null;
      let apiResult: Partial<JiraStoryContext> | null = null;

      switch (urlInfo.type) {
        case 'mr':
          apiResult = await fetchMRContext(urlInfo, resolvedPat);
          break;
        case 'issue':
          apiResult = await fetchIssueContext(urlInfo, resolvedPat);
          break;
        case 'file':
        case 'repo':
          apiResult = await fetchRepoContext(
            urlInfo,
            resolvedPat,
            domResult?.baseBranch ?? domResult?.headBranch
          );
          break;
      }

      if (apiResult && domResult) {
        return mergeContexts(domResult, apiResult);
      }
      if (apiResult) {
        // No DOM result — build full context from API
        return {
          key: apiResult.key ?? urlInfo.fullPath,
          title: apiResult.title ?? '',
          type: apiResult.type ?? 'Story',
          platform: 'gitlab',
          description: apiResult.description ?? '',
          acceptanceCriteria: '',
          labels: apiResult.labels ?? [],
          url: apiResult.url ?? tabUrl ?? '',
          ...apiResult,
        } as JiraStoryContext;
      }
    } catch {
      // REST API not available — use DOM result as-is
    }
  }

  return domResult;
}
