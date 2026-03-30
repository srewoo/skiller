import { useState } from 'react';
import type { JiraStoryContext } from '../../shared/types';

interface ManualInputScreenProps {
  onSubmit: (story: JiraStoryContext) => void;
  onBack: () => void;
}

export default function ManualInputScreen({ onSubmit, onBack }: ManualInputScreenProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = () => {
    if (!text.trim()) {
      setError('Enter some text to generate skill files from.');
      return;
    }

    const firstLine = text.trim().split('\n')[0].slice(0, 80).trim();

    onSubmit({
      key: 'INPUT',
      title: firstLine || 'Custom Input',
      type: 'Story',
      description: text.trim(),
      acceptanceCriteria: '',
      labels: [],
      url: '',
    });
  };

  return (
    <div className="flex flex-col gap-0 animate-slide-up pb-6">
      <div className="mx-3 mt-3 bg-theme-card rounded-xl border border-theme p-3 space-y-3">
        <p className="text-[10px] font-semibold text-theme-muted uppercase tracking-wider">
          Generate from text
        </p>
        <p className="text-[11px] text-theme-muted leading-relaxed">
          Describe what you want to test — a feature, bug, API endpoint, user flow, or any requirement.
        </p>
        <div>
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setError(''); }}
            placeholder="e.g. Users can reset their password via email. The reset link expires after 15 minutes. The new password must be at least 8 characters and contain a number..."
            rows={10}
            className="resize-none w-full"
            autoFocus
          />
          {error && <p className="text-[10px] text-red-400 mt-0.5">{error}</p>}
        </div>
      </div>

      <div className="mx-3 mt-3 flex gap-2">
        <button
          onClick={onBack}
          className="w-9 h-9 rounded-lg border border-theme bg-theme-card hover:bg-theme-elevated text-theme-muted hover:text-theme-primary flex items-center justify-center transition-colors shrink-0"
          aria-label="Go back"
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <path d="M8 10.5L3.5 6.5 8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          onClick={handleSubmit}
          className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg px-4 py-2.5 transition-colors"
        >
          Generate Skill Files
        </button>
      </div>
    </div>
  );
}
