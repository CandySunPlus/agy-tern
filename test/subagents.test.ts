import { describe, expect, test } from 'bun:test';
import type { ToolStep } from '../src/model';
import { countActiveSubagents, parseSubagentToolStep } from '../src/subagents';

describe('subagent tool detection', () => {
  test('identifies invoke_subagent, swarm add, and run_workflow steps while ignoring regular tools', () => {
    const regularRead: ToolStep = {
      id: 't1',
      type: 'tool',
      call: { toolCallId: 'c1', name: 'read_file', kind: 'read', title: 'Read file', status: 'completed' },
    };
    expect(parseSubagentToolStep(regularRead)).toBeUndefined();

    const subagent: ToolStep = {
      id: 't2',
      type: 'tool',
      call: {
        toolCallId: 'c2',
        name: 'invoke_subagent',
        title: 'Invoke subagent',
        status: 'in_progress',
        rawInput: {
          Role: 'Codebase Researcher',
          TypeName: 'research',
          Model: 'pro',
          Workspace: 'branch',
          Prompt: 'Audit all ACP request timeout handlers across src/.',
        },
      },
    };
    expect(parseSubagentToolStep(subagent)).toEqual({
      name: 'Codebase Researcher',
      agentType: 'research',
      task: 'Audit all ACP request timeout handlers across src/.',
      status: 'running',
      model: 'pro',
      badges: [{ text: 'branch', tone: 'info' }],
      depth: 1,
      workspaceMode: 'branch',
    });

    const swarmAdd: ToolStep = {
      id: 't3',
      type: 'tool',
      call: {
        toolCallId: 'c3',
        name: 'swarm',
        title: 'Swarm worker',
        status: 'completed',
        rawInput: { action: 'add', name: 'tester-1', brief: 'Run E2E verification suite' },
      },
    };
    expect(parseSubagentToolStep(swarmAdd)).toMatchObject({
      name: 'tester-1',
      agentType: 'swarm',
      status: 'done',
      badges: [{ text: 'swarm', tone: 'accent' }],
    });

    const swarmStatus: ToolStep = {
      id: 't4',
      type: 'tool',
      call: { toolCallId: 'c4', name: 'swarm', status: 'completed', rawInput: { action: 'status' } },
    };
    expect(parseSubagentToolStep(swarmStatus)).toBeUndefined();

    expect(countActiveSubagents([regularRead, subagent, swarmAdd])).toBe(1);
  });
});
