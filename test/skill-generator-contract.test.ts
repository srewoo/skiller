/**
 * Guards the contract between the generation prompt and the validator.
 *
 * The generator template used to omit `## Purpose` (a required section) and
 * `category:` (a recommended frontmatter field) for every skill, plus the
 * `## Input Format` / `## Quality Criteria` / `## Edge Cases` recommended
 * sections. A model following the template exactly could therefore never score
 * above ~8.4/10, and the score looked like a content problem rather than a
 * template problem. These tests fail if the two drift apart again.
 */
import { describe, it, expect } from 'vitest';
import { buildSkillPrompt } from '../src/background/prompts/skill-generator';
import { SKILL_CATEGORY } from '../src/shared/constants';
import { makeStory } from './fixtures';
import type { SkillType, SkillRecommendation } from '../src/shared/types';

// Mirrors validation.ts. Kept literal on purpose: if the validator's contract
// changes, this list must be updated deliberately.
const REQUIRED_FRONTMATTER = ['name:', 'description:', 'allowed-tools:'];
const RECOMMENDED_FRONTMATTER = ['generated:', 'category:', 'depth:', 'argument-hint:'];

const REQUIRED_SECTION_ALIASES: Record<string, string[]> = {
  '## purpose': ['## purpose'],
  '## context': ['## context', '## story context'],
  '## your task': ['## your task', '## task', '## role'],
  '## steps': ['## steps'],
  '## output format': [
    '## output format', '## report format', '## test case format', '## eval case format',
    '## dataset format', '## plan format', '## risk register format',
  ],
  '## exit behaviour': ['## exit behaviour', '## exit behavior'],
};

const RECOMMENDED_SECTIONS = ['## input format', '## quality criteria', '## edge cases'];

const ALL_SKILLS = Object.keys(SKILL_CATEGORY) as SkillType[];

function promptFor(skill: SkillType): string {
  const rec: SkillRecommendation = {
    skill,
    depth: 'Deep',
    reason: `coverage for ${skill}`,
    enabled: true,
  };
  return buildSkillPrompt(makeStory({ key: 'ABC-1' }), rec, '', true, true, ['API']);
}

describe('skill generation prompt honours the validator contract', () => {
  it.each(ALL_SKILLS)('%s: instructs every required frontmatter field', (skill) => {
    const lower = promptFor(skill).toLowerCase();
    for (const field of REQUIRED_FRONTMATTER) expect(lower).toContain(field);
  });

  it.each(ALL_SKILLS)('%s: instructs every recommended frontmatter field', (skill) => {
    const lower = promptFor(skill).toLowerCase();
    for (const field of RECOMMENDED_FRONTMATTER) expect(lower).toContain(field);
  });

  it.each(ALL_SKILLS)('%s: emits the category the validator will look up', (skill) => {
    expect(promptFor(skill)).toContain(`category: ${SKILL_CATEGORY[skill]}`);
  });

  it.each(ALL_SKILLS)('%s: instructs every required section', (skill) => {
    const lower = promptFor(skill).toLowerCase();
    for (const [key, aliases] of Object.entries(REQUIRED_SECTION_ALIASES)) {
      expect(
        aliases.some((a) => lower.includes(a)),
        `prompt for ${skill} never asks for ${key}`
      ).toBe(true);
    }
  });

  it.each(ALL_SKILLS)('%s: instructs every recommended section', (skill) => {
    const lower = promptFor(skill).toLowerCase();
    for (const section of RECOMMENDED_SECTIONS) {
      expect(lower, `prompt for ${skill} never asks for ${section}`).toContain(section);
    }
  });

  it('covers every skill type in the category map', () => {
    expect(ALL_SKILLS.length).toBeGreaterThanOrEqual(14);
  });
});
