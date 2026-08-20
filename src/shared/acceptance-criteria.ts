/**
 * Acceptance-criteria extraction from free-text issue descriptions.
 *
 * Previously duplicated three times (src/content/index.ts, gitlab.ts,
 * github.ts) with drifting pattern sets. Two defects were shared by all
 * copies and are fixed here:
 *
 *  1. The explicit-heading pattern used `[:\s]*` between the heading phrase
 *     and the newline, so a **bold** or _italic_ heading — `### **Acceptance
 *     Criteria**`, which is what Jira's rich-text editor emits — never
 *     matched. Real tickets fell through to the fuzzy fallbacks.
 *
 *  2. The "shorthand" pattern (`ac|criteria|requirements|expected`) was
 *     unanchored and required no colon, so the trailing word of an ordinary
 *     sentence ("...Infrastructure requirements") matched and captured the
 *     next numbered line. On CTT-22155 this returned "4. Competitive
 *     Landscape -" — a fragment of the ticket's example prompt — as the
 *     acceptance criteria. A wrong AC is worse than an empty one: it is fed
 *     to the planner and every generated skill file as authoritative.
 *
 * Patterns are ordered most-specific first; the first match wins.
 */

/** Markdown/ADF decoration that may surround a heading phrase. */
const DECOR = '[#*_~`\\s]*';

/**
 * Heading phrases that introduce acceptance criteria. `requirements` is
 * included here (it was previously only in the GitHub copy) because it is a
 * common heading on all three platforms.
 */
const HEADING_PHRASES = [
  'acceptance criteria',
  'acceptance tests',
  'definition of done',
  'dod',
  'requirements',
].join('|');

/**
 * Ends a heading's body: a horizontal rule, a blank line followed by a new
 * heading or bold run-in, a markdown heading at line start, or end-of-text.
 */
const TERMINATOR = '(?=\\n\\s*(?:[-*_]\\s*){3,}\\n|\\n\\n[#*_]*[A-Z]|\\n#{1,6}\\s|$)';

const EXPLICIT_HEADING = new RegExp(
  `(?:^|\\n)${DECOR}(?:${HEADING_PHRASES})${DECOR}:?${DECOR}\\n([\\s\\S]*?)${TERMINATOR}`,
  'i'
);

const BDD_BLOCKS = /(?:given\s[\s\S]*?when\s[\s\S]*?then\s[\s\S]*?)(?=\n\n|$)/gi;

const CHECKBOX_LINES = /^[\s]*[-*]?\s*\[[ x]\]\s*.+$/gim;

/**
 * "AC:" / "Criteria:" shorthand followed by a numbered list. Anchored to a
 * line start and requires the colon, so a sentence ending in "requirements"
 * cannot match (defect 2 above).
 */
const SHORTHAND = new RegExp(
  `(?:^|\\n)${DECOR}(?:ac|criteria|requirements|expected)${DECOR}:${DECOR}\\n((?:\\s*\\d+[.)]\\s+.+\\n?)+)`,
  'i'
);

const NUMBERED_BLOCK = /((?:^|\n)\s*\d+[.)]\s+.+(?:\n\s*(?:\d+[.)]\s+|[a-z][.)]\s+).+)*)/i;

const REQUIREMENT_BULLETS = /^[\s]*[-*]\s+.*(?:should|must|shall|can|will|needs to).+$/gim;

const TABLE_BLOCK = /(\|.+\|(?:\n\|.+\|)+)/;

/** Minimum lines before a bare numbered block is trusted as AC. */
const NUMBERED_BLOCK_MIN_LINES = 3;
/** Minimum items before checkbox / bullet lists are trusted as AC. */
const LIST_MIN_ITEMS = 2;

/**
 * Extract acceptance criteria from an issue description.
 * Returns '' when nothing recognisable is present — callers must treat an
 * empty result as "not provided" rather than substituting the description.
 */
export function extractAcceptanceCriteria(text: string | undefined | null): string {
  if (!text || typeof text !== 'string') return '';

  const explicit = text.match(EXPLICIT_HEADING);
  if (explicit?.[1]?.trim()) return explicit[1].trim();

  const bdd = text.match(BDD_BLOCKS);
  if (bdd) return bdd.join('\n\n').trim();

  const checkboxes = text.match(CHECKBOX_LINES);
  if (checkboxes && checkboxes.length >= LIST_MIN_ITEMS) return checkboxes.join('\n').trim();

  const shorthand = text.match(SHORTHAND);
  if (shorthand?.[1]?.trim()) return shorthand[1].trim();

  const numbered = text.match(NUMBERED_BLOCK);
  if (numbered && numbered[0].split('\n').length >= NUMBERED_BLOCK_MIN_LINES) {
    return numbered[0].trim();
  }

  const bullets = text.match(REQUIREMENT_BULLETS);
  if (bullets && bullets.length >= LIST_MIN_ITEMS) return bullets.join('\n').trim();

  const table = text.match(TABLE_BLOCK);
  if (table) return table[1].trim();

  return '';
}
