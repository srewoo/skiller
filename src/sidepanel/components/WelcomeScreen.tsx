interface WelcomeScreenProps {
  onGoToSettings: () => void;
}

export default function WelcomeScreen({ onGoToSettings }: WelcomeScreenProps) {
  return (
    <div className="flex flex-col items-center justify-center h-full px-6 py-10 text-center animate-fade-in">
      {/* Logo */}
      <div className="w-16 h-16 rounded-2xl bg-indigo-600 flex items-center justify-center mb-5 shadow-lg">
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
          <path
            d="M6 24L12 10L16 18L20 13L26 24"
            stroke="white"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16" cy="7" r="2.5" fill="white" />
        </svg>
      </div>

      <h2 className="text-base font-bold text-theme-primary mb-1">
        Welcome to skiller
      </h2>
      <p className="text-xs text-theme-muted leading-relaxed max-w-[240px] mb-8">
        Generate agent-ready QA skill files from Jira stories in seconds. Set up your API key to get started.
      </p>

      {/* Steps */}
      <div className="w-full max-w-[270px] space-y-2 mb-8">
        {[
          { icon: '⚙', label: 'Configure your Anthropic or OpenAI API key' },
          { icon: '🔍', label: 'Open any Jira story on atlassian.net' },
          { icon: '✨', label: 'Generate structured QA skill files instantly' },
        ].map((step, i) => (
          <div
            key={i}
            className="flex items-center gap-3 bg-theme-card rounded-lg px-3 py-2.5 border border-theme text-left"
          >
            <span className="text-base shrink-0">{step.icon}</span>
            <span className="text-xs text-theme-secondary leading-snug">{step.label}</span>
          </div>
        ))}
      </div>

      <button
        onClick={onGoToSettings}
        className="w-full max-w-[270px] bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold rounded-xl px-6 py-3 transition-colors flex items-center justify-center gap-2"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
        Set Up API Key
      </button>

      <p className="text-[10px] text-theme-muted mt-4">
        Your API key is stored locally and never shared.
      </p>
    </div>
  );
}
