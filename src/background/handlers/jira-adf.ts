// ─── Atlassian Document Format → plain text ──────────────────────────────────

export type ADF = { content?: Array<{ content?: Array<{ text?: string }> }> } | string | undefined;

/** Walk an ADF tree and join every text node. Also accepts a plain string. */
export function extractTextFromADF(adf: ADF): string {
  if (!adf) return '';
  if (typeof adf === 'string') return adf;

  const texts: string[] = [];
  function walk(node: unknown): void {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (typeof n.text === 'string') texts.push(n.text);
    if (Array.isArray(n.content)) n.content.forEach(walk);
  }
  walk(adf);
  return texts.join('\n');
}

/** Strip Confluence storage-format markup down to readable text. */
export function stripStorageMarkup(html: string): string {
  return html
    .replace(/<ac:structured-macro[^>]*\bac:name="(?:code|noformat)"[\s\S]*?<\/ac:structured-macro>/g, ' [code block] ')
    .replace(/<\/(?:p|li|tr|h[1-6]|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cap a text block, marking it so the model knows content was cut. */
export function capText(text: string, maxChars: number): string {
  const t = text.trim();
  return t.length > maxChars ? t.slice(0, maxChars) + '… [truncated]' : t;
}

/**
 * Jira issue keys only. Guards the JQL and REST paths we interpolate into —
 * the key originates in a DOM scrape, so it is untrusted input.
 */
export function isValidIssueKey(key: string | undefined | null): boolean {
  return typeof key === 'string' && /^[A-Z][A-Z0-9_]{0,19}-\d{1,10}$/.test(key);
}
