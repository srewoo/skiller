import { useState, useEffect, useCallback } from 'react';
import type { AppSettings } from '../../shared/types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../../shared/constants';
import { obfuscateSecret, deobfuscateSecretOrEmpty } from '../../shared/crypto';

/**
 * A secret that cannot be recovered reads as "not configured" in the UI rather
 * than rendering a corrupt blob into the input field.
 */
async function revealSecrets(stored: AppSettings): Promise<AppSettings> {
  return {
    ...stored,
    anthropicApiKey: await deobfuscateSecretOrEmpty(stored.anthropicApiKey),
    openaiApiKey: await deobfuscateSecretOrEmpty(stored.openaiApiKey),
    geminiApiKey: await deobfuscateSecretOrEmpty(stored.geminiApiKey),
    githubPat: await deobfuscateSecretOrEmpty(stored.githubPat),
    gitlabPat: await deobfuscateSecretOrEmpty(stored.gitlabPat),
  };
}

async function hideSecrets(settings: AppSettings): Promise<AppSettings> {
  return {
    ...settings,
    anthropicApiKey: await obfuscateSecret(settings.anthropicApiKey),
    openaiApiKey: await obfuscateSecret(settings.openaiApiKey),
    geminiApiKey: await obfuscateSecret(settings.geminiApiKey),
    githubPat: await obfuscateSecret(settings.githubPat),
    gitlabPat: await obfuscateSecret(settings.gitlabPat),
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
          const revealed = await revealSecrets({ ...DEFAULT_SETTINGS, ...stored });
          setSettings(revealed);
        }
        setIsLoaded(true);
      })
      .catch(() => setIsLoaded(true));
  }, []);

  const saveSettings = useCallback(async (s: AppSettings): Promise<void> => {
    const hidden = await hideSecrets(s);
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: hidden });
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
