import { useState, useEffect, useCallback } from 'react';
import type { AppSettings } from '../../shared/types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../../shared/constants';
import { encryptValue, decryptValue } from '../../shared/crypto';

async function decryptSettings(stored: AppSettings): Promise<AppSettings> {
  return {
    ...stored,
    anthropicApiKey: await decryptValue(stored.anthropicApiKey),
    openaiApiKey: await decryptValue(stored.openaiApiKey),
    geminiApiKey: await decryptValue(stored.geminiApiKey ?? ''),
    githubPat: await decryptValue(stored.githubPat ?? ''),
    gitlabPat: await decryptValue(stored.gitlabPat ?? ''),
  };
}

async function encryptSettings(settings: AppSettings): Promise<AppSettings> {
  return {
    ...settings,
    anthropicApiKey: await encryptValue(settings.anthropicApiKey),
    openaiApiKey: await encryptValue(settings.openaiApiKey),
    geminiApiKey: await encryptValue(settings.geminiApiKey),
    githubPat: await encryptValue(settings.githubPat),
    gitlabPat: await encryptValue(settings.gitlabPat),
  };
}

export function useSettings(): {
  settings: AppSettings;
  saveSettings: (s: AppSettings) => Promise<void>;
  isLoaded: boolean;
} {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    chrome.storage.local
      .get(STORAGE_KEYS.SETTINGS)
      .then(async (result) => {
        const stored = result[STORAGE_KEYS.SETTINGS] as AppSettings | undefined;
        if (stored) {
          const decrypted = await decryptSettings({ ...DEFAULT_SETTINGS, ...stored });
          setSettings(decrypted);
        }
        setIsLoaded(true);
      })
      .catch(() => setIsLoaded(true));
  }, []);

  const saveSettings = useCallback(async (s: AppSettings): Promise<void> => {
    const encrypted = await encryptSettings(s);
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: encrypted });
    setSettings(s); // Keep plaintext in memory for UI
  }, []);

  return { settings, saveSettings, isLoaded };
}

export function useStorageValue<T>(
  key: string,
  defaultValue: T
): [T, (val: T) => Promise<void>] {
  const [value, setValue] = useState<T>(defaultValue);

  useEffect(() => {
    chrome.storage.local.get(key).then((result) => {
      if (result[key] !== undefined) {
        setValue(result[key] as T);
      }
    });
  }, [key]);

  const store = useCallback(
    async (val: T): Promise<void> => {
      await chrome.storage.local.set({ [key]: val });
      setValue(val);
    },
    [key]
  );

  return [value, store];
}
