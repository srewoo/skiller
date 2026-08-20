import type { JiraStoryContext } from './types';

// ─── Boundary normalisation ──────────────────────────────────────────────────
//
// A story arrives from a content script or a REST payload via structured clone.
// TypeScript types on that data are assertions, not validation: Jira's `sprint`
// is sometimes an array of objects, GitHub's `milestone`/`assignee` are objects,
// and a DOM scrape can yield anything. A single non-string leaking through
// crashed the side panel with "e.slice is not a function" from truncate().
//
// Normalise once, here, where the story crosses into the extension — so no
// downstream component has to defend itself.

/** Coerce anything to a display string. Objects contribute their name-ish field. */
export function asString(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return undefined;

  // Jira sprint fields and GitLab labels arrive as arrays; take the first entry.
  if (Array.isArray(value)) {
    for (const item of value) {
      const s = asString(item);
      if (s) return s;
    }
    return undefined;
  }

  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    // Covers { name }, { title }, { login }, { username }, { displayName }, { value }.
    for (const k of ['name', 'title', 'login', 'username', 'displayName', 'value', 'key'] as const) {
      const s = asString(o[k]);
      if (s) return s;
    }
    return undefined;
  }

  return undefined;
}

export function asStringArray(value: unknown): string[] {
  if (!value) return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map(asString).filter((s): s is string => Boolean(s));
}

export function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/**
 * Make a story safe to render: every scalar field is a string or undefined,
 * every list field is a string[]. Required fields fall back to '' / [] so the
 * UI never dereferences undefined.
 */
export function normalizeStory(raw: unknown): JiraStoryContext {
  const r = (raw ?? {}) as Record<string, unknown>;

  return {
    ...(r as object),
    key: asString(r.key) ?? '',
    title: asString(r.title) ?? '(untitled)',
    url: asString(r.url) ?? '',
    platform: (asString(r.platform) as JiraStoryContext['platform']) ?? undefined,
    type: (asString(r.type) as JiraStoryContext['type']) ?? 'story',
    description: asString(r.description) ?? '',
    acceptanceCriteria: asString(r.acceptanceCriteria) ?? '',
    labels: asStringArray(r.labels),
    storyPoints: asNumber(r.storyPoints),
    sprint: asString(r.sprint),
    epicLink: asString(r.epicLink),
    parentKey: asString(r.parentKey),
    parentIssue: asString(r.parentIssue),
    confluencePages: asStringArray(r.confluencePages),
    remoteLinks: asStringArray(r.remoteLinks),
    comments: asStringArray(r.comments),
    linkedIssues: asStringArray(r.linkedIssues),
    assignee: asString(r.assignee),
    status: asString(r.status),
    priority: asString(r.priority),
    components: asStringArray(r.components),
    subtasks: asStringArray(r.subtasks),
    repo: asString(r.repo),
    baseBranch: asString(r.baseBranch),
    headBranch: asString(r.headBranch),
    reviewers: asStringArray(r.reviewers),
    ciStatus: asString(r.ciStatus),
    milestone: asString(r.milestone),
  } as JiraStoryContext;
}
