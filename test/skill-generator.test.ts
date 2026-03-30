import { describe, it, expect } from 'vitest';
import { buildSkillPrompt } from '../src/background/prompts/skill-generator';
import { makeStory } from './fixtures';
import type { SkillRecommendation } from '../src/shared/types';

function makeSkill(overrides: Partial<SkillRecommendation> = {}): SkillRecommendation {
  return {
    skill: 'test-case-generation',
    depth: 'Standard',
    reason: 'Core AC coverage',
    enabled: true,
    ...overrides,
  };
}

describe('buildSkillPrompt — frontmatter', () => {
  it('should include the skill name in the frontmatter block', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill(), '', true, true);
    expect(prompt).toContain('name: test-case-generation');
  });

  it('should include the story key in the frontmatter', () => {
    const prompt = buildSkillPrompt(makeStory({ key: 'RE-500' }), makeSkill(), '', true, true);
    expect(prompt).toContain('story: RE-500');
  });

  it('should include the depth in the frontmatter', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill({ depth: 'Deep' }), '', true, true);
    expect(prompt).toContain('depth: Deep');
  });

  it('should include the allowed-tools field', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill(), '', true, true);
    expect(prompt).toContain('allowed-tools:');
  });
});

describe('buildSkillPrompt — story context', () => {
  it('should embed the story key in the prompt', () => {
    const prompt = buildSkillPrompt(makeStory({ key: 'TEST-42' }), makeSkill(), '', true, true);
    expect(prompt).toContain('TEST-42');
  });

  it('should embed the story title', () => {
    const prompt = buildSkillPrompt(makeStory({ title: 'My login feature' }), makeSkill(), '', true, true);
    expect(prompt).toContain('My login feature');
  });

  it('should embed acceptance criteria', () => {
    const prompt = buildSkillPrompt(
      makeStory({ acceptanceCriteria: 'User can view chat list' }),
      makeSkill(), '', true, true
    );
    expect(prompt).toContain('User can view chat list');
  });
});

describe('buildSkillPrompt — optional context', () => {
  it('should include custom context when provided', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill(), 'Focus on mobile', true, true);
    expect(prompt).toContain('Focus on mobile');
  });

  it('should not include custom context section when empty', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill(), '', true, true);
    expect(prompt).not.toContain('Additional context from user');
  });

  it('should include comments when includeComments=true and comments exist', () => {
    const story = makeStory({ comments: ['Reviewed by PM: keep it simple'] });
    const prompt = buildSkillPrompt(story, makeSkill(), '', true, true);
    expect(prompt).toContain('Reviewed by PM: keep it simple');
  });

  it('should omit comments when includeComments=false', () => {
    const story = makeStory({ comments: ['Secret comment'] });
    const prompt = buildSkillPrompt(story, makeSkill(), '', false, true);
    expect(prompt).not.toContain('Secret comment');
  });

  it('should include linked issues when includeLinkedIssues=true and they exist', () => {
    const story = makeStory({ linkedIssues: ['RE-101: parent epic'] });
    const prompt = buildSkillPrompt(story, makeSkill(), '', true, true);
    expect(prompt).toContain('RE-101: parent epic');
  });

  it('should omit linked issues when includeLinkedIssues=false', () => {
    const story = makeStory({ linkedIssues: ['RE-101: parent epic'] });
    const prompt = buildSkillPrompt(story, makeSkill(), '', true, false);
    expect(prompt).not.toContain('RE-101: parent epic');
  });
});

describe('buildSkillPrompt — depth instructions', () => {
  it('should mention Shallow depth count in prompt', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill({ depth: 'Shallow' }), '', true, true);
    expect(prompt).toContain('5–10');
  });

  it('should mention Standard depth count in prompt', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill({ depth: 'Standard' }), '', true, true);
    expect(prompt).toContain('15–25');
  });

  it('should mention Deep depth count in prompt', () => {
    const prompt = buildSkillPrompt(makeStory(), makeSkill({ depth: 'Deep' }), '', true, true);
    expect(prompt).toContain('30+');
  });
});

describe('buildSkillPrompt — skill-specific instructions', () => {
  const skills = [
    'test-case-generation',
    'negative-testing',
    'edge-case-discovery',
    'eval-generation',
    'dataset-generation',
    'risk-analysis',
    'test-plan',
  ] as const;

  for (const skill of skills) {
    it(`should produce a non-empty prompt for skill: ${skill}`, () => {
      const prompt = buildSkillPrompt(makeStory(), makeSkill({ skill }), '', true, true);
      expect(prompt.length).toBeGreaterThan(500);
    });

    it(`should include Exit Behaviour section for skill: ${skill}`, () => {
      const prompt = buildSkillPrompt(makeStory(), makeSkill({ skill }), '', true, true);
      expect(prompt).toContain('Exit Behaviour');
    });

    it(`should include a format/output section for skill: ${skill}`, () => {
      const prompt = buildSkillPrompt(makeStory(), makeSkill({ skill }), '', true, true);
      // test-plan uses "Plan Format", all others use "Report Format"
      const hasFormat = prompt.includes('Report Format') || prompt.includes('Plan Format') || prompt.includes('Dataset Format') || prompt.includes('Risk Register Format') || prompt.includes('Eval Case Format') || prompt.includes('Test Case Format');
      expect(hasFormat).toBe(true);
    });
  }
});
