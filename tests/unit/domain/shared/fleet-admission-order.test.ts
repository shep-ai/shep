import { describe, it, expect } from 'vitest';
import { AgentType, FleetHoldScope } from '@/domain/generated/output.js';
import {
  orderAdmission,
  type AdmissionCandidate,
  type AdmissionHold,
} from '@/domain/shared/fleet-admission-order.js';
import { DEFAULT_FLEET_CONTROLLER_BOUNDS } from '@/domain/shared/fleet-control-bounds.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

function queued(ids: string[], overrides: Record<string, Partial<AdmissionCandidate>> = {}) {
  // Arrival order = array order; the newest arrived 1 minute ago.
  return ids.map(
    (id, i): AdmissionCandidate => ({
      id,
      queuedAt: minutesAgo(ids.length - i),
      agentType: AgentType.ClaudeCode,
      repositoryPath: '/repo/a',
      ...overrides[id],
    })
  );
}

const bounds = { ...DEFAULT_FLEET_CONTROLLER_BOUNDS, maxPositionShift: 2 };

describe('orderAdmission', () => {
  it('returns the arrival order unchanged with no plan and no holds', () => {
    const result = orderAdmission({ queued: queued(['a', 'b', 'c']), holds: [], bounds, now: NOW });
    expect(result.order).toEqual(['a', 'b', 'c']);
    expect(result.held).toEqual([]);
  });

  it('follows the plan when it stays within the shift bound', () => {
    const result = orderAdmission({
      queued: queued(['a', 'b', 'c']),
      plan: ['c', 'a', 'b'],
      holds: [],
      bounds,
      now: NOW,
    });
    expect(result.order).toEqual(['c', 'a', 'b']);
  });

  it('never places a feature more than maxPositionShift behind its arrival position', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const result = orderAdmission({
      queued: queued(ids),
      plan: ['f', 'e', 'd', 'c', 'b', 'a'],
      holds: [],
      bounds,
      now: NOW,
    });
    result.order.forEach((id, position) => {
      expect(position - ids.indexOf(id)).toBeLessThanOrEqual(bounds.maxPositionShift);
    });
    expect(result.order[0]).toBe('f');
  });

  it('admits features waiting longer than maxQueueWaitMinutes first, in arrival order', () => {
    const q = queued(['old1', 'old2', 'new'], {
      old1: { queuedAt: minutesAgo(500) },
      old2: { queuedAt: minutesAgo(300) },
    });
    const result = orderAdmission({
      queued: q,
      plan: ['new', 'old2', 'old1'],
      holds: [],
      bounds: { ...bounds, maxQueueWaitMinutes: 120 },
      now: NOW,
    });
    expect(result.order).toEqual(['old1', 'old2', 'new']);
  });

  it('excludes features in an active hold scope and reports them as held', () => {
    const holds: AdmissionHold[] = [
      {
        scope: FleetHoldScope.AgentType,
        agentType: AgentType.CodexCli,
        expiresAt: minutesAgo(-30),
      },
      {
        scope: FleetHoldScope.Repository,
        repositoryPath: 'C:\\repo\\b',
        expiresAt: minutesAgo(-30),
      },
    ];
    const q = queued(['a', 'codex', 'repoB', 'd'], {
      codex: { agentType: AgentType.CodexCli },
      repoB: { repositoryPath: 'C:/repo/b' },
    });
    const result = orderAdmission({ queued: q, holds, bounds, now: NOW });
    expect(result.order).toEqual(['a', 'd']);
    expect(result.held).toEqual(['codex', 'repoB']);
  });

  it('ignores expired and lifted holds', () => {
    const holds: AdmissionHold[] = [
      { scope: FleetHoldScope.AgentType, agentType: AgentType.ClaudeCode, expiresAt: NOW },
      {
        scope: FleetHoldScope.AgentType,
        agentType: AgentType.ClaudeCode,
        expiresAt: minutesAgo(-30),
        liftedAt: minutesAgo(1),
      },
    ];
    const result = orderAdmission({ queued: queued(['a', 'b']), holds, bounds, now: NOW });
    expect(result.order).toEqual(['a', 'b']);
  });

  it('ignores plan ids that are no longer queued and appends unplanned features in arrival order', () => {
    const result = orderAdmission({
      queued: queued(['a', 'b', 'c']),
      plan: ['gone', 'c'],
      holds: [],
      bounds,
      now: NOW,
    });
    expect(result.order).toEqual(['c', 'a', 'b']);
  });

  it('keeps arrival order for features with the same arrival time', () => {
    const same = minutesAgo(5);
    const q = queued(['x', 'y', 'z'], {
      x: { queuedAt: same },
      y: { queuedAt: same },
      z: { queuedAt: same },
    });
    expect(orderAdmission({ queued: q, holds: [], bounds, now: NOW }).order).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('keeps a feature with no agent type out of agent-type holds', () => {
    const holds: AdmissionHold[] = [
      { scope: FleetHoldScope.AgentType, agentType: AgentType.CodexCli, expiresAt: minutesAgo(-5) },
    ];
    const q = queued(['a'], { a: { agentType: undefined } });
    expect(orderAdmission({ queued: q, holds, bounds, now: NOW }).order).toEqual(['a']);
  });
});
