import { describe, it, expect, vi } from 'vitest';
import { auditBlocksAutoMerge } from '@/infrastructure/services/agents/feature-agent/nodes/merge/audit-gate.js';

function input(overrides: Record<string, unknown> = {}) {
  return {
    featureId: 'feat-1',
    messages: [] as string[],
    log: { info: vi.fn(), error: vi.fn() },
    ...overrides,
  } as Parameters<typeof auditBlocksAutoMerge>[0];
}

describe('auditBlocksAutoMerge (spec 154)', () => {
  it('never blocks without a hold check', async () => {
    expect(await auditBlocksAutoMerge(input())).toBe(false);
  });

  it('blocks while an audit disagreement holds the feature, and says why', async () => {
    const checkAuditHold = vi.fn().mockResolvedValue(true);
    const args = input({ checkAuditHold });
    expect(await auditBlocksAutoMerge(args)).toBe(true);
    expect(checkAuditHold).toHaveBeenCalledWith('feat-1');
    expect(args.messages[0]).toMatch(/audit disagreed/i);
  });

  it('does not block without a hold', async () => {
    expect(
      await auditBlocksAutoMerge(input({ checkAuditHold: vi.fn().mockResolvedValue(false) }))
    ).toBe(false);
  });

  it('does not block when the lookup fails, and logs it', async () => {
    const args = input({ checkAuditHold: vi.fn().mockRejectedValue(new Error('db')) });
    expect(await auditBlocksAutoMerge(args)).toBe(false);
    expect(args.log.error).toHaveBeenCalled();
  });
});
