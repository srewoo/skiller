import type { AppScreen } from '../../shared/types';
import { cn } from '../lib/utils';

interface HeaderProps {
  screen: AppScreen;
  storyKey?: string;
  onSettingsClick: () => void;
  onLogoClick: () => void;
}

const SCREEN_LABELS: Partial<Record<AppScreen, string>> = {
  planning: 'Analyzing…',
  generating: 'Generating…',
  settings: 'Settings',
};

export default function Header({
  screen,
  storyKey,
  onSettingsClick,
  onLogoClick,
}: HeaderProps) {
  const subtitle = SCREEN_LABELS[screen] ?? storyKey ?? null;

  return (
    <header className="flex items-center justify-between px-3 py-2 border-b border-theme bg-theme-main sticky top-0 z-10 shrink-0">
      {/* Logo + Name */}
      <button
        onClick={onLogoClick}
        className="flex items-center gap-2 group"
        title="Reset to home"
      >
        <div className="w-6 h-6 rounded-md bg-indigo-600 flex items-center justify-center shrink-0 group-hover:bg-indigo-500 transition-colors">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path
              d="M2 11L5.5 4L7 8L9 5.5L12 11"
              stroke="white"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="7" cy="3" r="1" fill="white" />
          </svg>
        </div>
        <div className="leading-none">
          <div className="text-[11px] font-semibold text-theme-primary tracking-tight">
            skiller
          </div>
          {subtitle && (
            <div
              className={cn(
                'text-[10px] mt-0.5',
                screen === 'planning' || screen === 'generating'
                  ? 'text-amber-400 animate-pulse'
                  : 'text-theme-muted'
              )}
            >
              {subtitle}
            </div>
          )}
        </div>
      </button>

      {/* Actions */}
      <div className="flex items-center gap-1">
        {screen !== 'settings' && (
          <button
            onClick={onSettingsClick}
            className="w-7 h-7 rounded-md flex items-center justify-center text-theme-muted hover:text-theme-primary hover:bg-theme-elevated transition-colors"
            title="Settings"
            aria-label="Open settings"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        )}
      </div>
    </header>
  );
}
