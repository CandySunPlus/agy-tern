import { describe, expect, test } from 'bun:test';
import {
  appendTurnTelemetry,
  mergePinnedAndAttachedFiles,
  summarizeTurnTelemetry,
} from '../src/turn-telemetry';

describe('turn-telemetry and pinned files', () => {
  test('records bounded samples and computes latency, throughput, and context series', () => {
    let samples = appendTurnTelemetry([], {
      turnNumber: 1,
      durationMs: 2400,
      firstTokenMs: 500,
      streamChars: 240,
      charsPerSec: 120,
      contextPercent: 18,
      completedAt: 1000,
    }, 3);
    samples = appendTurnTelemetry(samples, {
      turnNumber: 2,
      durationMs: 4200,
      firstTokenMs: 900,
      streamChars: 420,
      charsPerSec: 140,
      contextPercent: 32,
      completedAt: 2000,
    }, 3);

    const summary = summarizeTurnTelemetry(samples);
    expect(summary).toBeDefined();
    expect(summary?.count).toBe(2);
    expect(summary?.avgDurationSec).toBe(3.3);
    expect(summary?.maxDurationSec).toBe(4.2);
    expect(summary?.avgCharsPerSec).toBe(130);
    expect(summary?.avgFirstTokenSec).toBe(0.7);
    expect(summary?.durationSeries).toEqual([2.4, 4.2]);
    expect(summary?.contextSeries).toEqual([18, 32]);
    expect(summary?.labels).toEqual(['#1', '#2']);
  });

  test('merges pinned and attached files without duplicates while preserving order', () => {
    expect(mergePinnedAndAttachedFiles(['AGENTS.md', 'src/ui.tsx'], ['src/ui.tsx', 'README.md'])).toEqual([
      'AGENTS.md',
      'src/ui.tsx',
      'README.md',
    ]);
  });
});
