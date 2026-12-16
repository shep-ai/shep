/**
 * Whether an approval-audit disagreement holds a feature's automatic merge
 * (spec 154). The merge node asks this beside the CI and docs vetoes; a hold
 * opens the merge gate for a person, who can still approve the merge.
 */

import { inject, injectable } from 'tsyringe';
import { resolveApprovalAuditConfig } from '../../../domain/shared/approval-audit-config.js';
import type { IApprovalAuditRepository } from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';

@injectable()
export class HasOpenAuditHoldUseCase {
  constructor(
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository
  ) {}

  async execute(featureId: string): Promise<boolean> {
    const settings = await this.settings.load();
    if (!settings?.featureFlags?.approvalAudit) return false;
    if (!resolveApprovalAuditConfig(settings.approvalAudit).holdMergeOnDisagreement) return false;
    return (await this.audits.findOpenHold(featureId)) !== null;
  }
}
