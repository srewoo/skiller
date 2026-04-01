import type { JiraStoryContext, ChangedFile } from '../shared/types';

// ─── GitHub Page Type Detection ─────────────────────────────────────────────

type GitHubPageType = 'pr' | 'issue' | 'file' | 'repo' | 'unknown';

interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  number?: number;
  pageType: GitHubPageType;
  /** For file pages: the path within the repo (e.g., "src/background/index.js") */
  filePath?: string;
  /** For file pages: the branch/ref */
  ref?: string;
}

function parseGitHubUrl(url: string): ParsedGitHubUrl | null {
  const match = url.match(
    /github\.com\/([^/]+)\/([^/]+)(?:\/(?:pull|issues)\/(\d+))?/
  );
  if (!match) return null;

  const owner = match[1];
  const repo = match[2];
  const number = match[3] ? parseInt(match[3], 10) : undefined;

  let pageType: GitHubPageType = 'unknown';
  let filePath: string | undefined;
  let ref: string | undefined;

  if (number && url.includes('/pull/')) {
    pageType = 'pr';
  } else if (number && url.includes('/issues/')) {
    pageType = 'issue';
  } else {
    // Detect file/tree view: /blob/<ref>/<path> or /tree/<ref>/<path>
    const fileMatch = url.match(
      /github\.com\/[^/]+\/[^/]+\/blob\/([^/]+)\/(.+)/
    );
    if (fileMatch) {
      pageType = 'file';
      ref = fileMatch[1];
      filePath = fileMatch[2].split('#')[0].split('?')[0]; // strip hash & query
    } else if (owner && repo) {
      pageType = 'repo';
    }
  }

  return { owner, repo, number, pageType, filePath, ref };
}

// ─── Acceptance Criteria Extraction ─────────────────────────────────────────

function extractAcceptanceCriteria(text: string): string {
  // 1. Explicit heading: "## Acceptance Criteria" or "## Requirements"
  const headingMatch = text.match(
    /(?:##?\s*(?:acceptance criteria|requirements|definition of done))[:\s]*\n([\s\S]*?)(?:\n##|\n\*\*[A-Z]|$)/i
  );
  if (headingMatch) return (headingMatch[1] ?? headingMatch[0]).trim();

  // 2. Checkbox/checklist items
  const checkboxLines = text.match(/^[\s]*[-*]?\s*\[[ x]\]\s*.+$/gim);
  if (checkboxLines && checkboxLines.length >= 2) return checkboxLines.join('\n').trim();

  // 3. BDD format — Given/When/Then
  const bddBlocks = text.match(
    /(?:given\s[\s\S]*?when\s[\s\S]*?then\s[\s\S]*?)(?=\n\n|$)/gi
  );
  if (bddBlocks) return bddBlocks.join('\n\n').trim();

  // 4. Numbered lists after "AC:" or "Criteria:" shorthand
  const shorthandAC = text.match(
    /(?:ac|criteria|requirements|expected)[:\s]*\n((?:\s*\d+[.)]\s+.+\n?)+)/i
  );
  if (shorthandAC) return shorthandAC[1].trim();

  return '';
}

// ─── DOM Extraction: PR Page ────────────────────────────────────────────────

function extractPRContext(
  parsed: ParsedGitHubUrl
): JiraStoryContext {
  const { owner, repo, number } = parsed;

  // Title
  const titleEl =
    document.querySelector<HTMLElement>('.gh-header-title .js-issue-title') ??
    document.querySelector<HTMLElement>('.gh-header-title span.markdown-title') ??
    document.querySelector<HTMLElement>('[data-testid="issue-title"]') ??
    document.querySelector<HTMLElement>('h1 bdi');
  const title = titleEl?.textContent?.trim() ?? '';

  // Description body
  const bodyEl =
    document.querySelector<HTMLElement>('.comment-body.markdown-body') ??
    document.querySelector<HTMLElement>('[data-testid="issue-body"]');
  const description = bodyEl?.textContent?.trim() ?? '';

  // Labels
  const labelEls = document.querySelectorAll<HTMLElement>(
    '.sidebar-labels .IssueLabel, .js-issue-labels .IssueLabel, [data-testid="sidebar-label"]'
  );
  const labels = Array.from(labelEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Assignee
  const assigneeEl =
    document.querySelector<HTMLElement>('.sidebar-assignee .assignee span') ??
    document.querySelector<HTMLElement>('[data-testid="sidebar-assignee"] span');
  const assignee = assigneeEl?.textContent?.trim();

  // Reviewers
  const reviewerEls = document.querySelectorAll<HTMLElement>(
    '.sidebar-reviews .reviewer-login, [data-testid="sidebar-reviewer"] span'
  );
  const reviewers = Array.from(reviewerEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Status (open/merged/closed)
  const statusEl =
    document.querySelector<HTMLElement>('.State') ??
    document.querySelector<HTMLElement>('[data-testid="state-label"]');
  const statusRaw = statusEl?.textContent?.trim().toLowerCase() ?? '';
  let status = 'open';
  if (statusRaw.includes('merged')) status = 'merged';
  else if (statusRaw.includes('closed')) status = 'closed';

  // Base and head branch
  const baseEl =
    document.querySelector<HTMLElement>('.base-ref') ??
    document.querySelector<HTMLElement>('[data-testid="base-ref"]');
  const headEl =
    document.querySelector<HTMLElement>('.head-ref') ??
    document.querySelector<HTMLElement>('[data-testid="head-ref"]');
  const baseBranch = baseEl?.textContent?.trim();
  const headBranch = headEl?.textContent?.trim();

  // Linked issues from sidebar
  const linkedIssueEls = document.querySelectorAll<HTMLAnchorElement>(
    '.sidebar-linked-issues a, [data-testid="sidebar-linked-issue"] a, .Development .link-gray-dark'
  );
  const linkedIssues = Array.from(linkedIssueEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Review comments (top 5)
  const commentEls = document.querySelectorAll<HTMLElement>(
    '.timeline-comment .comment-body'
  );
  const comments = Array.from(commentEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean)
    .slice(0, 5);

  // Changed files from "Files changed" tab if visible
  const changedFiles: ChangedFile[] = [];
  const fileEls = document.querySelectorAll<HTMLElement>(
    '.file-info a.link-gray-dark, .file-info a.Link--primary, [data-testid="file-name"]'
  );
  for (const fileEl of Array.from(fileEls)) {
    const path = fileEl.textContent?.trim() ?? '';
    if (!path) continue;
    changedFiles.push({
      path,
      status: 'modified',
      additions: 0,
      deletions: 0,
    });
  }

  const acceptanceCriteria = extractAcceptanceCriteria(description);

  return {
    key: `${owner}/${repo}#${number}`,
    title,
    platform: 'github',
    type: 'PR',
    description,
    acceptanceCriteria,
    labels,
    comments,
    linkedIssues,
    url: window.location.href,
    assignee,
    reviewers,
    status,
    repo: `${owner}/${repo}`,
    baseBranch,
    headBranch,
    codeContext: changedFiles.length > 0 ? { changedFiles } : undefined,
  };
}

// ─── DOM Extraction: Issue Page ─────────────────────────────────────────────

function extractIssueContext(
  parsed: ParsedGitHubUrl
): JiraStoryContext {
  const { owner, repo, number } = parsed;

  // Title
  const titleEl =
    document.querySelector<HTMLElement>('.gh-header-title .js-issue-title') ??
    document.querySelector<HTMLElement>('.gh-header-title span.markdown-title') ??
    document.querySelector<HTMLElement>('[data-testid="issue-title"]') ??
    document.querySelector<HTMLElement>('h1 bdi');
  const title = titleEl?.textContent?.trim() ?? '';

  // Body
  const bodyEl =
    document.querySelector<HTMLElement>('.comment-body.markdown-body') ??
    document.querySelector<HTMLElement>('[data-testid="issue-body"]');
  const description = bodyEl?.textContent?.trim() ?? '';

  // Labels
  const labelEls = document.querySelectorAll<HTMLElement>(
    '.sidebar-labels .IssueLabel, .js-issue-labels .IssueLabel, [data-testid="sidebar-label"]'
  );
  const labels = Array.from(labelEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Assignee
  const assigneeEl =
    document.querySelector<HTMLElement>('.sidebar-assignee .assignee span') ??
    document.querySelector<HTMLElement>('[data-testid="sidebar-assignee"] span');
  const assignee = assigneeEl?.textContent?.trim();

  // Linked PRs from sidebar
  const linkedPrEls = document.querySelectorAll<HTMLAnchorElement>(
    '.sidebar-linked-issues a, [data-testid="sidebar-linked-pr"] a, .Development .link-gray-dark'
  );
  const linkedIssues = Array.from(linkedPrEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Comments (top 5)
  const commentEls = document.querySelectorAll<HTMLElement>(
    '.timeline-comment .comment-body'
  );
  const comments = Array.from(commentEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean)
    .slice(0, 5);

  // Milestone
  const milestoneEl =
    document.querySelector<HTMLElement>('.sidebar-milestone a') ??
    document.querySelector<HTMLElement>('[data-testid="sidebar-milestone"] a');
  const milestone = milestoneEl?.textContent?.trim();

  // Status (open/closed)
  const statusEl =
    document.querySelector<HTMLElement>('.State') ??
    document.querySelector<HTMLElement>('[data-testid="state-label"]');
  const statusRaw = statusEl?.textContent?.trim().toLowerCase() ?? '';
  const status = statusRaw.includes('closed') ? 'closed' : 'open';

  const acceptanceCriteria = extractAcceptanceCriteria(description);

  return {
    key: `${owner}/${repo}#${number}`,
    title,
    platform: 'github',
    type: 'Issue',
    description,
    acceptanceCriteria,
    labels,
    comments,
    linkedIssues,
    url: window.location.href,
    assignee,
    status,
    milestone,
    repo: `${owner}/${repo}`,
  };
}

// ─── DOM Extraction: File View Page ─────────────────────────────────────────

const MAX_FILE_CONTENT_LENGTH = 15_000;

function extractFileContext(
  parsed: ParsedGitHubUrl
): JiraStoryContext {
  const { owner, repo, filePath, ref } = parsed;
  const fileName = filePath?.split('/').pop() ?? '';

  // Extract code from the code viewer pane
  // GitHub renders code in <table> lines or a <pre>/<code> block
  let codeContent = '';

  // Strategy 1: line-based table (most common)
  const codeLines = document.querySelectorAll<HTMLElement>(
    '.blob-code-inner, [data-testid="code-cell"], .react-code-lines .react-code-text'
  );
  if (codeLines.length > 0) {
    codeContent = Array.from(codeLines)
      .map((el) => el.textContent ?? '')
      .join('\n');
  }

  // Strategy 2: raw <pre> block (fallback)
  if (!codeContent) {
    const preEl =
      document.querySelector<HTMLElement>('.blob-wrapper pre') ??
      document.querySelector<HTMLElement>('[data-testid="raw-blob-content"]') ??
      document.querySelector<HTMLElement>('.highlight pre');
    codeContent = preEl?.textContent?.trim() ?? '';
  }

  // Strategy 3: React-based viewer (new GitHub UI)
  if (!codeContent) {
    const reactCode = document.querySelector<HTMLElement>('[class*="react-code-lines"]');
    if (reactCode) {
      codeContent = reactCode.textContent?.trim() ?? '';
    }
  }

  // Truncate very large files
  if (codeContent.length > MAX_FILE_CONTENT_LENGTH) {
    codeContent = codeContent.slice(0, MAX_FILE_CONTENT_LENGTH) + '\n\n... [truncated — file too large]';
  }

  // Detect language from file extension
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  const LANG_MAP: Record<string, string> = {
    ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript',
    py: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust', java: 'Java',
    cs: 'C#', cpp: 'C++', c: 'C', swift: 'Swift', kt: 'Kotlin',
    yaml: 'YAML', yml: 'YAML', json: 'JSON', md: 'Markdown',
    sql: 'SQL', sh: 'Shell', bash: 'Shell', zsh: 'Shell',
  };
  const language = LANG_MAP[ext] ?? ext.toUpperCase();

  // Line count
  const lineCount = codeContent.split('\n').length;

  const description = codeContent
    ? `File: ${filePath}\nLanguage: ${language}\nLines: ${lineCount}\nBranch: ${ref ?? 'unknown'}\n\n--- FILE CONTENT ---\n${codeContent}`
    : `File: ${filePath}\nLanguage: ${language}\nBranch: ${ref ?? 'unknown'}\n\nFile content could not be extracted from the DOM.`;

  return {
    key: `${owner}/${repo}:${filePath}`,
    title: fileName,
    platform: 'github',
    type: 'File',
    description,
    acceptanceCriteria: '',
    labels: language ? [language] : [],
    url: window.location.href,
    repo: `${owner}/${repo}`,
    baseBranch: ref,
    codeContext: codeContent ? {
      fileContents: { [filePath ?? fileName]: codeContent },
      techStack: language ? [language] : [],
    } : undefined,
  };
}

// ─── DOM Extraction: Repo Root Page ─────────────────────────────────────────

function extractRepoContext(
  parsed: ParsedGitHubUrl
): JiraStoryContext {
  const { owner, repo } = parsed;

  // Repo description
  const descEl =
    document.querySelector<HTMLElement>('.f4.my-3') ??
    document.querySelector<HTMLElement>('[data-testid="repo-description"]') ??
    document.querySelector<HTMLElement>('.BorderGrid-cell p.f4');
  const description = descEl?.textContent?.trim() ?? '';

  // README content
  const readmeEl =
    document.querySelector<HTMLElement>('#readme .markdown-body') ??
    document.querySelector<HTMLElement>('[data-testid="readme"] .markdown-body');
  const readmeContent = readmeEl?.textContent?.trim() ?? '';

  // Primary language
  const langEl =
    document.querySelector<HTMLElement>('.BorderGrid-cell .d-inline .color-fg-default') ??
    document.querySelector<HTMLElement>('[data-testid="repo-language"]');
  const primaryLanguage = langEl?.textContent?.trim() ?? '';

  const fullDescription = readmeContent
    ? `${description}\n\n--- README ---\n${readmeContent}`
    : description;

  return {
    key: `${owner}/${repo}`,
    title: `${owner}/${repo}`,
    platform: 'github',
    type: 'Repo',
    description: fullDescription,
    acceptanceCriteria: '',
    labels: primaryLanguage ? [primaryLanguage] : [],
    url: window.location.href,
    repo: `${owner}/${repo}`,
  };
}

// ─── Main Extraction ────────────────────────────────────────────────────────

function extractGitHubContext(): JiraStoryContext | null {
  const parsed = parseGitHubUrl(window.location.href);
  if (!parsed || parsed.pageType === 'unknown') return null;

  switch (parsed.pageType) {
    case 'pr':
      return extractPRContext(parsed);
    case 'issue':
      return extractIssueContext(parsed);
    case 'file':
      return extractFileContext(parsed);
    case 'repo':
      return extractRepoContext(parsed);
    default:
      return null;
  }
}

// ─── Auto-detect and Notify ─────────────────────────────────────────────────

function tryNotify(): void {
  const ctx = extractGitHubContext();
  if (ctx) {
    chrome.runtime.sendMessage({
      type: 'GITHUB_CONTEXT_EXTRACTED',
      payload: ctx,
    }).catch(() => {
      // Side panel may not be open yet — that's fine
    });
  }
}

// Run on initial load
tryNotify();

// Handle SPA navigation (GitHub uses Turbo/pjax)
let lastUrl = window.location.href;
const observer = new MutationObserver(() => {
  if (window.location.href !== lastUrl) {
    lastUrl = window.location.href;
    // Wait for GitHub to render the new page content
    setTimeout(tryNotify, 1500);
  }
});
observer.observe(document.body, { childList: true, subtree: true });

// ─── Respond to requests from side panel ────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'REFRESH_CONTEXT') {
    const ctx = extractGitHubContext();
    sendResponse({ success: true, data: ctx });
  }
  // Return false for unhandled messages to avoid blocking other listeners
  return message.type === 'REFRESH_CONTEXT';
});
