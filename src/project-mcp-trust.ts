import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { defaultAgyTernStateDir } from './platform';
import { readProjectMcp, type ProjectMcpConfiguration } from './project-mcp';

function approvalFile(root: string): string {
  const workspaceKey = createHash('sha256').update(root).digest('hex');
  return join(defaultAgyTernStateDir(), 'project-mcp-trust', `${workspaceKey}.json`);
}

// Keep command arguments and environment values out of user state.
function definitionDigest(config: ProjectMcpConfiguration): string {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

export async function rememberProjectMcp(config: ProjectMcpConfiguration, requestedPath?: string): Promise<void> {
  const file = approvalFile(config.root);
  const temporary = `${file}.${randomUUID()}.tmp`;
  const path = relative(config.root, resolve(config.root, requestedPath ?? '.agents/mcp_config.json'));
  try {
    await mkdir(dirname(file), { mode: 0o700, recursive: true });
    await writeFile(temporary, JSON.stringify({ path, definition: definitionDigest(config) }), { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function loadProjectMcpTrust(cwd: string): Promise<{ path: string; config: ProjectMcpConfiguration } | undefined> {
  try {
    const remembered = JSON.parse(await readFile(approvalFile(realpathSync(cwd)), 'utf8'));
    if (typeof remembered?.path !== 'string' || !remembered.path || typeof remembered.definition !== 'string') return;
    const config = readProjectMcp({ cwd, projectMcpConfig: remembered.path });
    if (config && definitionDigest(config) === remembered.definition) return { path: remembered.path, config };
  } catch {
    // A missing or unreadable approval must leave project servers off and allow chat to start.
  }
}

export async function forgetProjectMcp(cwd: string): Promise<void> {
  await rm(approvalFile(realpathSync(cwd)), { force: true });
}
