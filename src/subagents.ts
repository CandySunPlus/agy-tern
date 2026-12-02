import type { AgentStatus, Chip } from '@stencil-hq/tern';
import type { ToolStep, TranscriptEntry } from './model';
import { compactToolHeaderText } from './ui-format';

export interface SubagentCardInfo {
  readonly name: string;
  readonly agentType: string;
  readonly task: string;
  readonly status: AgentStatus;
  readonly model?: string;
  readonly badges: Chip[];
  readonly depth: number;
  readonly workspaceMode?: string;
}

const SUBAGENT_TOOL_NAMES = new Set([
  'invoke_subagent',
  'spawn_subagent',
  'subagent',
  'agent',
  'swarm',
  'run_workflow',
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function firstText(record: Record<string, unknown> | undefined, keys: readonly string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function mapToolStatusToAgentStatus(status: ToolStep['call']['status']): AgentStatus {
  if (status === 'in_progress') return 'running';
  if (status === 'completed') return 'done';
  if (status === 'failed') return 'failed';
  return 'pending';
}

/** Detect whether an ACP tool step represents a subagent or swarm worker invocation. */
export function parseSubagentToolStep(step: ToolStep): SubagentCardInfo | undefined {
  const rawName = (step.call.name ?? '').trim().toLowerCase();
  const titleLower = (step.call.title ?? '').trim().toLowerCase();
  const input = asRecord(step.call.rawInput);

  const isSubagentTool = SUBAGENT_TOOL_NAMES.has(rawName) ||
    SUBAGENT_TOOL_NAMES.has(titleLower) ||
    rawName.endsWith(':invoke_subagent') ||
    rawName.endsWith('.invoke_subagent') ||
    titleLower.endsWith(':invoke_subagent') ||
    titleLower.endsWith('.invoke_subagent') ||
    ((rawName === 'swarm' || titleLower === 'swarm') && firstText(input, ['action'])?.toLowerCase() === 'add') ||
    titleLower.startsWith('invoke subagent') ||
    titleLower.startsWith('subagent:');

  if (!isSubagentTool) return undefined;
  if (rawName === 'swarm' || titleLower === 'swarm') {
    const action = firstText(input, ['action'])?.toLowerCase();
    if (action && action !== 'add') return undefined;
  }

  const role = firstText(input, ['Role', 'role', 'name', 'Name', 'worker']);
  const typeName = firstText(input, ['TypeName', 'typeName', 'agent', 'Agent', 'type']) ?? (rawName === 'swarm' ? 'swarm' : rawName === 'run_workflow' ? 'workflow' : 'subagent');
  const prompt = firstText(input, ['Prompt', 'prompt', 'brief', 'Brief', 'Description', 'description', 'task']);
  const model = firstText(input, ['Model', 'model']);
  const workspaceMode = firstText(input, ['Workspace', 'workspace']);
  const displayName = compactToolHeaderText(role || step.call.title || typeName, 48);
  const taskText = compactToolHeaderText(prompt || step.call.title || 'Delegated task', 110);

  const badges: Chip[] = [];
  if (workspaceMode && workspaceMode !== 'inherit') {
    badges.push({ text: workspaceMode, tone: 'info' });
  }
  if (rawName === 'swarm') {
    badges.push({ text: 'swarm', tone: 'accent' });
  } else if (rawName === 'run_workflow') {
    badges.push({ text: 'workflow', tone: 'accent' });
  }

  return {
    name: displayName,
    agentType: typeName,
    task: taskText,
    status: mapToolStatusToAgentStatus(step.call.status),
    ...(model && model !== 'inherit' ? { model } : {}),
    badges,
    depth: 1,
    ...(workspaceMode ? { workspaceMode } : {}),
  };
}

/** Count currently running subagent/workflow steps in a transcript for the dock HUD. */
export function countActiveSubagents(entries: readonly TranscriptEntry[]): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.type !== 'tool') continue;
    const status = entry.call.status;
    if (status !== 'in_progress' && status !== 'pending') continue;
    if (parseSubagentToolStep(entry)) count++;
  }
  return count;
}
