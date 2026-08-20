/**
 * Covers the repo-sync handler: response-shape unwrapping, error surfacing on
 * every network call, and GitLab create-vs-update resolution.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { pushSkillFiles, RepoSyncError } from '../src/background/handlers/repo-sync';
import type { RepoSyncPayload } from '../src/shared/types';

interface StubCall { url: string; init: RequestInit }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makePayload(overrides: Partial<RepoSyncPayload> = {}): RepoSyncPayload {
  return {
    platform: 'github',
    repo: 'acme/widgets',
    branch: 'main',
    files: [{ path: '.claude/skills/test-cases.skill.md', content: '# hi' }],
    ...overrides,
  };
}

let calls: StubCall[];

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): void {
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return Promise.resolve(handler(url, init));
  });
}

/** Happy-path GitHub responses for the 5-call commit dance. */
function githubHappyPath(url: string, init: RequestInit): Response {
  if (url.includes('/git/ref/heads/')) return jsonResponse({ object: { sha: 'headsha' } });
  if (url.includes('/git/commits/headsha')) return jsonResponse({ tree: { sha: 'treesha' } });
  if (url.includes('/git/blobs')) return jsonResponse({ sha: 'blobsha' });
  if (url.includes('/git/trees')) return jsonResponse({ sha: 'newtreesha' });
  if (url.includes('/git/commits') && init.method === 'POST') {
    return jsonResponse({ sha: 'commitsha', html_url: 'https://github.com/acme/widgets/commit/commitsha' });
  }
  if (url.includes('/git/refs/heads/') && init.method === 'PATCH') return jsonResponse({ ok: true });
  throw new Error(`unexpected url ${url}`);
}

beforeEach(() => { calls = []; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('pushSkillFiles — input validation', () => {
  it('rejects a missing PAT with an actionable message', async () => {
    await expect(pushSkillFiles(makePayload(), {})).rejects.toThrow(/GitHub PAT not configured/);
  });

  it('rejects an unsupported platform', async () => {
    await expect(
      pushSkillFiles(makePayload({ platform: 'bitbucket' }), { githubPat: 'x' })
    ).rejects.toThrow(/not supported for platform: bitbucket/);
  });

  it('rejects an empty file list before any network call', async () => {
    stubFetch(() => jsonResponse({}));
    await expect(
      pushSkillFiles(makePayload({ files: [] }), { githubPat: 'ghp_x' })
    ).rejects.toThrow(/No files to push/);
    expect(calls).toHaveLength(0);
  });
});

describe('pushSkillFiles — GitHub', () => {
  it('returns a commit url and file counts on success', async () => {
    stubFetch(githubHappyPath);
    const result = await pushSkillFiles(makePayload(), { githubPat: 'ghp_x' });
    expect(result.commitUrl).toBe('https://github.com/acme/widgets/commit/commitsha');
    expect(result.created).toBe(1);
  });

  it('falls back to a constructed url when html_url is absent', async () => {
    stubFetch((url, init) => {
      if (url.includes('/git/commits') && init.method === 'POST') return jsonResponse({ sha: 'abc123' });
      return githubHappyPath(url, init);
    });
    const result = await pushSkillFiles(makePayload(), { githubPat: 'ghp_x' });
    expect(result.commitUrl).toBe('https://github.com/acme/widgets/commit/abc123');
  });

  it('sends one blob per file and a single tree', async () => {
    stubFetch(githubHappyPath);
    await pushSkillFiles(
      makePayload({ files: [{ path: 'a.md', content: 'a' }, { path: 'b.md', content: 'b' }] }),
      { githubPat: 'ghp_x' }
    );
    expect(calls.filter((c) => c.url.includes('/git/blobs'))).toHaveLength(2);
    expect(calls.filter((c) => c.url.includes('/git/trees'))).toHaveLength(1);
  });

  // The original bug: only the ref fetch checked .ok, so a permission failure
  // on any later call surfaced as "Cannot read properties of undefined".
  it.each([
    ['blob upload', '/git/blobs', /Uploading '.*' failed/],
    ['tree creation', '/git/trees', /Creating tree failed/],
  ])('surfaces a %s failure instead of a TypeError', async (_label, marker, expected) => {
    stubFetch((url, init) => {
      if (url.includes(marker)) return jsonResponse({ message: 'Resource not accessible by personal access token' }, 403);
      return githubHappyPath(url, init);
    });
    await expect(pushSkillFiles(makePayload(), { githubPat: 'ghp_x' })).rejects.toThrow(expected);
  });

  it('names the missing scope on a 403', async () => {
    stubFetch((url, init) => {
      if (url.includes('/git/blobs')) return jsonResponse({ message: 'Resource not accessible' }, 403);
      return githubHappyPath(url, init);
    });
    await expect(pushSkillFiles(makePayload(), { githubPat: 'ghp_x' }))
      .rejects.toThrow(/lacks the 'contents:write' scope/);
  });

  it('explains that GitHub returns 404 for repos a token cannot see', async () => {
    stubFetch(() => jsonResponse({ message: 'Not Found' }, 404));
    await expect(pushSkillFiles(makePayload(), { githubPat: 'ghp_x' }))
      .rejects.toThrow(/404 instead of 403/);
  });

  it('reports a rejected token on 401', async () => {
    stubFetch(() => jsonResponse({ message: 'Bad credentials' }, 401));
    await expect(pushSkillFiles(makePayload(), { githubPat: 'ghp_bad' }))
      .rejects.toThrow(/PAT is invalid or expired/);
  });

  it('fails the ref update step by name, not silently', async () => {
    stubFetch((url, init) => {
      if (url.includes('/git/refs/heads/') && init.method === 'PATCH') {
        return jsonResponse({ message: 'protected branch' }, 422);
      }
      return githubHappyPath(url, init);
    });
    await expect(pushSkillFiles(makePayload(), { githubPat: 'ghp_x' }))
      .rejects.toThrow(/Updating branch 'main' failed/);
  });

  it('wraps a network error rather than leaking it raw', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('ECONNRESET')));
    const err = await pushSkillFiles(makePayload(), { githubPat: 'ghp_x' }).catch((e) => e);
    expect(err).toBeInstanceOf(RepoSyncError);
    expect((err as RepoSyncError).message).toMatch(/network error — ECONNRESET/);
    expect((err as RepoSyncError).status).toBe(0);
  });

  it('reports a non-JSON body clearly', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>502</html>', { status: 200 })));
    await expect(pushSkillFiles(makePayload(), { githubPat: 'ghp_x' }))
      .rejects.toThrow(/non-JSON body/);
  });
});

describe('pushSkillFiles — GitLab', () => {
  const glPayload = makePayload({ platform: 'gitlab', repo: 'group/proj' });

  it("uses 'create' for a new path", async () => {
    stubFetch((url, init) => {
      if (init.method === 'HEAD') return new Response(null, { status: 404 });
      return jsonResponse({ id: 'sha1', web_url: 'https://gitlab.com/group/proj/-/commit/sha1' });
    });
    const result = await pushSkillFiles(glPayload, { gitlabPat: 'glpat-x' });
    const commitCall = calls.find((c) => c.init.method === 'POST');
    const body = JSON.parse(String(commitCall?.init.body)) as { actions: Array<{ action: string }> };
    expect(body.actions[0].action).toBe('create');
    expect(result.created).toBe(1);
    expect(result.updated).toBe(0);
  });

  // The original bug: action was hard-coded to 'create', so re-pushing the same
  // skill file into an existing path failed instead of updating it.
  it("uses 'update' for a path that already exists", async () => {
    stubFetch((url, init) => {
      if (init.method === 'HEAD') return new Response(null, { status: 200 });
      return jsonResponse({ id: 'sha2', web_url: 'https://gitlab.com/group/proj/-/commit/sha2' });
    });
    const result = await pushSkillFiles(glPayload, { gitlabPat: 'glpat-x' });
    const body = JSON.parse(String(calls.find((c) => c.init.method === 'POST')?.init.body)) as {
      actions: Array<{ action: string }>;
    };
    expect(body.actions[0].action).toBe('update');
    expect(result.updated).toBe(1);
    expect(result.created).toBe(0);
  });

  it('mixes create and update across files in one commit', async () => {
    stubFetch((url, init) => {
      if (init.method === 'HEAD') {
        return new Response(null, { status: url.includes('old.md') ? 200 : 404 });
      }
      return jsonResponse({ id: 'sha3' });
    });
    const result = await pushSkillFiles(
      makePayload({
        platform: 'gitlab',
        repo: 'group/proj',
        files: [{ path: 'old.md', content: 'x' }, { path: 'new.md', content: 'y' }],
      }),
      { gitlabPat: 'glpat-x' }
    );
    expect(result.updated).toBe(1);
    expect(result.created).toBe(1);
  });

  it('url-encodes the project path and the file path', async () => {
    stubFetch((url, init) => {
      if (init.method === 'HEAD') return new Response(null, { status: 404 });
      return jsonResponse({ id: 'sha4' });
    });
    await pushSkillFiles(glPayload, { gitlabPat: 'glpat-x' });
    expect(calls[0].url).toContain('projects/group%2Fproj');
    expect(calls[0].url).toContain(encodeURIComponent('.claude/skills/test-cases.skill.md'));
  });

  it('propagates a non-404 existence-check failure', async () => {
    stubFetch((_url, init) => {
      if (init.method === 'HEAD') return new Response(null, { status: 403 });
      return jsonResponse({ id: 'nope' });
    });
    await expect(pushSkillFiles(glPayload, { gitlabPat: 'glpat-x' }))
      .rejects.toThrow(/Checking '.*' failed: forbidden/);
  });

  it('surfaces a rejected commit', async () => {
    stubFetch((_url, init) => {
      if (init.method === 'HEAD') return new Response(null, { status: 404 });
      return jsonResponse({ message: 'You are not allowed to push into this branch' }, 403);
    });
    await expect(pushSkillFiles(glPayload, { gitlabPat: 'glpat-x' }))
      .rejects.toThrow(/Committing to 'main' failed.*not allowed to push/s);
  });
});
