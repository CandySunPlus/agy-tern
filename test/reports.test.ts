import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHelpSubcommands, parseQuotaReport, readOfficialReport } from '../src/reports';

const fixture = fileURLToPath(new URL('./fixtures/agent.ts', import.meta.url));

describe('official information reports', () => {
  test('preserves group, limit, percentage and reset from a CLI quota report', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'agy-tern-reports-'));
    try {
      const usage = await readOfficialReport({ cwd, executable: fixture }, 'usage');
      expect(parseQuotaReport(usage)).toEqual([{
        group: 'Synthetic account quota', limit: 'Weekly limit', remaining: '75%', reset: '2026-11-21T00:00:00Z',
      }]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test('rejects non-allowlisted commands', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'agy-tern-reports-'));
    try {
      // @ts-expect-error testing runtime guard against arbitrary commands
      await expect(readOfficialReport({ cwd, executable: fixture }, 'dangerous')).rejects.toThrow('information-only');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test('surfaces non-zero exits from the official CLI report', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'agy-tern-report-error-'));
    try {
      await expect(readOfficialReport({ cwd, executable: fixture }, 'usage')).rejects.toMatchObject({ code: 12 });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  test('aborts when the provided signal fires', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'agy-tern-reports-'));
    const controller = new AbortController();
    controller.abort(new Error('report aborted'));
    try {
      await expect(readOfficialReport({ cwd, executable: fixture, signal: controller.signal }, 'usage'))
        .rejects.toMatchObject({ code: 'ABORT_ERR' });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
  test('keeps zero and full quota distinct and never drops unrecognized report rows', () => {
    expect(parseQuotaReport('Gemini\tWeekly\t0%\treset-a\nGemini\tFive Hour\t100%\treset-b')?.map(row => row.remaining)).toEqual(['0%', '100%']);
    expect(parseQuotaReport('Gemini\tWeekly\t0%\treset-a\nservice unavailable')).toBeUndefined();
    expect(parseQuotaReport('Gemini\tWeekly\t101%\treset-a')).toBeUndefined();
    expect(parseQuotaReport('')).toBeUndefined();
  });

  test('parses real space-padded agy /usage CLI output including Quota: header and WIB timestamps', () => {
    const realReport = [
      'Quota:',
      'Gemini Models          Weekly Limit Remaining       64%   2026-11-26 15:24 WIB',
      'Gemini Models          Five Hour Limit Remaining    82%   2026-11-21 05:48 WIB',
      'Gemini 4 Argon         Gemini 4 Argon Weekly Limit  100%  2026-11-28 01:08 WIB',
    ].join('\n');
    expect(parseQuotaReport(realReport)).toEqual([
      { group: 'Gemini Models', limit: 'Weekly Limit Remaining', remaining: '64%', reset: '2026-11-26 15:24 WIB' },
      { group: 'Gemini Models', limit: 'Five Hour Limit Remaining', remaining: '82%', reset: '2026-11-21 05:48 WIB' },
      { group: 'Gemini 4 Argon', limit: 'Gemini 4 Argon Weekly Limit', remaining: '100%', reset: '2026-11-28 01:08 WIB' },
    ]);

    // agy 1.5.28 emits an empty 4th column when a 100% pool has no active cooldown timer.
    const agy1528Piped = [
      'Gemini Models\tWeekly Limit Remaining\t91%\t2026-12-16T13:04:12Z',
      'Gemini Models\tFive Hour Limit Remaining\t93%\t2026-12-10T22:12:19Z',
      'Claude and GPT models\tWeekly Limit Remaining\t100%\t',
      'Claude and GPT models\tFive Hour Limit Remaining\t100%\t',
    ].join('\n');
    expect(parseQuotaReport(agy1528Piped)).toEqual([
      { group: 'Gemini Models', limit: 'Weekly Limit Remaining', remaining: '91%', reset: '2026-12-16T13:04:12Z' },
      { group: 'Gemini Models', limit: 'Five Hour Limit Remaining', remaining: '93%', reset: '2026-12-10T22:12:19Z' },
      { group: 'Claude and GPT models', limit: 'Weekly Limit Remaining', remaining: '100%', reset: '' },
      { group: 'Claude and GPT models', limit: 'Five Hour Limit Remaining', remaining: '100%', reset: '' },
    ]);
  });

  test('detects advertised direct CLI subcommands from agy help and prefers direct usage/changelog execution', async () => {
    const subs = parseHelpSubcommands([
      'Usage of agy:',
      '  --sandbox  Run in sandbox',
      '',
      'Available subcommands:',
      '  acp            Start ACP server',
      '  changelog      Show changelog',
      '  usage          Show account usage and quota',
    ].join('\n'));
    expect(subs.has('usage')).toBe(true);
    expect(subs.has('changelog')).toBe(true);
    expect(subs.has('credits')).toBe(false);

    const dir = await mkdtemp(join(tmpdir(), 'agy-direct-report-'));
    const script = join(dir, 'agy-direct');
    await writeFile(script, `#!/usr/bin/env bash
if [[ "$1" == "help" ]]; then
  printf 'Available subcommands:\\n  usage          Direct usage\\n  changelog      Direct changelog\\n'
  exit 0
fi
if [[ "$1" == "usage" ]]; then
  printf 'Gemini Models\\tWeekly\\t91%%\\t2026-12-10T00:00:00Z\\n'
  exit 0
fi
exit 99
`, 'utf8');
    await chmod(script, 0o755);
    try {
      const usage = await readOfficialReport({ cwd: dir, executable: script }, 'usage');
      expect(parseQuotaReport(usage)).toEqual([
        { group: 'Gemini Models', limit: 'Weekly', remaining: '91%', reset: '2026-12-10T00:00:00Z' },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
