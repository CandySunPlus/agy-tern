import { execFile } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GitWorktreeEntry {
  readonly path: string;
  readonly head: string;
  readonly branch?: string;
  readonly detached: boolean;
  readonly bare: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
  readonly isMain: boolean;
}

export type BranchValidationResult =
  | { readonly ok: true; readonly branch: string; readonly slug: string }
  | { readonly ok: false; readonly error: string };

/** Validate a git branch name for safe worktree creation (no shell interpolation, no option injection). */
export function validateWorktreeBranchName(raw: string): BranchValidationResult {
  const branch = raw.trim();
  if (!branch) return { ok: false, error: 'Branch name cannot be empty.' };
  if (branch.length > 120) return { ok: false, error: 'Branch name must be 120 characters or fewer.' };
  if (branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/') || branch.endsWith('.')) {
    return { ok: false, error: `Invalid git branch name: ${branch}` };
  }
  if (branch.includes('..') || branch.includes('@{') || branch.includes('//') || /[\0-\u0020\u007f~^:?*[\\]/.test(branch)) {
    return { ok: false, error: `Branch name contains invalid git characters: ${branch}` };
  }
  const slug = branch
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!slug) return { ok: false, error: `Could not derive directory name from branch: ${branch}` };
  return { ok: true, branch, slug };
}

/** Plan a sibling checkout directory next to the repository root (`../<repo>-wt-<slug>`). */
export function planWorktreePath(repoRoot: string, branch: string): string {
  const checked = validateWorktreeBranchName(branch);
  if (!checked.ok) throw new Error(checked.error);
  const absRoot = resolve(repoRoot);
  return join(dirname(absRoot), `${basename(absRoot)}-wt-${checked.slug}`);
}

/** Parse `git worktree list --porcelain` into structured entries (first entry is always the main worktree). */
export function parseWorktreeListPorcelain(raw: string): GitWorktreeEntry[] {
  const entries: GitWorktreeEntry[] = [];
  const blocks = raw.split(/\r?\n\r?\n+/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    let path = '';
    let head = '';
    let branch: string | undefined;
    let detached = false;
    let bare = false;
    let locked = false;
    let prunable = false;
    for (const line of lines) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length).trim();
      else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length).trim();
      else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      } else if (line === 'detached') detached = true;
      else if (line === 'bare') bare = true;
      else if (line === 'locked' || line.startsWith('locked ')) locked = true;
      else if (line === 'prunable' || line.startsWith('prunable ')) prunable = true;
    }
    if (!path) continue;
    entries.push({
      path: resolve(path),
      head,
      ...(branch ? { branch } : {}),
      detached,
      bare,
      locked,
      prunable,
      isMain: entries.length === 0,
    });
  }
  return entries;
}

async function runGit(cwd: string, args: readonly string[], timeout = 12_000): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', [...args], {
      cwd,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  } catch (error) {
    const stderr = typeof (error as { stderr?: unknown })?.stderr === 'string'
      ? (error as { stderr: string }).stderr.trim()
      : '';
    throw new Error(stderr || (error instanceof Error ? error.message : String(error)));
  }
}

export async function listGitWorktrees(cwd: string): Promise<GitWorktreeEntry[]> {
  const output = await runGit(cwd, ['worktree', 'list', '--porcelain']);
  return parseWorktreeListPorcelain(output);
}

export async function createGitWorktree(
  cwd: string,
  branchName: string,
  baseRef?: string,
): Promise<{ path: string; branch: string; reusedBranch: boolean }> {
  const checked = validateWorktreeBranchName(branchName);
  if (!checked.ok) throw new Error(checked.error);
  const topLevel = (await runGit(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const targetPath = planWorktreePath(topLevel, checked.branch);

  let branchExists = false;
  try {
    await runGit(topLevel, ['show-ref', '--verify', '--quiet', `refs/heads/${checked.branch}`]);
    branchExists = true;
  } catch {
    branchExists = false;
  }

  if (branchExists) {
    await runGit(topLevel, ['worktree', 'add', targetPath, checked.branch], 25_000);
    return { path: targetPath, branch: checked.branch, reusedBranch: true };
  }

  const cleanBase = baseRef?.trim();
  if (cleanBase && (cleanBase.startsWith('-') || /[\0-\u0020\u007f]/.test(cleanBase))) {
    throw new Error(`Invalid base ref: ${cleanBase}`);
  }
  const addArgs = cleanBase
    ? ['worktree', 'add', '-b', checked.branch, targetPath, cleanBase]
    : ['worktree', 'add', '-b', checked.branch, targetPath];
  await runGit(topLevel, addArgs, 25_000);
  return { path: targetPath, branch: checked.branch, reusedBranch: false };
}

export async function removeGitWorktree(cwd: string, targetPath: string, force = false): Promise<void> {
  const entries = await listGitWorktrees(cwd);
  const resolvedTarget = resolve(targetPath);
  const match = entries.find(item => item.path === resolvedTarget);
  if (!match) throw new Error(`Worktree not found: ${targetPath}`);
  if (match.isMain) throw new Error('Cannot remove the main git worktree.');
  if (resolve(cwd) === resolvedTarget) throw new Error('Cannot remove the currently active worktree.');
  const args = force
    ? ['worktree', 'remove', '--force', resolvedTarget]
    : ['worktree', 'remove', resolvedTarget];
  await runGit(cwd, args, 20_000);
}
