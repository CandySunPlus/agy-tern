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

type ProjectMcpTrust =
  | { status: 'approved'; path: string; config: ProjectMcpConfiguration }
  | { status: 'changed' | 'invalid-config'; path: string }
  | { status: 'not-saved' | 'invalid-approval' };

export async function loadProjectMcpTrust(cwd: string): Promise<ProjectMcpTrust> {
  let saved: { path: string; definition: string };
  try {
    saved = JSON.parse(await readFile(approvalFile(realpathSync(cwd)), 'utf8'));
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not-saved' : 'invalid-approval' };
  }
  if (typeof saved?.path !== 'string' || !saved.path || typeof saved.definition !== 'string') return { status: 'invalid-approval' };
  try {
    const config = readProjectMcp({ cwd, projectMcpConfig: saved.path });
    if (config && definitionDigest(config) === saved.definition) return { status: 'approved', path: saved.path, config };
    return { status: 'changed', path: saved.path };
  } catch {
    return { status: 'invalid-config', path: saved.path };
  }
}

export async function forgetProjectMcp(cwd: string): Promise<void> {
  await rm(approvalFile(realpathSync(cwd)), { force: true });
}
