/**
 * Assembles the finished SKILL.md from the model's output plus context the
 * extension already holds.
 *
 * The model used to be told to write the `## Story Context` section itself,
 * from context that was already in its prompt. That was expensive and unstable:
 * the echo consumed the output budget the file needed for real analysis, counts
 * drifted while retyping ("50 children" above a list of 38), and fidelity was a
 * lottery — some files reproduced child summaries with their acceptance
 * criteria, others collapsed them to bare keys, leaving a reader unable to tell
 * where a detail came from.
 *
 * Context is data we own. It is inserted here, deterministically, identically
 * every time.
 */

/** Matches a leading YAML frontmatter block. */
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/;

/**
 * A `## Story Context` section the model wrote anyway, up to the next `##`
 * heading. Removed so assembly is idempotent and never produces two of them.
 */
const EXISTING_SECTION = /\n?##[ \t]+Story Context[ \t]*\r?\n[\s\S]*?(?=\n##[ \t]|$)/i;

/**
 * Insert the story-context section directly after the frontmatter.
 *
 * - Replaces any `## Story Context` the model emitted despite instructions.
 * - Falls back to prepending when there is no frontmatter, so a malformed file
 *   still carries its provenance.
 * - Returns the content unchanged when `block` is empty.
 */
export function insertStoryContext(content: string, block: string): string {
  if (!block.trim()) return content;

  // Drop a model-written section first, so repeated assembly is a no-op.
  const stripped = content.replace(EXISTING_SECTION, '\n');

  const section = `\n## Story Context\n\n${block.trim()}\n`;

  const fm = stripped.match(FRONTMATTER);
  if (!fm) return `${section}\n${stripped.trimStart()}`;

  const head = stripped.slice(0, fm[0].length);
  const rest = stripped.slice(fm[0].length);
  return `${head}${section}\n${rest.trimStart()}`;
}
