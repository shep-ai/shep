/**
 * Approval audits ready to show (spec 154): each with its feature's name and
 * its proposal as one sentence, so every surface renders the same text.
 * Undefined with the approvalAudit flag off.
 */

import { inject, injectable } from 'tsyringe';
import type { ApprovalAudit } from '../../../domain/generated/output.js';
import {
  describeTightening,
  proposalOfAudit,
} from '../../../domain/shared/approval-audit-decision.js';
import type {
  ApprovalAuditFilter,
  IApprovalAuditRepository,
} from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { IFeatureRepository } from '../../ports/output/repositories/feature-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';

/** Most audits one list returns by default. */
export const DEFAULT_AUDIT_LIST_LIMIT = 100;

export interface ApprovalAuditView {
  audit: ApprovalAudit;
  /** The feature's name, when it still exists. */
  featureName?: string;
  /** The proposed tightening as one sentence. */
  proposal?: string;
}

export type ListApprovalAuditsInput = Pick<
  ApprovalAuditFilter,
  'verdict' | 'resolution' | 'featureId' | 'mechanism' | 'limit'
>;

@injectable()
export class ListApprovalAuditsUseCase {
  constructor(
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository
  ) {}

  async execute(input: ListApprovalAuditsInput = {}): Promise<ApprovalAuditView[] | undefined> {
    if (!(await this.enabled())) return undefined;
    const audits = await this.audits.list({ limit: DEFAULT_AUDIT_LIST_LIMIT, ...input });
    const names = new Map<string, string | undefined>();
    const views: ApprovalAuditView[] = [];
    for (const audit of audits) {
      if (!names.has(audit.featureId)) {
        names.set(audit.featureId, (await this.features.findById(audit.featureId))?.name);
      }
      views.push(this.view(audit, names.get(audit.featureId)));
    }
    return views;
  }

  /** One audit, by id; undefined when the flag is off or it does not exist. */
  async get(id: string): Promise<ApprovalAuditView | undefined> {
    if (!(await this.enabled())) return undefined;
    const audit = await this.audits.findById(id.trim());
    if (!audit) return undefined;
    return this.view(audit, (await this.features.findById(audit.featureId))?.name);
  }

  private view(audit: ApprovalAudit, featureName: string | undefined): ApprovalAuditView {
    const proposal = proposalOfAudit(audit);
    return {
      audit,
      ...(featureName !== undefined && { featureName }),
      ...(proposal !== undefined && { proposal: describeTightening(proposal) }),
    };
  }

  private async enabled(): Promise<boolean> {
    return (await this.settings.load())?.featureFlags?.approvalAudit === true;
  }
}
