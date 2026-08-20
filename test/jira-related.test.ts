/**
 * Covers the related-context fetchers: child work items (incl. the
 * search/jql → search fallback), the parent/Epic, hydrated linked issues,
 * and Confluence pages reached via remotelink.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  fetchChildWorkItems,
  fetchParentIssue,
  hydrateLinkedIssues,
  fetchConfluencePages,
  fetchRemoteContext,
  extractConfluencePageId,
  LIMITS,
} from '../src/background/handlers/jira-related';
import { stripStorageMarkup, isValidIssueKey, capText } from '../src/background/handlers/jira-adf';

const ORIGIN = 'https://acme.atlassian.net';

let urls: string[];

function adf(text: string) {
  return { content: [{ content: [{ text }] }] };
}

function stub(handler: (url: string) => unknown | 'FAIL'): void {
  vi.stubGlobal('fetch', (url: string) => {
    urls.push(url);
    const body = handler(url);
    if (body === 'FAIL') return Promise.resolve(new Response('nope', { status: 404 }));
    return Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
  });
}

beforeEach(() => { urls = []; });
afterEach(() => vi.unstubAllGlobals());

describe('isValidIssueKey — guards interpolated JQL and REST paths', () => {
  it.each([['RE-11256', true], ['PROJ-1', true], ['AB_C-99', true]])(
    'accepts %s',
    (key, expected) => expect(isValidIssueKey(key as string)).toBe(expected)
  );

  it.each([
    ['RE-11256" OR key != "x', 'a JQL break-out attempt'],
    ['../../admin', 'a path traversal attempt'],
    ['lowercase-1', 'a lowercase project'],
    ['NOPE', 'a key with no number'],
    ['', 'an empty key'],
  ])('rejects %s (%s)', (key) => expect(isValidIssueKey(key)).toBe(false));

  it('makes an injection attempt issue zero requests', async () => {
    stub(() => ({ issues: [] }));
    expect(await fetchChildWorkItems(ORIGIN, 'X-1" OR key != "y')).toEqual([]);
    expect(await fetchParentIssue(ORIGIN, '../admin')).toBeUndefined();
    expect(await fetchConfluencePages(ORIGIN, 'bad key')).toEqual([]);
    expect(urls).toHaveLength(0);
  });
});

describe('fetchChildWorkItems', () => {
  const children = {
    issues: [
      { key: 'RE-1', fields: { summary: 'Left nav panel', status: { name: 'Done' }, issuetype: { name: 'Sub-task' }, description: adf('Render the panel') } },
      { key: 'RE-2', fields: { summary: 'Session list', status: { name: 'In Testing' }, issuetype: { name: 'Sub-task' } } },
    ],
  };

  it('returns children with descriptions attached under a meta header', async () => {
    stub(() => children);
    const result = await fetchChildWorkItems(ORIGIN, 'RE-11256');
    expect(result[0]).toBe('RE-1: Left nav panel (Sub-task, Done)\nRender the panel');
    expect(result[1]).toBe('RE-2: Session list (Sub-task, In Testing)');
  });

  it('queries both the modern parent and the legacy Epic Link field', async () => {
    stub(() => children);
    await fetchChildWorkItems(ORIGIN, 'RE-11256');
    const jql = new URL(urls[0]).searchParams.get('jql');
    expect(jql).toContain('parent = RE-11256 OR "Epic Link" = RE-11256');
  });

  // The deprecated GET /rest/api/3/search was silently returning [].
  it('prefers /search/jql and falls back to /search', async () => {
    stub((url) => (url.includes('/search/jql') ? 'FAIL' : children));
    const result = await fetchChildWorkItems(ORIGIN, 'RE-11256');
    expect(urls[0]).toContain('/rest/api/3/search/jql?');
    expect(urls[1]).toContain('/rest/api/3/search?');
    expect(result).toHaveLength(2);
  });

  it('returns [] when both endpoints are gone', async () => {
    stub(() => 'FAIL');
    expect(await fetchChildWorkItems(ORIGIN, 'RE-11256')).toEqual([]);
  });

  it('caps each child description', async () => {
    stub(() => ({ issues: [{ key: 'RE-1', fields: { summary: 's', description: adf('x'.repeat(5000)) } }] }));
    const [child] = await fetchChildWorkItems(ORIGIN, 'RE-11256');
    expect(child).toContain('… [truncated]');
    expect(child.length).toBeLessThan(LIMITS.childDescChars + 100);
  });
});

describe('fetchParentIssue', () => {
  it('returns the parent header plus its description', async () => {
    stub(() => ({ key: 'RE-900', fields: { summary: 'Seller Copilot', issuetype: { name: 'Epic' }, status: { name: 'In Progress' }, description: adf('Chat across deals') } }));
    expect(await fetchParentIssue(ORIGIN, 'RE-900')).toBe(
      'RE-900: Seller Copilot (Epic, In Progress)\nChat across deals'
    );
  });

  it('requests the description field', async () => {
    stub(() => ({ fields: { summary: 'x' } }));
    await fetchParentIssue(ORIGIN, 'RE-900');
    expect(urls[0]).toContain('/rest/api/3/issue/RE-900?fields=summary,status,issuetype,description');
  });

  it('returns undefined when the parent is unreadable', async () => {
    stub(() => 'FAIL');
    expect(await fetchParentIssue(ORIGIN, 'RE-900')).toBeUndefined();
  });
});

describe('hydrateLinkedIssues', () => {
  it('replaces a title-only line with the full description', async () => {
    stub(() => ({ fields: { summary: 'Rate limiting', issuetype: { name: 'Story' }, status: { name: 'Done' }, description: adf('Throttle at 100 rps') } }));
    const result = await hydrateLinkedIssues(ORIGIN, ['RE-88: Rate limiting']);
    expect(result).toEqual(['RE-88: Rate limiting (Story, Done)\nThrottle at 100 rps']);
  });

  it('keeps the original line when the linked issue has no description', async () => {
    stub(() => ({ fields: { summary: 'Rate limiting' } }));
    expect(await hydrateLinkedIssues(ORIGIN, ['RE-88: Rate limiting'])).toEqual(['RE-88: Rate limiting']);
  });

  it('keeps the original line when the fetch fails', async () => {
    stub(() => 'FAIL');
    expect(await hydrateLinkedIssues(ORIGIN, ['RE-88: Rate limiting'])).toEqual(['RE-88: Rate limiting']);
  });

  it('hydrates up to the cap and preserves the remainder as titles', async () => {
    stub(() => ({ fields: { summary: 's', description: adf('body') } }));
    const links = Array.from({ length: LIMITS.maxLinkedHydrated + 3 }, (_, i) => `RE-${i + 1}: link ${i + 1}`);
    const result = await hydrateLinkedIssues(ORIGIN, links);

    expect(result).toHaveLength(links.length);
    expect(urls).toHaveLength(LIMITS.maxLinkedHydrated);
    expect(result.filter((r) => r.includes('body'))).toHaveLength(LIMITS.maxLinkedHydrated);
    expect(result[result.length - 1]).toBe(`RE-${links.length}: link ${links.length}`);
  });

  it('returns [] for no links without calling out', async () => {
    stub(() => ({}));
    expect(await hydrateLinkedIssues(ORIGIN, [])).toEqual([]);
    expect(urls).toHaveLength(0);
  });
});

describe('extractConfluencePageId', () => {
  it.each([
    ['https://acme.atlassian.net/wiki/spaces/ENG/pages/123456/Spec', '123456'],
    ['https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=789', '789'],
    ['https://acme.atlassian.net/wiki/spaces/ENG/overview', null],
  ])('%s → %s', (url, expected) => expect(extractConfluencePageId(url)).toBe(expected));
});

describe('fetchConfluencePages', () => {
  const remoteLinks = [
    { object: { url: `${ORIGIN}/wiki/spaces/ENG/pages/123456/Chat+Spec`, title: 'Chat Spec' }, application: { type: 'com.atlassian.confluence' } },
    { object: { url: 'https://example.com/other', title: 'Unrelated' } },
  ];

  it('reads the page body and strips storage markup', async () => {
    stub((url) => {
      if (url.includes('/remotelink')) return remoteLinks;
      return { title: 'Chat Spec', body: { storage: { value: '<p>Sessions are <strong>ordered</strong> by recency.</p>' } } };
    });
    const pages = await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('Chat Spec');
    expect(pages[0]).toContain('Sessions are ordered by recency.');
    expect(pages[0]).not.toContain('<strong>');
  });

  it('ignores non-Confluence remote links', async () => {
    stub((url) => (url.includes('/remotelink') ? remoteLinks : { body: { storage: { value: '<p>x</p>' } } }));
    await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(urls.filter((u) => u.includes('/wiki/rest/api/content/'))).toHaveLength(1);
  });

  it('falls back to title + url when the page id is not resolvable', async () => {
    stub((url) =>
      url.includes('/remotelink')
        ? [{ object: { url: `${ORIGIN}/wiki/spaces/ENG/overview`, title: 'ENG Space' } }]
        : 'FAIL'
    );
    const pages = await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(pages[0]).toBe(`ENG Space\n${ORIGIN}/wiki/spaces/ENG/overview`);
    expect(urls).toHaveLength(1); // no content fetch attempted
  });

  it('falls back to title + url when the body is unreadable', async () => {
    stub((url) => (url.includes('/remotelink') ? remoteLinks : 'FAIL'));
    const pages = await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(pages[0]).toBe(`Chat Spec\n${ORIGIN}/wiki/spaces/ENG/pages/123456/Chat+Spec`);
  });

  it('returns [] when the issue has no remote links', async () => {
    stub(() => []);
    expect(await fetchConfluencePages(ORIGIN, 'RE-11256')).toEqual([]);
  });

  it('caps the number of pages fetched', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      object: { url: `${ORIGIN}/wiki/spaces/ENG/pages/${i}/P`, title: `P${i}` },
    }));
    stub((url) => (url.includes('/remotelink') ? many : { body: { storage: { value: '<p>x</p>' } } }));
    const pages = await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(pages).toHaveLength(LIMITS.maxConfluencePages);
  });

  it('caps a long page body', async () => {
    stub((url) =>
      url.includes('/remotelink') ? remoteLinks : { body: { storage: { value: `<p>${'x'.repeat(9000)}</p>` } } }
    );
    const [page] = await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(page).toContain('… [truncated]');
    expect(page.length).toBeLessThan(LIMITS.confluenceChars + 200);
  });
});

describe('stripStorageMarkup / capText', () => {
  it('turns block tags into newlines and decodes entities', () => {
    expect(stripStorageMarkup('<p>a &amp; b</p><p>c</p>')).toBe('a & b\nc');
  });

  it('collapses a code macro to a marker rather than dumping it', () => {
    const html = '<p>before</p><ac:structured-macro ac:name="code"><ac:plain-text-body>secret</ac:plain-text-body></ac:structured-macro><p>after</p>';
    const out = stripStorageMarkup(html);
    expect(out).toContain('[code block]');
    expect(out).not.toContain('secret');
  });

  it('marks capped text so the model knows content was cut', () => {
    expect(capText('abcdef', 3)).toBe('abc… [truncated]');
    expect(capText('  abc  ', 10)).toBe('abc');
  });
});

// ─── Remote links other than Confluence ─────────────────────────────────────
//
// These used to be discarded: isConfluenceLink kept only /wiki/ URLs, so a
// deliberately-attached PR or design link vanished without trace.

describe('fetchRemoteContext — non-Confluence remote links', () => {
  const MIXED = [
    { object: { url: `${ORIGIN}/wiki/spaces/ENG/pages/12345/Spec`, title: 'Spec page' } },
    { object: { url: 'https://github.com/acme/api/pull/412', title: 'feat: dispatch transcripts' } },
    { object: { url: 'https://gitlab.com/acme/web/-/merge_requests/88', title: 'MR 88' } },
    { object: { url: 'https://www.figma.com/design/abc/Call-AI', title: 'Call AI — Debrief' } },
  ];

  function stubMixed(links: unknown = MIXED) {
    stub((url) =>
      url.includes('/remotelink') ? links : { title: 'Spec page', body: { storage: { value: '<p>body</p>' } } }
    );
  }

  it('keeps a GitHub PR link as title and URL', async () => {
    stubMixed();
    const { remoteLinks } = await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(remoteLinks).toContain('feat: dispatch transcripts — https://github.com/acme/api/pull/412');
  });

  it('keeps GitLab MR and Figma links too', async () => {
    stubMixed();
    const { remoteLinks } = await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(remoteLinks).toContain('MR 88 — https://gitlab.com/acme/web/-/merge_requests/88');
    expect(remoteLinks).toContain('Call AI — Debrief — https://www.figma.com/design/abc/Call-AI');
  });

  it('does not duplicate the Confluence page into remoteLinks', async () => {
    stubMixed();
    const { confluencePages, remoteLinks } = await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(confluencePages).toHaveLength(1);
    expect(remoteLinks.some((l) => l.includes('/wiki/'))).toBe(false);
  });

  it('never fetches the non-Confluence URLs', async () => {
    stubMixed();
    await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(urls.some((u) => u.includes('github.com'))).toBe(false);
    expect(urls.some((u) => u.includes('gitlab.com'))).toBe(false);
    expect(urls.some((u) => u.includes('figma.com'))).toBe(false);
  });

  it('issues exactly one remotelink request for both outputs', async () => {
    stubMixed();
    await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(urls.filter((u) => u.includes('/remotelink'))).toHaveLength(1);
  });

  it('falls back to the application name when no title is set', async () => {
    stubMixed([{ object: { url: 'https://ci.acme.dev/job/9' }, application: { name: 'Jenkins' } }]);
    const { remoteLinks } = await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(remoteLinks).toEqual(['Jenkins — https://ci.acme.dev/job/9']);
  });

  it('drops a link with neither title nor application name', async () => {
    stubMixed([{ object: {} }]);
    const { remoteLinks } = await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(remoteLinks).toEqual([]);
  });

  it('caps the number of remote links', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      object: { url: `https://github.com/acme/api/pull/${i}`, title: `PR ${i}` },
    }));
    stubMixed(many);
    const { remoteLinks } = await fetchRemoteContext(ORIGIN, 'RE-11256');
    expect(remoteLinks).toHaveLength(LIMITS.maxRemoteLinks);
  });

  it('returns both lists empty when the issue has no remote links', async () => {
    stubMixed([]);
    expect(await fetchRemoteContext(ORIGIN, 'RE-11256')).toEqual({ confluencePages: [], remoteLinks: [], remoteLinkUrls: [] });
  });

  it('returns both lists empty for an invalid key without fetching', async () => {
    stubMixed();
    expect(await fetchRemoteContext(ORIGIN, 'bad key')).toEqual({ confluencePages: [], remoteLinks: [], remoteLinkUrls: [] });
    expect(urls).toHaveLength(0);
  });

  it('fetchConfluencePages still returns pages only', async () => {
    stubMixed();
    const pages = await fetchConfluencePages(ORIGIN, 'RE-11256');
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('body');
  });
});
