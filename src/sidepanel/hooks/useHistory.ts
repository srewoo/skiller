import { useState, useEffect, useCallback } from 'react';
import type { HistoryEntry, GeneratedSkillFile } from '../../shared/types';
import { STORAGE_KEYS, MAX_HISTORY_ENTRIES } from '../../shared/constants';

export function useHistory() {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    chrome.storage.local.get(STORAGE_KEYS.HISTORY).then((result) => {
      const stored = result[STORAGE_KEYS.HISTORY] as HistoryEntry[] | undefined;
      if (stored) setEntries(stored);
    });
  }, []);

  const saveEntry = useCallback(
    async (storyKey: string, storyTitle: string, skillFiles: GeneratedSkillFile[]) => {
      const doneFiles = skillFiles.filter((f) => f.status === 'done');
      if (doneFiles.length === 0) return;

      const entry: HistoryEntry = {
        id: `${storyKey}-${Date.now()}`,
        generatedAt: new Date().toISOString(),
        storyKey,
        storyTitle,
        skillFiles: doneFiles,
      };

      const updated = [entry, ...entries].slice(0, MAX_HISTORY_ENTRIES);
      await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: updated });
      setEntries(updated);
    },
    [entries]
  );

  const clearHistory = useCallback(async () => {
    await chrome.storage.local.remove(STORAGE_KEYS.HISTORY);
    setEntries([]);
  }, []);

  return { entries, saveEntry, clearHistory };
}
