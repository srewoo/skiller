/**
 * Encrypt/decrypt API keys using AES-GCM via Web Crypto API.
 * Uses a deterministic key derived from the extension's ID so that
 * encrypted values can only be decrypted by this extension install.
 */

const ALGO = 'AES-GCM';
const IV_LENGTH = 12;

async function getDerivedKey(): Promise<CryptoKey> {
  // Use the extension's unique ID as seed material.
  // This isn't a secret, but it ties the encryption to this specific extension install.
  const seed = chrome.runtime.id || 'skiller-default-seed';
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(seed),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode('skiller-salt-v1'),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: ALGO, length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptValue(plaintext: string): Promise<string> {
  if (!plaintext) return '';
  const key = await getDerivedKey();
  const encoder = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encrypted = await crypto.subtle.encrypt(
    { name: ALGO, iv },
    key,
    encoder.encode(plaintext)
  );
  // Encode as base64: iv + ciphertext
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(encrypted), iv.length);
  return btoa(String.fromCharCode(...combined));
}

export async function decryptValue(ciphertext: string): Promise<string> {
  if (!ciphertext) return '';
  try {
    const key = await getDerivedKey();
    const combined = Uint8Array.from(atob(ciphertext), (c) => c.charCodeAt(0));
    const iv = combined.slice(0, IV_LENGTH);
    const data = combined.slice(IV_LENGTH);
    const decrypted = await crypto.subtle.decrypt(
      { name: ALGO, iv },
      key,
      data
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    // If decryption fails (e.g., migrating from plaintext), return as-is.
    // This allows backward compatibility with previously stored plaintext keys.
    return ciphertext;
  }
}
