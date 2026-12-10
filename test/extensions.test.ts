import { afterEach, describe, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addMcpServer,
  buildBtwPrintArgs,
  buildMcpBearerAuthArgs,
  cleanConversations,
  compactConversations,
  discoverPluginMcpServers,
  enrichMcpServerEntries,
  enrichPluginManifest,
  importPlugins,
  installPlugin,
  listAgents,
  listConversationsStorage,
  listDiscoverPlugins,
  listMcpServers,
  listPlugins,
  parseAgentList,
  parseMcpAddCommand,
  parseMcpList,
  parsePluginListJson,
  parsePluginValidationJson,
  parseRemoteControlStatus,
  readCachedMcpTools,
  removeMcpServer,
  setMcpServerEnabled,
  setPluginEnabled,
  uninstallPlugin,
  validatePlugin,
} from '../src/extensions';

const tempDirs: string[] = [];

async function fakeAgyScript(): Promise<{ cwd: string; executable: string; logFile: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'agy-ext-'));
  tempDirs.push(dir);
  const logFile = join(dir, 'calls.log');
  const script = join(dir, 'agy-stub');
  await writeFile(script, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}
if [[ "$1" == "mcp" && "$2" == "list" ]]; then
  echo "NAME    TYPE   STATUS    COMMAND/URL"
  echo "fetch   stdio  enabled   uvx mcp-server-fetch"
  echo "browser stdio  disabled  npx @playwright/mcp"
elif [[ "$1" == "mcp" && "$2" == "add" ]]; then
  exit 0
elif [[ "$1" == "mcp" && "$2" == "remove" ]]; then
  exit 0
elif [[ "$1" == "plugin" && "$2" == "list" ]]; then
  echo '[{"name":"antislop","enabled":true,"version":"3.2.4","path":"/tmp/p","skills":["antislop","antislop-ui"],"rules":["antislop.md"]}]'
elif [[ "$1" == "plugin" && "$2" == "validate" ]]; then
  if [[ "$3" == *bad-plugin* ]]; then
    echo '{"dir":"/tmp/bad-plugin","name":"bad-plugin","manifest":"plugin.json","components":{"skills":1},"findings":[{"severity":"error","file":"plugin.json","message":"missing version"}]}'
    exit 1
  fi
  echo '{"dir":"/tmp/good-plugin","name":"good-plugin","manifest":"plugin.json","components":{"skills":2},"findings":[]}'
elif [[ "$1" == "plugin" && ( "$2" == "install" || "$2" == "uninstall" ) ]]; then
  exit 0
elif [[ "$1" == "agent" ]]; then
  echo "reviewer  Strict code audit agent"
elif [[ "$1" == "conversations" && "$2" == "list" ]]; then
  echo "TOTAL: 2 conversations (12.4 MB)"
elif [[ "$1" == "conversations" && ( "$2" == "compact" || "$2" == "clean" ) ]]; then
  echo "Matched 1 conversation"
fi
`, 'utf8');
  await chmod(script, 0o755);
  return { cwd: dir, executable: script, logFile };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(d => rm(d, { recursive: true, force: true })));
});

describe('official agy extension parsers and runners', () => {
  test('parses `agy mcp list` tables and empty notices cleanly', () => {
    expect(parseMcpList('')).toEqual([]);
    expect(parseMcpList('No MCP servers configured.')).toEqual([]);
    expect(parseMcpList([
      'NAME        TYPE   STATUS    COMMAND/URL',
      'fetch       stdio  enabled   uvx mcp-server-fetch',
      'playwright  stdio  disabled  npx -y @playwright/mcp@latest',
      'longname-server stdio disabled npx -y @org/server',
    ].join('\n'))).toEqual([
      { name: 'fetch', type: 'stdio', status: 'enabled', target: 'uvx mcp-server-fetch' },
      { name: 'playwright', type: 'stdio', status: 'disabled', target: 'npx -y @playwright/mcp@latest' },
      { name: 'longname-server', type: 'stdio', status: 'disabled', target: 'npx -y @org/server' },
    ]);
  });

  test('parses `agy plugin list --json` and rejects malformed top-level values', () => {
    expect(parsePluginListJson('')).toEqual([]);
    expect(() => parsePluginListJson('{}')).toThrow('expected array');
    expect(parsePluginListJson(JSON.stringify([
      { name: 'antislop', enabled: true, version: '3.2.4', path: '/p', skills: ['antislop'], rules: ['r.md'] },
      { name: 'disabled-one', enabled: false, path: '/d' },
    ]))).toEqual([
      { name: 'antislop', enabled: true, version: '3.2.4', path: '/p', skills: ['antislop'], rules: ['r.md'] },
      { name: 'disabled-one', enabled: false, path: '/d', skills: [], rules: [] },
    ]);
  });

  test('parses `agy agent` rows cleanly', () => {
    expect(parseAgentList('No agents configured.')).toEqual([]);
    expect(parseAgentList('NAME   DESCRIPTION\nqa     Verification runner')).toEqual([
      { name: 'qa', detail: 'Verification runner' },
    ]);
  });

  test('validates extension names before executing CLI subcommands', async () => {
    const { cwd, executable, logFile } = await fakeAgyScript();
    const opts = { cwd, executable };
    expect(await listMcpServers(opts)).toHaveLength(2);
    expect(await listPlugins(opts)).toHaveLength(1);
    expect(await listAgents(opts)).toEqual([{ name: 'reviewer', detail: 'Strict code audit agent' }]);

    await setMcpServerEnabled(opts, 'browser', true);
    await setPluginEnabled(opts, 'antislop', false);
    await expect(setMcpServerEnabled(opts, '--bad-flag', true)).rejects.toThrow('Invalid MCP server name');
    await expect(setPluginEnabled(opts, 'has space', false)).rejects.toThrow('Invalid plugin name');

    const log = await Bun.file(logFile).text();
    expect(log).toContain('mcp enable browser');
    expect(log).toContain('plugin disable antislop');
  });

  test('parses MCP add specs and manages MCP/plugin lifecycle subcommands safely', async () => {
    expect(parseMcpAddCommand('github npx -y @modelcontextprotocol/server-github')).toEqual({
      name: 'github',
      type: 'stdio',
      commandOrUrl: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
    });
    expect(parseMcpAddCommand('--type http remote "https://example.com/mcp"')).toEqual({
      name: 'remote',
      type: 'http',
      commandOrUrl: 'https://example.com/mcp',
      args: [],
    });
    expect(() => parseMcpAddCommand('only-name')).toThrow('Expected');
    expect(() => parseMcpAddCommand('--type bad name cmd')).toThrow('stdio');

    const parsedValidation = parsePluginValidationJson('{"dir":"/p","name":"demo","components":{"skills":1},"findings":[]}');
    expect(parsedValidation).toEqual({
      dir: '/p',
      name: 'demo',
      components: { skills: 1 },
      findings: [],
    });

    const { cwd, executable, logFile } = await fakeAgyScript();
    const opts = { cwd, executable };
    await addMcpServer(opts, parseMcpAddCommand('docs https://mcp.example.com'));
    await removeMcpServer(opts, 'docs');
    await installPlugin(opts, '/tmp/good-plugin');
    await uninstallPlugin(opts, 'good-plugin');

    const okReport = await validatePlugin(opts, '/tmp/good-plugin');
    expect(okReport.findings).toEqual([]);
    const badReport = await validatePlugin(opts, '/tmp/bad-plugin', true);
    expect(badReport.findings).toEqual([{ severity: 'error', file: 'plugin.json', message: 'missing version' }]);

    await expect(validatePlugin(opts, '--flag')).rejects.toThrow('Invalid plugin path');
    await expect(installPlugin(opts, '--flag')).rejects.toThrow('Invalid plugin install target');

    const log = await Bun.file(logFile).text();
    expect(log).toContain('mcp add --type http docs -- https://mcp.example.com');
    expect(log).toContain('mcp remove docs');
    expect(log).toContain('plugin install /tmp/good-plugin');
    expect(log).toContain('plugin uninstall good-plugin');
    expect(log).toContain('plugin validate /tmp/bad-plugin --json --strict');

    expect(parseMcpAddCommand('-e TOKEN=abc -H "Authorization: Bearer x" api https://example.com/mcp')).toEqual({
      name: 'api',
      type: 'http',
      commandOrUrl: 'https://example.com/mcp',
      args: [],
      env: ['TOKEN=abc'],
      headers: ['Authorization: Bearer x'],
    });

    await importPlugins(opts, 'claude');
    expect(await Bun.file(logFile).text()).toContain('plugin import claude');
    await expect(importPlugins(opts, '--bad')).rejects.toThrow('Invalid plugin import source');

    const pluginDir = await mkdtemp(join(tmpdir(), 'agy-plugin-meta-'));
    tempDirs.push(pluginDir);
    await writeFile(join(pluginDir, 'plugin.json'), JSON.stringify({
      displayName: 'Google Drive',
      description: 'Search and manage Drive files.',
      suggestedPrompts: ['Find Q3 budget'],
    }), 'utf8');
    await writeFile(join(pluginDir, 'auth.json'), JSON.stringify({
      providers: { google: { type: 'oauth2', clis: ['gdrive'], oauth2: { clientSecret: 'never-exposed' } } },
    }), 'utf8');
    const enriched = enrichPluginManifest({
      name: 'gdrive',
      enabled: true,
      path: pluginDir,
      skills: ['gdrive'],
      rules: [],
    });
    expect(enriched.displayName).toBe('Google Drive');
    expect(enriched.hasAuth).toBe(true);
    expect(enriched.authProviders).toEqual(['google']);
    expect(enriched.authClis).toEqual(['gdrive']);
    expect(enriched.suggestedPrompts).toEqual(['Find Q3 budget']);
    expect(JSON.stringify(enriched)).not.toContain('never-exposed');

    expect(parseRemoteControlStatus('Daemon status: inactive\nInstance name: not assigned yet.')).toEqual({
      active: false,
      statusText: 'inactive',
      raw: 'Daemon status: inactive\nInstance name: not assigned yet.',
    });
    expect(parseMcpAddCommand('github -- npx -y @modelcontextprotocol/server-github --port 3000')).toEqual({
      name: 'github',
      type: 'stdio',
      commandOrUrl: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github', '--port', '3000'],
    });
    expect(parseRemoteControlStatus('Daemon status: active (running)\nInstance name: dev-laptop')).toEqual({
      active: true,
      statusText: 'active (running)',
      instanceName: 'dev-laptop',
      raw: 'Daemon status: active (running)\nInstance name: dev-laptop',
    });

    expect(await listConversationsStorage(opts, { limit: 15, sort: 'size' })).toContain('12.4 MB');
    expect(await compactConversations(opts, { dryRun: true })).toContain('Matched 1 conversation');
    expect(await cleanConversations(opts, { dryRun: true, olderThan: '30d', keepRecent: 5 })).toContain('Matched 1 conversation');
    await expect(compactConversations(opts, { ids: ['--bad'] })).rejects.toThrow('Invalid conversation id');
    const convLog = await Bun.file(logFile).text();
    expect(convLog).toContain('conversations list --limit 15 --sort size');
    expect(convLog).toContain('conversations compact --dry-run');
    expect(convLog).toContain('conversations clean --dry-run --keep-recent 5 --older-than 30d');
  });

  test('discovers plugin MCP servers, cached tool schemas, auth hints, and Discover marketplace catalogs without reading secrets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-ext-parity-'));
    tempDirs.push(root);

    const pluginDir = join(root, 'plugins', 'figma');
    await mkdir(pluginDir, { recursive: true });
    await writeFile(join(pluginDir, 'mcp.json'), JSON.stringify({
      mcpServers: {
        figma: { type: 'http', url: 'https://mcp.figma.com/mcp' },
      },
    }), 'utf8');

    const parsedPlugins = parsePluginListJson(JSON.stringify([
      { name: 'figma', enabled: true, version: '2.2.0', path: pluginDir, skills: ['figma-use'], mcpServers: ['figma'] },
    ]));
    expect(parsedPlugins[0]?.mcpServers).toEqual(['figma']);

    const pluginMcp = discoverPluginMcpServers(parsedPlugins);
    expect(pluginMcp).toHaveLength(1);
    expect(pluginMcp[0]).toMatchObject({
      name: 'figma_figma',
      type: 'http',
      status: 'enabled',
      target: 'https://mcp.figma.com/mcp',
      pluginName: 'figma',
      supportsAuth: true,
    });

    const appDataDir = join(root, 'app');
    const figmaToolsDir = join(appDataDir, 'mcp', 'figma_figma');
    await mkdir(figmaToolsDir, { recursive: true });
    await writeFile(join(figmaToolsDir, 'get_screenshot.json'), '{}', 'utf8');
    await writeFile(join(figmaToolsDir, 'whoami.json'), '{}', 'utf8');
    await writeFile(join(figmaToolsDir, 'instructions.md'), '# docs', 'utf8');
    expect(readCachedMcpTools('figma_figma', appDataDir)).toEqual(['get_screenshot', 'whoami']);

    const enriched = enrichMcpServerEntries([
      ...pluginMcp,
      { name: 'hackmd', type: 'http', status: 'enabled', target: 'https://mcp.hackmd.io/' },
      { name: 'fetch', type: 'stdio', status: 'enabled', target: 'uvx mcp-server-fetch' },
    ], appDataDir);
    expect(enriched[0]).toMatchObject({ name: 'figma_figma', authHint: 'ready', tools: ['get_screenshot', 'whoami'] });
    expect(enriched[1]).toMatchObject({ name: 'hackmd', supportsAuth: true, authHint: 'auth-needed' });
    expect(enriched[2]).toMatchObject({ name: 'fetch', source: 'user' });
    expect(enriched[2]?.supportsAuth).toBeUndefined();

    const mpDir = join(appDataDir, 'cache', 'marketplaces', 'antigravity-plugins-official');
    await mkdir(mpDir, { recursive: true });
    await writeFile(join(mpDir, 'marketplace.json'), JSON.stringify({
      name: 'antigravity-plugins-official',
      plugins: [
        { name: 'figma', displayName: 'Figma', version: '2.2.0', description: 'Design bridge' },
        { name: 'firebase', displayName: 'Firebase', version: '1.0.0', description: 'Firebase tools', keywords: ['cloud'] },
      ],
    }), 'utf8');
    const catalog = listDiscoverPlugins(new Set(['figma']), appDataDir);
    expect(catalog).toHaveLength(2);
    expect(catalog[0]).toMatchObject({ name: 'firebase', installed: false, marketplace: 'antigravity-plugins-official' });
    expect(catalog[1]).toMatchObject({ name: 'figma', installed: true });

    // /btw print args must place flags before `-p=<prompt>` so Go flag parsing never treats flags as the prompt.
    expect(buildBtwPrintArgs('explain ACP')).toEqual([
      '--sandbox',
      '--disable-slash-commands',
      '--print-timeout',
      '90s',
      '-p=explain ACP',
    ]);
    expect(buildBtwPrintArgs('--why does this start with dashes?', { timeoutSeconds: 45 })).toEqual([
      '--sandbox',
      '--disable-slash-commands',
      '--print-timeout',
      '45s',
      '-p=--why does this start with dashes?',
    ]);
    expect(() => buildBtwPrintArgs('   ')).toThrow('Side question cannot be empty.');

    expect(buildMcpBearerAuthArgs('hackmd', 'https://mcp.hackmd.io/', 'Bearer secret-token-123')).toEqual([
      'mcp',
      'add',
      '--type',
      'http',
      '--header',
      'Authorization: Bearer secret-token-123',
      'hackmd',
      'https://mcp.hackmd.io/',
    ]);
    expect(buildMcpBearerAuthArgs('localmcp', 'http://localhost:8080/mcp', 'raw-key')).toEqual([
      'mcp',
      'add',
      '--type',
      'http',
      '--header',
      'Authorization: Bearer raw-key',
      'localmcp',
      'http://localhost:8080/mcp',
    ]);
    expect(() => buildMcpBearerAuthArgs('hackmd', 'http://evil.example/mcp', 'tok')).toThrow('https://');
    expect(() => buildMcpBearerAuthArgs('hackmd', 'https://mcp.hackmd.io/', 'bad\ntoken')).toThrow('valid API token');
  });
});
