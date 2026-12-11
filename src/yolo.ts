import { execFile } from 'node:child_process';
import { buildSpawnSpec } from './platform';

export function isPermissionBypassMode(value: string): boolean {
  const normalized = value.toLowerCase().replace(/[^a-z]/g, '');
  return /yolo|bypass|skippermissions|dangerously|dontask/.test(normalized);
}

/** Never infer permission bypass from a saved profile or ACP mode label. */
export async function requireYoloSupport(executable: string, cwd: string, acp: boolean, signal?: AbortSignal): Promise<void> {
  const spec = buildSpawnSpec(executable, acp ? ['help', 'acp'] : ['--help']);
  const supported = await new Promise<boolean>((resolve) => {
    execFile(spec.command, spec.args, { cwd, signal, timeout: 5_000, maxBuffer: 256 * 1024,
      windowsHide: true, windowsVerbatimArguments: spec.windowsVerbatimArguments }, (error, stdout, stderr) => {
      const help = `${stdout}\n${stderr}`;
      resolve(!error && /(?:^|[\s[,])--dangerously-skip-permissions(?=[\s\],=]|$)/m.test(help) && /(?:^|[\s[,])--sandbox(?=[\s\],=]|$)/m.test(help));
    });
  });
  if (!supported) throw new Error('YOLO is unavailable: this official agy entry point did not advertise both --dangerously-skip-permissions and --sandbox. No permission bypass was enabled.');
}
