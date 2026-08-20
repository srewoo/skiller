import type { JiraStoryContext, CodeContext } from '../shared/types';
import { estimateTokens } from '../shared/tokens';

// ─── Context fitting ────────────────────────────────────────────────────────
//
// Given a story + token budget, deterministically trim the lowest-priority
// sections until the prompt fits. Returns a *new* story object plus a list of
// what got cut so the UI / telemetry can surface it.
//
// Trim order (lowest priority first):
//   1. Per-file content slices beyond the 5 most relevant
//   2. Repo tree (rarely changes the answer)
//   3. CI / OpenAPI specs (kept first 2KB each)
//   4. Diff truncated to 8KB
//   5. Confluence page bodies truncated, then dropped
//   6. Linked-issue descriptions stripped to one-line headers
//   7. Subtask/child descriptions stripped to one-line headers
//   8. Comments dropped
//   9. Subtasks capped at 10
//  10. Parent/Epic description stripped to its header
//  11. Code context dropped entirely
//
// Related context is trimmed before the parent/Epic: a linked "relates-to"
// issue is usually redundant, whereas the parent carries the feature intent the
// story assumes.
//
// We never trim title, description, acceptance criteria, or labels — those are
// always essential for QA test design.

export interface FitResult {
  story: JiraStoryContext;
  /** Estimated token count after trimming. */
  estimatedTokens: number;
  /** Section names that were modified or dropped, in order. */
  trimmed: string[];
  /** Whether the output fits the requested budget. */
  fits: boolean;
}

const MAX_FILE_BYTES = 4_000;
const MAX_FILES_KEPT = 5;
const MAX_DIFF_BYTES = 8_000;
const MAX_TREE_BYTES = 2_000;
const MAX_SPEC_BYTES = 2_000;
const MAX_SUBTASKS = 10;
const MAX_CONFLUENCE_BYTES = 800;

export function fitStoryToBudget(story: JiraStoryContext, budget: number): FitResult {
  const work: JiraStoryContext = JSON.parse(JSON.stringify(story));
  const trimmed: string[] = [];

  const tokens = () => estimateTokens(serialize(work));

  if (tokens() <= budget) {
    return { story: work, estimatedTokens: tokens(), trimmed, fits: true };
  }

  // Step 1: Cap fileContents to top-N
  if (work.codeContext?.fileContents) {
    const entries = Object.entries(work.codeContext.fileContents);
    if (entries.length > MAX_FILES_KEPT) {
      work.codeContext.fileContents = Object.fromEntries(entries.slice(0, MAX_FILES_KEPT));
      trimmed.push(`fileContents: kept top ${MAX_FILES_KEPT} of ${entries.length}`);
      if (tokens() <= budget) return done();
    }
    // Also cap each file body
    for (const [path, body] of Object.entries(work.codeContext.fileContents)) {
      if (body.length > MAX_FILE_BYTES) {
        work.codeContext.fileContents[path] = body.slice(0, MAX_FILE_BYTES) + '\n… [truncated]';
      }
    }
    trimmed.push(`fileContents: per-file body capped at ${MAX_FILE_BYTES}B`);
    if (tokens() <= budget) return done();
  }

  // Step 2: Drop repo tree (low signal for test design)
  if (work.codeContext?.repoTree) {
    if (work.codeContext.repoTree.length > MAX_TREE_BYTES) {
      work.codeContext.repoTree = work.codeContext.repoTree.slice(0, MAX_TREE_BYTES) + '\n… [truncated]';
      trimmed.push('repoTree: truncated');
    } else {
      delete work.codeContext.repoTree;
      trimmed.push('repoTree: dropped');
    }
    if (tokens() <= budget) return done();
  }

  // Step 3: CI / OpenAPI spec
  if (work.codeContext?.ciConfig && work.codeContext.ciConfig.length > MAX_SPEC_BYTES) {
    work.codeContext.ciConfig = work.codeContext.ciConfig.slice(0, MAX_SPEC_BYTES) + '\n… [truncated]';
    trimmed.push('ciConfig: truncated');
    if (tokens() <= budget) return done();
  }
  if (work.codeContext?.openApiSpec && work.codeContext.openApiSpec.length > MAX_SPEC_BYTES) {
    work.codeContext.openApiSpec = work.codeContext.openApiSpec.slice(0, MAX_SPEC_BYTES) + '\n… [truncated]';
    trimmed.push('openApiSpec: truncated');
    if (tokens() <= budget) return done();
  }

  // Step 4: Diff
  if (work.codeContext?.diff && work.codeContext.diff.length > MAX_DIFF_BYTES) {
    work.codeContext.diff = work.codeContext.diff.slice(0, MAX_DIFF_BYTES) + '\n… [diff truncated]';
    trimmed.push('diff: truncated to 8KB');
    if (tokens() <= budget) return done();
  }

  // Step 5: Confluence bodies — truncate, then drop. Largest and least certain
  // of the related sources.
  if (work.confluencePages?.length) {
    const truncated = work.confluencePages.map((p) =>
      p.length > MAX_CONFLUENCE_BYTES ? p.slice(0, MAX_CONFLUENCE_BYTES) + '\n… [truncated]' : p
    );
    if (truncated.join('').length < work.confluencePages.join('').length) {
      work.confluencePages = truncated;
      trimmed.push(`confluencePages: bodies capped at ${MAX_CONFLUENCE_BYTES}B`);
      if (tokens() <= budget) return done();
    }
    work.confluencePages = [];
    trimmed.push('confluencePages: dropped');
    if (tokens() <= budget) return done();
  }

  // Step 6: Linked-issue descriptions → headers only (keep KEY: summary lines)
  if (work.linkedIssues?.length) {
    const stripped = work.linkedIssues.map((l) => l.split('\n')[0]);
    if (stripped.join('').length < work.linkedIssues.join('').length) {
      work.linkedIssues = stripped;
      trimmed.push('linkedIssues: descriptions stripped, headers kept');
      if (tokens() <= budget) return done();
    }
  }

  // Step 7: Subtask descriptions → headers only (keep KEY: summary lines)
  if (work.subtasks?.length) {
    const stripped = work.subtasks.map((s) => s.split('\n')[0]);
    if (stripped.join('').length < work.subtasks.join('').length) {
      work.subtasks = stripped;
      trimmed.push('subtasks: descriptions stripped, headers kept');
      if (tokens() <= budget) return done();
    }
  }

  // Step 8: Drop comments
  if (work.comments?.length) {
    work.comments = [];
    trimmed.push('comments: dropped');
    if (tokens() <= budget) return done();
  }

  // Step 8b: Drop remote link names. A handful of "Title — URL" lines, so this
  // frees very little — it sits here only so the budget can always be met.
  if (work.remoteLinks?.length) {
    work.remoteLinks = [];
    trimmed.push('remoteLinks: dropped');
    if (tokens() <= budget) return done();
  }

  // Step 9: Cap subtasks
  if (work.subtasks && work.subtasks.length > MAX_SUBTASKS) {
    const dropped = work.subtasks.length - MAX_SUBTASKS;
    work.subtasks = work.subtasks.slice(0, MAX_SUBTASKS);
    trimmed.push(`subtasks: capped at ${MAX_SUBTASKS} (${dropped} dropped)`);
    if (tokens() <= budget) return done();
  }

  // Step 10: Parent/Epic description → header only. Trimmed late: it is the
  // highest-value related context for a child story.
  if (work.parentIssue) {
    const header = work.parentIssue.split('\n')[0];
    if (header.length < work.parentIssue.length) {
      work.parentIssue = header;
      trimmed.push('parentIssue: description stripped, header kept');
      if (tokens() <= budget) return done();
    }
  }

  // Step 11: Last resort — drop the entire code-context block
  if (work.codeContext) {
    delete work.codeContext;
    trimmed.push('codeContext: dropped entirely');
  }

  return done();

  function done(): FitResult {
    const t = tokens();
    return { story: work, estimatedTokens: t, trimmed, fits: t <= budget };
  }
}

function serialize(s: JiraStoryContext): string {
  // We don't need a faithful prompt rebuild — just a representative byte count.
  const c: CodeContext | undefined = s.codeContext;
  const codeStr = c
    ? [
        c.diff ?? '',
        Object.values(c.fileContents ?? {}).join('\n'),
        c.repoTree ?? '',
        c.ciConfig ?? '',
        c.openApiSpec ?? '',
        (c.changedFiles ?? []).map((f) => `${f.path} +${f.additions}/-${f.deletions}`).join('\n'),
      ].join('\n')
    : '';

  return [
    s.title,
    s.description,
    s.acceptanceCriteria,
    (s.labels ?? []).join(','),
    (s.comments ?? []).join('\n'),
    (s.linkedIssues ?? []).join('\n'),
    (s.subtasks ?? []).join('\n'),
    s.parentIssue ?? '',
    (s.confluencePages ?? []).join('\n'),
    (s.remoteLinks ?? []).join('\n'),
    codeStr,
  ].join('\n\n');
}
