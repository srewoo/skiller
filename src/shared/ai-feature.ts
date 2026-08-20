/**
 * Detects whether a story describes an AI/ML feature.
 *
 * Used to guarantee that `eval-generation` is recommended for AI work. The
 * planner prompt asks for it, but a prompt is a request: when the model
 * classifies a story as plain "API" the eval skill silently disappears, and an
 * LLM feature shipped without an evaluation rubric is the case where QA is
 * needed most.
 *
 * Two tiers, because precision matters more than recall here — a false
 * positive adds an irrelevant skill file to every non-AI story:
 *
 *   STRONG  one match is enough. Terms that essentially only appear when a
 *           feature genuinely involves a model.
 *   WEAK    two matches required. Individually ambiguous ("model" is usually a
 *           data model, "prompt" is often "prompt the user", "AI" hides inside
 *           plenty of words), but co-occurrence is a real signal.
 */
import type { JiraStoryContext } from './types';

const STRONG_SIGNALS: RegExp[] = [
  /\bllms?\b/i,
  /\bgpt-?\d|\bchatgpt\b/i,
  /\bopenai\b|\banthropic\b|\bclaude\b|\bgemini\b|\bbedrock\b|\bvertex ai\b|\bhugging ?face\b/i,
  /\bgenerative ai\b|\bgen-?ai\b/i,
  /\bmachine learning\b|\bdeep learning\b|\bneural net/i,
  /\bembeddings?\b/i,
  /\bvector (?:search|store|db|database|index)\b/i,
  /\brag\b|\bretrieval[- ]augmented\b/i,
  /\bfine[- ]tun/i,
  /\bhallucinat/i,
  /\bnlp\b|\bnatural language processing\b/i,
  /\bsentiment analysis\b|\bintent classification\b|\bnamed entity\b/i,
  /\b(?:system|llm) prompt\b|\bprompt (?:template|engineering|instruction)/i,
  /\bmodel inference\b|\binference endpoint\b/i,
  /\bcopilot\b|\bagentic\b/i,
];

const WEAK_SIGNALS: RegExp[] = [
  /\bai\b/i,
  /\bml\b/i,
  /\bprompts?\b/i,
  /\bmodels?\b/i,
  /\bsummar(?:y|ies|ise|ize|isation|ization)/i,
  /\btranscri(?:pt|pts|be|ption)\b/i,
  /\binsights?\b/i,
  /\bconfidence (?:score|threshold)\b/i,
  /\baccuracy\b/i,
  /\btokens? (?:usage|limit|count|budget)\b/i,
];

/** Weak signals needed before a story counts as AI/ML. */
export const WEAK_SIGNAL_THRESHOLD = 2;

function haystack(story: JiraStoryContext): string {
  return [
    story.title,
    story.description,
    story.acceptanceCriteria,
    story.parentIssue ?? '',
    ...(story.labels ?? []),
    ...(story.components ?? []),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * True when the story describes an AI/ML feature.
 *
 * Comments are deliberately excluded: a passing remark about AI in a comment
 * thread should not turn a CRUD story into an AI feature.
 */
export function detectAiFeature(story: JiraStoryContext): boolean {
  const text = haystack(story);
  if (!text.trim()) return false;

  if (STRONG_SIGNALS.some((re) => re.test(text))) return true;

  const weakHits = WEAK_SIGNALS.filter((re) => re.test(text)).length;
  return weakHits >= WEAK_SIGNAL_THRESHOLD;
}
