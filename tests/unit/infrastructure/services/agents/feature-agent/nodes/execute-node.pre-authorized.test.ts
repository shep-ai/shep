/**
 * Pre-authorized gates (spec 154): when the user's approval gates let a
 * requirements or plan phase continue without stopping, executeNode hands the
 * gate to the approval-audit recorder the worker registered. A stopping gate,
 * a node that is not a gate, and an unregistered recorder record nothing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { executeNode } from '@/infrastructure/services/agents/feature-agent/nodes/node-helpers.js';
import {
  clearPreAuthorizedGateRecorder,
  setPreAuthorizedGateRecorder,
} from '@/infrastructure/services/agents/feature-agent/approval-audit-context.js';
import type { FeatureAgentState } from '@/infrastructure/services/agents/feature-agent/state.js';
import type { IAgentExecutor } from '@/application/ports/output/agents/agent-executor.interface.js';
import { GuardrailGateType, type AgentType } from '@/domain/generated/output.js';

vi.mock('@langchain/langgraph', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, interrupt: vi.fn() };
});

function executor(): IAgentExecutor {
  return {
    agentType: 'claude-code' as AgentType,
    execute: vi.fn().mockResolvedValue({ result: 'written' }),
    executeStream: vi.fn(),
    supportsFeature: vi.fn(),
  } as unknown as IAgentExecutor;
}

describe('executeNode — pre-authorized gates', () => {
  let specDir: string;
  let recorder: ReturnType<typeof vi.fn<(gate: GuardrailGateType) => Promise<void>>>;

  function state(gates: FeatureAgentState['approvalGates']): FeatureAgentState {
    return {
      featureId: 'feat-1',
      repositoryPath: specDir,
      worktreePath: specDir,
      specDir,
      commitSpecs: true,
      messages: [],
      approvalGates: gates,
    } as unknown as FeatureAgentState;
  }

  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    specDir = mkdtempSync(join(tmpdir(), 'shep-execute-node-preauth-'));
    recorder = vi.fn<(gate: GuardrailGateType) => Promise<void>>().mockResolvedValue(undefined);
    setPreAuthorizedGateRecorder(recorder);
  });

  afterEach(() => {
    clearPreAuthorizedGateRecorder();
    vi.restoreAllMocks();
    rmSync(specDir, { recursive: true, force: true });
  });

  it('records the prd gate when allowPrd lets requirements continue', async () => {
    await executeNode(
      'requirements',
      executor(),
      () => 'p'
    )(state({ allowPrd: true, allowPlan: false, allowMerge: false }));
    expect(recorder).toHaveBeenCalledWith(GuardrailGateType.prd);
  });

  it('records the plan gate when allowPlan lets plan continue', async () => {
    await executeNode(
      'plan',
      executor(),
      () => 'p'
    )(state({ allowPrd: false, allowPlan: true, allowMerge: false }));
    expect(recorder).toHaveBeenCalledWith(GuardrailGateType.plan);
  });

  it('records nothing when the gate stops for a person', async () => {
    await executeNode(
      'plan',
      executor(),
      () => 'p'
    )(state({ allowPrd: true, allowPlan: false, allowMerge: false }));
    expect(recorder).not.toHaveBeenCalled();
  });

  it('records nothing for a node that is not a gate, or without gates', async () => {
    await executeNode(
      'research',
      executor(),
      () => 'p'
    )(state({ allowPrd: true, allowPlan: true, allowMerge: true }));
    await executeNode('plan', executor(), () => 'p')(state(undefined));
    expect(recorder).not.toHaveBeenCalled();
  });

  it('keeps going when the recorder fails, or none is registered', async () => {
    recorder.mockRejectedValue(new Error('db locked'));
    const result = await executeNode(
      'plan',
      executor(),
      () => 'p'
    )(state({ allowPrd: true, allowPlan: true, allowMerge: false }));
    expect(result.messages?.[0]).toMatch(/\[plan\] Complete/);
    clearPreAuthorizedGateRecorder();
    rmSync(join(specDir, 'feature.yaml'), { force: true });
    await expect(
      executeNode(
        'requirements',
        executor(),
        () => 'p'
      )(state({ allowPrd: true, allowPlan: true, allowMerge: false }))
    ).resolves.toBeDefined();
  });
});
