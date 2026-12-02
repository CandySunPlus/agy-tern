import { afterEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  captureGitCheckpoint,
  diffCheckpointAgainstWorkingTree,
  isValidGitHash,
  restoreGitCheckpoint,
} from '../src/checkpoints';

const dirs: string[] = [];

async function makeTempGitRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agy-ckpt-test-'));
  dirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  await writeFile(join(dir, 'app.ts'), 'export const value = 1;\n', 'utf8');
  execFileSync('git', ['add', 'app.ts'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true })));
});

describe('git write-tree turn checkpoints', () => {
  test('captures tracked unstaged edits without mutating git stash or index, diffs, and restores safely', async () => {
    const repo = await makeTempGitRepo();
    // Make an unstaged local edit before turn 1.
    await writeFile(join(repo, 'app.ts'), 'export const value = 2;\n', 'utf8');
    await writeFile(join(repo, 'untracked.txt'), 'keep me\n', 'utf8');

    const ckpt = await captureGitCheckpoint(repo, 1, 'Refactor app value');
    expect(ckpt).toBeDefined();
    expect(isValidGitHash(ckpt!.treeHash)).toBe(true);
    expect(ckpt!.turnNumber).toBe(1);
    expect(ckpt!.branch).toBe('main');

    // Verify real git index and stash were NOT touched.
    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: repo, encoding: 'utf8' }).trim();
    expect(staged).toBe('');
    const stash = execFileSync('git', ['stash', 'list'], { cwd: repo, encoding: 'utf8' }).trim();
    expect(stash).toBe('');

    // Simulate agent modifying app.ts during turn 1.
    await writeFile(join(repo, 'app.ts'), 'export const value = 999;\n', 'utf8');

    const diff = await diffCheckpointAgainstWorkingTree(repo, ckpt!.treeHash);
    expect(diff.changedFiles).toEqual(['app.ts']);
    expect(diff.diffText).toContain('-export const value = 2;');
    expect(diff.diffText).toContain('+export const value = 999;');

    const restored = await restoreGitCheckpoint(repo, ckpt!.treeHash);
    expect(restored.restoredFiles).toEqual(['app.ts']);
    expect(await readFile(join(repo, 'app.ts'), 'utf8')).toBe('export const value = 2;\n');
    // Untracked files remain untouched.
    expect(await readFile(join(repo, 'untracked.txt'), 'utf8')).toBe('keep me\n');
  });

  test('returns undefined outside a git repository and rejects invalid hashes', async () => {
    const plainDir = await mkdtemp(join(tmpdir(), 'agy-ckpt-nogit-'));
    dirs.push(plainDir);
    expect(await captureGitCheckpoint(plainDir, 1, 'hello')).toBeUndefined();
    expect(isValidGitHash('not-a-hash')).toBe(false);
    await expect(restoreGitCheckpoint(plainDir, '--flag')).rejects.toThrow('Invalid checkpoint tree hash');
  });
});
