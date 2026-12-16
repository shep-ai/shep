/**
 * The fleet controller's server actions follow the `fleetController` flag
 * (spec 155): while it is off they refuse without touching the use case and
 * the fleet read carries no controller; while it is on they call it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FleetControllerAction, FleetControllerMode } from '@shepai/core/domain/generated/output';

const { flags, resolveMock, manage } = vi.hoisted(() => ({
  flags: { value: { fleetController: false } },
  resolveMock: vi.fn(),
  manage: { get: vi.fn(), perform: vi.fn() },
}));

vi.mock('@/lib/feature-flags', () => ({ getFeatureFlags: () => flags.value }));
vi.mock('@/lib/server-container', () => ({ resolve: resolveMock }));

import {
  getFleetControllerSnapshot,
  performFleetControllerAction,
} from '@/app/actions/fleet-controller';
import { FEATURE_OFF_ERROR } from '@/lib/feature-gate';

const VIEW = {
  enabled: true,
  policy: { mode: FleetControllerMode.Advisory },
  activeHolds: [],
  proposals: [],
  recentDecisions: [],
  queue: [],
  actions: [{ action: FleetControllerAction.SwitchToAutonomous }],
};

describe('fleet controller gating (spec 155)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveMock.mockReturnValue(manage);
    manage.get.mockResolvedValue(VIEW);
    manage.perform.mockResolvedValue({ ok: true });
  });

  it('refuses every action and reads nothing while the flag is off', async () => {
    flags.value = { fleetController: false };
    expect(await performFleetControllerAction(FleetControllerAction.ClearPlan)).toEqual({
      ok: false,
      error: FEATURE_OFF_ERROR,
    });
    expect(await getFleetControllerSnapshot()).toBeUndefined();
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it('performs the action and returns a snapshot while the flag is on', async () => {
    flags.value = { fleetController: true };
    expect(await performFleetControllerAction(FleetControllerAction.LiftHold, 'hold-1')).toEqual({
      ok: true,
    });
    expect(manage.perform).toHaveBeenCalledWith({
      action: FleetControllerAction.LiftHold,
      targetId: 'hold-1',
    });
    expect((await getFleetControllerSnapshot())?.mode).toBe(FleetControllerMode.Advisory);
  });

  it('passes a refusal through as the error', async () => {
    flags.value = { fleetController: true };
    manage.perform.mockResolvedValue({ ok: false, message: 'No active hold "x".' });
    expect(await performFleetControllerAction(FleetControllerAction.LiftHold, 'x')).toEqual({
      ok: false,
      error: 'No active hold "x".',
    });
  });
});
