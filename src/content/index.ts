import type { JiraStoryContext } from '../shared/types';

// ─── Extract Jira Context ─────────────────────────────────────────────────────

function extractJiraContext(): JiraStoryContext | null {
  const urlMatch = window.location.href.match(/\/browse\/([A-Z]+-\d+)/);
  if (!urlMatch) return null;

  const key = urlMatch[1];

  // Title — try multiple selectors for different Jira versions
  const titleEl =
    document.querySelector<HTMLElement>(
      'h1[data-testid="issue.views.issue-base.foundation.summary.heading"]'
    ) ||
    document.querySelector<HTMLElement>(
      '[data-component-selector="issue-meatball-menu.ui.view-issue-header.summary.h1"]'
    ) ||
    document.querySelector<HTMLElement>('#summary-val') ||
    document.querySelector<HTMLElement>('h1');
  const title = titleEl?.textContent?.trim() ?? '';

  // Issue type
  const typeEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.issue-base.foundation.change-issue-type.type-button"]'
    ) || document.querySelector<HTMLImageElement>('#type-val img');
  const typeRaw =
    typeEl?.getAttribute('alt') ?? typeEl?.textContent?.trim() ?? 'Story';
  const type: JiraStoryContext['type'] = typeRaw.includes('Epic')
    ? 'Epic'
    : typeRaw.includes('Bug')
      ? 'Bug'
      : typeRaw.includes('Task')
        ? 'Task'
        : 'Story';

  // Description
  const descEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.field.rich-text.description"]'
    ) || document.querySelector<HTMLElement>('#description-val');
  const description = descEl?.textContent?.trim() ?? '';

  // Extract acceptance criteria from description text — supports multiple formats
  function extractAC(text: string): string {
    // 1. Explicit "Acceptance Criteria" heading (most common)
    const explicitHeading = text.match(
      /(?:acceptance criteria|definition of done|dod|acceptance tests)[:\s]*\n([\s\S]*?)(?:\n\n(?:#{1,3} |[A-Z][a-z]+ [A-Z])|\n\*\*[A-Z]|$)/i
    );
    if (explicitHeading) return (explicitHeading[1] ?? explicitHeading[0]).trim();

    // 2. BDD format — Given/When/Then (can appear without heading)
    const bddBlocks = text.match(/(?:given\s[\s\S]*?when\s[\s\S]*?then\s[\s\S]*?)(?=\n\n|$)/gi);
    if (bddBlocks) return bddBlocks.join('\n\n').trim();

    // 3. Checkbox lists — [ ] or [x] items (common in Jira descriptions)
    const checkboxLines = text.match(/^[\s]*[-*]?\s*\[[ x]\]\s*.+$/gim);
    if (checkboxLines && checkboxLines.length >= 2) return checkboxLines.join('\n').trim();

    // 4. Numbered lists after "AC:" or "Criteria:" shorthand
    const shorthandAC = text.match(
      /(?:ac|criteria|requirements|expected)[:\s]*\n((?:\s*\d+[.)]\s+.+\n?)+)/i
    );
    if (shorthandAC) return shorthandAC[1].trim();

    // 5. Numbered list blocks (standalone — fallback for unstructured stories)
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

  const acceptanceCriteria = extractAC(description);

  // Labels
  const labelEls = document.querySelectorAll<HTMLElement>(
    '[data-testid="issue.views.field.label.label"]'
  );
  const labels = Array.from(labelEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Story points
  const pointsEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.field.story-points.story-points"]'
    ) || document.querySelector<HTMLElement>('#story-points-val');
  const pointsText = pointsEl?.textContent?.trim() ?? '';
  const storyPoints = pointsText ? parseInt(pointsText, 10) || undefined : undefined;

  // Sprint
  const sprintEl = document.querySelector<HTMLElement>(
    '[data-testid="issue.views.field.sprint.sprint-field-value"]'
  );
  const sprint = sprintEl?.textContent?.trim();

  // Epic link
  const epicEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.field.epic-link.epic-link-field-value"]'
    ) || document.querySelector<HTMLElement>('#epic-link-val');
  const epicLink = epicEl?.textContent?.trim();

  // Comments (top 5)
  const commentEls = document.querySelectorAll<HTMLElement>(
    '[data-testid="issue-comment-base.ui.comment-container"] .ak-renderer-document'
  );
  const comments = Array.from(commentEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean)
    .slice(0, 5);

  // Linked issues
  const linkedEls = document.querySelectorAll<HTMLElement>(
    '[data-testid="issue.views.field.linked-issues.linked-issue-title"]'
  );
  const linkedIssues = Array.from(linkedEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Assignee
  const assigneeEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.field.user.assignee"] span[role="img"]'
    ) || document.querySelector<HTMLElement>('#assignee-val');
  const assignee = assigneeEl?.getAttribute('aria-label') ?? assigneeEl?.textContent?.trim();

  // Status
  const statusEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.issue-base.foundation.status.status-field-wrapper"] button'
    ) || document.querySelector<HTMLElement>('#status-val');
  const status = statusEl?.textContent?.trim();

  // Priority
  const priorityEl =
    document.querySelector<HTMLElement>(
      '[data-testid="issue.views.field.priority.priority-view"] img'
    ) || document.querySelector<HTMLElement>('#priority-val img');
  const priority = priorityEl?.getAttribute('alt') ?? priorityEl?.textContent?.trim();

  // Components
  const componentEls = document.querySelectorAll<HTMLElement>(
    '[data-testid="issue.views.field.component.component"]'
  );
  const components = Array.from(componentEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Subtasks
  const subtaskEls = document.querySelectorAll<HTMLElement>(
    '[data-testid="issue.views.field.subtasks.subtask-list"] a'
  );
  const subtasks = Array.from(subtaskEls)
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  return {
    key,
    title,
    type,
    description,
    acceptanceCriteria,
    labels,
    storyPoints,
    sprint,
    epicLink,
    comments,
    linkedIssues,
    url: window.location.href,
    assignee,
    status,
    priority,
    components,
    subtasks,
  };
}

// ─── Auto-detect and Notify ───────────────────────────────────────────────────

function tryNotify(): void {
  const ctx = extractJiraContext();
  if (ctx) {
    chrome.runtime.sendMessage({
      type: 'JIRA_CONTEXT_EXTRACTED',
      payload: ctx,
    }).catch(() => {
      // Side panel may not be open yet — that's fine
    });
  }
}

// Run on initial load
tryNotify();

// ─── SPA navigation watcher (debounced + cleaned up on unload) ───────────────
//
// Jira is a heavy SPA — without a debounce the MutationObserver fires hundreds
// of times per second during a route change, queuing redundant tryNotify()
// calls. We watch only for URL changes and ignore everything else.

let lastUrl = window.location.href;
let urlChangeTimer: number | undefined;
const URL_CHECK_DEBOUNCE_MS = 250;
const NOTIFY_DELAY_MS = 1500; // wait for Jira to render the new issue

function scheduleUrlCheck(): void {
  if (urlChangeTimer !== undefined) return; // already scheduled
  urlChangeTimer = window.setTimeout(() => {
    urlChangeTimer = undefined;
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      window.setTimeout(tryNotify, NOTIFY_DELAY_MS);
    }
  }, URL_CHECK_DEBOUNCE_MS);
}

const observer = new MutationObserver(scheduleUrlCheck);
observer.observe(document.body, { childList: true, subtree: true });

// History API doesn't fire a popstate for pushState/replaceState — Jira uses both.
const _origPush = history.pushState.bind(history);
const _origReplace = history.replaceState.bind(history);
history.pushState = function (...args: Parameters<typeof history.pushState>) {
  const r = _origPush(...args);
  scheduleUrlCheck();
  return r;
};
history.replaceState = function (...args: Parameters<typeof history.replaceState>) {
  const r = _origReplace(...args);
  scheduleUrlCheck();
  return r;
};
window.addEventListener('popstate', scheduleUrlCheck);

// Disconnect everything when the page is being unloaded so the observer doesn't
// keep ticking against a detached document.
window.addEventListener('pagehide', () => {
  observer.disconnect();
  if (urlChangeTimer !== undefined) {
    window.clearTimeout(urlChangeTimer);
    urlChangeTimer = undefined;
  }
}, { once: true });

// ─── Respond to requests from side panel ─────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'REFRESH_CONTEXT') {
    const ctx = extractJiraContext();
    sendResponse({ success: true, data: ctx });
  }
  // Return false for unhandled messages to avoid blocking other listeners
  return message.type === 'REFRESH_CONTEXT';
});
