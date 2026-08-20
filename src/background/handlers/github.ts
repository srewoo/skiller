import type { JiraStoryContext, ChangedFile, CodeContext } from '../../shared/types';

// ─── URL Parsing ────────────────────────────────────────────────────────────

interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  number?: number;
  pageType: 'pr' | 'issue' | 'file' | 'repo' | 'unknown';
}

function parseGitHubUrl(url: string): ParsedGitHubUrl | null {
  const match = url.match(
    /github\.com\/([^/]+)\/([^/]+)(?:\/(?:pull|issues)\/(\d+))?/
  );
  if (!match) return null;

  const owner = match[1];
  const repo = match[2];
  const number = match[3] ? parseInt(match[3], 10) : undefined;

  let pageType: ParsedGitHubUrl['pageType'] = 'unknown';
  if (number && url.includes('/pull/')) {
    pageType = 'pr';
  } else if (number && url.includes('/issues/')) {
    pageType = 'issue';
  } else if (url.includes('/blob/')) {
    pageType = 'file';
  } else if (owner && repo && !number) {
    pageType = 'repo';
  }

  return { owner, repo, number, pageType };
}

// ─── GitHub API Client ──────────────────────────────────────────────────────

const MAX_DIFF_SIZE = 50 * 1024; // 50KB
const MAX_TREE_DEPTH = 4;
const API_TIMEOUT = 10_000;

async function githubFetch(
  path: string,
  pat: string | null,
  accept = 'application/vnd.github.v3+json'
): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept };
  if (pat) {
    headers['Authorization'] = `Bearer ${pat}`;
  }

  return fetch(`https://api.github.com${path}`, {
    headers,
    credentials: pat ? 'omit' : 'include', // cookie fallback when no PAT
    signal: AbortSignal.timeout(API_TIMEOUT),
  });
}

async function githubFetchJson<T>(
  path: string,
  pat: string | null
): Promise<T | null> {
  const resp = await githubFetch(path, pat);
  if (!resp.ok) return null;
  return resp.json() as Promise<T>;
}

async function githubFetchText(
  path: string,
  pat: string | null,
  accept: string
): Promise<string | null> {
  const resp = await githubFetch(path, pat, accept);
  if (!resp.ok) return null;
  return resp.text();
}

// ─── API Response Types ─────────────────────────────────────────────────────

interface GitHubPR {
  title: string;
  body: string | null;
  state: string;
  merged: boolean;
  labels: Array<{ name: string }>;
  assignee: { login: string } | null;
  requested_reviewers?: Array<{ login: string }> | null;
  milestone: { title: string } | null;
  base: { ref: string; repo: { default_branch: string } };
  head: { ref: string };
  mergeable: boolean | null;
}

interface GitHubPRFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

interface GitHubIssue {
  title: string;
  body: string | null;
  state: string;
  labels: Array<{ name: string }>;
  assignee: { login: string } | null;
  milestone: { title: string } | null;
  pull_request?: { url: string };
}

interface GitHubTreeItem {
  path: string;
  type: string;
}

interface GitHubTree {
  tree: GitHubTreeItem[];
  truncated: boolean;
}

interface GitHubContent {
  content?: string;
  encoding?: string;
}

// ─── PR Enrichment ──────────────────────────────────────────────────────────

async function enrichPR(
  owner: string,
  repo: string,
  number: number,
  pat: string | null
): Promise<Partial<JiraStoryContext>> {
  // Fetch PR data, files, and diff in parallel
  const [prData, filesData, diffText] = await Promise.all([
    githubFetchJson<GitHubPR>(`/repos/${owner}/${repo}/pulls/${number}`, pat),
    githubFetchJson<GitHubPRFile[]>(`/repos/${owner}/${repo}/pulls/${number}/files`, pat),
    githubFetchText(
      `/repos/${owner}/${repo}/pulls/${number}`,
      pat,
      'application/vnd.github.v3.diff'
    ),
  ]);

  const result: Partial<JiraStoryContext> = {};

  if (prData) {
    result.title = prData.title;
    result.description = prData.body ?? '';
    result.labels = prData.labels.map((l) => l.name);
    result.assignee = prData.assignee?.login;
    result.reviewers = (prData.requested_reviewers ?? []).map((r) => r.login);
    result.milestone = prData.milestone?.title;
    result.baseBranch = prData.base.ref;
    result.headBranch = prData.head.ref;

    if (prData.merged) {
      result.status = 'merged';
    } else if (prData.state === 'closed') {
      result.status = 'closed';
    } else {
      result.status = 'open';
    }
  }

  const codeContext: CodeContext = {};

  if (filesData) {
    codeContext.changedFiles = filesData.map(
      (f): ChangedFile => ({
        path: f.filename,
        status: mapFileStatus(f.status),
        additions: f.additions,
        deletions: f.deletions,
        patch: f.patch,
      })
    );
  }

  if (diffText) {
    codeContext.diff =
      diffText.length > MAX_DIFF_SIZE
        ? diffText.slice(0, MAX_DIFF_SIZE) + '\n... [truncated]'
        : diffText;
  }

  // Fetch repo tree and key files using the base branch
  const defaultBranch = prData?.base.repo.default_branch ?? prData?.base.ref ?? 'main';
  const [treeResult, keyFilesResult] = await Promise.all([
    fetchRepoTree(owner, repo, defaultBranch, pat),
    fetchKeyFiles(owner, repo, defaultBranch, pat),
  ]);

  if (treeResult) codeContext.repoTree = treeResult;
  Object.assign(codeContext, keyFilesResult);

  if (Object.keys(codeContext).length > 0) {
    result.codeContext = codeContext;
  }

  return result;
}

function mapFileStatus(
  status: string
): ChangedFile['status'] {
  switch (status) {
    case 'added':
      return 'added';
    case 'removed':
      return 'deleted';
    case 'renamed':
      return 'renamed';
    default:
      return 'modified';
  }
}

// ─── Issue Enrichment ───────────────────────────────────────────────────────

async function enrichIssue(
  owner: string,
  repo: string,
  number: number,
  pat: string | null
): Promise<Partial<JiraStoryContext>> {
  const issueData = await githubFetchJson<GitHubIssue>(
    `/repos/${owner}/${repo}/issues/${number}`,
    pat
  );

  if (!issueData) return {};

  return {
    title: issueData.title,
    description: issueData.body ?? '',
    labels: issueData.labels.map((l) => l.name),
    assignee: issueData.assignee?.login,
    milestone: issueData.milestone?.title,
    status: issueData.state === 'closed' ? 'closed' : 'open',
  };
}

// ─── Repo / File Enrichment ────────────────────────────────────────────────

/** Patterns that identify "core" source files worth fetching for repo-level analysis. */
const CORE_FILE_PATTERNS = [
  /^src\/(?:index|main|app|server)\.[jt]sx?$/i,
  /^src\/(?:background|content|sidepanel)\/index\.[jt]sx?$/i,
  /^(?:index|main|app|server)\.[jt]sx?$/i,
  /^lib\/[^/]+\.[jt]sx?$/i,
  /^src\/routes?\.[jt]sx?$/i,
  /^src\/api\/[^/]+\.[jt]sx?$/i,
  /Dockerfile$/i,
  /docker-compose\.ya?ml$/i,
];

const MAX_CORE_FILES = 8;
const MAX_CORE_FILE_SIZE = 8_000; // chars per file

async function enrichRepo(
  owner: string,
  repo: string,
  pat: string | null
): Promise<Partial<JiraStoryContext>> {
  // Fetch default branch first
  const repoMeta = await githubFetchJson<{ default_branch: string }>(
    `/repos/${owner}/${repo}`,
    pat
  );
  const branch = repoMeta?.default_branch ?? 'main';

  // Fetch tree, key files, and identify core source files — all in parallel
  const [treeResult, keyFilesResult] = await Promise.all([
    fetchRepoTree(owner, repo, branch, pat),
    fetchKeyFiles(owner, repo, branch, pat),
  ]);

  const codeContext: CodeContext = {};
  if (treeResult) codeContext.repoTree = treeResult;
  Object.assign(codeContext, keyFilesResult);

  // Identify and fetch core source files from the tree
  if (treeResult) {
    const treeLines = treeResult.split('\n');
    const coreFilePaths = treeLines
      .map((line) => line.replace(/^\[dir\]\s+|^\s+/, ''))
      .filter((path) => CORE_FILE_PATTERNS.some((p) => p.test(path)))
      .slice(0, MAX_CORE_FILES);

    if (coreFilePaths.length > 0) {
      const corePromises = coreFilePaths.map(async (filePath) => {
        const data = await githubFetchJson<GitHubContent>(
          `/repos/${owner}/${repo}/contents/${filePath}?ref=${branch}`,
          pat
        );
        if (!data?.content) return null;
        try {
          let content = atob(data.content.replace(/\n/g, ''));
          if (content.length > MAX_CORE_FILE_SIZE) {
            content = content.slice(0, MAX_CORE_FILE_SIZE) + '\n... [truncated]';
          }
          return { path: filePath, content };
        } catch {
          return null;
        }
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

  return Object.keys(codeContext).length > 0 ? { codeContext } : {};
}

// ─── Repo Tree ──────────────────────────────────────────────────────────────

async function fetchRepoTree(
  owner: string,
  repo: string,
  branch: string,
  pat: string | null
): Promise<string | null> {
  const tree = await githubFetchJson<GitHubTree>(
    `/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`,
    pat
  );
  if (!tree) return null;

  // Filter to max depth and build a concise tree string
  const paths = tree.tree
    .filter((item) => {
      const depth = item.path.split('/').length;
      return depth <= MAX_TREE_DEPTH;
    })
    .map((item) => {
      const prefix = item.type === 'tree' ? '[dir]  ' : '       ';
      return `${prefix}${item.path}`;
    });

  return paths.join('\n');
}

// ─── Key Files ──────────────────────────────────────────────────────────────

const KEY_FILE_PATHS = [
  'package.json',
  'tsconfig.json',
  'openapi.yaml',
  'openapi.json',
  'swagger.yaml',
  'swagger.json',
] as const;

const CI_WORKFLOW_PATTERN = /^\.github\/workflows\/.+\.yml$/;

async function fetchKeyFiles(
  owner: string,
  repo: string,
  branch: string,
  pat: string | null
): Promise<Partial<CodeContext>> {
  const result: Partial<CodeContext> = {};

  // Fetch key files in parallel
  const filePromises = KEY_FILE_PATHS.map(async (filePath) => {
    const data = await githubFetchJson<GitHubContent>(
      `/repos/${owner}/${repo}/contents/${filePath}?ref=${branch}`,
      pat
    );
    if (!data?.content) return null;
    try {
      return { path: filePath, content: atob(data.content.replace(/\n/g, '')) };
    } catch {
      return null;
    }
  });

  const files = await Promise.all(filePromises);
  const fileContents: Record<string, string> = {};
  const techStack: string[] = [];

  for (const file of files) {
    if (!file) continue;
    fileContents[file.path] = file.content;

    // Parse tech stack from package.json
    if (file.path === 'package.json') {
      try {
        const pkg = JSON.parse(file.content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const allDeps = {
          ...pkg.dependencies,
          ...pkg.devDependencies,
        };
        techStack.push(
          ...Object.keys(allDeps).filter((dep) =>
            /^(react|next|vue|angular|express|fastify|nestjs|typescript|vitest|jest|playwright|prisma|typeorm|tailwind)/.test(
              dep
            )
          )
        );
      } catch {
        // malformed package.json — skip
      }
    }

    // Detect OpenAPI spec
    if (file.path.startsWith('openapi') || file.path.startsWith('swagger')) {
      result.openApiSpec = file.content;
    }
  }

  if (Object.keys(fileContents).length > 0) {
    result.fileContents = fileContents;
  }
  if (techStack.length > 0) {
    result.techStack = techStack;
  }

  // Fetch CI config — check tree for workflow files first
  const tree = await githubFetchJson<GitHubTree>(
    `/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`,
    pat
  );

  if (tree) {
    const workflowPaths = tree.tree
      .filter((item) => CI_WORKFLOW_PATTERN.test(item.path))
      .map((item) => item.path)
      .slice(0, 5); // cap to avoid excessive requests

    if (workflowPaths.length > 0) {
      const ciPromises = workflowPaths.map(async (wfPath) => {
        const data = await githubFetchJson<GitHubContent>(
          `/repos/${owner}/${repo}/contents/${wfPath}?ref=${branch}`,
          pat
        );
        if (!data?.content) return null;
        try {
          return `# ${wfPath}\n${atob(data.content.replace(/\n/g, ''))}`;
        } catch {
          return null;
        }
      });

      const ciFiles = (await Promise.all(ciPromises)).filter(Boolean);
      if (ciFiles.length > 0) {
        result.ciConfig = ciFiles.join('\n\n---\n\n');
      }
    }
  }

  return result;
}

// ─── Merge Contexts ─────────────────────────────────────────────────────────

function mergeContexts(
  dom: JiraStoryContext,
  api: Partial<JiraStoryContext>
): JiraStoryContext {
  return {
    key: dom.key,
    title: api.title || dom.title,
    platform: 'github',
    type: dom.type,
    description: api.description || dom.description,
    acceptanceCriteria: dom.acceptanceCriteria, // DOM parses AC from description; keep that
    labels: api.labels?.length ? api.labels : dom.labels,
    comments: dom.comments, // DOM extracts comments from visible timeline
    linkedIssues: dom.linkedIssues,
    url: dom.url,
    assignee: api.assignee ?? dom.assignee,
    reviewers: api.reviewers?.length ? api.reviewers : dom.reviewers,
    status: api.status ?? dom.status,
    milestone: api.milestone ?? dom.milestone,
    repo: dom.repo,
    baseBranch: api.baseBranch ?? dom.baseBranch,
    headBranch: api.headBranch ?? dom.headBranch,
    codeContext: api.codeContext ?? dom.codeContext,
  };
}

// ─── Public Handler ─────────────────────────────────────────────────────────

/**
 * Fetch PR context from a URL alone — no tab, no content script.
 *
 * `handleGetGitHubContext` starts from a tabId and a DOM scrape, so it cannot
 * serve a link that is merely referenced on a Jira issue. This is the API-only
 * path for that case.
 */
export async function fetchGitHubPrByUrl(
  url: string,
  pat?: string | null
): Promise<Partial<JiraStoryContext> | null> {
  const parsed = parseGitHubUrl(url);
  if (!parsed || parsed.pageType !== 'pr' || !parsed.number) return null;
  return enrichPR(parsed.owner, parsed.repo, parsed.number, pat ?? null);
}

export async function handleGetGitHubContext(
  payload: { tabId: number },
  pat?: string | null
): Promise<JiraStoryContext | null> {
  const { tabId } = payload;

  // Step 1: Try DOM extraction via content script
  let domResult: JiraStoryContext | null = null;
  try {
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: 'REFRESH_CONTEXT',
    })) as { success: boolean; data: JiraStoryContext | null } | undefined;
    domResult = response?.data ?? null;
  } catch {
    // Content script not injected on this tab (non-GitHub page)
  }

  // Step 2: Parse URL to determine what to enrich
  const url = domResult?.url ?? (await getTabUrl(tabId));
  if (!url) return domResult;

  const parsed = parseGitHubUrl(url);
  if (!parsed || parsed.pageType === 'unknown') return domResult;

  // Step 3: Enrich via GitHub REST API (pat passed from background via decrypted settings)

  try {
    let apiResult: Partial<JiraStoryContext> = {};

    const resolvedPat = pat ?? null;
    if (parsed.pageType === 'pr' && parsed.number) {
      apiResult = await enrichPR(
        parsed.owner,
        parsed.repo,
        parsed.number,
        resolvedPat
      );
    } else if (parsed.pageType === 'issue' && parsed.number) {
      apiResult = await enrichIssue(
        parsed.owner,
        parsed.repo,
        parsed.number,
        resolvedPat
      );
    } else if (parsed.pageType === 'repo' || parsed.pageType === 'file') {
      // Enrich repo/file pages with tree, key files, and core source files
      apiResult = await enrichRepo(parsed.owner, parsed.repo, resolvedPat);
    }

    // Merge if we have DOM data, otherwise build from API alone
    if (domResult) {
      return mergeContexts(domResult, apiResult);
    }

    if (Object.keys(apiResult).length > 0) {
      // Build a minimal context from API data alone
      return {
        key:
          parsed.number
            ? `${parsed.owner}/${parsed.repo}#${parsed.number}`
            : `${parsed.owner}/${parsed.repo}`,
        title: apiResult.title ?? '',
        platform: 'github',
        type: parsed.pageType === 'pr' ? 'PR' : parsed.pageType === 'issue' ? 'Issue' : 'Repo',
        description: apiResult.description ?? '',
        acceptanceCriteria: '',
        labels: apiResult.labels ?? [],
        url,
        repo: `${parsed.owner}/${parsed.repo}`,
        ...apiResult,
      };
    }
  } catch {
    // API enrichment failed — return DOM result as-is
  }

  return domResult;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function getTabUrl(tabId: number): Promise<string | null> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab.url ?? null;
  } catch {
    return null;
  }
}
