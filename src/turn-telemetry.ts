export interface TurnTelemetrySample {
  readonly turnNumber: number;
  readonly durationMs: number;
  readonly firstTokenMs?: number;
  readonly streamChars: number;
  readonly charsPerSec?: number;
  readonly contextPercent?: number;
  readonly completedAt: number;
}

export interface TurnTelemetrySummary {
  readonly count: number;
  readonly avgDurationSec: number;
  readonly maxDurationSec: number;
  readonly avgCharsPerSec?: number;
  readonly avgFirstTokenSec?: number;
  readonly durationSeries: readonly number[];
  readonly contextSeries: readonly number[];
  readonly labels: readonly string[];
}

export const MAX_TELEMETRY_SAMPLES = 24;

export function appendTurnTelemetry(
  samples: readonly TurnTelemetrySample[],
  sample: TurnTelemetrySample,
  limit = MAX_TELEMETRY_SAMPLES,
): TurnTelemetrySample[] {
  const next = [...samples, sample];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function summarizeTurnTelemetry(samples: readonly TurnTelemetrySample[]): TurnTelemetrySummary | undefined {
  if (!samples.length) return undefined;
  const durationsSec = samples.map(s => round1(Math.max(0.1, s.durationMs / 1000)));
  const totalDur = durationsSec.reduce((sum, v) => sum + v, 0);
  const maxDurationSec = Math.max(...durationsSec);
  const rates = samples.map(s => s.charsPerSec).filter((v): v is number => typeof v === 'number' && v > 0);
  const firstTokens = samples.map(s => s.firstTokenMs).filter((v): v is number => typeof v === 'number' && v >= 0);
  const contextSeries = samples
    .map(s => s.contextPercent)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .map(v => Math.max(0, Math.min(100, Math.round(v))));

  return {
    count: samples.length,
    avgDurationSec: round1(totalDur / samples.length),
    maxDurationSec,
    ...(rates.length ? { avgCharsPerSec: Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) } : {}),
    ...(firstTokens.length ? { avgFirstTokenSec: round1(firstTokens.reduce((a, b) => a + b, 0) / firstTokens.length / 1000) } : {}),
    durationSeries: durationsSec,
    contextSeries,
    labels: samples.map(s => `#${s.turnNumber}`),
  };
}

/** Merge sticky pinned context files with per-turn attached files without duplicates. */
export function mergePinnedAndAttachedFiles(
  pinnedFiles: readonly string[],
  attachedFiles: readonly string[],
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const path of [...pinnedFiles, ...attachedFiles]) {
    const clean = path.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    merged.push(clean);
  }
  return merged;
}
