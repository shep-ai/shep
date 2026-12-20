'use client';

/**
 * AuditDetailSheet (spec 154): one audit — why the gate closed, what the
 * auditor found, the proposed tightening — with the actions core allows for
 * it. Findings are auditor output and render as plain text.
 */

import { useTranslation } from 'react-i18next';
import { ApprovalAuditAction } from '@shepai/core/domain/generated/output';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { auditValueKey, shortId, type AuditRow, type AuditValueField } from './audit-types';

export interface AuditDetailSheetProps {
  audit: AuditRow | null;
  pending?: boolean;
  onAction: (audit: AuditRow, action: ApprovalAuditAction) => void;
  onRun?: (audit: AuditRow) => void;
  onClose: () => void;
}

export function AuditDetailSheet({
  audit,
  pending,
  onAction,
  onRun,
  onClose,
}: AuditDetailSheetProps) {
  const { t } = useTranslation('web');
  const row = (key: string, value: string | undefined) =>
    value === undefined ? null : (
      <div key={key} className="flex justify-between gap-4 text-sm">
        <span className="text-muted-foreground">{t(`audits.fields.${key}`)}</span>
        <span className="text-right">{value}</span>
      </div>
    );
  const label = (field: AuditValueField, value: string | undefined) =>
    value === undefined ? undefined : t(auditValueKey(field, value));
  return (
    <Sheet open={audit !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg" data-testid="audit-detail-sheet">
        {audit ? (
          <>
            <SheetHeader>
              <SheetTitle>{t('audits.detail.title', { id: shortId(audit.id) })}</SheetTitle>
              <SheetDescription>{audit.featureName ?? audit.featureId}</SheetDescription>
            </SheetHeader>
            <div className="space-y-2 px-4">
              {row('gate', label('gate', audit.gate))}
              {row('mechanism', label('mechanism', audit.mechanism))}
              {row('approved', new Date(audit.approvedAt).toLocaleString())}
              {row('status', label('status', audit.status))}
              {row('verdict', label('verdict', audit.verdict))}
              {row('severity', label('severity', audit.severity))}
              {row('independence', label('independence', audit.independence))}
              {row('evidence', label('evidence', audit.evidenceSource))}
              {row('resolution', label('resolution', audit.resolution))}
              {audit.holdsMerge ? (
                <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="audit-holds">
                  {t('audits.detail.holds')}
                </p>
              ) : null}
            </div>
            <div className="space-y-1 px-4 pt-3">
              <h3 className="text-xs font-semibold">{t('audits.fields.findings')}</h3>
              {audit.findings.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t('audits.detail.noFindings')}</p>
              ) : (
                <ul className="list-disc space-y-1 pl-4 text-sm" data-testid="audit-findings">
                  {audit.findings.map((finding) => (
                    <li key={finding}>{finding}</li>
                  ))}
                </ul>
              )}
            </div>
            {audit.proposal ? (
              <div className="px-4 pt-3">
                <h3 className="text-xs font-semibold">{t('audits.fields.proposal')}</h3>
                <p className="text-sm" data-testid="audit-proposal">
                  {audit.proposal}
                </p>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2 px-4 pt-4 pb-4">
              {audit.actions.map((action) => (
                <Button
                  key={action}
                  size="sm"
                  variant={action === ApprovalAuditAction.Apply ? 'default' : 'outline'}
                  disabled={pending}
                  data-testid={`audit-action-${action}`}
                  onClick={() => onAction(audit, action)}
                >
                  {t(`audits.actions.${action}`)}
                </Button>
              ))}
              {onRun && audit.canRun ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  data-testid="audit-run"
                  onClick={() => onRun(audit)}
                >
                  {t('audits.actions.run')}
                </Button>
              ) : null}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
