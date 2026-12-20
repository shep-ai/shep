import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AuditSummaryCard } from '@/components/features/audits/audit-summary-card';
import { AuditDetailSheet } from '@/components/features/audits/audit-detail-sheet';
import { AuditsPageClient } from '@/components/features/audits/audits-page-client';
import {
  AGREEMENT,
  DISAGREEMENT,
  EMPTY_SUMMARY,
  PENDING,
  SUMMARY,
} from '@/components/features/audits/audit-fixtures';
import { ApprovalAuditAction } from '@shepai/core/domain/generated/output';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/app/actions/approval-audits', () => ({
  resolveApprovalAudit: vi.fn(),
  runApprovalAudit: vi.fn(),
}));

describe('AuditSummaryCard (spec 154)', () => {
  it('shows the disagreement rate, coverage and holds', () => {
    render(<AuditSummaryCard summary={SUMMARY} />);
    expect(screen.getByTestId('audit-summary-rate').textContent).toBe('25%');
    expect(screen.getByTestId('audit-summary-coverage').textContent).toBe('67%');
    expect(screen.getByTestId('audit-summary-holds').textContent).toBe('1');
  });

  it('has an empty, a loading and an error state', () => {
    const { rerender } = render(<AuditSummaryCard summary={EMPTY_SUMMARY} />);
    expect(screen.queryByTestId('audit-summary-rate')).toBeNull();
    rerender(<AuditSummaryCard loading />);
    expect(screen.queryByTestId('audit-summary-rate')).toBeNull();
    rerender(<AuditSummaryCard error="db locked" />);
    expect(screen.getByText('db locked')).toBeTruthy();
  });
});

describe('AuditDetailSheet (spec 154)', () => {
  it('shows findings as text, the proposal, the hold and the allowed actions', () => {
    const onAction = vi.fn();
    render(<AuditDetailSheet audit={DISAGREEMENT} onAction={onAction} onClose={vi.fn()} />);
    expect(screen.getByTestId('audit-findings').textContent).toContain('auth/session.ts');
    expect(screen.getByTestId('audit-proposal').textContent).toContain('auth/**');
    expect(screen.getByTestId('audit-holds')).toBeTruthy();
    fireEvent.click(screen.getByTestId(`audit-action-${ApprovalAuditAction.Apply}`));
    expect(onAction).toHaveBeenCalledWith(DISAGREEMENT, ApprovalAuditAction.Apply);
    expect(screen.queryByTestId(`audit-action-${ApprovalAuditAction.Revert}`)).toBeNull();
  });

  it('shows readable labels, never raw enum values', () => {
    render(<AuditDetailSheet audit={DISAGREEMENT} onAction={vi.fn()} onClose={vi.fn()} />);
    const text = screen.getByTestId('audit-detail-sheet').textContent ?? '';
    expect(text).toContain('Guardrail auto-approve');
    expect(text).toContain('Disagrees');
    expect(text).toContain('Checkpoint at approval');
    expect(text).not.toMatch(/guardrail_auto_approve|different_model|fresh_context|completed/);
  });

  it('offers no apply without a proposal, and run-now for an unaudited approval', () => {
    const onRun = vi.fn();
    const { rerender } = render(
      <AuditDetailSheet audit={AGREEMENT} onAction={vi.fn()} onClose={vi.fn()} />
    );
    expect(screen.queryByTestId(`audit-action-${ApprovalAuditAction.Apply}`)).toBeNull();
    rerender(
      <AuditDetailSheet audit={PENDING} onAction={vi.fn()} onRun={onRun} onClose={vi.fn()} />
    );
    fireEvent.click(screen.getByTestId('audit-run'));
    expect(onRun).toHaveBeenCalledWith(PENDING);
  });
});

describe('AuditsPageClient (spec 154)', () => {
  it('labels each row instead of printing raw enum values', () => {
    render(<AuditsPageClient rows={[DISAGREEMENT]} summary={SUMMARY} />);
    const row = screen.getByTestId(`audit-row-${DISAGREEMENT.id.slice(0, 8)}`);
    expect(row.textContent).toContain('Merge');
    expect(row.textContent).toContain('Disagrees');
    expect(row.textContent).toContain('Open');
    expect(row.textContent).not.toMatch(/disagree(?!s)|\bopen\b/);
  });
});
