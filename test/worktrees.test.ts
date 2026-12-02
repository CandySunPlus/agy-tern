import { describe, expect, test } from 'bun:test';
import {
  parseWorktreeListPorcelain,
  planWorktreePath,
  validateWorktreeBranchName,
} from '../src/worktrees';

describe('worktrees', () => {
  test('parses git worktree list --porcelain output cleanly', () => {
    const sample = [
      'worktree /repos/app',
      'HEAD a1b2c3d4',
      'branch refs/heads/main',
      '',
      'worktree /repos/app-wt-feat-auth',
      'HEAD e5f60718',
      'branch refs/heads/feat/auth',
      'locked reason here',
      '',
      'worktree /repos/app-wt-detached',
      'HEAD 99887766',
      'detached',
      'prunable gitdir file points to non-existent location',
    ].join('\n');

    const list = parseWorktreeListPorcelain(sample);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ path: '/repos/app', branch: 'main', isMain: true, locked: false });
    expect(list[1]).toMatchObject({ path: '/repos/app-wt-feat-auth', branch: 'feat/auth', isMain: false, locked: true });
    expect(list[2]).toMatchObject({ path: '/repos/app-wt-detached', detached: true, prunable: true, isMain: false });
  });

  test('validates branch names and plans sibling paths', () => {
    expect(validateWorktreeBranchName('feat/new-ui')).toEqual({ ok: true, branch: 'feat/new-ui', slug: 'feat-new-ui' });
    expect(validateWorktreeBranchName('-bad').ok).toBe(false);
    expect(validateWorktreeBranchName('a..b').ok).toBe(false);
    expect(validateWorktreeBranchName('has space').ok).toBe(false);
    expect(planWorktreePath('/workspace/agy-tern', 'feat/worktree-ui')).toBe('/workspace/agy-tern-wt-feat-worktree-ui');
  });
});
