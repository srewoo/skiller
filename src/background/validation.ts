import type { SkillType } from '../shared/types';
import { SKILL_CATEGORY } from '../shared/constants';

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

type CategoryChecker = (
  content: string,
  lower: string,
  issues: string[],
  skill: SkillType
) => number;

const CATEGORY_CHECKS: Record<string, CategoryChecker> = {
  testing: (content, lower, issues, skill) => {
    let penalty = 0;
    if (!/TC-\d{3}|test case|test cases/i.test(content)) {
      issues.push('testing:no_test_case_format');
      penalty += 0.5;
    }
    if (!/PASS|FAIL|BLOCKED|SKIP/i.test(content)) {
      issues.push('testing:no_pass_fail_criteria');
      penalty += 0.5;
    }
    // Happy-path-plus-unhappy-path coverage is only meaningful for the general
    // test-case skill. negative-testing, edge-case-discovery and
    // regression-testing also map to `testing` but deliberately do not cover
    // positive paths — penalising them for that was a false positive.
    if (skill === 'test-case-generation'
      && !(lower.includes('positive') && /negative|edge|boundary|error/.test(lower))) {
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

  // risk-analysis. Mirrors the template: RISK-NNN register entries scored by
  // severity x likelihood, a STRIDE pass, and a mitigation per risk.
  analysis: (content, _lower, issues) => {
    let penalty = 0;
    if (!/framework|matrix|register|STRIDE|RISK-|severity|likelihood/i.test(content)) {
      issues.push('analysis:no_framework');
      penalty += 0.3;
    }
    if (!/RISK-\d{3}/i.test(content)) {
      issues.push('analysis:no_risk_id_format');
      penalty += 0.5;
    }
    // A register without both axes cannot be prioritised.
    if (!/severity/i.test(content) || !/likelihood|probability/i.test(content)) {
      issues.push('analysis:no_severity_likelihood_scoring');
      penalty += 0.5;
    }
    if (!/STRIDE|spoofing|tampering|repudiation|information disclosure|denial of service|elevation of privilege/i.test(content)) {
      issues.push('analysis:no_threat_model');
      penalty += 0.3;
    }
    // Risks without mitigations are an observation, not an analysis.
    if (!/mitigation|mitigate|remediation|countermeasure/i.test(content)) {
      issues.push('analysis:no_mitigations');
      penalty += 0.3;
    }
    return penalty;
  },

  // requirements-analysis. The output is a specification audit, so it must
  // quote the wording it judges, classify severity, and end in a verdict —
  // otherwise it is an opinion piece rather than a gate.
  requirements: (content, lower, issues) => {
    let penalty = 0;
    if (!/REQ-\d{3}/i.test(content)) {
      issues.push('requirements:no_finding_id_format');
      penalty += 0.5;
    }
    // A readiness call is the whole point — findings without a verdict do not
    // tell anyone whether test design can start.
    if (!/\bnot ready\b|\bready with risk\b|\bready\b/i.test(content)) {
      issues.push('requirements:no_readiness_verdict');
      penalty += 0.5;
    }
    // Findings must be triaged, or everything reads as equally urgent.
    if (!/blocker|major|minor/i.test(content)) {
      issues.push('requirements:no_severity_levels');
      penalty += 0.3;
    }
    // An audit that raises no answerable question cannot be acted on.
    if (!/question|clarif|owner:|assumption/i.test(lower)) {
      issues.push('requirements:no_clarifying_questions');
      penalty += 0.3;
    }
    // Every finding should name the text it refers to.
    if (!/refers to|quoted|"|\u201c/i.test(content)) {
      issues.push('requirements:no_quoted_wording');
      penalty += 0.3;
    }
    return penalty;
  },

  // test-plan. A plan's value is in its gates and its coverage mapping, not in
  // prose; these mirror the template's Scope / Coverage Matrix / Entry-Exit /
  // Environment sections.
  other: (content, lower, issues) => {
    let penalty = 0;
    // Entry and exit criteria are the pass/fail gates — without them the plan
    // cannot be signed off.
    if (!/entry crit|entry:/i.test(content) || !/exit crit|exit:/i.test(content)) {
      issues.push('test-plan:no_entry_exit_criteria');
      penalty += 0.5;
    }
    // A plan that does not say what it excludes has not been scoped.
    if (!/in scope/i.test(lower) || !/out of scope|out-of-scope/i.test(lower)) {
      issues.push('test-plan:no_scope_boundaries');
      penalty += 0.5;
    }
    // Each acceptance criterion must map to something that verifies it.
    if (!/coverage matrix|traceability|AC\s*(?:->|→|to)\s*test|acceptance criteri[ao]n?.*test/i.test(content)) {
      issues.push('test-plan:no_coverage_matrix');
      penalty += 0.3;
    }
    // Environment and data prerequisites make the plan executable.
    if (!/environment|test account|seed data|stub|mock/i.test(lower)) {
      issues.push('test-plan:no_environment_requirements');
      penalty += 0.3;
    }
    return penalty;
  },

  // Reachable only if a skill is remapped to 'security' in SKILL_CATEGORY —
  // no skill type maps here today. Kept so a future mapping is not silently
  // unchecked.
  security: (_content, _lower, issues) => {
    let penalty = 0;
    if (!/OWASP|STRIDE|injection|XSS|CSRF|auth|privilege/i.test(_content)) {
      issues.push('security:no_threat_categories');
      penalty += 0.3;
    }
    return penalty;
  },

  // dataset-generation. Mirrors the template: a derived schema, valid /
  // invalid / edge_case buckets emitted as machine-readable data, and a
  // documented reason for every invalid record.
  data: (content, lower, issues) => {
    let penalty = 0;
    if (!/schema|field|column|JSON|CSV|format.*example/i.test(content)) {
      issues.push('data:no_schema_examples');
      penalty += 0.3;
    }
    // All three buckets must be present — valid-only data tests nothing.
    const hasValid = /\bvalid\b/i.test(content);
    const hasInvalid = /invalid/i.test(content);
    const hasEdge = /edge[_ -]?case/i.test(content);
    if (!hasValid || !hasInvalid || !hasEdge) {
      issues.push('data:incomplete_record_buckets');
      penalty += 0.5;
    }
    // The dataset has to be consumable, not prose describing data.
    if (!/```(?:json|csv|yaml)?/i.test(content) || !/[[{]/.test(content)) {
      issues.push('data:no_machine_readable_output');
      penalty += 0.5;
    }
    // Each invalid record must say which constraint it breaks.
    if (!/violates|violation|constraint|expected error|reason/i.test(lower)) {
      issues.push('data:no_violation_reasons');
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

/**
 * Test-only: run just the category-specific checker for a skill type.
 * Used to assert the generation template can actually satisfy each checker,
 * so the two cannot drift apart again.
 */
export function _categoryCheckForTests(skillType: SkillType, content: string): { penalty: number; issues: string[] } {
  const issues: string[] = [];
  const checker = CATEGORY_CHECKS[SKILL_CATEGORY[skillType]];
  if (!checker) return { penalty: 0, issues };
  const penalty = checker(content, content.toLowerCase(), issues, skillType);
  return { penalty, issues };
}

// ── Main validator ───────────────────────────────────────────────────────────

/**
 * Validates a generated SKILL.md file with rich scoring (0–10).
 * Ported from generate-skills.sh's validate_skill function.
 */
/**
 * Extra checks that measure whether a file did its job, not just whether it has
 * the right headings.
 *
 * Structure-only scoring let a 1,342-line requirements-analysis file score well
 * while containing zero findings and no verdict: every required section was
 * present, so nothing objected. These options catch that.
 */
export interface SubstanceOptions {
  /**
   * The story context the file was generated from. When supplied, the file is
   * checked for *groundedness*: distinctive identifiers from the context must
   * actually appear in the output. This is what catches a negative-testing file
   * that ignores the documented error taxonomy in favour of generic abuse cases.
   */
  context?: string;
  /** Depth drives how many findings a findings-style skill must produce. */
  depth?: 'Shallow' | 'Standard' | 'Deep';
}

/**
 * Minimum body size (the file MINUS its story-context section), by depth.
 *
 * Measured on the body rather than the whole file on purpose: the context block
 * is inserted by the extension and can be very large for an epic with many
 * children, so total length says nothing about how much analysis was produced.
 * The CTT-21761 requirements-analysis file was 59KB — and 87% of it was context,
 * leaving a body too thin to be useful.
 */
const MIN_BODY_CHARS: Record<'Shallow' | 'Standard' | 'Deep', number> = {
  Shallow: 2_000,
  Standard: 4_000,
  Deep: 7_000,
};

/** Minimum findings a findings-style skill must produce, by depth. */
const MIN_FINDINGS: Record<'Shallow' | 'Standard' | 'Deep', number> = {
  Shallow: 3,
  Standard: 5,
  Deep: 8,
};

/** Skills whose entire output IS a list of findings. */
const FINDINGS_SKILLS: Partial<Record<SkillType, RegExp>> = {
  'requirements-analysis': /REQ-\d{3}/g,
  'risk-analysis': /RISK-\d{3}/g,
};

/**
 * Identifiers worth grounding on: CamelCase words, UPPER_SNAKE constants, and
 * snake_case fields. Short/common tokens are excluded — matching "the" proves
 * nothing.
 */
function distinctiveIdentifiers(text: string): string[] {
  const found = new Set<string>();
  for (const re of [
    /\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\b/g,   // CamelCase e.g. CallNotProcessed
    /\b[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)+\b/g, // UPPER_SNAKE e.g. TRANSCRIPTION_EMPTY
    /\b[a-z]+(?:_[a-z0-9]+){1,}\b/g,      // snake_case e.g. meeting_id
  ]) {
    for (const m of text.match(re) ?? []) if (m.length >= 6) found.add(m);
  }
  return [...found];
}

export function validateSkillFile(
  content: string,
  skillType?: SkillType,
  options: SubstanceOptions = {}
): ValidationResult {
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
      score -= checker(content, lower, issues, skillType);
    }
  }

  // ── 8b. Substance: did the file actually do its job? ────────────────────

  if (skillType) {
    const findingPattern = FINDINGS_SKILLS[skillType];
    if (findingPattern) {
      const required = MIN_FINDINGS[options.depth ?? 'Standard'];
      const found = new Set(content.match(findingPattern) ?? []).size;
      if (found === 0) {
        // A findings file with no findings is not a low-quality file, it is the
        // wrong artifact. Weighted to fail the repair threshold on its own.
        issues.push('substance:no_findings');
        score -= 4;
        warnings.push(
          `${skillType} produced no findings at all. This file must contain numbered findings, not just a procedure.`
        );
      } else if (found < required) {
        issues.push(`substance:too_few_findings:${found}/${required}`);
        score -= 1.5;
        warnings.push(`Only ${found} findings for ${options.depth ?? 'Standard'} depth; expected at least ${required}.`);
      }
    }
  }

  // Body substance — analysis produced, ignoring the inserted context block.
  {
    const depth = options.depth ?? 'Standard';
    const body = content.replace(
      /(?:^|\n)##[ \t]+Story Context[ \t]*\n[\s\S]*?(?=\n##[ \t]|$)/i,
      '\n'
    );
    const required = MIN_BODY_CHARS[depth];
    if (body.trim().length < required) {
      issues.push(`substance:thin_body:${body.trim().length}/${required}`);
      score -= 1.5;
      warnings.push(
        `Only ${body.trim().length} characters of actual content (excluding story context); `
        + `${depth} depth expects at least ${required}.`
      );
    }
  }

  // Groundedness — the file must reuse the specifics it was given.
  if (options.context) {
    const contextIds = distinctiveIdentifiers(options.context);
    if (contextIds.length >= 10) {
      // Compare against the file MINUS its context section, so echoing the
      // context cannot satisfy the check.
      const bodyOnly = content.replace(
        /(?:^|\n)##[ \t]+Story Context[ \t]*\n[\s\S]*?(?=\n##[ \t]|$)/i,
        '\n'
      );
      const used = contextIds.filter((id) => bodyOnly.includes(id)).length;
      const ratio = used / contextIds.length;
      if (ratio < 0.05) {
        issues.push(`substance:ungrounded:${used}/${contextIds.length}`);
        score -= 2;
        warnings.push(
          `The file reuses almost none of the story's specific identifiers (${used} of ${contextIds.length}). It is likely generic rather than derived from this ticket.`
        );
      } else if (ratio < 0.15) {
        issues.push(`substance:weakly_grounded:${used}/${contextIds.length}`);
        score -= 0.5;
      }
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
