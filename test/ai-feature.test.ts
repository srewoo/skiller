import { describe, it, expect } from 'vitest';
import { detectAiFeature, WEAK_SIGNAL_THRESHOLD } from '../src/shared/ai-feature';
import { enforceEvalForAiFeature } from '../src/background/prompts/planner';
import { makeStory } from './fixtures';
import type { PlannerResult } from '../src/shared/types';

function plan(over: Partial<PlannerResult> = {}): PlannerResult {
  return {
    storyKey: 'ABC-1',
    classification: ['API'],
    complexity: 'Medium',
    domains: ['Other'],
    recommendedSkills: [
      { skill: 'test-case-generation', depth: 'Standard', reason: 'core', enabled: true },
    ],
    reasoning: 'r',
    ...over,
  };
}

describe('detectAiFeature — strong signals', () => {
  it.each([
    ['sends the transcript to an LLM with a JSON payload', 'llm'],
    ['calls the OpenAI chat completions endpoint', 'provider name'],
    ['stores embeddings for retrieval', 'embeddings'],
    ['uses RAG over the docs corpus', 'rag'],
    ['a generative AI summary panel', 'generative ai'],
    ['fine-tuning the classifier weekly', 'fine-tune'],
    ['guard against hallucinations in output', 'hallucinate'],
    ['runs sentiment analysis per utterance', 'sentiment analysis'],
    ['the system prompt is configured per site', 'system prompt'],
    ['machine learning pipeline for scoring', 'machine learning'],
  ])('detects %s (%s)', (description) => {
    expect(detectAiFeature(makeStory({ description }))).toBe(true);
  });
});

describe('detectAiFeature — weak signals', () => {
  it('needs two weak signals, not one', () => {
    expect(detectAiFeature(makeStory({ title: 'x', description: 'Show the model number on the invoice.', acceptanceCriteria: '' }))).toBe(false);
  });

  it('fires on two co-occurring weak signals', () => {
    const s = makeStory({
      title: 'Insights panel',
      description: 'Show a summary of the call and surface insights.',
      acceptanceCriteria: '',
    });
    expect(detectAiFeature(s)).toBe(true);
  });

  it('exposes the threshold it uses', () => {
    expect(WEAK_SIGNAL_THRESHOLD).toBe(2);
  });
});

describe('detectAiFeature — negatives', () => {
  it.each([
    'Update the user display name in profile settings.',
    'Add pagination to the accounts table.',
    'Fix the CSS on the login button.',
    'Rotate the database credentials and update the deployment.',
  ])('does not flag %s', (description) => {
    expect(detectAiFeature(makeStory({ title: 'task', description, acceptanceCriteria: '' }))).toBe(false);
  });

  it('is not fooled by "ai" inside other words', () => {
    const s = makeStory({
      title: 'Email chain detail',
      description: 'Send an email again if the claim fails. Retain the audit trail.',
      acceptanceCriteria: '',
    });
    expect(detectAiFeature(s)).toBe(false);
  });

  it('ignores an AI mention that only appears in comments', () => {
    const s = makeStory({
      title: 'Rename column',
      description: 'Rename the created_at column.',
      acceptanceCriteria: '',
      comments: ['We could use an LLM for this someday'],
    });
    expect(detectAiFeature(s)).toBe(false);
  });

  it('reads labels and components', () => {
    expect(detectAiFeature(makeStory({ title: 't', description: 'd', acceptanceCriteria: '', labels: ['llm'] }))).toBe(true);
  });

  it('handles an empty story', () => {
    expect(detectAiFeature(makeStory({ title: '', description: '', acceptanceCriteria: '' }))).toBe(false);
  });
});

describe('enforceEvalForAiFeature', () => {
  it('injects eval-generation when the story is AI but the planner omitted it', () => {
    const r = enforceEvalForAiFeature(plan(), true);
    const evalSkill = r.recommendedSkills.find((s) => s.skill === 'eval-generation');
    expect(evalSkill).toBeDefined();
    expect(evalSkill?.enabled).toBe(true);
    expect(evalSkill?.reason).toMatch(/rubric/i);
  });

  it('backfills the AI-ML classification so the generator emits AI test focus', () => {
    const r = enforceEvalForAiFeature(plan(), true);
    expect(r.classification).toContain('AI-ML');
    expect(r.classification).toContain('API');
  });

  it('uses the complexity-implied depth when no override is set', () => {
    expect(enforceEvalForAiFeature(plan({ complexity: 'High' }), true)
      .recommendedSkills.find((s) => s.skill === 'eval-generation')?.depth).toBe('Deep');
    expect(enforceEvalForAiFeature(plan({ complexity: 'Low' }), true)
      .recommendedSkills.find((s) => s.skill === 'eval-generation')?.depth).toBe('Shallow');
  });

  it('respects an explicit depth override', () => {
    const r = enforceEvalForAiFeature(plan({ complexity: 'Low' }), true, 'Deep');
    expect(r.recommendedSkills.find((s) => s.skill === 'eval-generation')?.depth).toBe('Deep');
  });

  it('does not duplicate an eval skill the planner already recommended', () => {
    const withEval = plan({
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: 'core', enabled: true },
        { skill: 'eval-generation', depth: 'Standard', reason: 'planner said so', enabled: true },
      ],
    });
    const r = enforceEvalForAiFeature(withEval, true);
    expect(r.recommendedSkills.filter((s) => s.skill === 'eval-generation')).toHaveLength(1);
    expect(r.recommendedSkills.find((s) => s.skill === 'eval-generation')?.reason).toBe('planner said so');
  });

  it('leaves a non-AI plan untouched', () => {
    const original = plan();
    const r = enforceEvalForAiFeature(original, false);
    expect(r).toEqual(original);
    expect(r.recommendedSkills.some((s) => s.skill === 'eval-generation')).toBe(false);
  });

  it('still enforces when the planner classified AI-ML but detection did not fire', () => {
    const r = enforceEvalForAiFeature(plan({ classification: ['AI-ML'] }), false);
    expect(r.recommendedSkills.some((s) => s.skill === 'eval-generation')).toBe(true);
  });

  it('matches the AI-ML classification case-insensitively without duplicating it', () => {
    const r = enforceEvalForAiFeature(plan({ classification: ['ai-ml'] }), true);
    expect(r.classification.filter((c) => /ai-?ml/i.test(c))).toHaveLength(1);
  });
});

describe('planner prompt states the eval rule as mandatory', () => {
  it('says MUST include eval-generation for AI/ML', async () => {
    const { buildPlannerPrompt } = await import('../src/background/prompts/planner');
    const p = buildPlannerPrompt(makeStory({}));
    expect(p).toContain('MUST include "eval-generation"');
    expect(p).toContain('Do NOT include "eval-generation" for features with no model involvement');
  });
});

describe('enforceRequirementsAnalysis', () => {
  it('injects the audit when the planner omitted it', async () => {
    const { enforceRequirementsAnalysis } = await import('../src/background/prompts/planner');
    const r = enforceRequirementsAnalysis(plan());
    expect(r.recommendedSkills[0].skill).toBe('requirements-analysis');
    expect(r.recommendedSkills[0].enabled).toBe(true);
  });

  it('moves an existing audit to the front without altering it', async () => {
    const { enforceRequirementsAnalysis } = await import('../src/background/prompts/planner');
    const p = plan({
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: 'core', enabled: true },
        { skill: 'requirements-analysis', depth: 'Shallow', reason: 'planner said so', enabled: false },
      ],
    });
    const r = enforceRequirementsAnalysis(p);
    expect(r.recommendedSkills[0].skill).toBe('requirements-analysis');
    expect(r.recommendedSkills[0].reason).toBe('planner said so');
    expect(r.recommendedSkills[0].enabled).toBe(false);
    expect(r.recommendedSkills).toHaveLength(2);
  });

  it('never duplicates it', async () => {
    const { enforceRequirementsAnalysis } = await import('../src/background/prompts/planner');
    const r = enforceRequirementsAnalysis(enforceRequirementsAnalysis(plan()));
    expect(r.recommendedSkills.filter((s) => s.skill === 'requirements-analysis')).toHaveLength(1);
  });

  it('uses the depth override when given', async () => {
    const { enforceRequirementsAnalysis } = await import('../src/background/prompts/planner');
    expect(enforceRequirementsAnalysis(plan({ complexity: 'Low' }), 'Deep').recommendedSkills[0].depth).toBe('Deep');
  });

  it('preserves the other skills and their order', async () => {
    const { enforceRequirementsAnalysis } = await import('../src/background/prompts/planner');
    const p = plan({
      recommendedSkills: [
        { skill: 'test-case-generation', depth: 'Standard', reason: 'a', enabled: true },
        { skill: 'risk-analysis', depth: 'Standard', reason: 'b', enabled: true },
      ],
    });
    const r = enforceRequirementsAnalysis(p);
    expect(r.recommendedSkills.map((s) => s.skill)).toEqual([
      'requirements-analysis', 'test-case-generation', 'risk-analysis',
    ]);
  });
});
