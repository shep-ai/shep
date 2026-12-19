import { describe, expect, it } from 'vitest';
import {
  approvalAuditFromRow,
  approvalAuditToRow,
} from '@/infrastructure/persistence/sqlite/mappers/settings-approval-audit.mapper.js';
import { AgentType, GuardrailTighteningPolicy } from '@/domain/generated/output.js';
import {
  DEFAULT_APPROVAL_AUDIT_CONFIG,
  MAX_AUDITS_PER_DAY_LIMIT,
} from '@/domain/shared/approval-audit-config.js';

describe('settings ⇄ row: ApprovalAuditConfig (spec 154)', () => {
  it('reads NULL as "never configured"', () => {
    expect(approvalAuditFromRow({ approval_audit_config: null })).toBeUndefined();
    expect(approvalAuditFromRow({})).toBeUndefined();
    expect(approvalAuditToRow(undefined)).toEqual({ approval_audit_config: null });
  });

  it('round-trips every field', () => {
    const config = {
      sampleRate: 0.35,
      maxAuditsPerDay: 9,
      auditorAgentType: AgentType.CodexCli,
      auditorModel: 'm-2',
      holdMergeOnDisagreement: false,
      tighteningPolicy: GuardrailTighteningPolicy.ApplyTightening,
    };
    expect(approvalAuditFromRow(approvalAuditToRow(config))).toEqual(config);
  });

  it('fills defaults for a partial value and clamps out-of-range numbers', () => {
    const partial = approvalAuditFromRow({ approval_audit_config: '{"sampleRate":4}' });
    expect(partial).toEqual({ ...DEFAULT_APPROVAL_AUDIT_CONFIG, sampleRate: 1 });

    const negative = approvalAuditFromRow({
      approval_audit_config: JSON.stringify({ sampleRate: -1, maxAuditsPerDay: 10_000 }),
    });
    expect(negative?.sampleRate).toBe(0);
    expect(negative?.maxAuditsPerDay).toBe(MAX_AUDITS_PER_DAY_LIMIT);
  });

  it('drops unknown enum values and unparseable JSON', () => {
    const bad = approvalAuditFromRow({
      approval_audit_config: JSON.stringify({
        auditorAgentType: 'nope',
        tighteningPolicy: 'loosen',
      }),
    });
    expect(bad?.auditorAgentType).toBeUndefined();
    expect(bad?.tighteningPolicy).toBe(GuardrailTighteningPolicy.Propose);
    expect(approvalAuditFromRow({ approval_audit_config: 'not json' })).toBeUndefined();
  });

  it('reads a cleared (null) auditor agent and model as not set', () => {
    const cleared = {
      ...DEFAULT_APPROVAL_AUDIT_CONFIG,
      auditorAgentType: null,
      auditorModel: null,
    } as unknown as Parameters<typeof approvalAuditToRow>[0];
    const row = approvalAuditToRow(cleared);
    const read = approvalAuditFromRow(row);
    expect(read).toEqual(DEFAULT_APPROVAL_AUDIT_CONFIG);
    expect(read).not.toHaveProperty('auditorAgentType');
    expect(read).not.toHaveProperty('auditorModel');
  });
});
