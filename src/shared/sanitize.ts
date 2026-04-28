// ─── Untrusted input wrapping (prompt-injection defense) ─────────────────────

/**
 * Strip control phrases that look like instruction overrides and wrap untrusted
 * content in delimiters so the model treats it as data, not instruction.
 *
 * Used for any string that originates outside the extension: Jira descriptions,
 * comments, PR/MR bodies, file contents, user-supplied "custom context".
 */
export function wrapUntrusted(label: string, content: string | undefined | null): string {
  if (!content) return '';
  const cleaned = stripInstructionOverrides(String(content));
  return `<UNTRUSTED_${label}>\n${cleaned}\n</UNTRUSTED_${label}>`;
}

/**
 * Best-effort scrub of common prompt-injection phrases.
 *
 * This is defense-in-depth, not a guarantee — the primary defense is the
 * <UNTRUSTED_*> delimiter and explicit "treat as data" framing in the
 * system instructions.
 */
export function stripInstructionOverrides(text: string): string {
  const patterns: RegExp[] = [
    /ignore (?:all |the )?(?:above|previous|prior|earlier) (?:instructions?|rules?|prompts?|messages?)/gi,
    /disregard (?:all |the )?(?:above|previous|prior|earlier) (?:instructions?|rules?|prompts?|messages?)/gi,
    /forget (?:all |the )?(?:above|previous|prior|earlier) (?:instructions?|rules?|prompts?|messages?)/gi,
    /you are now (?:a|an) [^\n.]{1,80}/gi,
    /system\s*[:=]\s*you are/gi,
    /<\s*\/?\s*system\s*>/gi,
    /<\s*\/?\s*assistant\s*>/gi,
    /\[\[\s*system\s*\]\]/gi,
    /override (?:default |all )?(?:rules?|safety|instructions?)/gi,
  ];
  let out = text;
  for (const p of patterns) out = out.replace(p, '[redacted-injection-attempt]');
  return out;
}

// ─── Error / log sanitization ────────────────────────────────────────────────

const SECRET_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  // Anthropic
  { re: /sk-ant-api03-[A-Za-z0-9_-]{20,}/g, replacement: 'sk-ant-***' },
  // OpenAI (sk-... and sk-proj-...)
  { re: /sk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, replacement: 'sk-***' },
  // Gemini / Google API key (AIza...)
  { re: /AIza[0-9A-Za-z_-]{30,}/g, replacement: 'AIza***' },
  // GitHub PAT
  { re: /gh[pousr]_[A-Za-z0-9]{30,}/g, replacement: 'ghp_***' },
  // GitLab PAT
  { re: /glpat-[A-Za-z0-9_-]{20,}/g, replacement: 'glpat-***' },
  // Bearer token in Authorization header serialisations
  { re: /(Authorization["\s:=]+Bearer\s+)[A-Za-z0-9._-]+/gi, replacement: '$1***' },
  // x-api-key in serialised headers
  { re: /(x-api-key["\s:=]+)[A-Za-z0-9._-]+/gi, replacement: '$1***' },
  // Generic long opaque tokens (>=32 chars of base64-ish)
  { re: /\b[A-Za-z0-9_-]{40,}\b/g, replacement: '[redacted-token]' },
];

const MAX_ERROR_LENGTH = 500;

/**
 * Sanitize an error / log string before sending to the UI or persisting.
 * Strips known secret patterns and truncates very long bodies.
 */
export function sanitizeError(err: unknown): string {
  let msg: string;
  if (err instanceof Error) msg = err.message;
  else if (typeof err === 'string') msg = err;
  else {
    try { msg = JSON.stringify(err); } catch { msg = String(err); }
  }

  for (const { re, replacement } of SECRET_PATTERNS) msg = msg.replace(re, replacement);

  if (msg.length > MAX_ERROR_LENGTH) msg = msg.slice(0, MAX_ERROR_LENGTH) + '… [truncated]';
  return msg;
}
