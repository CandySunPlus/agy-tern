import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createIsolatedEnv, runCli, type IsolatedEnv } from './e2e/harness/cli-runner';
import { approvedProjectMcp, inspectProjectMcp } from '../src/project-mcp';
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
  return JSON.parse(result.stdout) as { fingerprint: string; servers: Array<{ name: string; environmentNames: string[] }> };
}

test('CLI inspection discloses identity and env names, requires exact explicit approval before any agent starts', async () => {
  const iso = await isolated();
  const inspected = await inspection(iso);
  expect(inspected.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(inspected.servers).toEqual([{ name: 'local', environmentNames: ['SYNTHETIC_GREETING'] }]);
  const shown = await runCli(['--inspect-project-mcp'], { isolatedEnv: iso });
  expect(shown.stdout).not.toContain('hello-local-only');
  expect(shown.stdout).not.toContain(mcpProgram);
  for (const args of [[], ['--yolo']]) {
    const rejected = await runCli(['--agy', fixture, ...args], { isolatedEnv: iso });
    expect(rejected.exitCode).toBe(1);
    expect(rejected.stderr).toContain('Project MCP is not approved');
    expect(rejected.stderr).not.toContain('hello-local-only');
  }
  expect(() => approvedProjectMcp({ cwd: iso.cwd })).toThrow('not approved');
  expect(approvedProjectMcp({ cwd: iso.cwd, approveProjectMcp: inspected.fingerprint })).toHaveLength(1);
});

test('approval changes with command, args, env names, env values, file identity and real project root', async () => {
  const iso = await isolated();
  const other = await isolated();
  const original = await inspection(iso);
  expect((await inspection(other)).fingerprint).not.toBe(original.fingerprint);
  expect(() => approvedProjectMcp({ cwd: other.cwd, approveProjectMcp: original.fingerprint })).toThrow('not approved');
  const file = join(iso.cwd, '.agents/mcp_config.json');
  for (const changed of [
    { ...definition, command: 'synthetic-other-command' },
    { ...definition, args: ['synthetic-other-argument'] },
    { ...definition, env: { SYNTHETIC_OTHER: 'hello-local-only' } },
    { ...definition, env: { SYNTHETIC_GREETING: 'hello-changed' } },
  ]) {
    await writeFile(file, json(changed));
    expect((await inspection(iso)).fingerprint).not.toBe(original.fingerprint);
    expect(() => approvedProjectMcp({ cwd: iso.cwd, approveProjectMcp: original.fingerprint })).toThrow('not approved');
  }
  await writeFile(file, json());
  await writeFile(join(iso.cwd, 'explicit.json'), json());
  const explicit = await inspection(iso, ['--project-mcp-config', 'explicit.json']);
  expect(explicit.fingerprint).not.toBe(original.fingerprint);
  expect(approvedProjectMcp({ cwd: iso.cwd, projectMcpConfig: 'explicit.json', approveProjectMcp: explicit.fingerprint })).toHaveLength(1);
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
    const options = { cwd: iso.cwd, executable: fixture, approveProjectMcp: inspectProjectMcp({ cwd: iso.cwd }).fingerprint };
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
    for (const change of [() => session!.newSession(), () => session!.loadSession('e2e-session-1'), () => session!.resumeSession!('e2e-session-2'), () => session!.forkSession!()]) await expect(change()).rejects.toThrow('not approved');
    expect(session.mcpProcessCommands).toEqual(monitored);
    const afterRejection = (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s));
    expect(afterRejection.filter(r => r.event === 'project_mcp_started')).toHaveLength(5);
    await session.close();
    session = undefined;
    await expect(connectAgent(options, events)).rejects.toThrow('not approved');
    const updated = { ...options, approveProjectMcp: inspectProjectMcp(options).fingerprint };
    session = await connectAgent(updated, events);
    await session.resumeSession!('e2e-session-2');
    await session.close();
    session = undefined;
    const clean = await createIsolatedEnv();
    cleanups.push(() => clean.cleanup());
    session = await connectAgent({ ...updated, cwd: clean.cwd }, events);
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
