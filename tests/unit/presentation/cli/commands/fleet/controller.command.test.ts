/**
 * shep fleet controller (spec 155): show the controller, set its mode and
 * bounds, apply proposals, lift holds and clear the plan — every action
 * through ManageFleetControllerUseCase.
 */

import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { manage } = vi.hoisted(() => ({
  manage: {
    get: vi.fn(),
    setPolicy: vi.fn(),
    applyProposal: vi.fn(),
    liftHold: vi.fn(),
    clearPlan: vi.fn(),
    listDecisions: vi.fn(),
  },
}));

vi.mock('@/infrastructure/di/container.js', () => ({
  container: { resolve: () => manage },
}));

import {
  createControllerCommand,
  formatControllerLine,
} from '../../../../../../src/presentation/cli/commands/fleet/controller.command.js';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerAction,
  FleetControllerMode,
  FleetHoldScope,
} from '@/domain/generated/output.js';
import { resolveFleetControllerPolicy } from '@/domain/shared/fleet-control-bounds.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const PROPOSAL = {
  id: 'abcdef1234567890',
  kind: FleetControlDecisionKind.AdmissionOrder,
  batchId: 'b',
  status: FleetControlDecisionStatus.Proposed,
  mode: FleetControllerMode.Advisory,
  rationale: 'Urgent fix first',
  evidenceFingerprint: 'fp',
  admissionOrder: ['f2', 'f1'],
  createdAt: NOW,
  updatedAt: NOW,
};
const HOLD = {
  id: '99887766aabbccdd',
  scope: FleetHoldScope.AgentType,
  agentType: AgentType.CodexCli,
  reason: 'codex keeps failing',
  decisionId: 'd',
  expiresAt: new Date(NOW.getTime() + 30 * 60_000),
  createdAt: NOW,
  updatedAt: NOW,
};

function view(overrides = {}) {
  return {
    enabled: true,
    policy: resolveFleetControllerPolicy(null),
    activeHolds: [HOLD],
    proposals: [PROPOSAL],
    recentDecisions: [PROPOSAL],
    queue: [
      {
        featureId: 'f2',
        name: 'Fix login',
        position: 1,
        held: false,
        hint: { opportunityScore: 4 },
      },
      { featureId: 'f1', name: 'Add charts', position: 2, held: true, hint: {} },
    ],
    actions: [
      { action: FleetControllerAction.SwitchToAutonomous },
      { action: FleetControllerAction.ApplyProposal, targetId: PROPOSAL.id },
      { action: FleetControllerAction.LiftHold, targetId: HOLD.id },
    ],
    ...overrides,
  };
}

async function run(args: string[]): Promise<void> {
  await createControllerCommand().parseAsync(args, { from: 'user' });
}

function printed(spy: ReturnType<typeof vi.spyOn>): string {
  return spy.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');
}

describe('shep fleet controller', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.exitCode = undefined;
    manage.get.mockResolvedValue(view());
  });

  it('shows the mode, next-up order, holds and proposals by default', async () => {
    await run([]);
    const out = printed(log);
    expect(out).toContain('advisory');
    expect(out).toContain('Fix login');
    expect(out).toContain('Add charts');
    expect(out).toContain('99887766');
    expect(out).toContain('codex-cli');
    expect(out).toContain('abcdef12');
    expect(out).toContain('Urgent fix first');
  });

  it('sets the mode and bounds through the use case', async () => {
    manage.setPolicy.mockResolvedValue({ ok: true, policy: resolveFleetControllerPolicy(null) });
    await run(['set', '--mode', 'autonomous', '--max-shift', '4', '--hold-max', '30']);
    expect(manage.setPolicy).toHaveBeenCalledWith({
      mode: FleetControllerMode.Autonomous,
      bounds: { maxPositionShift: 4, holdMaxMinutes: 30 },
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('refuses an unknown mode without calling the use case', async () => {
    await run(['set', '--mode', 'yolo']);
    expect(manage.setPolicy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("prints the use case's refusal and exits non-zero", async () => {
    manage.setPolicy.mockResolvedValue({
      ok: false,
      message: 'holdMaxMinutes must be a whole number from 5 to 240',
    });
    await run(['set', '--hold-max', '999']);
    expect(printed(error)).toContain('holdMaxMinutes');
    expect(process.exitCode).toBe(1);
  });

  it('applies a proposal, lifts a hold and clears the plan', async () => {
    manage.applyProposal.mockResolvedValue({ ok: true, decision: PROPOSAL });
    manage.liftHold.mockResolvedValue({ ok: true, hold: HOLD });
    manage.clearPlan.mockResolvedValue({ ok: true, decision: PROPOSAL });
    await run(['apply', 'abcdef12']);
    await run(['lift', '99887766']);
    await run(['clear-plan']);
    expect(manage.applyProposal).toHaveBeenCalledWith('abcdef12');
    expect(manage.liftHold).toHaveBeenCalledWith('99887766');
    expect(manage.clearPlan).toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
  });

  it('exits non-zero for an unknown id', async () => {
    manage.liftHold.mockResolvedValue({ ok: false, message: 'No active hold "zz".' });
    await run(['lift', 'zz']);
    expect(process.exitCode).toBe(1);
  });

  it('lists recent decisions with a limit', async () => {
    manage.listDecisions.mockResolvedValue([PROPOSAL]);
    await run(['decisions', '--limit', '5']);
    expect(manage.listDecisions).toHaveBeenCalledWith(5);
    expect(printed(log)).toContain('Urgent fix first');
  });
});

describe('formatControllerLine', () => {
  it('summarises mode, holds and plan when the controller is on', () => {
    const line = formatControllerLine(view() as never);
    expect(line).toContain('advisory');
    expect(line).toContain('1');
  });

  it('is undefined while the controller is off', () => {
    expect(formatControllerLine(view({ enabled: false }) as never)).toBeUndefined();
  });
});
