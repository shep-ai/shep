/**
 * Records one approval that closed without a person (spec 154).
 *
 * Called from the four automatic-approval paths: guardrail auto-approve,
 * autonomous supervisor approve, `shep fleet approve --low-risk` and a
 * pre-authorized gate. With the `approvalAudit` flag off it returns at once
 * and touches nothing. Otherwise it stores the subject with the feature's
 * latest git checkpoint (the diff as it was approved) and decides once
 * whether it will be audited.
 *
 * Recording must never break an approval: every error is logged and
 * swallowed, and the caller's gate goes on exactly as before.
 */

import { randomUUID } from 'node:crypto';
import { inject, injectable } from 'tsyringe';
import {
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  SupervisorScopeType,
  type ApprovalAudit,
  type AutomaticApprovalMechanism,
  type GuardrailGateType,
} from '../../../domain/generated/output.js';
import { shouldAudit } from '../../../domain/shared/approval-audit.js';
import { resolveApprovalAuditConfig } from '../../../domain/shared/approval-audit-config.js';
import type { IApprovalAuditRepository } from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { IGitCheckpointRepository } from '../../ports/output/repositories/git-checkpoint-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { ILogger } from '../../ports/output/services/logger.interface.js';

export interface RecordAutomaticApprovalInput {
  featureId: string;
  agentRunId: string;
  gate: GuardrailGateType;
  mechanism: AutomaticApprovalMechanism;
  /** Scope of the policy or settings that granted it; global when omitted. */
  scopeType?: SupervisorScopeType;
  scopeId?: string;
  actorId?: string;
  guardrailRuleId?: string;
  supervisorDecisionId?: string;
  approvedAt?: Date;
}

@injectable()
export class RecordAutomaticApprovalUseCase {
  constructor(
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IGitCheckpointRepository') private readonly checkpoints: IGitCheckpointRepository,
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ILogger') private readonly logger: ILogger
  ) {}

  /** The stored subject, or undefined when the flag is off or recording failed. */
  async execute(input: RecordAutomaticApprovalInput): Promise<ApprovalAudit | undefined> {
    try {
      const settings = await this.settings.load();
      if (!settings?.featureFlags?.approvalAudit) return undefined;
      const config = resolveApprovalAuditConfig(settings.approvalAudit);
      const id = randomUUID();
      const selection = shouldAudit(
        { id, mechanism: input.mechanism, gate: input.gate },
        config.sampleRate
      );
      const checkpointCommit = await this.latestCheckpointCommit(input.featureId);
      const now = new Date();
      const audit: ApprovalAudit = {
        id,
        featureId: input.featureId,
        agentRunId: input.agentRunId,
        gate: input.gate,
        mechanism: input.mechanism,
        scopeType: input.scopeType ?? SupervisorScopeType.global,
        ...(input.scopeId !== undefined && { scopeId: input.scopeId }),
        ...(input.actorId !== undefined && { actorId: input.actorId }),
        ...(input.guardrailRuleId !== undefined && { guardrailRuleId: input.guardrailRuleId }),
        ...(input.supervisorDecisionId !== undefined && {
          supervisorDecisionId: input.supervisorDecisionId,
        }),
        ...(checkpointCommit !== undefined && { checkpointCommit }),
        approvedAt: input.approvedAt ?? now,
        sampled: selection.sampled,
        alwaysAudit: selection.alwaysAudit,
        status: selection.sampled ? ApprovalAuditStatus.Pending : ApprovalAuditStatus.NotSampled,
        holdsMerge: false,
        resolution: ApprovalAuditResolution.Open,
        createdAt: now,
        updatedAt: now,
      };
      await this.audits.create(audit);
      return audit;
    } catch (error) {
      this.logger.warn('Could not record an automatic approval for audit', {
        featureId: input.featureId,
        gate: input.gate,
        mechanism: input.mechanism,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  private async latestCheckpointCommit(featureId: string): Promise<string | undefined> {
    const all = await this.checkpoints.listByFeatureId(featureId);
    return all.at(-1)?.commitSha;
  }
}
