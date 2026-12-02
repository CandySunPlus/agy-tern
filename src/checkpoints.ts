import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface TurnCheckpoint {
  readonly id: string;
  readonly turnNumber: number;
  readonly promptPreview: string;
  readonly createdAt: number;
  readonly treeHash: string;
  readonly headShort: string;
  readonly branch?: string;
}

export interface CheckpointDiffSummary {
  readonly changedFiles: readonly string[];
  readonly diffText: string;
}

const VALID_GIT_HASH_RE = /^[0-9a-f]{40,64}$/;
export const MAX_CHECKPOINTS_PER_SESSION = 25;

export function isValidGitHash(hash: string): boolean {
  return VALID_GIT_HASH_RE.test(hash.trim());
}

async function runGit(
  cwd: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
  timeout = 10_000,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', [...args], {
      cwd,
      env: env ?? process.env,
      timeout,
      maxBuffer: 4 * 1024 * 1024,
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

export function compactCheckpointLabel(prompt: string, maxLen = 64): string {
  const oneLine = prompt.trim().replace(/\s+/g, ' ');
  if (!oneLine) return 'Turn checkpoint';
  return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen - 3)}...` : oneLine;
}

/**
 * Capture a lightweight snapshot of all tracked files in the working tree using a temporary
 * `GIT_INDEX_FILE` + `git write-tree`. Never mutates the user's real git index, stash, or history.
 * Returns `undefined` when outside a git repo or before the first commit.
 */
export async function captureGitCheckpoint(
  cwd: string,
  turnNumber: number,
  promptText: string,
): Promise<TurnCheckpoint | undefined> {
  let topLevel: string;
  let gitDir: string;
  let headShort: string;
  let branch: string | undefined;
  try {
    topLevel = (await runGit(cwd, ['rev-parse', '--show-toplevel'])).trim();
    gitDir = (await runGit(topLevel, ['rev-parse', '--absolute-git-dir'])).trim();
    headShort = (await runGit(topLevel, ['rev-parse', '--short', 'HEAD'])).trim();
    const rawBranch = (await runGit(topLevel, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    branch = rawBranch && rawBranch !== 'HEAD' ? rawBranch : undefined;
  } catch {
    return undefined;
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'agy-ckpt-'));
  const tempIndex = join(tempDir, 'index');
  try {
    const realIndex = join(gitDir, 'index');
    try {
      await copyFile(realIndex, tempIndex);
    } catch {
      // Fall back to reading HEAD into the temporary index if no index file exists yet.
      await runGit(topLevel, ['read-tree', 'HEAD'], { ...process.env, GIT_INDEX_FILE: tempIndex });
    }
    const indexEnv = { ...process.env, GIT_INDEX_FILE: tempIndex };
    await runGit(topLevel, ['add', '-u'], indexEnv);
    const treeHash = (await runGit(topLevel, ['write-tree'], indexEnv)).trim();
    if (!isValidGitHash(treeHash)) return undefined;
    return {
      id: `ckpt-${randomUUID().slice(0, 8)}`,
      turnNumber,
      promptPreview: compactCheckpointLabel(promptText),
      createdAt: Date.now(),
      treeHash,
      headShort,
      ...(branch ? { branch } : {}),
    };
  } catch {
    return undefined;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Compare a captured checkpoint tree against the current working tree (tracked files). */
export async function diffCheckpointAgainstWorkingTree(
  cwd: string,
  treeHash: string,
): Promise<CheckpointDiffSummary> {
  if (!isValidGitHash(treeHash)) {
    throw new Error(`Invalid checkpoint tree hash: ${treeHash}`);
  }
  const topLevel = (await runGit(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const namesOut = await runGit(topLevel, ['diff', '--name-only', treeHash]);
  const changedFiles = namesOut
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (!changedFiles.length) {
    return { changedFiles: [], diffText: '' };
  }
  const diffText = await runGit(topLevel, ['diff', treeHash]);
  return { changedFiles, diffText };
}

/**
 * Restore all tracked files from a captured checkpoint tree hash without deleting untracked files.
 * Uses `git checkout <treeHash> -- .` on the repository root.
 */
export async function restoreGitCheckpoint(
  cwd: string,
  treeHash: string,
): Promise<{ restoredFiles: readonly string[] }> {
  if (!isValidGitHash(treeHash)) {
    throw new Error(`Invalid checkpoint tree hash: ${treeHash}`);
  }
  const topLevel = (await runGit(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const namesOut = await runGit(topLevel, ['diff', '--name-only', treeHash]);
  const restoredFiles = namesOut
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (restoredFiles.length > 0) {
    await runGit(topLevel, ['checkout', treeHash, '--', '.'], undefined, 20_000);
  }
  return { restoredFiles };
}
