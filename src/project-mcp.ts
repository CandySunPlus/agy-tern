import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { McpServerStdio } from '@agentclientprotocol/sdk';

export interface ProjectMcpOptions {
  cwd: string;
  projectMcpConfig?: string;
  approveProjectMcp?: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function definitions(raw: unknown): McpServerStdio[] {
  if (!record(raw) || !record(raw.mcpServers)) throw new Error('Project MCP requires an mcpServers object.');
  const servers: McpServerStdio[] = [];
  for (const [name, value] of Object.entries(raw.mcpServers)) {
    if (!record(value)) throw new Error('Invalid project MCP server definition.');
    if (value.disabled !== undefined && typeof value.disabled !== 'boolean') throw new Error('Invalid project MCP disabled flag.');
    if (value.disabled === true) continue;
    if (!name || /[\x00-\x1f\x7f]/.test(name) || typeof value.command !== 'string' || !value.command.trim() || value.command.includes('\0') ||
        (value.type !== undefined && value.type !== 'stdio') || value.url !== undefined || value.serverUrl !== undefined ||
        (value.args !== undefined && (!Array.isArray(value.args) || !value.args.every(a => typeof a === 'string' && !a.includes('\0')))) ||
        (value.env !== undefined && (!record(value.env) || !Object.entries(value.env).every(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === 'string' && !v.includes('\0'))))) {
      throw new Error('Project MCP supports only valid stdio command, args and env definitions.');
    }
    const supported = new Set(['command', 'args', 'env', 'type', 'disabled']);
    if (Object.keys(value).some(k => !supported.has(k))) throw new Error('Unsupported project MCP field; review the configuration.');
    servers.push({ name, command: value.command, args: (value.args ?? []) as string[],
      env: Object.entries(value.env ?? {}).map(([name, value]) => ({ name, value: value as string })) });
  }
  return servers;
}

function parse(contents: Buffer): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(contents)); }
  catch { throw new Error('Invalid project MCP JSON. Configuration contents are withheld.'); }
}

export type McpProcessCommand = Pick<McpServerStdio, 'name' | 'command' | 'args'>;

function nativeGlobalMcpConfigPath(): string {
  return join(homedir(), '.gemini', 'config', 'mcp_config.json');
}

/** Snapshot native stdio launch commands for monitoring. Malformed entries are ignored independently. */
export function readNativeMcpProcessCommands(path = nativeGlobalMcpConfigPath()): McpProcessCommand[] {
  const limit = 1024 * 1024;
  try {
    const fd = openSync(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NONBLOCK));
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > limit) return [];
      const buffer = Buffer.alloc(st.size + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = readSync(fd, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length !== st.size) return [];
      const raw = parse(buffer.subarray(0, length));
      if (!record(raw) || !record(raw.mcpServers)) return [];
      const commands: McpProcessCommand[] = [];
      for (const [name, value] of Object.entries(raw.mcpServers)) {
        if (!record(value) || (value.disabled !== undefined && value.disabled !== false) || value.enabled === false ||
            (value.type !== undefined && value.type !== 'stdio') || value.url !== undefined || value.serverUrl !== undefined ||
            typeof value.command !== 'string' || !value.command.trim() || value.command.includes('\0')) continue;
        const args = value.args === undefined ? [] : value.args;
        if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string' && !arg.includes('\0'))) continue;
        commands.push({ name, command: value.command, args });
      }
      return commands;
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
}

/** Read only the project file and the native global MCP file for deduplication. Never writes either. */
export function inspectProjectMcp(options: ProjectMcpOptions): { fingerprint?: string; servers: McpServerStdio[]; summary: Array<{ name: string; environmentNames: string[] }> } {
  const root = realpathSync(options.cwd);
  const requested = resolve(root, options.projectMcpConfig ?? '.agents/mcp_config.json');
  let file: string;
  let contents: Buffer;
  try {
    file = realpathSync(requested);
    const rel = relative(root, file);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Project MCP configuration must remain inside the real workspace root.');
    const fd = openSync(file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.size > 1024 * 1024) throw new Error('Project MCP configuration must be a file under 1 MiB.');
      contents = readFileSync(fd);
      const current = statSync(file);
      if (contents.length > 1024 * 1024 || realpathSync(requested) !== file || realpathSync(options.cwd) !== root ||
          current.dev !== opened.dev || current.ino !== opened.ino) throw new Error('Project MCP configuration changed while reading.');
    } finally { closeSync(fd); }
  } catch (error) {
    if (!options.projectMcpConfig && (error as NodeJS.ErrnoException).code === 'ENOENT' && !lstatSync(requested, { throwIfNoEntry: false })) return { servers: [], summary: [] };
    // Do not include OS errors, paths, or configuration contents in diagnostics.
    throw new Error('Project MCP configuration is unavailable or outside the real workspace root.');
  }
  let servers = definitions(parse(contents));
  const globalPath = nativeGlobalMcpConfigPath();
  try {
    if (realpathSync(globalPath) === file) throw new Error('Global MCP configuration cannot be used as a project file.');
    const globalRaw = parse(readFileSync(globalPath));
    if (!record(globalRaw) || !record(globalRaw.mcpServers)) throw new Error('Cannot safely deduplicate native global MCP configuration.');
    const globalNames = new Set(Object.keys(globalRaw.mcpServers));
    const signature = (s: McpServerStdio): string => JSON.stringify([s.command, s.args, [...s.env].sort((a, b) => a.name.localeCompare(b.name))]);
    // Native global entries may have additional fields or non-stdio transports.
    const globalSignatures = new Set<string>();
    for (const [name, raw] of Object.entries(globalRaw.mcpServers)) {
      if (!record(raw) || typeof raw.command !== 'string') continue;
      const supported = { command: raw.command, args: raw.args, env: raw.env };
      for (const s of definitions({ mcpServers: { [name]: supported } })) globalSignatures.add(signature(s));
    }
    servers = servers.filter(s => !globalNames.has(s.name) && !globalSignatures.has(signature(s)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Cannot safely deduplicate native global MCP configuration.');
  }
  const fingerprint = createHash('sha256').update(root).update('\0').update(file).update('\0').update(contents).digest('hex');
  return { fingerprint, servers, summary: servers.map(s => ({ name: s.name, environmentNames: s.env.map(e => e.name).sort() })) };
}

/** Approval is explicit, per invocation, and bound to the real root, real file and exact bytes (including env values). */
export function approvedProjectMcp(options: ProjectMcpOptions): McpServerStdio[] {
  const config = inspectProjectMcp(options);
  if (config.servers.length && options.approveProjectMcp !== config.fingerprint) {
    throw new Error('Project MCP is not approved for this configuration. Review the local file, run --inspect-project-mcp, then explicitly pass --approve-project-mcp SHA256 for this run.');
  }
  return config.servers;
}
