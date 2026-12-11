import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createIsolatedEnv, runCli, type IsolatedEnv } from './harness/cli-runner';
import { TspHarness } from './harness/tsp-emulator';
import { mergeLaunchWithWorkspaceProfile, normalizeWorkspaceProfile } from '../../src/workspace-profiles';
import { normalizePrefs } from '../../src/prefs';

const agent = resolve(import.meta.dir, 'fixtures/e2e-agent.ts');
const mcpProgram = resolve(import.meta.dir, '../fixtures/stdio-mcp.ts');
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });
async function setup() {
  const iso = await createIsolatedEnv();
  cleanups.push(() => iso.cleanup());
  const log = join(iso.logsDir, 'synthetic-meta.jsonl');
  const state = join(iso.xdgStateHome, 'agy-tern');
  await mkdir(state);
  // Historical front-end state must never override current official ACP values.
  await writeFile(join(state, 'prefs.json'), JSON.stringify({ rememberModel: true, lastModel: 'fixture-large', lastThinking: 'high', yolo: true }));
  return { iso, log, state };
}
async function records(log: string): Promise<Array<Record<string, any>>> {
  return (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
}
async function launch(iso: IsolatedEnv, log: string, args: string[] = [], scenario = '') {
  const harness = await TspHarness.launch({ agyPath: agent, isolatedEnv: iso, args: ['-i', '/fixture-status', ...args],
    env: { AGY_E2E_META_LOG: log, AGY_E2E_SCENARIO: scenario } });
  cleanups.push(() => harness.close());
  await harness.waitForReady();
  return harness;
}
async function status(harness: TspHarness, expected: string) {
  await harness.waitForText(expected, 'main');
  await harness.waitForReady();
}

test('formal CLI keeps current ACP model, thinking and mode despite saved history, and sends no configuration setter', async () => {
  const { iso, log } = await setup();
  const harness = await launch(iso, log);
  await status(harness, 'model=fixture-small, thought_level=medium, mode=default');
  const seen = await records(log);
  expect(seen.filter(r => r.event === 'session/set_config_option')).toEqual([]);
  expect(seen.find(r => r.event === 'cli_acp')?.argv).toEqual(['acp', '--sandbox']);
});

test('explicit workspace profile overrides ACP, and explicit CLI wins each profile field', async () => {
  for (const cliWins of [false, true]) {
    const { iso, log, state } = await setup();
    await writeFile(join(state, 'profiles.json'), JSON.stringify({ [iso.cwd]: { model: 'fixture-large', thinking: 'high', mode: 'plan', updatedAt: '2026-01-01T00:00:00Z', yolo: true } }));
    const harness = await launch(iso, log, cliWins ? ['--model', 'fixture-small', '--thinking', 'low', '--mode', 'default'] : []);
    await status(harness, cliWins ? 'model=fixture-small, thought_level=low, mode=default' : 'model=fixture-large, thought_level=high, mode=plan');
    const seen = await records(log);
    const setters = seen.filter(r => r.event === 'session/set_config_option');
    expect(setters.map(s => [s.configId, s.value])).toEqual(cliWins ? [['thought_level', 'low']] : [['model', 'fixture-large'], ['mode', 'plan'], ['thought_level', 'high']]);
    expect(seen.find(r => r.event === 'cli_acp')?.argv).toEqual(['acp', '--sandbox']);
    await harness.close();
  }
}, 15_000);

test('approved project stdio reaches native CLI ACP and is started by the harmless mock, without global writes', async () => {
  const { iso, log } = await setup();
  await mkdir(join(iso.cwd, '.agents'));
  await writeFile(join(iso.cwd, '.agents/mcp_config.json'), JSON.stringify({ mcpServers: { local: { command: process.execPath, args: [mcpProgram] } } }));
  const inspect = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
  const fingerprint = JSON.parse(inspect.stdout).fingerprint;
  const harness = await launch(iso, log, ['--approve-project-mcp', fingerprint], 'project-mcp');
  await status(harness, 'model=fixture-small');
  const seen = await records(log);
  expect(seen.find(r => r.event === 'session/new')?.params.mcpServers).toEqual([{ name: 'local', command: process.execPath, args: [mcpProgram], env: [] }]);
  expect(seen.filter(r => r.event === 'project_mcp_started')).toHaveLength(1);
  expect(seen.filter(r => r.event === 'cli_mcp')).toEqual([]);
});

test('YOLO requires explicit run flag, preserves sandbox, leaves server permission requests for normal approval', async () => {
  const { iso, log } = await setup();
  const harness = await launch(iso, log, ['--yolo'], 'yolo-supported');
  await status(harness, 'model=fixture-small');
  const seen = await records(log);
  expect(seen.find(r => r.event === 'cli_acp')?.argv).toEqual(['acp', '--sandbox', '--dangerously-skip-permissions']);
  // A mock that still asks for approval must not get an automatic answer from YOLO.
  harness.sendText('permission');
  harness.sendKey('enter');
  await harness.waitForNode(node => node.k === 'button' && String(node.p['text']).includes('Allow'));
  expect((await records(log)).filter(r => r.event === 'permission_outcome')).toEqual([]);
});

test('unsupported official entry point fails closed for YOLO, and saved JSON cannot enable the run flag', async () => {
  const { iso, log } = await setup();
  const result = await runCli(['--agy', agent, '--yolo'], { isolatedEnv: iso, env: { AGY_E2E_META_LOG: log } });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('YOLO is unavailable');
  expect((await records(log)).some(r => r.event === 'cli_acp' || r.event === 'fallback_sandbox')).toBe(false);
  const normalized = normalizeWorkspaceProfile({ model: 'fixture-large', yolo: true, approveProjectMcp: 'synthetic-ignored' });
  const merged = mergeLaunchWithWorkspaceProfile({ additionalDirectories: [] }, normalized, () => false);
  expect('yolo' in merged).toBe(false);
  expect('approveProjectMcp' in merged).toBe(false);
  expect('yolo' in normalizePrefs({ yolo: true })).toBe(false);
  expect(normalizeWorkspaceProfile({ model: 'fixture-small', mode: 'bypassPermissions' })?.mode).toBeUndefined();
});

test('missing ACP model and permission options cause no guessed setter, even with explicit requests', async () => {
  const { iso, log } = await setup();
  iso.env.AGY_E2E_CONFIG_OVERRIDE = '[]';
  const harness = await launch(iso, log, ['--model', 'fixture-large', '--mode', 'plan']);
  await status(harness, 'Local fixture configuration:');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option')).toEqual([]);
});

test('a profile cannot activate an advertised bypass mode under an opaque ID without --yolo', async () => {
  const { iso, log, state } = await setup();
  iso.env.AGY_E2E_CONFIG_OVERRIDE = JSON.stringify([{
    id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default',
    options: [{ value: 'default', name: 'Default' }, { value: 'opaque', name: 'Bypass permissions' }],
  }]);
  await writeFile(join(state, 'profiles.json'), JSON.stringify({ [iso.cwd]: { mode: 'opaque', updatedAt: '2026-01-01T00:00:00Z' } }));
  const harness = await launch(iso, log);
  await status(harness, 'mode=default');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option')).toEqual([]);
});

test('unsupported native ACP YOLO does not start an ACP subprocess', async () => {
  const { iso, log } = await setup();
  const harness = await TspHarness.launch({ agyPath: agent, isolatedEnv: iso, args: ['--yolo'], env: { AGY_E2E_META_LOG: log } });
  cleanups.push(() => harness.close());
  await harness.waitForText('YOLO is unavailable', 'main');
  expect((await records(log)).some(r => r.event === 'cli_acp' || r.event === 'session/new')).toBe(false);
});
