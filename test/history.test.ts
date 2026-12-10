import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  listAvailableBrainSessionIds,
  PromptHistoryStore,
  readOfficialBrainTranscript,
  readOfficialConversationSummaries,
  readSessionPreview,
  selectRicherTranscript,
  TranscriptStore,
} from '../src/history';
import { Conversation } from '../src/model';

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agy-history-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

describe('local transcript store & official brain log reader', () => {
  test('saves and loads sanitized transcripts with owner-only permissions', async () => {
    const cwd = await tempDir();
    const stateDir = await tempDir();
    const store = new TranscriptStore(cwd, stateDir);

    await store.save('sess-1', [
      { type: 'notice', id: 'n1', text: 'Temporary info', error: false },
      {
        type: 'message',
        id: 'entry-1',
        role: 'user',
        text: 'Check this image',
        time: '10:00',
        images: [{ mimeType: 'image/png', data: 'VERY_LONG_BASE64_DATA' }],
      },
      { type: 'message', id: 'entry-2', role: 'agent', text: 'Looks good.', time: '10:01' },
    ]);

    const loaded = await store.load('sess-1');
    expect(loaded).toBeDefined();
    expect(loaded?.source).toBe('cache');
    // Non-error notice omitted and inline base64 stripped cleanly.
    expect(loaded?.entries).toEqual([
      { type: 'message', id: 'entry-1', role: 'user', text: '[Image: image/png]\n\nCheck this image', time: '10:00' },
      { type: 'message', id: 'entry-2', role: 'agent', text: 'Looks good.', time: '10:01' },
    ]);

    if (process.platform !== 'win32') {
      expect((await stat(stateDir)).mode & 0o777).toBe(0o700);
    }

    const hydrated = new Conversation();
    hydrated.restoreEntries(loaded!.entries);
    expect(hydrated.entries).toHaveLength(2);
    hydrated.startPrompt('Next turn');
    expect(hydrated.entries[2]?.id).toBe('entry-3');
  });

  test('reads bounded official antigravity brain transcript.jsonl safely', async () => {
    const appData = await tempDir();
    const sessionId = '8da228d9-9fce-473c-954f-20ce7c51b1f9';
    const logDir = join(appData, 'brain', sessionId, '.system_generated', 'logs');
    await mkdir(logDir, { recursive: true });
    await writeFile(join(logDir, 'transcript.jsonl'), [
      JSON.stringify({ type: 'USER_INPUT', created_at: '2026-11-17T03:00:00Z', content: '<USER_REQUEST>\naudit project\n</USER_REQUEST>' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-17T03:00:02Z',
        status: 'DONE',
        thinking: 'Checking src directory',
        tool_calls: [{ name: 'read_file', args: { Path: '"/repo/src/ui.tsx"' } }],
      }),
      JSON.stringify({ type: 'GENERIC', status: 'DONE', content: 'line 1' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: '2026-11-17T03:00:05Z', status: 'DONE', content: 'Audit complete.' }),
    ].join('\n'), 'utf8');

    const loaded = await readOfficialBrainTranscript(sessionId, { appDataDir: appData });
    expect(loaded?.source).toBe('brain');
    expect(loaded?.entries.map(e => e.type)).toEqual(['message', 'thought', 'tool', 'message']);
    expect(loaded?.entries[0]).toMatchObject({ type: 'message', role: 'user', text: 'audit project' });
    expect(loaded?.entries[2]).toMatchObject({
      type: 'tool',
      call: { name: 'read_file', kind: 'read', rawInput: { Path: '/repo/src/ui.tsx' }, rawOutput: 'line 1' },
    });
    expect(loaded?.entries[3]).toMatchObject({ type: 'message', role: 'agent', text: 'Audit complete.' });

    // Rejects invalid/non-UUID IDs against path traversal.
    expect(await readOfficialBrainTranscript('../etc/passwd', { appDataDir: appData })).toBeUndefined();

    const preview = await readSessionPreview(sessionId, undefined, { appDataDir: appData });
    expect(preview).toMatchObject({
      source: 'brain',
      messageCount: 2,
      toolCount: 1,
      lastUser: 'audit project',
      lastAgent: 'Audit complete.',
    });
    expect(preview?.searchText).toContain('audit project');
    expect(preview?.searchText).toContain('audit complete.');
    const brainIds = await listAvailableBrainSessionIds(appData);
    expect(brainIds.has(sessionId)).toBe(true);
    expect(await readSessionPreview('00000000-0000-4000-8000-000000000099', undefined, {
      appDataDir: appData,
      knownBrainIds: brainIds,
    })).toBeUndefined();

    const richer = selectRicherTranscript(
      { source: 'cache', truncated: false, entries: loaded!.entries.slice(0, 1) },
      loaded,
    );
    expect(richer?.source).toBe('brain');
    expect(richer?.entries.length).toBe(4);
  });

  test('loads full brain transcript from turn 1 when full=true and preserves truncation signal across cache/brain merge', async () => {
    const appData = await tempDir();
    const sessionId = '8da228d9-9fce-473c-954f-20ce7c51b1fa';
    const logDir = join(appData, 'brain', sessionId, '.system_generated', 'logs');
    await mkdir(logDir, { recursive: true });
    const lines: string[] = [];
    for (let i = 1; i <= 120; i++) {
      lines.push(JSON.stringify({ type: 'USER_INPUT', created_at: '2026-11-17T03:00:00Z', content: `<USER_REQUEST>\nturn-${i}\n</USER_REQUEST>` }));
      lines.push(JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: '2026-11-17T03:00:01Z', status: 'DONE', content: `reply-${i}` }));
    }
    await writeFile(join(logDir, 'transcript.jsonl'), lines.join('\n'), 'utf8');

    const fastTail = await readOfficialBrainTranscript(sessionId, { appDataDir: appData });
    expect(fastTail?.entries).toHaveLength(80);
    expect(fastTail?.truncated).toBe(true);
    expect(fastTail?.entries[0]).toMatchObject({ type: 'message', role: 'user', text: 'turn-81' });

    const full = await readOfficialBrainTranscript(sessionId, { appDataDir: appData, full: true });
    expect(full?.entries).toHaveLength(240);
    expect(full?.truncated).toBe(false);
    expect(full?.entries[0]).toMatchObject({ type: 'message', role: 'user', text: 'turn-1' });
    expect(full?.entries.at(-1)).toMatchObject({ type: 'message', role: 'agent', text: 'reply-120' });

    // Even if local cache holds more entries than the fast brain tail with cache.truncated=false,
    // selectRicherTranscript must preserve brain.truncated=true so the UI exposes "Load full history".
    const cacheSubset = Array.from({ length: 90 }, (_, idx) => ({
      type: 'message' as const,
      id: `entry-${idx + 1}`,
      role: 'user' as const,
      text: `cached-${idx + 1}`,
    }));
    const merged = selectRicherTranscript(
      { source: 'cache', truncated: false, entries: cacheSubset },
      fastTail,
    );
    expect(merged?.source).toBe('cache');
    expect(merged?.entries).toHaveLength(90);
    expect(merged?.truncated).toBe(true);
  });

  test('persists deduplicated workspace prompt history capped to 50 items', async () => {
    const cwd = await tempDir();
    const stateDir = await tempDir();
    const historyStore = new PromptHistoryStore(cwd, stateDir);
    const entries = Array.from({ length: 55 }, (_, i) => `prompt-${i + 1}`);
    entries.push('prompt-55');
    await historyStore.save(entries);

    const loaded = await historyStore.load();
    expect(loaded).toHaveLength(50);
    expect(loaded[0]).toBe('prompt-6');
    expect(loaded[49]).toBe('prompt-55');
    if (process.platform !== 'win32') {
      expect((await stat(stateDir)).mode & 0o777).toBe(0o700);
    }

    // Concurrent appends from two terminals preserve prompts from both without clobbering.
    const term1 = new PromptHistoryStore(cwd, stateDir);
    const term2 = new PromptHistoryStore(cwd, stateDir);
    await term1.append('from-terminal-1');
    const merged = await term2.append('from-terminal-2');
    expect(merged.slice(-2)).toEqual(['from-terminal-1', 'from-terminal-2']);
    expect((await historyStore.load()).slice(-2)).toEqual(['from-terminal-1', 'from-terminal-2']);
  });

  test('reads fast local conversation_summaries.db index with workspace filter and subagent exclusion', async () => {
    const appData = await tempDir();
    const wsA = await tempDir();
    const wsB = await tempDir();
    expect(readOfficialConversationSummaries({ cwd: wsA, appDataDir: appData })).toBeUndefined();

    const db = new Database(join(appData, 'conversation_summaries.db'));
    db.run(`CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      step_count INTEGER NOT NULL DEFAULT 0,
      last_modified_time DATETIME NOT NULL,
      workspace_uris TEXT NOT NULL,
      parent_conversation_id TEXT NOT NULL DEFAULT ''
    )`);
    db.run(
      'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)',
      ['sess-a', 'Workspace A Chat', 42, '2026-12-10 17:13:21.714227029+00:00', JSON.stringify([pathToFileURL(wsA).href]), ''],
    );
    db.run(
      'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)',
      ['sess-b', 'Workspace B Chat', 12, '2026-12-10 16:00:00+00:00', JSON.stringify([pathToFileURL(wsB).href]), ''],
    );
    db.run(
      'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)',
      ['child-subagent', 'Subagent Run', 5, '2026-12-10 17:15:00+00:00', JSON.stringify([pathToFileURL(wsA).href]), 'sess-a'],
    );
    db.close();

    const wsOnly = readOfficialConversationSummaries({ cwd: wsA, allWorkspaces: false, appDataDir: appData });
    expect(wsOnly).toHaveLength(1);
    expect(wsOnly?.[0]).toMatchObject({
      sessionId: 'sess-a',
      title: 'Workspace A Chat',
      stepCount: 42,
      updatedAt: '2026-12-10T17:13:21.714Z',
    });

    const allRows = readOfficialConversationSummaries({ cwd: wsA, allWorkspaces: true, appDataDir: appData });
    expect(allRows?.map(r => r.sessionId)).toEqual(['sess-a', 'sess-b']);
  });
});
