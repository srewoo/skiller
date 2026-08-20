import type { RepoSyncPayload, RepoSyncResult } from '../../shared/types';

// ─── Repo sync: commit generated skill files to GitHub / GitLab ──────────────
//
// Every network call is checked. The provider's own error body is surfaced so
// a misconfigured PAT reads as "PAT lacks contents:write" rather than
// "Cannot read properties of undefined (reading 'sha')".

const GITHUB_API = 'https://api.github.com';
const GITLAB_API = 'https://gitlab.com/api/v4';

export class RepoSyncError extends Error {
  readonly status: number;
  readonly step: string;

  constructor(message: string, step: string, status: number) {
    super(message);
    this.name = 'RepoSyncError';
    this.step = step;
    this.status = status;
  }
}

/** Pull the most useful message out of a provider error body. */
async function readErrorBody(resp: Response): Promise<string> {
  let raw: string;
  try {
    raw = await resp.text();
  } catch {
    return '';
  }
  try {
    const parsed = JSON.parse(raw) as { message?: string; error?: string; error_description?: string };
    return parsed.message ?? parsed.error_description ?? parsed.error ?? raw.slice(0, 200);
  } catch {
    return raw.slice(0, 200);
  }
}

/** Map a failed response onto an actionable message naming the missing scope. */
function explain(step: string, status: number, detail: string, scope: string): RepoSyncError {
  const suffix = detail ? ` — ${detail}` : '';
  if (status === 401) {
    return new RepoSyncError(`${step} failed: token rejected (401). The PAT is invalid or expired${suffix}`, step, status);
  }
  if (status === 403) {
    return new RepoSyncError(`${step} failed: forbidden (403). Your PAT lacks the '${scope}' scope, or the branch is protected${suffix}`, step, status);
  }
  if (status === 404) {
    return new RepoSyncError(`${step} failed: not found (404). Check the repo and branch exist, and that your PAT has the '${scope}' scope — GitHub returns 404 instead of 403 for repos a token cannot see${suffix}`, step, status);
  }
  if (status === 409) {
    return new RepoSyncError(`${step} failed: conflict (409). The branch moved while pushing — retry${suffix}`, step, status);
  }
  if (status === 422) {
    return new RepoSyncError(`${step} failed: rejected (422). The commit or path was invalid${suffix}`, step, status);
  }
  return new RepoSyncError(`${step} failed with HTTP ${status}${suffix}`, step, status);
}

/** Fetch + status check + JSON parse. Throws RepoSyncError on any failure. */
async function apiJson<T>(
  url: string,
  init: RequestInit,
  step: string,
  scope: string
): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(url, init);
  } catch (err) {
    throw new RepoSyncError(
      `${step} failed: network error — ${err instanceof Error ? err.message : String(err)}`,
      step,
      0
    );
  }

  if (!resp.ok) throw explain(step, resp.status, await readErrorBody(resp), scope);

  try {
    return (await resp.json()) as T;
  } catch {
    throw new RepoSyncError(`${step} failed: provider returned a non-JSON body`, step, resp.status);
  }
}

// ─── GitHub ──────────────────────────────────────────────────────────────────

const GH_SCOPE = 'contents:write';

function ghHeaders(pat: string): Record<string, string> {
  return {
    Authorization: `Bearer ${pat}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

async function pushToGitHub(
  repo: string,
  branch: string,
  files: ReadonlyArray<{ path: string; content: string }>,
  pat: string
): Promise<RepoSyncResult> {
  const headers = ghHeaders(pat);

  const ref = await apiJson<{ object: { sha: string } }>(
    `${GITHUB_API}/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
    { headers },
    `Resolving branch '${branch}'`,
    GH_SCOPE
  );
  const latestSha = ref.object.sha;

  const headCommit = await apiJson<{ tree: { sha: string } }>(
    `${GITHUB_API}/repos/${repo}/git/commits/${latestSha}`,
    { headers },
    'Reading head commit',
    GH_SCOPE
  );

  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  for (const file of files) {
    const blob = await apiJson<{ sha: string }>(
      `${GITHUB_API}/repos/${repo}/git/blobs`,
      { method: 'POST', headers, body: JSON.stringify({ content: file.content, encoding: 'utf-8' }) },
      `Uploading '${file.path}'`,
      GH_SCOPE
    );
    treeItems.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const tree = await apiJson<{ sha: string }>(
    `${GITHUB_API}/repos/${repo}/git/trees`,
    { method: 'POST', headers, body: JSON.stringify({ base_tree: headCommit.tree.sha, tree: treeItems }) },
    'Creating tree',
    GH_SCOPE
  );

  const commit = await apiJson<{ sha: string; html_url?: string }>(
    `${GITHUB_API}/repos/${repo}/git/commits`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: commitMessage(files.length),
        tree: tree.sha,
        parents: [latestSha],
      }),
    },
    'Creating commit',
    GH_SCOPE
  );

  await apiJson<unknown>(
    `${GITHUB_API}/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
    { method: 'PATCH', headers, body: JSON.stringify({ sha: commit.sha }) },
    `Updating branch '${branch}'`,
    GH_SCOPE
  );

  return {
    commitUrl: commit.html_url ?? `https://github.com/${repo}/commit/${commit.sha}`,
    created: files.length,
    updated: 0,
  };
}

// ─── GitLab ──────────────────────────────────────────────────────────────────

const GL_SCOPE = 'api (write_repository)';

/**
 * GitLab rejects `action: 'create'` on a path that already exists and
 * `action: 'update'` on one that does not, so resolve each file first.
 * A 404 here is the expected "new file" answer, not an error.
 */
async function resolveGitLabAction(
  projectId: string,
  branch: string,
  filePath: string,
  pat: string
): Promise<'create' | 'update'> {
  const url = `${GITLAB_API}/projects/${projectId}/repository/files/${encodeURIComponent(filePath)}?ref=${encodeURIComponent(branch)}`;
  let resp: Response;
  try {
    resp = await fetch(url, { method: 'HEAD', headers: { 'PRIVATE-TOKEN': pat } });
  } catch (err) {
    throw new RepoSyncError(
      `Checking '${filePath}' failed: network error — ${err instanceof Error ? err.message : String(err)}`,
      `Checking '${filePath}'`,
      0
    );
  }

  if (resp.ok) return 'update';
  if (resp.status === 404) return 'create';
  throw explain(`Checking '${filePath}'`, resp.status, await readErrorBody(resp), GL_SCOPE);
}

async function pushToGitLab(
  repo: string,
  branch: string,
  files: ReadonlyArray<{ path: string; content: string }>,
  pat: string
): Promise<RepoSyncResult> {
  const projectId = encodeURIComponent(repo);

  const actions: Array<{ action: 'create' | 'update'; file_path: string; content: string }> = [];
  for (const file of files) {
    actions.push({
      action: await resolveGitLabAction(projectId, branch, file.path, pat),
      file_path: file.path,
      content: file.content,
    });
  }

  const commit = await apiJson<{ id?: string; web_url?: string }>(
    `${GITLAB_API}/projects/${projectId}/repository/commits`,
    {
      method: 'POST',
      headers: { 'PRIVATE-TOKEN': pat, 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch, commit_message: commitMessage(files.length), actions }),
    },
    `Committing to '${branch}'`,
    GL_SCOPE
  );

  return {
    commitUrl: commit.web_url ?? `https://gitlab.com/${repo}/-/commit/${commit.id ?? ''}`,
    created: actions.filter((a) => a.action === 'create').length,
    updated: actions.filter((a) => a.action === 'update').length,
  };
}

// ─── Entry point ─────────────────────────────────────────────────────────────

function commitMessage(fileCount: number): string {
  return `chore: add skill files via skiller\n\nGenerated ${fileCount} skill file(s)`;
}

export async function pushSkillFiles(
  payload: RepoSyncPayload,
  tokens: { githubPat?: string; gitlabPat?: string }
): Promise<RepoSyncResult> {
  const { platform, repo, branch, files } = payload;

  if (!repo?.trim()) throw new RepoSyncError('No repository specified.', 'Validating input', 0);
  if (!branch?.trim()) throw new RepoSyncError('No branch specified.', 'Validating input', 0);
  if (!files?.length) throw new RepoSyncError('No files to push.', 'Validating input', 0);

  if (platform === 'github') {
    const pat = tokens.githubPat?.trim();
    if (!pat) throw new RepoSyncError('GitHub PAT not configured. Add it in Settings.', 'Validating input', 0);
    return pushToGitHub(repo.trim(), branch.trim(), files, pat);
  }

  if (platform === 'gitlab') {
    const pat = tokens.gitlabPat?.trim();
    if (!pat) throw new RepoSyncError('GitLab PAT not configured. Add it in Settings.', 'Validating input', 0);
    return pushToGitLab(repo.trim(), branch.trim(), files, pat);
  }

  throw new RepoSyncError(`Repo sync not supported for platform: ${platform}`, 'Validating input', 0);
}
