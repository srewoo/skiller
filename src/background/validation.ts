export interface ValidationResult {
  valid: boolean;
  warnings: string[];
}

const REQUIRED_FRONTMATTER_FIELDS = ['name', 'description', 'depth'];
const REQUIRED_SECTIONS = ['## '];  // At least one markdown heading

/**
 * Validates a generated SKILL.md file for completeness and structure.
 * Returns warnings (not blocking errors) so the user can see and fix issues.
 */
export function validateSkillFile(content: string): ValidationResult {
  const warnings: string[] = [];

  // 1. Check minimum length — a valid skill file should have substantial content
  if (content.length < 200) {
    warnings.push('File appears truncated — content is unusually short.');
  }

  // 2. Check frontmatter exists and has required fields
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) {
    warnings.push('Missing YAML frontmatter (---) at the start of the file.');
  } else {
    const frontmatter = fmMatch[1];
    for (const field of REQUIRED_FRONTMATTER_FIELDS) {
      if (!frontmatter.includes(`${field}:`)) {
        warnings.push(`Missing frontmatter field: ${field}`);
      }
    }
  }

  // 3. Check for at least one markdown heading (## section)
  if (!REQUIRED_SECTIONS.some((s) => content.includes(s))) {
    warnings.push('No markdown sections found — file may be malformed.');
  }

  // 4. Check for truncation indicators
  if (content.endsWith('...') || content.endsWith('…')) {
    warnings.push('File appears to end with ellipsis — likely truncated by token limit.');
  }

  // 5. Check that the file has an exit/report section (most skill types should)
  const hasExit = /##\s*(exit|report)/i.test(content);
  if (!hasExit && content.length > 500) {
    warnings.push('Missing "Exit Behaviour" or "Report" section — agent may not know how to report results.');
  }

  // 6. Check for incomplete code blocks
  const codeBlockOpens = (content.match(/```/g) ?? []).length;
  if (codeBlockOpens % 2 !== 0) {
    warnings.push('Unclosed code block detected — file likely truncated mid-content.');
  }

  return { valid: warnings.length === 0, warnings };
}
