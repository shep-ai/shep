/**
 * Closes the inbox question about an approval audit when the audit is
 * resolved anywhere else (`shep fleet audits`, the /audits page, the policy),
 * so no surface keeps asking about a settled audit — the spec 150 settler
 * pattern for the GuardrailTightening decision (spec 154).
 */

import { inject, injectable } from 'tsyringe';
import { AgentQuestionStatus, type ApprovalAudit } from '../../../domain/generated/output.js';
import { APPROVAL_AUDIT_QUESTION_PREFIX } from '../../../domain/shared/approval-audit-decision.js';
import type { IAgentQuestionRepository } from '../../ports/output/repositories/agent-question-repository.interface.js';
import type { IApplicationRepository } from '../../ports/output/repositories/application-repository.interface.js';
import type { IFeatureRepository } from '../../ports/output/repositories/feature-repository.interface.js';
import { questionScopeForPath } from '../agents/question-scope.js';

type Audit = Pick<ApprovalAudit, 'id' | 'featureId'>;

@injectable()
export class ApprovalAuditDecisionSettler {
  constructor(
    @inject('IAgentQuestionRepository') private readonly questions: IAgentQuestionRepository,
    @inject('IApplicationRepository') private readonly applications: IApplicationRepository,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository
  ) {}

  /** The question scope (app id) of an audit's feature. */
  async appIdFor(audit: Audit): Promise<string | undefined> {
    const feature = await this.features.findById(audit.featureId);
    return feature ? questionScopeForPath(this.applications, feature.repositoryPath) : undefined;
  }

  /** Settle the pending question about this audit, if any. Never throws. */
  async settle(audit: Audit, outcome: string, actor: string): Promise<void> {
    try {
      const appId = await this.appIdFor(audit);
      if (!appId) return;
      const pending = await this.questions.listByScope(appId, audit.featureId, {
        status: AgentQuestionStatus.pending,
      });
      const questionId = `${APPROVAL_AUDIT_QUESTION_PREFIX}${audit.id}`;
      const question = pending.find((q) => q.decision?.questions.some((d) => d.id === questionId));
      if (!question) return;
      await this.questions.settlePending(appId, question.id, AgentQuestionStatus.answered, {
        answer: outcome,
        answeredBy: actor,
        answeredAt: new Date(),
      });
    } catch {
      // Settling is best effort: the audit itself is already resolved.
    }
  }
}
