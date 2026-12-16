import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createIsolatedEnv, runCli, type IsolatedEnv } from './harness/cli-runner';
import { TspHarness } from './harness/tsp-emulator';
import { mergeLaunchWithWorkspaceProfile, normalizeWorkspaceProfile } from '../../src/workspace-profiles';
import { normalizePrefs } from '../../src/prefs';
import { SessionModels } from '../../src/session-names';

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
  await writeFile(log, '');
  // Historical front-end state must never override current official ACP values.
  await writeFile(join(state, 'prefs.json'), JSON.stringify({ rememberModel: true, lastModel: 'fixture-large', lastThinking: 'high', yolo: true }));
  return { iso, log, state };
}
async function records(log: string): Promise<Array<Record<string, any>>> {
  return (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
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
  const mode = await harness.waitForNode(node => node.p['role'] === 'agy.composer.mode');
  expect(mode.p['text']).toBe('Default');
  const seen = await records(log);
  expect(seen.filter(r => r.event === 'session/set_config_option')).toEqual([]);
  expect(seen.find(r => r.event === 'cli_acp')?.argv).toEqual(['acp', '--sandbox']);
});

test('explicit workspace profile overrides ACP, and explicit CLI wins each profile field', async () => {
  for (const cliWins of [false, true]) {
    const { iso, log, state } = await setup();
    await writeNativeSettings(iso, JSON.stringify({ model: 'Rejected synthetic model' }));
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
  const harness = await launch(iso, log, ['--yolo', '--remember-project-mcp'], 'project-mcp');
  await status(harness, 'model=fixture-small');
  const seen = await records(log);
  expect(seen.find(r => r.event === 'session/new')?.params.mcpServers).toEqual([{ name: 'local', command: process.execPath, args: [mcpProgram], env: [] }]);
  expect(seen.filter(r => r.event === 'project_mcp_started')).toHaveLength(1);
  expect(seen.filter(r => r.event === 'cli_mcp')).toEqual([]);

  harness.sendText('/mcp');
  harness.sendKey('enter');
  const picker = await harness.waitForNode(node => node.k === 'picker' && node.p['title'] === 'MCP servers (/mcp)'
    && node.p['state'] === 'ready' && JSON.stringify(node.p['items']).includes('mcp-server-fetch'));
  expect(picker.p['items']).toContainEqual(expect.objectContaining({ id: 'local', label: 'local', badges: [
    { text: 'stdio', tone: 'neutral' }, { text: 'Project', tone: 'info' }, { text: 'Sent to ACP', tone: 'neutral' },
  ] }));
  expect(JSON.stringify(picker.p)).not.toContain(mcpProgram);
  harness.sendSelect(picker.id, 'local');
  const selected = await harness.waitForNode(node => node.id === picker.id && node.p['selected'] === 'local');
  expect(selected.p['actions']).not.toContainEqual(expect.objectContaining({ id: 'remove' }));
  expect(selected.p['actions']).toContainEqual(expect.objectContaining({ id: 'toggle', disabled: true }));
  harness.sendActivate(picker.id, 'local');
  expect((await records(log)).filter(r => r.event === 'cli_mcp').map(r => r.argv)).toEqual([['mcp', 'list']]);
});

test('remembered project MCP is loaded in that workspace only and stops after config changes or revocation', async () => {
  const { iso, log, state } = await setup();
  const path = 'fixture-mcp.json';
  const server = {
    command: process.execPath, args: [mcpProgram], env: { FIXTURE_SECRET: 'synthetic-value' },
  };
  const json = JSON.stringify({ mcpServers: { local: server } });
  const file = join(iso.cwd, path);
  await writeFile(file, json);
  const other = join(iso.root, 'other-workspace');
  await mkdir(other);
  await writeFile(join(other, path), json);
  await mkdir(join(other, '.agents'));
  await writeFile(join(other, '.agents/mcp_config.json'), json);

  for (const args of [
    ['--remember-project-mcp', '--project-mcp-config', path],
    ['--yolo'],
    ['--cwd', other, '--yolo'],
  ]) {
    const harness = await launch(iso, log, args, 'project-mcp');
    await status(harness, 'model=fixture-small');
    await harness.close();
  }
  const trustDirectory = join(state, 'project-mcp-trust');
  const [entry] = await readdir(trustDirectory);
  const saved = await readFile(join(trustDirectory, entry), 'utf8');
  expect(saved).not.toContain(mcpProgram);
  expect(saved).not.toContain('synthetic-value');
  const inspection = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
  expect(JSON.parse(inspection.stdout)).toEqual({ config: 'found', approval: 'approved',
    servers: [{ name: 'local', environmentNames: ['FIXTURE_SECRET'] }] });

  await writeFile(file, json.replace('synthetic-value', 'synthetic-change'));
  const afterChange = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
  expect(JSON.parse(afterChange.stdout).approval).toBe('changed');
  const changed = await launch(iso, log, ['--yolo'], 'project-mcp');
  await status(changed, 'model=fixture-small');
  await changed.close();

  await writeFile(file, json);
  const forget = await runCli(['--forget-project-mcp'], { isolatedEnv: iso });
  expect(forget.exitCode).toBe(0);
  expect(await readdir(trustDirectory)).toEqual([]);
  const revoked = await launch(iso, log, ['--yolo'], 'project-mcp');
  await status(revoked, 'model=fixture-small');

  const seen = await records(log);
  expect(seen.filter(r => r.event === 'session/new').map(r => r.params.mcpServers.length)).toEqual([1, 1, 0, 0, 0]);
  expect(seen.filter(r => r.event === 'project_mcp_started')).toHaveLength(2);
}, 15_000);

test('explicit YOLO uses the official ACP flag without sandboxing or an ACP mode setter', async () => {
  const { iso, log } = await setup();
  const harness = await launch(iso, log, ['--yolo', '--sandbox']);
  await status(harness, 'model=fixture-small, thought_level=medium, mode=default');
  await harness.waitForText('YOLO', 'dock');
  const seen = await records(log);
  expect(seen.find(r => r.event === 'cli_acp')?.argv).toEqual(['acp', '--dangerously-skip-permissions']);
  expect(seen.filter(r => r.event === 'session/set_config_option')).toEqual([]);

  const mode = await harness.waitForNode(node => node.p['role'] === 'agy.composer.mode');
  expect(mode.p['text']).toBe('YOLO');
  harness.sendAction(mode.id, 'click');
  const picker = await harness.waitForNode(node => node.k === 'picker' && node.p['title'] === 'Session mode');
  expect(picker.p['subtitle']).toBe('YOLO active · Terminal sandbox off for this launch');
  expect(picker.p['current']).toEqual(['default']);
  expect(picker.p['items']).toEqual([
    expect.objectContaining({ id: 'default', label: 'Default', badges: [{ text: 'Current ACP mode', tone: 'success' }] }),
    expect.objectContaining({ id: 'plan', label: 'Plan' }),
  ]);
  harness.sendKey('esc');
  harness.sendText('/permissions');
  harness.sendKey('enter');
  await harness.waitForText('Off for this launch', 'layer');
  harness.sendKey('esc');
  harness.sendText('permission');
  harness.sendKey('enter');
  await harness.waitForNode(node => node.k === 'button' && String(node.p['text']).includes('Allow'));
  expect((await records(log)).filter(r => r.event === 'permission_outcome')).toEqual([]);
});

test('the user settings switch affects future launches and no-yolo overrides it', async () => {
  const { iso, log, state } = await setup();
  const harness = await launch(iso, log);
  await status(harness, 'mode=default');
  harness.sendText('/settings');
  harness.sendKey('enter');
  await harness.waitForNode(node => node.k === 'prefs');
  harness.sendAction('layer.prefs', 'page', { value: 'permissions' });
  await harness.waitForNode(node => node.k === 'prefs' && node.p['page'] === 'permissions');
  harness.sendChange('layer.prefs', { item: 'defaultYolo', on: true });
  await harness.waitForNode(node => node.k === 'prefs' && /"id":"defaultYolo"[^}]*"on":true/.test(JSON.stringify(node.p)));
  await harness.close();
  expect(JSON.parse(await readFile(join(state, 'prefs.json'), 'utf8')).defaultYolo).toBe(true);

  const next = await launch(iso, log);
  await status(next, 'mode=default');
  await next.waitForText('YOLO', 'dock');
  await next.close();

  for (const args of [[], ['--no-yolo'], ['--sandbox']]) {
    const result = await runCli(['--agy', agent, ...args], { isolatedEnv: iso, env: { AGY_E2E_META_LOG: log } });
    expect(result.exitCode).toBe(0);
  }
  const seen = await records(log);
  expect(seen.filter(r => r.event === 'cli_acp').map(r => r.argv)).toEqual([
    ['acp', '--sandbox'], ['acp', '--dangerously-skip-permissions'],
  ]);
  expect(seen.filter(r => r.event === 'fallback_sandbox').map(r => r.argv)).toEqual([
    ['--dangerously-skip-permissions'], ['--sandbox'], ['--sandbox'],
  ]);
});

test('permission bypass stays separate from ACP mode and passthrough commands', async () => {
  const { iso, log } = await setup();
  const invocations = [
    ['--agy', agent, '--yolo', '-p', 'fixture prompt'],
    ['acp', '--agy', agent, '--yolo'],
    ['acp', '--agy', agent, '--dangerously-skip-permissions'],
    ['--agy', agent, '--mode', 'yolo'],
    ['--agy', agent, '--yolo', '--no-yolo'],
  ];
  for (const args of invocations) {
    const result = await runCli(args, {
      isolatedEnv: iso,
      env: { AGY_E2E_META_LOG: log },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--yolo');
    expect(await records(log)).toEqual([]);
  }
});

test('workspace profiles and invalid user preferences cannot enable permission bypass', () => {
  const normalized = normalizeWorkspaceProfile({ model: 'fixture-large', defaultYolo: true, yolo: true, trustProjectMcp: true });
  const merged = mergeLaunchWithWorkspaceProfile({ additionalDirectories: [] }, normalized, () => false);
  expect('yolo' in merged).toBe(false);
  expect('defaultYolo' in merged).toBe(false);
  expect('trustProjectMcp' in merged).toBe(false);
  expect('yolo' in normalizePrefs({ yolo: true })).toBe(false);
  expect(normalizePrefs({ defaultYolo: 'true' }).defaultYolo).toBe(false);
  expect(normalizeWorkspaceProfile({ model: 'fixture-small', mode: 'bypassPermissions' })?.mode).toBeUndefined();
});

test('missing ACP model and permission options cause no guessed setter, even with explicit requests', async () => {
  const { iso, log } = await setup();
  iso.env.AGY_E2E_CONFIG_OVERRIDE = '[]';
  const harness = await launch(iso, log, ['--model', 'fixture-large', '--mode', 'plan']);
  await status(harness, 'Local fixture configuration:');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option')).toEqual([]);
});

test('a profile cannot activate an advertised bypass mode under an opaque ID', async () => {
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

test('explicit advertised Auto mode requests sandboxing and leaves ACP permission prompts interactive', async () => {
  const { iso, log } = await setup();
  iso.env.AGY_E2E_CONFIG_OVERRIDE = JSON.stringify([{
    id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default',
    options: [{ value: 'default', name: 'Default' }, { value: 'auto', name: 'Auto' }],
  }]);
  const harness = await launch(iso, log, ['--mode', 'auto']);
  await status(harness, 'mode=auto');
  const seen = await records(log);
  expect(seen.find(r => r.event === 'cli_acp')?.argv).toEqual(['acp', '--sandbox']);
  expect(seen.filter(r => r.event === 'session/set_config_option').map(r => r.value)).toEqual(['auto']);
  harness.sendText('permission');
  harness.sendKey('enter');
  await harness.waitForNode(node => node.k === 'button' && String(node.p['text']).includes('Allow'));
  expect((await records(log)).filter(r => r.event === 'permission_outcome')).toEqual([]);
});

async function writeNativeSettings(iso: IsolatedEnv, content: string) {
  const directory = join(iso.home, '.gemini', 'antigravity-cli');
  await mkdir(directory, { recursive: true });
  const file = join(directory, 'settings.json');
  await writeFile(file, content);
  return file;
}

test('new chat selects the advertised label from native settings before the first prompt and leaves the file intact', async () => {
  const { iso, log } = await setup();
  const settings = JSON.stringify({ model: 'Large synthetic model', agentMode: 'plan', yolo: true });
  const file = await writeNativeSettings(iso, settings);
  const harness = await launch(iso, log);
  await status(harness, 'model=fixture-large, thought_level=high, mode=default');
  const seen = await records(log);
  const setters = seen.filter(r => r.event === 'session/set_config_option');
  expect(setters.map(r => [r.configId, r.value])).toEqual([['model', 'fixture-large']]);
  expect(seen.indexOf(setters[0])).toBeLessThan(seen.findIndex(r => r.event === 'session/prompt'));
  expect(await readFile(file, 'utf8')).toBe(settings);
});

function advertiseNeon(iso: IsolatedEnv) {
  iso.env.AGY_E2E_CONFIG_OVERRIDE = JSON.stringify([{
    id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'fixture-small',
    options: [
      { value: 'fixture-small', name: 'Small synthetic model' },
      { value: 'fixture-large', name: 'Large synthetic model' },
      { value: 'fixture-neon', name: 'Gemini 4 Neon' },
      { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Gemini 4 Neon)' },
      { value: 'fixture-orchestrator-carbon', name: 'Orchestrator (Carbon)' },
    ],
  }]);
}

test('the official Orchestrator (Neon) preference selects the corresponding advertised planner', async () => {
  const { iso, log } = await setup();
  await writeNativeSettings(iso, JSON.stringify({ model: 'Orchestrator (Neon)' }));
  advertiseNeon(iso);
  const harness = await launch(iso, log);
  await status(harness, 'model=gemini-pro-orchestrator-neon');
  const seen = await records(log);
  expect(seen.filter(r => r.event === 'session/set_config_option').map(r => [r.configId, r.value]))
    .toEqual([['model', 'gemini-pro-orchestrator-neon']]);
});

test('new conversations reread the native model and skip a setter when ACP already uses it', async () => {
  const { iso, log } = await setup();
  const file = await writeNativeSettings(iso, JSON.stringify({ model: 'Small synthetic model' }));
  const harness = await launch(iso, log, [], 'new-with-config');
  await status(harness, 'model=fixture-small');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option')).toEqual([]);
  await writeFile(file, JSON.stringify({ model: 'Large synthetic model' }));
  harness.sendText('/new');
  harness.sendKey('enter');
  await harness.waitForText('Large synthetic model', 'dock');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option').map(r => r.value)).toEqual(['fixture-large']);
});

test('unavailable or missing native defaults leave the ACP model unchanged', async () => {
  const invalid = await setup();
  await writeNativeSettings(invalid.iso, JSON.stringify({ model: 'Unavailable synthetic choice' }));
  const fresh = await launch(invalid.iso, invalid.log);
  await status(fresh, 'model=fixture-small');
  expect((await records(invalid.log)).filter(r => r.event === 'session/set_config_option')).toEqual([]);
  await fresh.close();

  const resumed = await setup();
  const reopened = await launch(resumed.iso, resumed.log, ['--resume', 'e2e-session-1']);
  await status(reopened, 'model=fixture-large');
  const seen = await records(resumed.log);
  expect(seen.some(r => ['session/load', 'session/resume'].includes(r.event))).toBe(true);
  expect(seen.filter(r => r.event === 'session/set_config_option')).toEqual([]);
}, 15_000);

for (const args of [['-c'], ['--resume', 'e2e-session-1']]) {
  test(`${args[0]} applies the saved Orchestrator to the restored session before the first prompt`, async () => {
    const { iso, log } = await setup();
    advertiseNeon(iso);
    const settings = JSON.stringify({ model: 'Orchestrator (Neon)' });
    const file = await writeNativeSettings(iso, settings);
    const harness = await launch(iso, log, args);
    await status(harness, 'model=gemini-pro-orchestrator-neon');
    const seen = await records(log);
    const setters = seen.filter(r => r.event === 'session/set_config_option');
    expect(setters.map(r => [r.sessionId, r.configId, r.value]))
      .toEqual([['e2e-session-1', 'model', 'gemini-pro-orchestrator-neon']]);
    const loadIndex = seen.findIndex(r => r.event === 'session/load');
    expect(loadIndex).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf(setters[0])).toBeGreaterThan(loadIndex);
    expect(seen.indexOf(setters[0])).toBeLessThan(seen.findIndex(r => r.event === 'session/prompt'));
    expect(await readFile(file, 'utf8')).toBe(settings);
  }, 12_000);
}

for (const action of ['open', 'resume']) {
  test(`/sessions ${action} restores the target conversation model before the native default`, async () => {
    const { iso, log, state } = await setup();
    const models = new SessionModels(iso.cwd, join(state, 'session-models'));
    await models.set('e2e-session-1', 'gemini-pro-orchestrator-neon');
    advertiseNeon(iso);
    const file = await writeNativeSettings(iso, JSON.stringify({ model: 'Small synthetic model' }));
    const harness = await launch(iso, log);
    await status(harness, 'model=fixture-small');
    await writeFile(file, JSON.stringify({ model: 'Orchestrator (Carbon)' }));
    harness.sendText('/sessions');
    harness.sendKey('enter');
    const picker = await harness.waitForNode(n => n.k === 'picker' && n.p.title === 'Conversations' &&
      n.p.state === 'ready' && Array.isArray(n.p.order) && n.p.order.includes('e2e-session-1'));
    harness.sendSelect(picker.id, 'e2e-session-1');
    await harness.waitForNode(n => n.id === picker.id && n.p.selected === 'e2e-session-1');
    harness.sendAction(picker.id, action);
    await harness.waitForText('Orchestrator (Gemini 4 Neon)', 'dock', 3_000);
    await harness.close();
    expect(await models.get('e2e-session-active')).toBe('fixture-small');
    expect(await models.get('e2e-session-1')).toBe('gemini-pro-orchestrator-neon');
    const seen = await records(log);
    expect(seen.some(r => r.event === (action === 'open' ? 'session/load' : 'session/resume') &&
      r.sessionId === 'e2e-session-1')).toBe(true);
    expect(seen.filter(r => r.event === 'session/set_config_option').map(r => [r.sessionId, r.configId, r.value]))
      .toEqual([['e2e-session-1', 'model', 'gemini-pro-orchestrator-neon']]);
  }, 12_000);
}

test('continue respects profile and CLI overrides and skips unchanged or unavailable models', async () => {
  for (const { saved, profile, cli, expected } of [
    { saved: 'Orchestrator (Neon)', profile: 'fixture-small', cli: undefined, expected: 'fixture-small' },
    { saved: 'Orchestrator (Neon)', profile: 'fixture-small', cli: 'fixture-neon', expected: 'fixture-neon' },
    { saved: 'Large synthetic model', profile: undefined, cli: undefined, expected: 'fixture-large' },
    { saved: 'Unavailable synthetic model', profile: undefined, cli: undefined, expected: 'fixture-large' },
  ]) {
    const { iso, log, state } = await setup();
    advertiseNeon(iso);
    await writeNativeSettings(iso, JSON.stringify({ model: saved }));
    if (profile) {
      await new SessionModels(iso.cwd, join(state, 'session-models')).set('e2e-session-1', 'fixture-orchestrator-carbon');
      await writeFile(join(state, 'profiles.json'), JSON.stringify({ [iso.cwd]: { model: profile, updatedAt: '2026-01-01T00:00:00Z' } }));
    }
    const harness = await launch(iso, log, cli ? ['-c', '--model', cli] : ['-c']);
    await status(harness, `model=${expected}`);
    const setters = (await records(log)).filter(r => r.event === 'session/set_config_option');
    expect(setters.map(r => r.value)).toEqual(expected === 'fixture-large' ? [] : [expected]);
    await harness.close();
  }
}, 25_000);

test('continue and explicit resume recall distinct main models across restarts and changed defaults', async () => {
  const { iso, log } = await setup();
  advertiseNeon(iso);
  const settings = await writeNativeSettings(iso, JSON.stringify({ model: 'Orchestrator (Neon)' }));
  const first = await launch(iso, log, ['-c']);
  await status(first, 'model=gemini-pro-orchestrator-neon');
  await first.close();

  const second = await launch(iso, log, ['--resume', 'e2e-session-2']);
  await status(second, 'model=gemini-pro-orchestrator-neon');
  second.sendText('/model fixture-orchestrator-carbon');
  second.sendKey('enter');
  await second.waitForText('Orchestrator (Carbon)', 'dock');
  await second.waitForReady();
  await second.close();

  await writeFile(settings, JSON.stringify({ model: 'Small synthetic model' }));
  await writeFile(log, '');
  const continued = await launch(iso, log, ['-c']);
  await continued.waitForText('Orchestrator (Gemini 4 Neon)', 'dock');
  await status(continued, 'model=gemini-pro-orchestrator-neon');
  await continued.close();
  const resumed = await launch(iso, log, ['--resume', 'e2e-session-2']);
  await status(resumed, 'model=fixture-orchestrator-carbon');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option').map(r => [r.sessionId, r.value]))
    .toEqual([['e2e-session-1', 'gemini-pro-orchestrator-neon'], ['e2e-session-2', 'fixture-orchestrator-carbon']]);
}, 25_000);

test('disabled or unavailable session history falls back without losing the saved model', async () => {
  for (const rememberModel of [true, false]) {
    const { iso, log, state } = await setup();
    advertiseNeon(iso);
    const models = new SessionModels(iso.cwd, join(state, 'session-models'));
    // Even an exact display label is not a valid stored ID.
    const id = rememberModel ? 'Orchestrator (Carbon)' : 'fixture-orchestrator-carbon';
    await models.set('e2e-session-1', id);
    await writeFile(join(state, 'prefs.json'), JSON.stringify({ rememberModel }));
    await writeNativeSettings(iso, JSON.stringify({ model: 'Orchestrator (Neon)' }));
    const harness = await launch(iso, log, ['-c']);
    await status(harness, 'model=gemini-pro-orchestrator-neon');
    await harness.close();
    expect(await models.get('e2e-session-1')).toBe(id);
  }
}, 15_000);

test('one-shot prompts and rejected switches leave the confirmed main model intact', async () => {
  const { iso, log, state } = await setup();
  const models = new SessionModels(iso.cwd, join(state, 'session-models'));
  await models.set('e2e-session-1', 'fixture-large');
  await writeNativeSettings(iso, JSON.stringify({ model: 'Small synthetic model' }));
  const harness = await launch(iso, log, ['-c']);
  await status(harness, 'model=fixture-large');
  expect((await records(log)).filter(r => r.event === 'session/set_config_option')).toEqual([]);
  harness.sendText('/model fixture-small /fixture-status');
  harness.sendKey('enter');
  await status(harness, 'model=fixture-small');
  await harness.waitForText('Large synthetic model', 'dock');
  harness.sendText('/model fixture-rejected');
  harness.sendKey('enter');
  await harness.waitForText('fixture config selection rejected');
  await harness.close();
  expect(await models.get('e2e-session-1')).toBe('fixture-large');
}, 15_000);

test('Settings forgets only the active conversation and the next continue uses the default', async () => {
  const { iso, log, state } = await setup();
  const models = new SessionModels(iso.cwd, join(state, 'session-models'));
  await models.set('e2e-session-1', 'fixture-large');
  await models.set('e2e-session-2', 'fixture-large');
  await writeNativeSettings(iso, JSON.stringify({ model: 'Small synthetic model' }));
  const harness = await launch(iso, log, ['-c']);
  await status(harness, 'model=fixture-large');
  harness.sendText('/settings');
  harness.sendKey('enter');
  await harness.waitForNode(node => node.k === 'prefs');
  harness.sendAction('layer.prefs', 'page', { value: 'session' });
  await harness.waitForNode(node => node.k === 'prefs' && node.p.page === 'session');
  harness.sendAction('layer.prefs', 'clear-remembered-model');
  await harness.waitForText('Model forgotten');
  await harness.close();
  expect(await models.get('e2e-session-1')).toBeUndefined();
  expect(await models.get('e2e-session-2')).toBe('fixture-large');
  const reopened = await launch(iso, log, ['-c']);
  await status(reopened, 'model=fixture-small');
}, 15_000);
