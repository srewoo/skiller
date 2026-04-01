import { useEffect } from 'react';
import type { CustomSkillDefinition, JiraStoryContext, PlannerResult, SkillType, SkillRecommendation } from '../../shared/types';
import {
  SKILL_LABELS,
  SKILL_DESCRIPTIONS,
  DEPTH_DESCRIPTIONS,
} from '../../shared/constants';
import { cn } from '../lib/utils';

interface SkillPlanReviewScreenProps {
  story: JiraStoryContext;
  plannerResult: PlannerResult;
  error?: string;
  onGenerate: () => void;
  onBack: () => void;
  onToggleSkill: (skill: SkillType) => void;
  onSetDepth: (skill: SkillType, depth: 'Shallow' | 'Standard' | 'Deep') => void;
  customSkills?: CustomSkillDefinition[];
  onAddSkill?: (skill: SkillType, label: string, depth: 'Shallow' | 'Standard' | 'Deep') => void;
}

const DEPTH_OPTIONS: Array<'Shallow' | 'Standard' | 'Deep'> = ['Shallow', 'Standard', 'Deep'];

// Rough token estimates per skill by depth (input + output)
const TOKEN_ESTIMATES: Record<'Shallow' | 'Standard' | 'Deep', number> = {
  Shallow: 3000,
  Standard: 6000,
  Deep: 14000,
};

// Approximate cost per 1K tokens (blended input+output) for common models
const COST_PER_1K_TOKENS = 0.008; // ~$0.008 for Claude Sonnet/GPT-4o blended

function estimateCost(skills: SkillRecommendation[]): string {
  const totalTokens = skills.reduce(
    (acc, s) => acc + TOKEN_ESTIMATES[s.depth] + 1500, // +1500 for prompt input
    0
  );
  const cost = (totalTokens / 1000) * COST_PER_1K_TOKENS;
  if (cost < 0.01) return '<$0.01';
  return `$${cost.toFixed(2)}`;
}

const DEPTH_COLORS = {
  Shallow: 'bg-zinc-500/20 text-zinc-400 border-zinc-500/30',
  Standard: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
  Deep: 'bg-purple-500/20 text-purple-400 border-purple-500/30',
};

export default function SkillPlanReviewScreen({
  story,
  plannerResult,
  error,
  onGenerate,
  onBack,
  onToggleSkill,
  onSetDepth,
  customSkills = [],
  onAddSkill,
}: SkillPlanReviewScreenProps) {
  const enabledCount = plannerResult.recommendedSkills.filter((s) => s.enabled).length;
  const totalCount = plannerResult.recommendedSkills.length;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
      if ((e.key === 'Enter' || e.key === 'g') && enabledCount > 0 && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement)) {
        onGenerate();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onBack, onGenerate, enabledCount]);

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-4">
      {/* Analysis Summary */}
      <div className="mx-3 mt-3 bg-theme-card rounded-xl border border-theme p-3">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div>
            <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider mb-1">
              AI Analysis — {story.key}
            </p>
            <p className="text-[11px] text-theme-secondary leading-relaxed">
              {plannerResult.reasoning}
            </p>
          </div>
        </div>

        {/* Tags row */}
        <div className="flex flex-wrap gap-1.5 mt-2">
          {/* Complexity */}
          <span
            className={cn(
              'text-[10px] font-semibold px-1.5 py-0.5 rounded border',
              plannerResult.complexity === 'Low'
                ? 'text-green-400 bg-green-400/10 border-green-400/20'
                : plannerResult.complexity === 'Medium'
                  ? 'text-amber-400 bg-amber-400/10 border-amber-400/20'
                  : 'text-red-400 bg-red-400/10 border-red-400/20'
            )}
          >
            {plannerResult.complexity} complexity
          </span>

          {plannerResult.classification.map((c) => (
            <span
              key={c}
              className="text-[10px] text-blue-400 bg-blue-400/10 border border-blue-400/20 px-1.5 py-0.5 rounded"
            >
              {c}
            </span>
          ))}

          {plannerResult.domains.map((d) => (
            <span
              key={d}
              className="text-[10px] text-theme-muted bg-theme-elevated border border-theme px-1.5 py-0.5 rounded"
            >
              {d}
            </span>
          ))}
        </div>
      </div>

      {/* Skill List */}
      <div className="mx-3 mt-2">
        <div className="flex items-center justify-between mb-2 px-0.5">
          <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">
            Skill Files ({enabledCount}/{totalCount} selected)
          </p>
        </div>

        <div className="space-y-1.5">
          {plannerResult.recommendedSkills.map((skill) => {
            const customDef = customSkills.find((c) => c.id === skill.skill);
            return (
              <SkillCard
                key={skill.skill}
                skill={skill.skill}
                label={customDef?.label}
                depth={skill.depth}
                reason={skill.reason}
                enabled={skill.enabled}
                onToggle={() => onToggleSkill(skill.skill)}
                onSetDepth={(d) => onSetDepth(skill.skill, d)}
              />
            );
          })}
        </div>
      </div>

      {/* Custom Skills */}
      {customSkills.length > 0 && onAddSkill && (
        <div className="mx-3 mt-2">
          <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider mb-2 px-0.5">
            Custom Skills
          </p>
          <div className="flex flex-wrap gap-1.5">
            {customSkills.map((cs) => {
              const alreadyAdded = plannerResult.recommendedSkills.some(
                (s) => s.skill === (cs.id as SkillType)
              );
              return (
                <button
                  key={cs.id}
                  onClick={() => onAddSkill(cs.id as SkillType, cs.label, 'Standard')}
                  title={cs.description}
                  className={cn(
                    'text-[10px] px-2 py-1 rounded-lg border transition-all flex items-center gap-1',
                    alreadyAdded
                      ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-400'
                      : 'bg-theme-card border-theme text-theme-secondary hover:border-indigo-500/40 hover:text-indigo-400'
                  )}
                >
                  <span>{cs.icon || '◆'}</span>
                  {cs.label}
                  {!alreadyAdded && <span className="text-theme-muted">+</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="mx-3 mt-2 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
          <p className="text-[11px] text-red-400">{error}</p>
        </div>
      )}

      {/* Cost Estimate */}
      {enabledCount > 0 && (
        <div className="mx-3 mt-2 px-3 py-1.5 bg-theme-elevated rounded-lg border border-theme">
          <p className="text-[10px] text-theme-muted">
            Estimated cost: ~{estimateCost(plannerResult.recommendedSkills.filter(s => s.enabled))} per provider pricing.
            Tokens vary by depth and story complexity.
          </p>
        </div>
      )}

      {/* Actions */}
      <div className="mx-3 mt-3 flex gap-2">
        <button
          onClick={onBack}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors shrink-0"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M8 10.5L3.5 6.5 8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          onClick={onGenerate}
          disabled={enabledCount === 0}
          className="flex-1 bg-indigo-600 hover:bg-indigo-500 disabled:bg-theme-elevated disabled:text-theme-muted text-white text-xs font-semibold rounded-lg px-4 py-2.5 transition-colors flex items-center justify-center gap-1.5"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M6 1l1.5 3h3l-2.5 2 1 3.5L6 7.5 3 9.5l1-3.5L1.5 4h3z" fill="currentColor" />
          </svg>
          Generate {enabledCount} Skill File{enabledCount !== 1 ? 's' : ''}
        </button>
      </div>
    </div>
  );
}

function SkillCard({
  skill,
  label,
  depth,
  reason,
  enabled,
  onToggle,
  onSetDepth,
}: {
  skill: SkillType;
  label?: string;
  depth: 'Shallow' | 'Standard' | 'Deep';
  reason: string;
  enabled: boolean;
  onToggle: () => void;
  onSetDepth: (d: 'Shallow' | 'Standard' | 'Deep') => void;
}) {
  const displayLabel = SKILL_LABELS[skill] ?? label ?? skill;
  const displayDesc = SKILL_DESCRIPTIONS[skill] ?? reason;

  return (
    <div
      className={cn(
        'rounded-xl border transition-all',
        enabled
          ? 'bg-theme-card border-theme'
          : 'bg-theme-main border-theme-subtle opacity-50'
      )}
    >
      {/* Main row */}
      <div className="flex items-start gap-2.5 p-2.5">
        {/* Checkbox */}
        <button
          onClick={onToggle}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onToggle())}
          aria-pressed={enabled}
          aria-label={`Toggle ${displayLabel}`}
          className={cn(
            'mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1 focus:ring-offset-transparent',
            enabled
              ? 'bg-indigo-600 border-indigo-600'
              : 'border-theme bg-transparent'
          )}
        >
          {enabled && (
            <svg width="9" height="7" viewBox="0 0 9 7" fill="none">
              <path d="M1 3.5L3.5 6L8 1" stroke="white" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 mb-0.5">
            <span className="text-xs font-semibold text-theme-primary">
              {displayLabel}
            </span>
            <span className="text-[10px] font-mono text-theme-muted">.skill.md</span>
          </div>
          <p className="text-[10px] text-theme-muted leading-snug">
            {displayDesc}
          </p>
          {enabled && (
            <p className="text-[10px] text-theme-muted mt-0.5 italic">{reason}</p>
          )}
        </div>
      </div>

      {/* Depth selector (only when enabled) */}
      {enabled && (
        <div className="px-2.5 pb-2.5 flex gap-1">
          {DEPTH_OPTIONS.map((d) => (
            <button
              key={d}
              onClick={() => onSetDepth(d)}
              title={DEPTH_DESCRIPTIONS[d]}
              className={cn(
                'flex-1 text-[10px] font-medium py-1 rounded-md border transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500',
                depth === d
                  ? DEPTH_COLORS[d]
                  : 'text-theme-muted bg-transparent border-theme hover:border-theme hover:text-theme-muted'
              )}
            >
              {d}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
