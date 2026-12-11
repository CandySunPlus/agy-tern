import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createIsolatedEnv, runCli, type IsolatedEnv } from './e2e/harness/cli-runner';
import { approvedProjectMcp, readProjectMcp } from '../src/project-mcp';
import { connectAgent } from '../src/agent';
import type { AgentSession } from '../src/contracts';

const fixture = resolve(import.meta.dir, 'e2e/fixtures/e2e-agent.ts');
const mcpProgram = resolve(import.meta.dir, 'fixtures/stdio-mcp.ts');
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });
const definition = { command: process.execPath, args: [mcpProgram], env: { SYNTHETIC_GREETING: 'hello-local-only' } };
const json = (server: object = definition) => JSON.stringify({ mcpServers: { local: server } });
async function isolated(): Promise<IsolatedEnv> {
  const iso = await createIsolatedEnv({ seedFiles: { '.agents/mcp_config.json': json() } });
  cleanups.push(() => iso.cleanup());
  return iso;
}
async function inspection(iso: IsolatedEnv, args: string[] = []) {
  const result = await runCli(['--inspect-project-mcp', ...args], { isolatedEnv: iso });
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout) as { config: string; approval: string; servers: Array<{ name: string; environmentNames: string[] }> };
}

test('CLI inspection lists only server and environment names; default and YOLO launch without injecting project MCP', async () => {
  const iso = await isolated();
  const inspected = await inspection(iso);
  expect(inspected).toEqual({ config: 'found', approval: 'not-saved', servers: [{ name: 'local', environmentNames: ['SYNTHETIC_GREETING'] }] });
  const shown = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
  expect(shown.stdout).not.toContain('hello-local-only');
  expect(shown.stdout).not.toContain(mcpProgram);
  for (const args of [[], ['--yolo']]) {
    const run = await runCli(['--agy', fixture, ...args], { isolatedEnv: iso });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('E2E_SANDBOX_FALLBACK');
    expect(run.stderr).not.toContain('Project MCP');
    expect(run.stderr).not.toContain('hello-local-only');
  }
  expect(approvedProjectMcp({ cwd: iso.cwd })).toEqual([]);
});

test('approval changes with command, args, env names, env values, file identity and real project root', async () => {
  const iso = await isolated();
  const other = await isolated();
  const original = readProjectMcp({ cwd: iso.cwd });
  expect(approvedProjectMcp({ cwd: iso.cwd }, original)).toHaveLength(1);
  expect(() => approvedProjectMcp({ cwd: other.cwd }, original)).toThrow('configuration changed');
  const file = join(iso.cwd, '.agents/mcp_config.json');
  for (const changed of [
    { ...definition, command: 'synthetic-other-command' },
    { ...definition, args: ['synthetic-other-argument'] },
    { ...definition, env: { SYNTHETIC_OTHER: 'hello-local-only' } },
    { ...definition, env: { SYNTHETIC_GREETING: 'hello-changed' } },
  ]) {
    await writeFile(file, json(changed));
    expect(() => approvedProjectMcp({ cwd: iso.cwd }, original)).toThrow('configuration changed');
  }
  // Formatting alone has no effect on the launch definitions.
  await writeFile(file, JSON.stringify(JSON.parse(json()), null, 2));
  expect(approvedProjectMcp({ cwd: iso.cwd }, original)).toHaveLength(1);
  await writeFile(join(iso.cwd, 'explicit.json'), json());
  const explicit = { cwd: iso.cwd, projectMcpConfig: 'explicit.json' };
  expect(() => approvedProjectMcp(explicit, original)).toThrow('configuration changed');
  expect(approvedProjectMcp(explicit, readProjectMcp(explicit))).toHaveLength(1);
});

test('rejects paths and symlinks outside the real root, malformed JSON and unsupported transports without echoing contents', async () => {
  const iso = await isolated();
  const outside = join(iso.root, 'outside.json');
  await writeFile(outside, json());
  await symlink(outside, join(iso.cwd, 'linked.json'));
  for (const path of [outside, '../outside.json', 'linked.json', 'missing.json']) {
    const result = await runCli(['--inspect-project-mcp', '--project-mcp-config', path], { isolatedEnv: iso });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain('hello-local-only');
  }
  const file = join(iso.cwd, '.agents/mcp_config.json');
  for (const invalid of ['{"mcpServers":hello-local-only}', json({ url: 'https://example.invalid' }), json({ command: 'synthetic', args: [1] }), json({ ...definition, unexpected: 'hello-local-only' })]) {
    await writeFile(file, invalid);
    const result = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain('hello-local-only');
  }
});

test('native global servers are not reinjected by name or identical definition, and no global file is changed', async () => {
  const iso = await isolated();
  const globalFile = join(iso.home, '.gemini/config/mcp_config.json');
  await mkdir(join(iso.home, '.gemini/config'), { recursive: true });
  for (const global of [json(), JSON.stringify({ mcpServers: { alias: definition } })]) {
    await writeFile(globalFile, global);
    expect((await inspection(iso)).servers).toEqual([]);
    expect(await readFile(globalFile, 'utf8')).toBe(global);
  }
  await writeFile(globalFile, 'invalid synthetic JSON');
  const result = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('deduplicate');
});

test('new, load, resume, fork and reopened connections inject approved stdio, revalidate changes, and do not spread to clean workspaces', async () => {
  const iso = await isolated();
  const previous = { HOME: process.env.HOME, AGY_E2E_SCENARIO: process.env.AGY_E2E_SCENARIO, AGY_E2E_META_LOG: process.env.AGY_E2E_META_LOG };
  const log = join(iso.logsDir, 'synthetic-lifecycle.jsonl');
  Object.assign(process.env, { HOME: iso.home, AGY_E2E_SCENARIO: 'project-mcp fork-and-models', AGY_E2E_META_LOG: log });
  let session: AgentSession | undefined;
  const events = { update() {}, permission(p: { answer(id: null): void }) { p.answer(null); }, diagnostic() {}, disconnected() {} };
  try {
    const options = { cwd: iso.cwd, executable: fixture, projectMcpApproval: readProjectMcp({ cwd: iso.cwd }) };
    session = await connectAgent(options, events);
    await session.loadSession('e2e-session-1');
    await session.resumeSession!('e2e-session-2');
    await session.forkSession!();
    await session.newSession();
    const monitored = [{ name: 'local', command: definition.command, args: definition.args }];
    expect(session.mcpProcessCommands).toEqual(monitored);
    const baseline = (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s));
    const lifecycle = baseline.filter(r => ['session/new', 'session/load', 'session/resume', 'session/fork'].includes(r.event));
    expect(lifecycle).toHaveLength(5);
    for (const request of lifecycle) expect(request.params?.mcpServers ?? request.mcpServers).toEqual([{ name: 'local', ...definition, env: [{ name: 'SYNTHETIC_GREETING', value: 'hello-local-only' }] }]);
    expect(baseline.filter(r => r.event === 'project_mcp_started')).toHaveLength(5);
    expect(baseline.filter(r => r.event === 'session/set_config_option')).toEqual([]);
    await writeFile(join(iso.cwd, '.agents/mcp_config.json'), json({ ...definition, env: { SYNTHETIC_CHANGED: 'local-only' } }));
    for (const change of [() => session!.newSession(), () => session!.loadSession('e2e-session-1'), () => session!.resumeSession!('e2e-session-2'), () => session!.forkSession!()]) await expect(change()).rejects.toThrow('configuration changed');
    expect(session.mcpProcessCommands).toEqual(monitored);
    const afterRejection = (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s));
    expect(afterRejection.filter(r => r.event === 'project_mcp_started')).toHaveLength(5);
    await session.close();
    session = undefined;
    await expect(connectAgent(options, events)).rejects.toThrow('configuration changed');
    const updated = { ...options, projectMcpApproval: readProjectMcp(options) };
    session = await connectAgent(updated, events);
    await session.resumeSession!('e2e-session-2');
    await session.close();
    session = undefined;
    const clean = await createIsolatedEnv();
    cleanups.push(() => clean.cleanup());
    await expect(connectAgent({ ...updated, cwd: clean.cwd }, events)).rejects.toThrow('configuration changed');
    session = await connectAgent({ ...updated, projectMcpApproval: undefined, cwd: clean.cwd }, events);
    expect(session.mcpProcessCommands).toEqual([]);
    await session.prompt('inspect');
    const records = (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s));
    expect(records.filter(r => r.event === 'session/new').at(-1).params.mcpServers).toEqual([]);
    expect(records.filter(r => r.event === 'session/resume').at(-1).mcpServers[0].env).toEqual([{ name: 'SYNTHETIC_CHANGED', value: 'local-only' }]);
  } finally {
    await session?.close();
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
