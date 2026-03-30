import type { JiraStoryContext } from '../../shared/types';

interface PlanningScreenProps {
  story: JiraStoryContext;
  onCancel: () => void;
}

const STEPS = [
  { label: 'Parsing story context' },
  { label: 'Classifying issue type' },
  { label: 'Assessing complexity' },
  { label: 'Selecting skill files' },
  { label: 'Calibrating depth' },
];

export default function PlanningScreen({ story, onCancel }: PlanningScreenProps) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 animate-fade-in">
      {/* Spinner */}
      <div className="relative w-14 h-14 mb-6">
        <div className="absolute inset-0 rounded-full border-2 border-theme" />
        <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-indigo-500 animate-spin" />
        <div
          className="absolute inset-2 rounded-full border border-transparent border-t-indigo-400/40 animate-spin"
          style={{ animationDuration: '1.5s' }}
        />
        <div className="absolute inset-0 flex items-center justify-center">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M3 8h10M8 3l5 5-5 5" stroke="#6366f1" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      </div>

      <h3 className="text-sm font-semibold text-theme-primary mb-1">
        Analyzing Story
      </h3>
      <p className="text-[11px] text-theme-muted mb-6 font-mono">
        {story.key} — {story.title.slice(0, 30)}{story.title.length > 30 ? '…' : ''}
      </p>

      {/* Step progress */}
      <div className="w-full max-w-[260px] space-y-2">
        {STEPS.map((step, i) => (
          <div key={step.label} className="flex items-center gap-2.5">
            <StepIndicator index={i} />
            <span className="text-[11px] text-theme-secondary">{step.label}</span>
          </div>
        ))}
      </div>

      <p className="text-[10px] text-theme-muted mt-8 mb-4">
        Powered by AI — usually under 10s
      </p>

      <button
        onClick={onCancel}
        className="text-[11px] text-theme-muted hover:text-red-500 dark:hover:text-red-400 transition-colors flex items-center gap-1.5"
        aria-label="Cancel analysis"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
          <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
        Cancel
      </button>
    </div>
  );
}

function StepIndicator({ index }: { index: number }) {
  return (
    <div
      className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
      style={{
        animation: `pulse 1.5s ease-in-out ${index * 0.3}s infinite`,
        borderWidth: '1px',
        borderStyle: 'solid',
        borderColor: '#6366f1',
        background: 'rgba(99,102,241,0.15)',
      }}
    >
      <div
        className="w-1.5 h-1.5 rounded-full bg-indigo-500"
        style={{ animation: `ping 1.5s ease-in-out ${index * 0.3}s infinite` }}
      />
    </div>
  );
}
