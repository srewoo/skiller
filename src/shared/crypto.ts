/**
 * At-rest OBFUSCATION for API keys and PATs — deliberately not called
 * encryption.
 *
 * ── Threat model (read this before trusting it) ───────────────────────────────
 *
 * The AES-GCM key is derived (PBKDF2, 100k iterations) from `chrome.runtime.id`,
 * which is public: it is in the extension's Web Store URL and visible on
 * chrome://extensions. Anyone who can read `chrome.storage.local` off disk can
 * also read the extension ID, so they can re-derive this key and recover every
 * stored secret.
 *
 * WHAT THIS DOES protect against:
 *   - Casual inspection of chrome.storage.local (keys are not sitting in
 *     plaintext next to their provider name).
 *   - A stray settings export, screenshot, or synced-profile dump leaking a
 *     directly usable key.
 *   - Another extension that gains storage read access without knowing this
 *     derivation scheme.
 *
 * WHAT THIS DOES NOT protect against:
 *   - An attacker with local filesystem access to the Chrome profile.
 *   - Malware running as the user.
 *   - Anyone who has read this file.
 *
 * A browser extension has no secure enclave and no server, so there is no key
 * material we can hold that a local attacker cannot also reach. The only real
 * upgrade is a user-supplied passphrase that is never persisted — which costs
 * an unlock prompt on every service-worker restart. Until that exists, this
 * layer is obfuscation, and the function names say so.
 *
 * Treat a leaked profile as a leaked key: rotate at the provider.
 */

const ALGO = 'AES-GCM';
const IV_LENGTH = 12;
const KDF_ITERATIONS = 100_000;

/** Marks a value as produced by this module, version 1. */
const PREFIX = 'skv1:';

let cachedKey: CryptoKey | null = null;

async function getDerivedKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;

  // Public, not secret — see the threat model above.
  const seed = chrome.runtime?.id || 'skiller-default-seed';
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(seed),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  cachedKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode('skiller-salt-v1'),
      iterations: KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: ALGO, length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return cachedKey;
}

/** Thrown when a value carries the skv1: marker but cannot be recovered. */
export class SecretRecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretRecoveryError';
  }
}

/** True if `value` was written by this module (as opposed to legacy plaintext). */
export function isObfuscated(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  // Chunked to avoid blowing the argument limit on large inputs.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/**
 * Obfuscate a secret for storage. Returns a `skv1:`-prefixed string, or '' for
 * empty input. Never throws for empty input.
 */
export async function obfuscateSecret(plaintext: string | undefined | null): Promise<string> {
  if (!plaintext) return '';
  const key = await getDerivedKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encrypted = await crypto.subtle.encrypt(
    { name: ALGO, iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(encrypted), iv.length);
  return PREFIX + toBase64(combined);
}

/**
 * Recover a stored secret.
 *
 * - Empty input returns ''.
 * - A value without the `skv1:` marker is a legacy plaintext key written by an
 *   older version; it is returned as-is so existing installs keep working.
 * - A value WITH the marker that fails to decrypt throws SecretRecoveryError.
 *   It is never returned as-is: handing a corrupt blob to a provider as an API
 *   key produces a confusing 401 and can leak the blob into logs.
 */
export async function deobfuscateSecret(stored: string | undefined | null): Promise<string> {
  if (!stored) return '';
  if (!isObfuscated(stored)) return stored; // legacy plaintext — migrate on next save

  const payload = stored.slice(PREFIX.length);
  let combined: Uint8Array;
  try {
    combined = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
  } catch {
    throw new SecretRecoveryError('Stored secret is not valid base64. Re-enter it in Settings.');
  }
  if (combined.length <= IV_LENGTH) {
    throw new SecretRecoveryError('Stored secret is truncated. Re-enter it in Settings.');
  }

  try {
    const key = await getDerivedKey();
    const decrypted = await crypto.subtle.decrypt(
      { name: ALGO, iv: combined.slice(0, IV_LENGTH) },
      key,
      combined.slice(IV_LENGTH)
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    throw new SecretRecoveryError(
      'Stored secret could not be recovered — it was likely written by a different extension install. Re-enter it in Settings.'
    );
  }
}

/**
 * Recover a secret, returning '' instead of throwing. Use where an unusable
 * key should read as "not configured" rather than break the whole flow.
 */
export async function deobfuscateSecretOrEmpty(stored: string | undefined | null): Promise<string> {
  try {
    return await deobfuscateSecret(stored);
  } catch {
    return '';
  }
}

/** Test-only: drop the memoised key so a new chrome.runtime.id takes effect. */
export function _resetKeyCacheForTests(): void {
  cachedKey = null;
}
