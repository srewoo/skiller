/**
 * README for the exported bundle.
 *
 * A 14-file export is hard to navigate: every file opens with the same story
 * context, so there is no way to tell from the outside which file to read first,
 * which ones the validator was unhappy with, or how much of each is analysis
 * versus context.
 *
 * Note what this deliberately does NOT do: it does not strip the story context
 * out of the individual files into a shared one. Each skill file must stay
 * executable on its own — an agent handed a single file needs the ticket context
 * in it. Saving bytes is not worth breaking that.
 */
import type { GeneratedSkillFile, JiraStoryContext } from './types';
import { SKILL_LABELS } from './constants';

/** Counts the numbered findings/cases in a file, whatever prefix it uses. */
export function countCases(content: string): number {
  const ids = content.match(/^(?:TC|NT|EC|PT|CT|IT|RT|VR|A11Y|RISK|REQ|EVAL|DS)-\d{3}/gm);
  return new Set(ids ?? []).size;
}

/** Size of the file excluding its story-context section. */
export function analysisChars(content: string): number {
  return content
    .replace(/(?:^|\n)##[ \t]+Story Context[ \t]*\n[\s\S]*?(?=\n##[ \t]|$)/i, '\n')
    .trim().length;
}

function scoreNote(file: GeneratedSkillFile): string {
  if (file.qualityScore == null) return '—';
  const flag = file.qualityScore < 7 ? ' ⚠️' : '';
  return `${file.qualityScore}/10${flag}${file.repaired ? ' (repaired)' : ''}`;
}

/**
 * Build README.md for the zip: what each file is, how much analysis it contains,
 * and which files to look at sceptically.
 */
export function buildZipManifest(
  story: JiraStoryContext,
  files: GeneratedSkillFile[],
  generatedAt: string
): string {
  const rows = files.map((f) => {
    const label = f.label ?? SKILL_LABELS[f.type] ?? f.type;
    return {
      label,
      filename: f.filename,
      cases: countCases(f.content),
      analysis: analysisChars(f.content),
      score: scoreNote(f),
    };
  });

  const table = [
    '| Skill | File | Cases | Analysis | Quality |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.label} | \`${r.filename}\` | ${r.cases} | ${(r.analysis / 1024).toFixed(1)} KB | ${r.score} |`
    ),
  ].join('\n');

  const suspect = rows.filter((r) => r.cases === 0 || r.analysis < 4_000);
  const suspectSection = suspect.length
    ? '\n## Read these with scepticism\n\n'
      + suspect
          .map(
            (r) =>
              `- \`${r.filename}\` — ${r.cases === 0 ? 'no numbered cases or findings' : `only ${(r.analysis / 1024).toFixed(1)} KB of analysis`}. `
              + 'Likely thin; regenerate or review before relying on it.'
          )
          .join('\n')
      + '\n'
    : '';

  const totalCases = rows.reduce((n, r) => n + r.cases, 0);

  return `# QA skill files — ${story.key}

**${story.title}**

${story.url ? `Source: ${story.url}\n` : ''}Generated: ${generatedAt}
Files: ${rows.length} · Total cases/findings: ${totalCases}

## How to use these

Each file is self-contained: it carries the ticket context it was derived from,
so you can hand any single file to a coding agent on its own.

\`\`\`
read ${rows[0]?.filename ?? 'FILE.skill.md'} and execute it against <environment-url>
\`\`\`

If a file was generated for a specific requirement you no longer care about,
delete it — they are independent.

## Contents

${table}

**Analysis** is the file size excluding the story-context block, i.e. how much of
it is actual test design rather than repeated ticket context.
${suspectSection}
## A caution on grounding

These files were generated from the ticket, its children, comments, and linked
pages. Specifics such as field names, error codes, and thresholds come from that
context — but they are the *documented* values, which may lag the
implementation. Verify anything load-bearing against the code before treating a
failed test as a defect. Where a limit was referenced without a value, the case
should say UNKNOWN rather than guess; if you find an invented number, treat the
file as suspect.
`;
}
