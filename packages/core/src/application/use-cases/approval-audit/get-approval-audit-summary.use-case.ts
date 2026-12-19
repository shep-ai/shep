/**
 * What approval audits add up to over a window (spec 154): coverage, skips,
 * the disagreement rate, open merge holds and how independent the audits
 * were. One answer for every surface — `shep fleet audits`, `shep fleet
 * status`, /audits, the fleet bar, factory status — and for spec 155's fleet
 * controller. Undefined with the approvalAudit flag off, so surfaces hide it.
 */

import { inject, injectable } from 'tsyringe';
import type { SupervisorScopeType } from '../../../domain/generated/output.js';
import {
  summarizeAudits,
  type ApprovalAuditCounts,
} from '../../../domain/shared/approval-audit.js';
import type { IApprovalAuditRepository } from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { IFeatureRepository } from '../../ports/output/repositories/feature-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import { ResolveSpaceContextUseCase } from '../spaces/resolve-space-context.use-case.js';

/** Days the summary looks back over by default. */
export const DEFAULT_AUDIT_SUMMARY_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

export interface GetApprovalAuditSummaryInput {
  /** A supervisor policy scope (repo or app) to narrow to. */
  scopeType?: SupervisorScopeType;
  scopeId?: string;
  /** Only features whose repository belongs to this space. */
  spaceId?: string;
  windowDays?: number;
  now?: Date;
}

export type ApprovalAuditSummary = ApprovalAuditCounts & {
  windowDays: number;
  scopeType?: SupervisorScopeType;
  scopeId?: string;
  spaceId?: string;
};

@injectable()
export class GetApprovalAuditSummaryUseCase {
  constructor(
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository,
    @inject(ResolveSpaceContextUseCase) private readonly spaces: ResolveSpaceContextUseCase
  ) {}

  async execute(
    input: GetApprovalAuditSummaryInput = {}
  ): Promise<ApprovalAuditSummary | undefined> {
    const settings = await this.settings.load();
    if (!settings?.featureFlags?.approvalAudit) return undefined;
    const windowDays = input.windowDays ?? DEFAULT_AUDIT_SUMMARY_WINDOW_DAYS;
    const now = input.now ?? new Date();
    const featureIds = input.spaceId ? await this.featuresInSpace(input.spaceId) : undefined;
    const audits = await this.audits.list({
      since: new Date(now.getTime() - windowDays * DAY_MS),
      ...(input.scopeType !== undefined && { scopeType: input.scopeType }),
      ...(input.scopeId !== undefined && { scopeId: input.scopeId }),
      ...(featureIds !== undefined && { featureIds }),
    });
    return {
      ...summarizeAudits(audits),
      windowDays,
      ...(input.scopeType !== undefined && { scopeType: input.scopeType }),
      ...(input.scopeId !== undefined && { scopeId: input.scopeId }),
      ...(input.spaceId !== undefined && { spaceId: input.spaceId }),
    };
  }

  private async featuresInSpace(spaceId: string): Promise<string[]> {
    const all = await this.features.list();
    const contexts = await this.spaces.executeMany(all.map((f) => f.repositoryPath));
    return all.filter((_, i) => contexts[i]?.space.id === spaceId).map((f) => f.id);
  }
}
