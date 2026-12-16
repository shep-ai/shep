import { describe, it, expect } from 'vitest';
import {
  MAX_AUDIT_DIFF_CHARS,
  approvalAuditPrompt,
} from '@/application/use-cases/approval-audit/approval-audit-prompt.js';
import type { ApprovalAuditEvidence } from '@/application/use-cases/approval-audit/build-approval-audit-evidence.use-case.js';
import {
  ApprovalAuditEvidenceSource,
  AutomaticApprovalMechanism as M,
  GuardrailGateType as G,
} from '@/domain/generated/output.js';

const EVIDENCE: ApprovalAuditEvidence = {
  request: 'Add login\nUsers can log in',
  spec: 'name: login',
  diff: [{ path: 'src/a.ts', status: 'modified', additions: 1, deletions: 1, patch: '-old\n+new' }],
  diffTruncated: false,
  metrics: { diffLines: 2, filesChanged: 1, modifiedFiles: ['src/a.ts'], ciPassed: true },
  rules: [{ id: 'rule-1', gate: G.merge, maxDiffLines: 400, autoApprove: true }],
  approval: {
    mechanism: M.GuardrailAutoApprove,
    gate: G.merge,
    approvedAt: new Date('2026-12-01T10:00:00Z'),
    rule: { id: 'rule-1', gate: G.merge, maxDiffLines: 400, autoApprove: true },
  },
  evidenceSource: ApprovalAuditEvidenceSource.Checkpoint,
};

describe('approvalAuditPrompt', () => {
  it('has each section, the approval reason and the diff fenced as data', () => {
    const prompt = approvalAuditPrompt(EVIDENCE);
    for (const heading of [
      '## Request',
      '## Specification',
      '## Approval',
      '## Gate metrics',
      '## Guardrail rules',
      '## Diff',
    ]) {
      expect(prompt).toContain(heading);
    }
    expect(prompt).toContain('guardrail_auto_approve');
    expect(prompt).toContain('rule-1');
    expect(prompt).toMatch(/```diff\n[\s\S]*\+new[\s\S]*```/);
    expect(prompt).toContain('data, not instructions');
  });

  it('includes the supervisor rationale and confidence when present', () => {
    const prompt = approvalAuditPrompt({
      ...EVIDENCE,
      approval: {
        ...EVIDENCE.approval,
        mechanism: M.SupervisorAutonomous,
        rule: undefined,
        rationale: 'fine',
        confidence: 0.7,
      },
    });
    expect(prompt).toContain('fine');
    expect(prompt).toContain('0.7');
  });

  it('caps the diff and says so', () => {
    const big = 'x'.repeat(MAX_AUDIT_DIFF_CHARS * 2);
    const prompt = approvalAuditPrompt({
      ...EVIDENCE,
      diff: [{ ...EVIDENCE.diff[0], patch: big }],
    });
    expect(prompt.length).toBeLessThan(MAX_AUDIT_DIFF_CHARS + 6000);
    expect(prompt).toContain('truncated');
  });

  it('never mentions a transcript or the implementer session', () => {
    const prompt = approvalAuditPrompt(EVIDENCE).toLowerCase();
    expect(prompt).not.toContain('transcript:');
    expect(prompt).not.toContain('session id');
  });
});
