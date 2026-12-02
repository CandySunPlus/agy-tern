import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mergeLaunchWithWorkspaceProfile,
  normalizeWorkspaceProfile,
  WorkspaceProfilesStore,
} from '../src/workspace-profiles';

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agy-profiles-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true })));
});

describe('workspace profiles store', () => {
  test('normalizes valid workspace presets and rejects invalid account hints', () => {
    expect(normalizeWorkspaceProfile({})).toBeUndefined();
    expect(normalizeWorkspaceProfile({
      label: 'Campus repo',
      model: 'gemini-4-hydrogen',
      thinking: 'high',
      mode: 'plan',
      accountHint: 'not-an-email',
      additionalDirectories: ['/tmp/shared', '/tmp/shared', ''],
    })).toMatchObject({
      label: 'Campus repo',
      model: 'gemini-4-hydrogen',
      thinking: 'high',
      mode: 'plan',
      additionalDirectories: ['/tmp/shared'],
    });
    expect(normalizeWorkspaceProfile({ accountHint: 'user@example.com' })?.accountHint).toBe('user@example.com');
  });

  test('persists profiles with owner-only permissions and merges CLI overrides cleanly', async () => {
    const stateDir = await tempDir();
    const workspace = await tempDir();
    const extraDir = await tempDir();
    const store = new WorkspaceProfilesStore(stateDir);

    const saved = await store.save(workspace, {
      label: 'Main project',
      model: 'gemini-4-argon',
      thinking: 'xhigh',
      mode: 'accept-edits',
      additionalDirectories: [extraDir],
      accountHint: 'dev@example.com',
    });
    expect(saved?.model).toBe('gemini-4-argon');
    expect(await store.get(workspace)).toEqual(saved);
    expect(store.getSync(workspace)).toEqual(saved);

    if (process.platform !== 'win32') {
      const fileMode = (await stat(join(stateDir, 'profiles.json'))).mode & 0o777;
      expect(fileMode).toBe(0o600);
    }

    const input: {
      model?: string;
      mode?: string;
      thinking?: string;
      agentName?: string;
      additionalDirectories: string[];
    } = { model: 'explicit-model', additionalDirectories: [] };
    const merged = mergeLaunchWithWorkspaceProfile(
      input,
      saved,
      dir => dir === extraDir,
    );
    expect(merged).toEqual({
      model: 'explicit-model',
      mode: 'accept-edits',
      thinking: 'xhigh',
      agentName: undefined,
      additionalDirectories: [extraDir],
    });

    await store.remove(workspace);
    expect(await store.get(workspace)).toBeUndefined();
  });
});
