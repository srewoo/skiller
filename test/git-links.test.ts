/**
 * Link selection for pulling a PR/MR diff into a Jira story's code context.
 *
 * The host allowlist is the main security control here: a URL arriving inside
 * untrusted ticket text must never cause a fetch to an arbitrary host. Most of
 * these tests are bypass attempts.
 */
import { describe, it, expect } from 'vitest';
import { parseGitLink, pickGitLink, ALLOWED_GIT_HOSTS } from '../src/background/handlers/git-links';

const GH = 'https://github.com/acme/api/pull/412';
const GL = 'https://gitlab.com/acme/web/-/merge_requests/88';

describe('parseGitLink — accepted shapes', () => {
  it('accepts a GitHub PR', () => {
    expect(parseGitLink(GH, 'remote-link')).toEqual({ platform: 'github', url: GH, origin: 'remote-link' });
  });

  it('accepts a GitLab MR', () => {
    expect(parseGitLink(GL, 'comment')).toEqual({ platform: 'gitlab', url: GL, origin: 'comment' });
  });

  it('accepts a nested GitLab group path', () => {
    const url = 'https://gitlab.com/acme/team/sub/web/-/merge_requests/3';
    expect(parseGitLink(url, 'description')?.platform).toBe('gitlab');
  });

  it('accepts a PR URL with a trailing path or query', () => {
    expect(parseGitLink(`${GH}/files`, 'remote-link')?.platform).toBe('github');
    expect(parseGitLink(`${GH}?w=1`, 'remote-link')?.platform).toBe('github');
  });

  it('exposes the allowlist it enforces', () => {
    expect(ALLOWED_GIT_HOSTS).toEqual(['github.com', 'gitlab.com']);
  });
});

describe('parseGitLink — host allowlist bypass attempts', () => {
  it.each([
    ['https://github.com.evil.test/acme/api/pull/1', 'suffix-appended lookalike host'],
    ['https://evil.test/github.com/acme/api/pull/1', 'allowed host in the path'],
    ['https://notgithub.com/acme/api/pull/1', 'prefix-extended host'],
    ['https://evil.test/?u=https://github.com/acme/api/pull/1', 'allowed host in a query param'],
    ['https://github.evil.test/acme/api/pull/1', 'wrong TLD'],
    ['http://github.com/acme/api/pull/1', 'plain http'],
    ['ftp://github.com/acme/api/pull/1', 'non-http scheme'],
    ['javascript:alert(1)//github.com/acme/api/pull/1', 'javascript scheme'],
    ['https://user:pass@evil.test/x/pull/1', 'credentials in the authority'],
    ['not a url at all', 'unparseable'],
    ['', 'empty'],
  ])('rejects %s (%s)', (url) => {
    expect(parseGitLink(url, 'description')).toBeNull();
  });

  it('accepts a legitimate subdomain of an allowed host', () => {
    // *.gitlab.com is in host_permissions, so a self-hosted-style subdomain is
    // in scope by the same rule.
    expect(parseGitLink('https://code.gitlab.com/acme/web/-/merge_requests/1', 'remote-link')?.platform)
      .toBe('gitlab');
  });
});

describe('parseGitLink — non-code shapes on allowed hosts', () => {
  it.each([
    ['https://github.com/acme/api', 'repo root'],
    ['https://github.com/acme/api/issues/17', 'issue, not a PR'],
    ['https://github.com/acme/api/blob/main/src/index.ts', 'file view'],
    ['https://gitlab.com/acme/web', 'GitLab repo root'],
    ['https://gitlab.com/acme/web/-/issues/9', 'GitLab issue'],
    ['https://github.com/acme/api/pull/abc', 'non-numeric PR id'],
  ])('rejects %s (%s)', (url) => {
    expect(parseGitLink(url, 'remote-link')).toBeNull();
  });
});

describe('pickGitLink — most recently added wins', () => {
  it('takes the last remote link when several are attached', () => {
    const picked = pickGitLink({
      remoteLinkUrls: [
        'https://github.com/acme/api/pull/1',
        'https://github.com/acme/api/pull/2',
        'https://github.com/acme/api/pull/3',
      ],
    });
    expect(picked?.url).toBe('https://github.com/acme/api/pull/3');
  });

  it('skips non-PR remote links when choosing the newest', () => {
    const picked = pickGitLink({
      remoteLinkUrls: [GH, 'https://acme.atlassian.net/wiki/spaces/ENG/pages/1/Spec', 'https://github.com/acme/api'],
    });
    expect(picked?.url).toBe(GH);
  });

  it('prefers a remote link over anything in free text', () => {
    const picked = pickGitLink({
      remoteLinkUrls: [GH],
      description: 'see https://github.com/acme/api/pull/999',
      comments: ['also https://github.com/acme/api/pull/888'],
    });
    expect(picked?.url).toBe(GH);
    expect(picked?.origin).toBe('remote-link');
  });

  it('prefers a comment over the description when there is no remote link', () => {
    const picked = pickGitLink({
      description: `old work: ${GH}`,
      comments: ['first', 'implemented in https://github.com/acme/api/pull/777'],
    });
    expect(picked?.url).toBe('https://github.com/acme/api/pull/777');
    expect(picked?.origin).toBe('comment');
  });

  it('takes the last matching URL within the comments', () => {
    const picked = pickGitLink({
      comments: ['https://github.com/acme/api/pull/1', 'superseded by https://github.com/acme/api/pull/2'],
    });
    expect(picked?.url).toBe('https://github.com/acme/api/pull/2');
  });

  it('falls back to the description when nothing else has a link', () => {
    const picked = pickGitLink({ description: `implemented in ${GL}`, comments: ['no links here'] });
    expect(picked?.url).toBe(GL);
    expect(picked?.origin).toBe('description');
  });

  it('takes the last URL in the description', () => {
    const picked = pickGitLink({
      description: 'first https://github.com/acme/api/pull/1 then https://github.com/acme/api/pull/2',
    });
    expect(picked?.url).toBe('https://github.com/acme/api/pull/2');
  });

  it('strips trailing markdown punctuation from an inline URL', () => {
    const picked = pickGitLink({ description: `see (${GH}) for detail` });
    expect(picked?.url).toBe(GH);
  });

  it('returns null when nothing matches', () => {
    expect(pickGitLink({ description: 'no links', comments: ['none'], remoteLinkUrls: [] })).toBeNull();
    expect(pickGitLink({})).toBeNull();
  });

  it('ignores off-host URLs in free text', () => {
    expect(pickGitLink({ description: 'https://evil.test/acme/api/pull/1' })).toBeNull();
  });

  it('never picks a link from an off-host URL even alongside a valid one', () => {
    const picked = pickGitLink({ description: `https://evil.test/x/pull/9 and ${GH}` });
    expect(picked?.url).toBe(GH);
  });
});
