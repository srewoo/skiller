interface IdleScreenProps {
  onRefresh: () => void;
  onManualEntry: () => void;
  onHistory?: () => void;
}

export default function IdleScreen({ onRefresh, onManualEntry, onHistory }: IdleScreenProps) {
  return (
    <div className="flex flex-col items-center justify-center h-full px-6 py-12 text-center animate-fade-in">
      {/* Illustration */}
      <div className="w-16 h-16 rounded-2xl bg-theme-card border border-theme flex items-center justify-center mb-5">
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
          <rect x="4" y="6" width="24" height="20" rx="3" stroke="currentColor" className="text-theme-muted" strokeWidth="1.5" />
          <path d="M8 12h16M8 16h10M8 20h12" stroke="currentColor" className="text-theme-muted" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="24" cy="22" r="5" fill="#6366f1" />
          <path d="M22 22l1.5 1.5L26.5 20" stroke="white" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>

      <h2 className="text-sm font-semibold text-theme-primary mb-2">
        No story detected
      </h2>
      <p className="text-xs text-theme-muted leading-relaxed max-w-[240px] mb-6">
        Navigate to a{' '}
        <span className="text-theme-secondary">Jira issue</span>,{' '}
        <span className="text-theme-secondary">GitHub PR / issue</span>, or{' '}
        <span className="text-theme-secondary">GitLab MR</span> to get started.
      </p>

      {/* Steps */}
      <div className="w-full max-w-[260px] space-y-2 mb-8">
        {[
          { num: '1', label: 'Open a Jira, GitHub, or GitLab page' },
          { num: '2', label: 'skiller detects it automatically' },
          { num: '3', label: 'Generate agent-ready skill files' },
        ].map((step) => (
          <div
            key={step.num}
            className="flex items-center gap-3 bg-theme-card rounded-lg px-3 py-2 border border-theme"
          >
            <span className="w-5 h-5 rounded-full bg-theme-elevated text-[10px] font-bold text-theme-muted flex items-center justify-center shrink-0">
              {step.num}
            </span>
            <span className="text-xs text-theme-secondary">{step.label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col items-center gap-2">
        <button
          onClick={onRefresh}
          className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 transition-colors flex items-center gap-1.5"
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
            <path
              d="M1 5.5A4.5 4.5 0 0 1 9.5 3M10 5.5A4.5 4.5 0 0 1 1.5 8"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
            <path d="M9.5 1v2h-2M1.5 10V8h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Check current tab
        </button>
        <button
          onClick={onManualEntry}
          className="text-xs text-theme-muted hover:text-theme-secondary transition-colors flex items-center gap-1.5"
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
            <rect x="1" y="1.5" width="9" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M3.5 4.5h4M3.5 6.5h2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          Generate from text
        </button>
        {onHistory && (
          <button
            onClick={onHistory}
            className="text-xs text-theme-muted hover:text-theme-secondary transition-colors flex items-center gap-1.5"
          >
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
              <path d="M5.5 2v3.5l2.5 1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              <circle cx="5.5" cy="5.5" r="4" stroke="currentColor" strokeWidth="1.2" />
            </svg>
            View history
          </button>
        )}
      </div>
    </div>
  );
}
