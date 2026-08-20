/**
 * Covers at-rest obfuscation of API keys: round-trip, the skv1: marker, legacy
 * plaintext migration, and the no-silent-garbage rule on recovery failure.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  obfuscateSecret,
  deobfuscateSecret,
  deobfuscateSecretOrEmpty,
  isObfuscated,
  SecretRecoveryError,
  _resetKeyCacheForTests,
} from '../src/shared/crypto';

function setExtensionId(id: string): void {
  (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { id } };
  _resetKeyCacheForTests();
}

beforeEach(() => setExtensionId('test-extension-id'));
afterEach(() => { _resetKeyCacheForTests(); vi.unstubAllGlobals(); });

describe('obfuscateSecret / deobfuscateSecret', () => {
  it('round-trips a secret', async () => {
    const key = 'sk-ant-api03-abcdef1234567890abcdef';
    expect(await deobfuscateSecret(await obfuscateSecret(key))).toBe(key);
  });

  it('marks output with the skv1: version prefix', async () => {
    const stored = await obfuscateSecret('hunter2');
    expect(stored.startsWith('skv1:')).toBe(true);
    expect(isObfuscated(stored)).toBe(true);
  });

  it('never stores the plaintext inside the stored value', async () => {
    const stored = await obfuscateSecret('sk-ant-super-secret-value');
    expect(stored).not.toContain('super-secret');
  });

  it('produces a different blob each time (random IV)', async () => {
    const a = await obfuscateSecret('same-input');
    const b = await obfuscateSecret('same-input');
    expect(a).not.toBe(b);
    expect(await deobfuscateSecret(a)).toBe(await deobfuscateSecret(b));
  });

  it('round-trips unicode and long values', async () => {
    const value = '🔐 ключ '.repeat(500);
    expect(await deobfuscateSecret(await obfuscateSecret(value))).toBe(value);
  });

  it.each([['', ''], [undefined, ''], [null, '']])(
    'treats %p as empty',
    async (input, expected) => {
      expect(await obfuscateSecret(input as string)).toBe(expected);
      expect(await deobfuscateSecret(input as string)).toBe(expected);
    }
  );
});

describe('legacy plaintext migration', () => {
  it('returns an unprefixed value as-is', async () => {
    expect(await deobfuscateSecret('sk-ant-legacy-plaintext-key')).toBe('sk-ant-legacy-plaintext-key');
  });

  it('does not classify legacy plaintext as obfuscated', () => {
    expect(isObfuscated('sk-ant-legacy')).toBe(false);
    expect(isObfuscated(undefined)).toBe(false);
  });
});

// The original bug: decryptValue swallowed every failure and returned the
// ciphertext, so a corrupt blob was sent to the provider as an API key.
describe('recovery failure is never silently returned', () => {
  it('throws on a marked value that is not valid base64', async () => {
    await expect(deobfuscateSecret('skv1:not!!base64!!')).rejects.toBeInstanceOf(SecretRecoveryError);
  });

  it('throws on a marked value shorter than the IV', async () => {
    await expect(deobfuscateSecret('skv1:AAAA')).rejects.toThrow(/truncated/);
  });

  it('throws when the blob was written by a different extension install', async () => {
    const stored = await obfuscateSecret('my-key');
    setExtensionId('a-different-extension-id');
    await expect(deobfuscateSecret(stored)).rejects.toThrow(/different extension install/);
  });

  it('never returns the raw ciphertext as the recovered value', async () => {
    const stored = await obfuscateSecret('my-key');
    setExtensionId('another-id');
    const recovered = await deobfuscateSecretOrEmpty(stored);
    expect(recovered).not.toBe(stored);
    expect(recovered).toBe('');
  });
});

describe('deobfuscateSecretOrEmpty', () => {
  it('returns the secret when recovery succeeds', async () => {
    expect(await deobfuscateSecretOrEmpty(await obfuscateSecret('abc'))).toBe('abc');
  });

  it('reads as "not configured" instead of throwing', async () => {
    expect(await deobfuscateSecretOrEmpty('skv1:garbage')).toBe('');
  });
});
