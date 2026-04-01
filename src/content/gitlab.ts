import type { JiraStoryContext, ChangedFile } from '../shared/types';

// ─── Page Type Detection ─────────────────────────────────────────────────────

type GitLabPageType = 'mr' | 'issue' | 'file' | 'repo' | null;

interface GitLabPageInfo {
  type: GitLabPageType;
  group: string;
  project: string;
  fullPath: string;
  number?: number;
  /** For file pages: path within the repo */
  filePath?: string;
  /** For file pages: the branch/ref */
  ref?: string;
}

function detectPageType(): GitLabPageInfo | null {
  const url = window.location.href;

  // MR page: gitlab.com/:group/:project/-/merge_requests/:number
  const mrMatch = url.match(
    /gitlab\.com\/(.+?)\/-\/merge_requests\/(\d+)/
  );
  if (mrMatch) {
    const fullPath = mrMatch[1];
    const parts = fullPath.split('/');
    return {
      type: 'mr',
      group: parts.slice(0, -1).join('/'),
      project: parts[parts.length - 1],
      fullPath,
      number: parseInt(mrMatch[2], 10),
    };
  }

  // Issue page: gitlab.com/:group/:project/-/issues/:number
  const issueMatch = url.match(
    /gitlab\.com\/(.+?)\/-\/issues\/(\d+)/
  );
  if (issueMatch) {
    const fullPath = issueMatch[1];
    const parts = fullPath.split('/');
    return {
      type: 'issue',
      group: parts.slice(0, -1).join('/'),
      project: parts[parts.length - 1],
      fullPath,
      number: parseInt(issueMatch[2], 10),
    };
  }

  // File view page: gitlab.com/:group/:project/-/blob/:ref/:path
  const fileMatch = url.match(
    /gitlab\.com\/(.+?)\/-\/blob\/([^/]+)\/(.+)/
  );
  if (fileMatch) {
    const fullPath = fileMatch[1];
    const parts = fullPath.split('/');
    return {
      type: 'file',
      group: parts.slice(0, -1).join('/'),
      project: parts[parts.length - 1],
      fullPath,
      ref: fileMatch[2],
      filePath: fileMatch[3].split('#')[0].split('?')[0],
    };
  }

  // Repo page: gitlab.com/:group/:project (not matching /-/ paths)
  const repoMatch = url.match(
    /gitlab\.com\/(.+?)(?:\/(?:-\/.*)?)?$/
  );
  if (repoMatch) {
    const fullPath = repoMatch[1].replace(/\/$/, '');
    // Filter out non-project pages (explore, dashboard, etc.)
    if (fullPath.includes('/') && !fullPath.startsWith('-') && !fullPath.startsWith('explore')) {
      const parts = fullPath.split('/');
      return {
        type: 'repo',
        group: parts.slice(0, -1).join('/'),
        project: parts[parts.length - 1],
        fullPath,
      };
    }
  }

  return null;
}

// ─── Extract Acceptance Criteria ─────────────────────────────────────────────

function extractAC(text: string): string {
  // 1. Explicit "Acceptance Criteria" heading
  const explicitHeading = text.match(
    /(?:acceptance criteria|definition of done|dod|acceptance tests)[:\s]*\n([\s\S]*?)(?:\n\n(?:#{1,3} |[A-Z][a-z]+ [A-Z])|\n\*\*[A-Z]|$)/i
  );
  if (explicitHeading) return (explicitHeading[1] ?? explicitHeading[0]).trim();

  // 2. BDD format — Given/When/Then
  const bddBlocks = text.match(/(?:given\s[\s\S]*?when\s[\s\S]*?then\s[\s\S]*?)(?=\n\n|$)/gi);
  if (bddBlocks) return bddBlocks.join('\n\n').trim();

  // 3. Checkbox lists — [ ] or [x] items
  const checkboxLines = text.match(/^[\s]*[-*]?\s*\[[ x]\]\s*.+$/gim);
  if (checkboxLines && checkboxLines.length >= 2) return checkboxLines.join('\n').trim();

  // 4. Numbered lists after "AC:" or "Criteria:" shorthand
  const shorthandAC = text.match(
    /(?:ac|criteria|requirements|expected)[:\s]*\n((?:\s*\d+[.)]\s+.+\n?)+)/i
  );
  if (shorthandAC) return shorthandAC[1].trim();

  // 5. Numbered list blocks (standalone fallback)
  const numberedBlock = text.match(
    /((?:^|\n)\s*\d+[.)]\s+.+(?:\n\s*(?:\d+[.)]\s+|[a-z][.)]\s+).+)*)/i
  );
  if (numberedBlock && numberedBlock[0].split('\n').length >= 3) {
    return numberedBlock[0].trim();
  }

  // 6. Bullet list blocks with "should" / "must" / "shall" language
  const requirementBullets = text.match(
    /^[\s]*[-*]\s+.*(?:should|must|shall|can|will|needs to).+$/gim
  );
  if (requirementBullets && requirementBullets.length >= 2) {
    return requirementBullets.join('\n').trim();
  }

  // 7. Table-style AC (pipe-separated)
  const tableBlock = text.match(/(\|.+\|(?:\n\|.+\|)+)/);
  if (tableBlock) return tableBlock[1].trim();

  return '';
}

// ─── MR Page Extraction ──────────────────────────────────────────────────────

function extractMRContext(info: GitLabPageInfo): JiraStoryContext {
  const key = `${info.fullPath}!${info.number}`;

  // Title
  const titleEl =
    document.querySelector<HTMLElement>('.merge-request .detail-page-header-body') ||
    document.querySelector<HTMLElement>('h1.title') ||
    document.querySelector<HTMLElement>('.title.page-title') ||
    document.querySelector<HTMLElement>('h1');
  const title = titleEl?.textContent?.trim() ?? '';

  // Description
  const descEl =
    document.querySelector<HTMLElement>('.merge-request-details .description') ||
    document.querySelector<HTMLElement>('.description .md');
  const description = descEl?.textContent?.trim() ?? '';

  // Labels
  const labelEls = document.querySelectorAll<HTMLElement>('.gl-label');
  const labels = Array.from(labelEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Assignee
  const assigneeEl =
    document.querySelector<HTMLElement>('.assignee .author-link') ||
    document.querySelector<HTMLElement>('[data-testid="assignee-links"] a');
  const assignee = assigneeEl?.textContent?.trim();

  // Reviewers
  const reviewerEls = document.querySelectorAll<HTMLElement>(
    '.reviewer .author-link, [data-testid="reviewer-links"] a'
  );
  const reviewers = Array.from(reviewerEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Status (open/merged/closed)
  const statusBadgeEl =
    document.querySelector<HTMLElement>('.status-box') ||
    document.querySelector<HTMLElement>('[data-testid="status-badge"]');
  const statusRaw = statusBadgeEl?.textContent?.trim().toLowerCase() ?? '';
  const status = statusRaw.includes('merged')
    ? 'merged'
    : statusRaw.includes('closed')
      ? 'closed'
      : 'open';

  // Source and target branch
  const sourceBranchEl =
    document.querySelector<HTMLElement>('.js-source-branch') ||
    document.querySelector<HTMLElement>('[data-testid="source-branch"]');
  const targetBranchEl =
    document.querySelector<HTMLElement>('.js-target-branch') ||
    document.querySelector<HTMLElement>('[data-testid="target-branch"]');
  const headBranch = sourceBranchEl?.textContent?.trim();
  const baseBranch = targetBranchEl?.textContent?.trim();

  // Changed files list (from files tab if visible)
  const changedFiles: ChangedFile[] = [];
  const fileEls = document.querySelectorAll<HTMLElement>(
    '.diff-file-changes .diff-changed-file, .file-row, [data-testid="file-row"]'
  );
  for (const el of Array.from(fileEls)) {
    const pathEl = el.querySelector<HTMLElement>('.file-title-name, .file-row-name');
    const path = pathEl?.textContent?.trim() ?? pathEl?.getAttribute('title') ?? '';
    if (!path) continue;

    const addEl = el.querySelector<HTMLElement>('.cgreen, .line-added');
    const delEl = el.querySelector<HTMLElement>('.cred, .line-removed');
    const additions = parseInt(addEl?.textContent?.trim() ?? '0', 10) || 0;
    const deletions = parseInt(delEl?.textContent?.trim() ?? '0', 10) || 0;

    // Detect file status from icon or class
    const isNew = el.classList.contains('new-file') || !!el.querySelector('.file-status-new');
    const isDeleted = el.classList.contains('deleted-file') || !!el.querySelector('.file-status-deleted');
    const isRenamed = el.classList.contains('renamed-file') || !!el.querySelector('.file-status-renamed');

    changedFiles.push({
      path,
      status: isNew ? 'added' : isDeleted ? 'deleted' : isRenamed ? 'renamed' : 'modified',
      additions,
      deletions,
    });
  }

  // Pipeline status
  const pipelineEl =
    document.querySelector<HTMLElement>('.ci-widget .ci-status-text') ||
    document.querySelector<HTMLElement>('[data-testid="pipeline-status-badge"]') ||
    document.querySelector<HTMLElement>('.pipeline-mini .ci-status-icon');
  const ciStatus = pipelineEl?.textContent?.trim() ?? pipelineEl?.getAttribute('title');

  // Milestone
  const milestoneEl =
    document.querySelector<HTMLElement>('.milestone .value') ||
    document.querySelector<HTMLElement>('[data-testid="milestone-link"]');
  const milestone = milestoneEl?.textContent?.trim();

  const acceptanceCriteria = extractAC(description);

  return {
    key,
    title,
    type: 'MR',
    platform: 'gitlab',
    description,
    acceptanceCriteria,
    labels,
    url: window.location.href,
    assignee,
    reviewers,
    status,
    baseBranch,
    headBranch,
    milestone,
    ciStatus: ciStatus ?? undefined,
    repo: info.fullPath,
    codeContext: changedFiles.length > 0 ? { changedFiles } : undefined,
  };
}

// ─── Issue Page Extraction ───────────────────────────────────────────────────

function extractIssueContext(info: GitLabPageInfo): JiraStoryContext {
  const key = `${info.fullPath}#${info.number}`;

  // Title
  const titleEl =
    document.querySelector<HTMLElement>('.issue-details h1.title') ||
    document.querySelector<HTMLElement>('.detail-page-header-body') ||
    document.querySelector<HTMLElement>('h1');
  const title = titleEl?.textContent?.trim() ?? '';

  // Body/description
  const bodyEl =
    document.querySelector<HTMLElement>('.issue-details .description .md') ||
    document.querySelector<HTMLElement>('.description .md');
  const description = bodyEl?.textContent?.trim() ?? '';

  // Labels
  const labelEls = document.querySelectorAll<HTMLElement>('.gl-label');
  const labels = Array.from(labelEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Assignee
  const assigneeEl =
    document.querySelector<HTMLElement>('.assignee .author-link') ||
    document.querySelector<HTMLElement>('[data-testid="assignee-links"] a');
  const assignee = assigneeEl?.textContent?.trim();

  // Milestone
  const milestoneEl =
    document.querySelector<HTMLElement>('.milestone .value') ||
    document.querySelector<HTMLElement>('[data-testid="milestone-link"]');
  const milestone = milestoneEl?.textContent?.trim();

  // Linked MRs
  const linkedMrEls = document.querySelectorAll<HTMLElement>(
    '.related-issues-block .item-title a, [data-testid="related-merge-requests"] a'
  );
  const linkedIssues = Array.from(linkedMrEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Comments (top 5)
  const commentEls = document.querySelectorAll<HTMLElement>(
    '.note-body .md, .timeline-entry .note-text'
  );
  const comments = Array.from(commentEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean)
    .slice(0, 5);

  // Status
  const statusEl =
    document.querySelector<HTMLElement>('.status-box') ||
    document.querySelector<HTMLElement>('[data-testid="status-badge"]');
  const status = statusEl?.textContent?.trim();

  const acceptanceCriteria = extractAC(description);

  return {
    key,
    title,
    type: 'Issue',
    platform: 'gitlab',
    description,
    acceptanceCriteria,
    labels,
    url: window.location.href,
    assignee,
    status,
    milestone,
    linkedIssues,
    comments,
    repo: info.fullPath,
  };
}

// ─── File View Extraction ───────────────────────────────────────────────────

const MAX_FILE_CONTENT_LENGTH = 15_000;

function extractFileContext(info: GitLabPageInfo): JiraStoryContext {
  const { fullPath, filePath, ref } = info;
  const fileName = filePath?.split('/').pop() ?? '';

  // Extract code content from GitLab's code viewer
  let codeContent = '';

  // Strategy 1: line-based viewer (most common)
  const codeLines = document.querySelectorAll<HTMLElement>(
    '.blob-content .line, .file-content .line, [data-testid="blob-viewer"] .line'
  );
  if (codeLines.length > 0) {
    codeContent = Array.from(codeLines)
      .map((el) => el.textContent ?? '')
      .join('\n');
  }

  // Strategy 2: <pre> fallback
  if (!codeContent) {
    const preEl =
      document.querySelector<HTMLElement>('.blob-content pre') ??
      document.querySelector<HTMLElement>('.file-content pre') ??
      document.querySelector<HTMLElement>('[data-testid="blob-viewer"] pre');
    codeContent = preEl?.textContent?.trim() ?? '';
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
  const lineCount = codeContent.split('\n').length;

  const description = codeContent
    ? `File: ${filePath}\nLanguage: ${language}\nLines: ${lineCount}\nBranch: ${ref ?? 'unknown'}\n\n--- FILE CONTENT ---\n${codeContent}`
    : `File: ${filePath}\nLanguage: ${language}\nBranch: ${ref ?? 'unknown'}\n\nFile content could not be extracted from the DOM.`;

  return {
    key: `${fullPath}:${filePath}`,
    title: fileName,
    platform: 'gitlab',
    type: 'File',
    description,
    acceptanceCriteria: '',
    labels: language ? [language] : [],
    url: window.location.href,
    repo: fullPath,
    baseBranch: ref,
    codeContext: codeContent ? {
      fileContents: { [filePath ?? fileName]: codeContent },
      techStack: language ? [language] : [],
    } : undefined,
  };
}

// ─── Repo Page Extraction ────────────────────────────────────────────────────

function extractRepoContext(info: GitLabPageInfo): JiraStoryContext {
  const key = info.fullPath;

  // Project name
  const nameEl =
    document.querySelector<HTMLElement>('.project-title') ||
    document.querySelector<HTMLElement>('[data-testid="project-name"]') ||
    document.querySelector<HTMLElement>('h1');
  const title = nameEl?.textContent?.trim() ?? info.project;

  // Description
  const descEl =
    document.querySelector<HTMLElement>('.project-description') ||
    document.querySelector<HTMLElement>('.home-panel-description');
  const projectDescription = descEl?.textContent?.trim() ?? '';

  // README
  const readmeEl = document.querySelector<HTMLElement>('.readme-holder .md');
  const readmeText = readmeEl?.textContent?.trim() ?? '';

  const description = projectDescription
    ? `${projectDescription}\n\n${readmeText}`
    : readmeText;

  return {
    key,
    title,
    type: 'Repo',
    platform: 'gitlab',
    description,
    acceptanceCriteria: '',
    labels: [],
    url: window.location.href,
    repo: info.fullPath,
  };
}

// ─── Extract GitLab Context ──────────────────────────────────────────────────

function extractGitLabContext(): JiraStoryContext | null {
  const info = detectPageType();
  if (!info) return null;

  switch (info.type) {
    case 'mr':
      return extractMRContext(info);
    case 'issue':
      return extractIssueContext(info);
    case 'file':
      return extractFileContext(info);
    case 'repo':
      return extractRepoContext(info);
    default:
      return null;
  }
}

// ─── Auto-detect and Notify ──────────────────────────────────────────────────

function tryNotify(): void {
  const ctx = extractGitLabContext();
  if (ctx) {
    chrome.runtime.sendMessage({
      type: 'GITLAB_CONTEXT_EXTRACTED',
      payload: ctx,
    }).catch(() => {
      // Side panel may not be open yet — that's fine
    });
  }
}

// Run on initial load
tryNotify();

// Also run after dynamic navigation (GitLab is a SPA)
let lastUrl = window.location.href;
const observer = new MutationObserver(() => {
  if (window.location.href !== lastUrl) {
    lastUrl = window.location.href;
    // Wait for GitLab to render the new page
    setTimeout(tryNotify, 1500);
  }
});
observer.observe(document.body, { childList: true, subtree: true });

// ─── Respond to requests from side panel ─────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'REFRESH_CONTEXT') {
    const ctx = extractGitLabContext();
    sendResponse({ success: true, data: ctx });
  }
  // Return false for unhandled messages to avoid blocking other listeners
  return message.type === 'REFRESH_CONTEXT';
});
