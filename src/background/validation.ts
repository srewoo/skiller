import type { SkillType } from '../shared/types';

export interface ValidationResult {
  valid: boolean;
  score: number;
  issues: string[];
  details: {
    stepCount: number;
    contextLength: number;
    totalLength: number;
    issuesCount: number;
  };
  warnings: string[];
}

// ── Section definitions ──────────────────────────────────────────────────────

const REQUIRED_FRONTMATTER = ['name:', 'description:', 'allowed-tools:'];
const RECOMMENDED_FRONTMATTER = ['generated:', 'category:', 'depth:', 'argument-hint:'];

interface SectionDef {
  key: string;
  aliases: string[];
  penalty: number;
}

const REQUIRED_SECTIONS: SectionDef[] = [
  { key: '## purpose', aliases: ['## purpose'], penalty: 0.5 },
  { key: '## context', aliases: ['## context', '## story context'], penalty: 0.5 },
  { key: '## your task', aliases: ['## your task', '## task', '## role'], penalty: 0.3 },
  { key: '## steps', aliases: ['## steps'], penalty: 0.5 },
  { key: '## output format', aliases: ['## output format', '## report format', '## test case format', '## eval case format', '## dataset format', '## plan format', '## risk register format'], penalty: 0.5 },
  { key: '## exit behaviour', aliases: ['## exit behaviour', '## exit behavior'], penalty: 0.3 },
];

const RECOMMENDED_SECTIONS = ['## input format', '## quality criteria', '## edge cases'];

const GENERIC_MARKERS = [
  '<fill in>', '<todo>', '<add details>', 'lorem ipsum', '<placeholder>',
  '<insert ', '<your ', '<describe ', '<add ',
];

const VAGUE_PHRASES = ['as needed', 'if applicable', 'as appropriate', 'etc.', 'and so on', 'various'];

// ── Category-specific checks ─────────────────────────────────────────────────

type CategoryChecker = (content: string, lower: string, issues: string[]) => number;

const CATEGORY_CHECKS: Record<string, CategoryChecker> = {
  testing: (content, lower, issues) => {
    let penalty = 0;
    if (!/TC-\d{3}|test case|test cases/i.test(content)) {
      issues.push('testing:no_test_case_format');
      penalty += 0.5;
    }
    if (!/PASS|FAIL|BLOCKED|SKIP/i.test(content)) {
      issues.push('testing:no_pass_fail_criteria');
      penalty += 0.5;
    }
    if (!(lower.includes('positive') && /negative|edge|boundary|error/.test(lower))) {
      issues.push('testing:missing_positive_negative_coverage');
      penalty += 0.3;
    }
    return penalty;
  },

  evaluation: (content, _lower, issues) => {
    let penalty = 0;
    if (!/rubric|dimension|scoring|score.*\d.*10|\d.*\/.*10/i.test(content)) {
      issues.push('eval:no_scoring_rubric');
      penalty += 0.5;
    }
    if (!/EVAL-\d{3}/i.test(content)) {
      issues.push('eval:no_eval_case_format');
      penalty += 0.3;
    }
    return penalty;
  },

  analysis: (_content, _lower, issues) => {
    let penalty = 0;
    if (!/framework|matrix|register|STRIDE|RISK-|severity|likelihood/i.test(_content)) {
      issues.push('analysis:no_framework');
      penalty += 0.3;
    }
    return penalty;
  },

  security: (_content, _lower, issues) => {
    let penalty = 0;
    if (!/OWASP|STRIDE|injection|XSS|CSRF|auth|privilege/i.test(_content)) {
      issues.push('security:no_threat_categories');
      penalty += 0.3;
    }
    return penalty;
  },

  data: (_content, _lower, issues) => {
    let penalty = 0;
    if (!/schema|field|column|JSON|CSV|format.*example/i.test(_content)) {
      issues.push('data:no_schema_examples');
      penalty += 0.3;
    }
    return penalty;
  },

  'api-contract': (content, _lower, issues) => {
    let penalty = 0;
    if (!/CT-\d{3}/i.test(content)) {
      issues.push('api-contract:no_ct_format');
      penalty += 0.5;
    }
    if (!/GET|POST|PUT|PATCH|DELETE/i.test(content)) {
      issues.push('api-contract:no_http_methods');
      penalty += 0.5;
    }
    if (!/[2-5]\d{2}|status.code|status code/i.test(content)) {
      issues.push('api-contract:no_status_codes');
      penalty += 0.3;
    }
    if (!/schema|request.*body|response.*body|payload/i.test(content)) {
      issues.push('api-contract:no_schema_references');
      penalty += 0.3;
    }
    return penalty;
  },

  integration: (content, _lower, issues) => {
    let penalty = 0;
    if (!/IT-\d{3}/i.test(content)) {
      issues.push('integration:no_it_format');
      penalty += 0.5;
    }
    if (!/setup|teardown|cleanup/i.test(content)) {
      issues.push('integration:no_setup_teardown');
      penalty += 0.5;
    }
    if (!/database|redis|kafka|queue|http.*client|external.*api|dependency/i.test(content)) {
      issues.push('integration:no_dependency_references');
      penalty += 0.3;
    }
    return penalty;
  },

  'code-review': (content, _lower, issues) => {
    let penalty = 0;
    if (!/CR-\d{3}/i.test(content)) {
      issues.push('code-review:no_cr_format');
      penalty += 0.5;
    }
    if (!/Critical|High|Medium|Low/i.test(content)) {
      issues.push('code-review:no_severity_levels');
      penalty += 0.5;
    }
    if (!/\w+\.\w+:\d+|file.*line|File:line/i.test(content)) {
      issues.push('code-review:no_file_references');
      penalty += 0.3;
    }
    return penalty;
  },

  performance: (content, _lower, issues) => {
    let penalty = 0;
    if (!/PT-\d{3}/i.test(content)) {
      issues.push('performance:no_pt_format');
      penalty += 0.5;
    }
    // Must specify SLO numbers — p50/p95/p99 or rps/throughput
    if (!/p9[59]|p50|percentile|throughput|req\/s|rps/i.test(content)) {
      issues.push('performance:no_slo_metrics');
      penalty += 0.5;
    }
    // Must cover at least one realistic load profile
    if (!/smoke|load|stress|soak|spike|ramping/i.test(content)) {
      issues.push('performance:no_load_profile');
      penalty += 0.3;
    }
    // Must reference a real tool (k6, Artillery, JMeter, Gatling, Locust)
    if (!/k6|artillery|jmeter|gatling|locust/i.test(content)) {
      issues.push('performance:no_tool_reference');
      penalty += 0.3;
    }
    return penalty;
  },

  accessibility: (content, _lower, issues) => {
    let penalty = 0;
    if (!/A11Y-\d{3}/i.test(content)) {
      issues.push('accessibility:no_a11y_format');
      penalty += 0.5;
    }
    // Must reference WCAG (any version) or a specific success criterion
    if (!/WCAG|success criterion|\d\.\d\.\d/i.test(content)) {
      issues.push('accessibility:no_wcag_reference');
      penalty += 0.5;
    }
    // Must mention a real audit tool
    if (!/axe|lighthouse|pa11y|wave|nvda|voiceover|talkback|jaws/i.test(content)) {
      issues.push('accessibility:no_audit_tool');
      penalty += 0.3;
    }
    // Must cover keyboard + screen-reader paths, not just automated scans
    if (!/keyboard/i.test(content) || !/screen.?reader|aria/i.test(content)) {
      issues.push('accessibility:no_keyboard_or_sr_coverage');
      penalty += 0.3;
    }
    return penalty;
  },

  visual: (content, _lower, issues) => {
    let penalty = 0;
    if (!/VR-\d{3}/i.test(content)) {
      issues.push('visual:no_vr_format');
      penalty += 0.5;
    }
    // Must specify a tool (Playwright, Percy, Chromatic, Loki, BackstopJS, Storybook)
    if (!/playwright|percy|chromatic|loki|backstop|storybook|pixelmatch|reg-suit/i.test(content)) {
      issues.push('visual:no_tool_reference');
      penalty += 0.5;
    }
    // Must specify viewport(s) explicitly (e.g. 1280x800, 375x667)
    if (!/\d{3,4}\s*[x×]\s*\d{3,4}|viewport/i.test(content)) {
      issues.push('visual:no_viewport_matrix');
      penalty += 0.3;
    }
    // Must define a diff threshold
    if (!/threshold|diff.*%|maxDiffPixel|tolerance|baseline/i.test(content)) {
      issues.push('visual:no_diff_threshold');
      penalty += 0.3;
    }
    return penalty;
  },
};

// Map SkillType to category for category-specific checks
const SKILL_CATEGORY: Record<SkillType, string> = {
  'test-case-generation': 'testing',
  'negative-testing': 'testing',
  'edge-case-discovery': 'testing',
  'eval-generation': 'evaluation',
  'dataset-generation': 'data',
  'risk-analysis': 'analysis',
  'test-plan': 'other',
  'api-contract-testing': 'api-contract',
  'integration-testing': 'integration',
  'code-review': 'code-review',
  'regression-testing': 'testing',
  'performance-testing': 'performance',
  'accessibility-testing': 'accessibility',
  'visual-regression': 'visual',
};

// ── Main validator ───────────────────────────────────────────────────────────

/**
 * Validates a generated SKILL.md file with rich scoring (0–10).
 * Ported from generate-skills.sh's validate_skill function.
 */
export function validateSkillFile(content: string, skillType?: SkillType): ValidationResult {
  let score = 10.0;
  const issues: string[] = [];
  const warnings: string[] = [];
  let stepCount = 0;
  let contextLength = 0;

  const lower = content.toLowerCase();

  // ── 1. Frontmatter (2 pts) ──────────────────────────────────────────────

  if (!content.trimStart().startsWith('---')) {
    issues.push('missing_frontmatter');
    score -= 2;
    warnings.push('Missing YAML frontmatter (---) at the start of the file.');
  } else {
    const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---/);
    if (!fmMatch) {
      issues.push('malformed_frontmatter');
      score -= 1.5;
      warnings.push('Malformed YAML frontmatter — could not parse.');
    } else {
      const fm = fmMatch[1];
      for (const field of REQUIRED_FRONTMATTER) {
        if (!fm.includes(field)) {
          issues.push(`frontmatter_missing_${field.replace(':', '')}`);
          score -= 0.5;
          warnings.push(`Missing frontmatter field: ${field.replace(':', '')}`);
        }
      }
      for (const field of RECOMMENDED_FRONTMATTER) {
        if (!fm.includes(field)) {
          issues.push(`frontmatter_recommended_${field.replace(':', '')}`);
          score -= 0.2;
        }
      }
    }
  }

  // ── 2. Required sections (3 pts) ────────────────────────────────────────

  for (const sec of REQUIRED_SECTIONS) {
    if (!sec.aliases.some((a) => lower.includes(a))) {
      issues.push(`missing_section:${sec.key}`);
      score -= sec.penalty;
      warnings.push(`Missing section: ${sec.key}`);
    }
  }

  for (const sec of RECOMMENDED_SECTIONS) {
    if (!lower.includes(sec)) {
      issues.push(`missing_recommended:${sec}`);
      score -= 0.3;
    }
  }

  // ── 3. Step quality (2 pts) ─────────────────────────────────────────────

  const stepMatches = content.match(/### \d+\.\s*[^\n]+([\s\S]*?)(?=### \d+\.|## [A-Z]|$)/g);
  stepCount = stepMatches?.length ?? 0;

  if (stepCount < 2) {
    issues.push('too_few_steps_critical');
    score -= 1.5;
  } else if (stepCount < 3) {
    issues.push('too_few_steps');
    score -= 0.5;
  }

  if (stepMatches && stepCount > 0) {
    let shallowSteps = 0;
    for (const stepBlock of stepMatches) {
      const lines = stepBlock
        .split('\n')
        .filter((l) => l.trim() && !l.trim().startsWith('#'));
      if (lines.length < 2) shallowSteps++;
    }
    const ratio = shallowSteps / stepCount;
    if (ratio > 0.5) {
      issues.push(`shallow_steps:${shallowSteps}/${stepCount}`);
      score -= 1;
    } else if (ratio > 0.25) {
      issues.push(`some_shallow_steps:${shallowSteps}/${stepCount}`);
      score -= 0.5;
    }
  }

  // ── 4. Context depth (1.5 pts) ──────────────────────────────────────────

  const contextMatch = lower.match(/## (?:context|story context)\s*\n([\s\S]*?)(?=\n## )/);
  if (contextMatch) {
    contextLength = contextMatch[1].trim().length;
    if (contextLength < 200) {
      issues.push('context_too_shallow');
      score -= 1.5;
    } else if (contextLength < 500) {
      issues.push('context_could_be_deeper');
      score -= 0.5;
    }
  } else {
    contextLength = 0;
  }

  // ── 5. Output format has examples (1 pt) ────────────────────────────────

  const outputMatch = lower.match(/## (?:output format|report format|test case format|eval case format|dataset format|plan format|risk register format)\s*\n([\s\S]*?)(?=\n## |$)/);
  let hasOutputExample = false;
  if (outputMatch) {
    const out = outputMatch[1];
    if (out.includes('```') || /\n {4}\S/.test(out)) hasOutputExample = true;
    // Check for structured IDs like TC-001, EVAL-001, RISK-001
    if (/[A-Z]+-\d{3}/.test(outputMatch[1])) hasOutputExample = true;
  }
  if (!hasOutputExample) {
    issues.push('output_format_no_example');
    score -= 1;
  }

  // ── 6. Total length / substance (1 pt) ──────────────────────────────────

  const totalLength = content.length;
  if (totalLength < 1500) {
    issues.push('critically_short');
    score -= 1;
    warnings.push('File appears truncated — content is unusually short.');
  } else if (totalLength < 2500) {
    issues.push('too_short');
    score -= 0.5;
  } else if (totalLength < 3500) {
    issues.push('possibly_shallow');
    score -= 0.2;
  }

  // ── 7. Placeholders / generic fluff (0.5 pts) ──────────────────────────

  for (const marker of GENERIC_MARKERS) {
    if (lower.includes(marker)) {
      issues.push(`has_placeholder:${marker}`);
      score -= 0.3;
    }
  }

  const vagueCount = VAGUE_PHRASES.filter((v) => lower.includes(v)).length;
  if (vagueCount > 5) {
    issues.push(`too_many_vague_phrases:${vagueCount}`);
    score -= 0.5;
  }

  // ── 8. Category-specific checks ─────────────────────────────────────────

  if (skillType) {
    const category = SKILL_CATEGORY[skillType];
    const checker = CATEGORY_CHECKS[category];
    if (checker) {
      score -= checker(content, lower, issues);
    }
  }

  // ── 9. Truncation / unclosed code blocks ────────────────────────────────

  if (content.endsWith('...') || content.endsWith('…')) {
    warnings.push('File appears to end with ellipsis — likely truncated by token limit.');
    issues.push('truncated_ellipsis');
    score -= 0.5;
  }

  const codeBlockOpens = (content.match(/```/g) ?? []).length;
  if (codeBlockOpens % 2 !== 0) {
    warnings.push('Unclosed code block detected — file likely truncated mid-content.');
    issues.push('unclosed_code_block');
    score -= 0.5;
  }

  // ── Final score ─────────────────────────────────────────────────────────

  score = Math.max(0, Math.min(10, Math.round(score * 10) / 10));

  return {
    valid: score >= 7,
    score,
    issues,
    details: {
      stepCount,
      contextLength,
      totalLength,
      issuesCount: issues.length,
    },
    warnings,
  };
}
