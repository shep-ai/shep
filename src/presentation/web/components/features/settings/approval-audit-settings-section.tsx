'use client';

/**
 * Approval audit settings (spec 154): the sample rate, the daily budget, the
 * auditor agent and model, whether a disagreement holds the merge, and what
 * happens to a proposed tightening. Shown only while the approvalAudit flag
 * is on. Every value goes through resolveApprovalAuditConfig, so the saved
 * object is always in range; the auditor agent list comes from the catalog
 * and defaults to the implementer's agent, never a hardcoded one.
 */

import { useState, useTransition } from 'react';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import {
  HarnessEnumSelect,
  HarnessNumberInput,
  HarnessSettingRow,
} from './harness-settings-controls';
import { updateSettingsAction, type UpdateSettingsResult } from '@/app/actions/update-settings';
import {
  GuardrailTighteningPolicy,
  type AgentType,
  type ApprovalAuditConfig,
} from '@shepai/core/domain/generated/output';
import { resolveApprovalAuditConfig } from '@shepai/core/domain/shared/approval-audit-config';
import { listSupportedAgentTypes } from '@shepai/core/domain/shared/agent-catalog';

/** The select's value for "no auditor agent configured". */
const SAME_AGENT = 'same';

export interface ApprovalAuditSettingsSectionProps {
  approvalAudit?: Partial<ApprovalAuditConfig>;
  /** Saves a settings patch; injectable so stories can show saving and failure. */
  saveSettings?: (patch: { approvalAudit: ApprovalAuditConfig }) => Promise<UpdateSettingsResult>;
}

export function ApprovalAuditSettingsSection({
  approvalAudit,
  saveSettings = updateSettingsAction,
}: ApprovalAuditSettingsSectionProps) {
  const { t } = useTranslation('web');
  const [config, setConfig] = useState<ApprovalAuditConfig>(() =>
    resolveApprovalAuditConfig(approvalAudit)
  );
  const [rate, setRate] = useState(String(config.sampleRate));
  const [budget, setBudget] = useState(String(config.maxAuditsPerDay));
  const [model, setModel] = useState(config.auditorModel ?? '');
  const [isPending, startTransition] = useTransition();

  function save(next: Partial<ApprovalAuditConfig>, drop: (keyof ApprovalAuditConfig)[] = []) {
    const merged: Partial<ApprovalAuditConfig> = { ...config, ...next };
    for (const key of drop) delete merged[key];
    const resolved = resolveApprovalAuditConfig(merged);
    setConfig(resolved);
    setRate(String(resolved.sampleRate));
    setBudget(String(resolved.maxAuditsPerDay));
    // Settings are deep-merged on save, so a cleared optional field is sent as
    // null (the resolver reads null as "not set") rather than left out.
    const cleared = Object.fromEntries(drop.map((key) => [key, null]));
    const patch = { ...resolved, ...cleared } as ApprovalAuditConfig;
    startTransition(async () => {
      const result = await saveSettings({ approvalAudit: patch });
      if (!result.success) toast.error(result.error ?? t('settings.failedToSave'));
    });
  }

  const agentOptions = [SAME_AGENT, ...listSupportedAgentTypes()];

  return (
    <div className="bg-background rounded-lg border" data-testid="approval-audit-settings-section">
      <div className="bg-muted/30 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="text-muted-foreground h-3.5 w-3.5" />
          <h2 className="text-sm font-semibold">{t('audits.settings.title')}</h2>
          {isPending ? (
            <span className="text-muted-foreground text-xs">{t('settings.saving')}</span>
          ) : null}
        </div>
        <p className="text-muted-foreground mt-0.5 text-[11px]">
          {t('audits.settings.description')}
        </p>
      </div>
      <div className="space-y-3 px-4 py-3">
        <HarnessSettingRow
          id="audit-sample-rate"
          label={t('audits.settings.sampleRate')}
          description={t('audits.settings.sampleRateDescription')}
        >
          <HarnessNumberInput
            id="audit-sample-rate"
            value={rate}
            onChange={setRate}
            onCommit={() => save({ sampleRate: Number(rate) })}
          />
        </HarnessSettingRow>
        <HarnessSettingRow
          id="audit-budget"
          label={t('audits.settings.maxAuditsPerDay')}
          description={t('audits.settings.maxAuditsPerDayDescription')}
        >
          <HarnessNumberInput
            id="audit-budget"
            value={budget}
            onChange={setBudget}
            onCommit={() => save({ maxAuditsPerDay: Number(budget) })}
          />
        </HarnessSettingRow>
        <HarnessSettingRow
          id="audit-agent"
          label={t('audits.settings.auditorAgentType')}
          description={t('audits.settings.auditorAgentTypeDescription')}
        >
          <HarnessEnumSelect
            id="audit-agent"
            value={config.auditorAgentType ?? SAME_AGENT}
            options={agentOptions}
            label={(o) => (o === SAME_AGENT ? t('audits.settings.sameAgent') : o)}
            onChange={(o) =>
              o === SAME_AGENT
                ? save({}, ['auditorAgentType'])
                : save({ auditorAgentType: o as AgentType })
            }
          />
        </HarnessSettingRow>
        <HarnessSettingRow
          id="audit-model"
          label={t('audits.settings.auditorModel')}
          description={t('audits.settings.auditorModelDescription')}
        >
          <Input
            id="audit-model"
            className="h-8 w-48 text-xs"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            onBlur={() =>
              model.trim() ? save({ auditorModel: model.trim() }) : save({}, ['auditorModel'])
            }
          />
        </HarnessSettingRow>
        <HarnessSettingRow
          id="audit-hold"
          label={t('audits.settings.hold')}
          description={t('audits.settings.holdDescription')}
        >
          <Switch
            id="audit-hold"
            checked={config.holdMergeOnDisagreement}
            onCheckedChange={(holdMergeOnDisagreement) => save({ holdMergeOnDisagreement })}
          />
        </HarnessSettingRow>
        <HarnessSettingRow
          id="audit-policy"
          label={t('audits.settings.policy')}
          description={t('audits.settings.policyDescription')}
        >
          <HarnessEnumSelect
            id="audit-policy"
            value={config.tighteningPolicy}
            options={Object.values(GuardrailTighteningPolicy)}
            label={(p) => t(`audits.settings.policies.${p}`)}
            onChange={(tighteningPolicy) => save({ tighteningPolicy })}
          />
        </HarnessSettingRow>
      </div>
    </div>
  );
}
