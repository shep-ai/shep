/**
 * Turns an auditor's tightening proposal into a decision (spec 154).
 *
 * The proposal is re-applied to the scope's CURRENT guardrail rules and kept
 * only if `isTightening` holds, so nothing built from model output can widen
 * automatic approval. Under the default Propose policy it is filed in the
 * inbox (Apply / Dismiss). Under ApplyTightening, a High-severity change to a
 * supervisor guardrail rule is applied at once with the previous rules kept
 * for an exact Revert, and the inbox asks Keep / Revert. Disabling a
 * pre-authorized gate changes the user's own choices, so only a person may
 * apply it. With collaboration off nothing is filed and the proposal stays on
 * the audit for the /audits page and `shep fleet audits`.
 */

import { inject, injectable } from 'tsyringe';
import {
  AgentQuestionAnswerer,
  AgentQuestionKind,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  GuardrailTighteningPolicy,
  type ApprovalAudit,
} from '../../../domain/generated/output.js';
import {
  appliedQuestionText,
  buildAppliedTighteningDecision,
  buildProposedTighteningDecision,
  proposalOfAudit,
  proposedQuestionText,
} from '../../../domain/shared/approval-audit-decision.js';
import { resolveApprovalAuditConfig } from '../../../domain/shared/approval-audit-config.js';
import { applyTightening, isInboxOnly } from '../../../domain/shared/guardrail-tightening.js';
import type { IApprovalAuditRepository } from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { IApplicationRepository } from '../../ports/output/repositories/application-repository.interface.js';
import type { IFeatureRepository } from '../../ports/output/repositories/feature-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { ISupervisorPolicyRepository } from '../../ports/output/repositories/supervisor-policy-repository.interface.js';
import { AskAgentQuestionUseCase } from '../agents/ask-agent-question.use-case.js';
import { questionScopeForPath } from '../agents/question-scope.js';
import { loadPolicyRules, saveRules } from './guardrail-policy-rules.js';

const PENDING_DECISION_ID = 'pending';

@injectable()
export class ProposeGuardrailTighteningUseCase {
  constructor(
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ISupervisorPolicyRepository') private readonly policies: ISupervisorPolicyRepository,
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject(AskAgentQuestionUseCase) private readonly ask: AskAgentQuestionUseCase,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository,
    @inject('IApplicationRepository') private readonly applications: IApplicationRepository
  ) {}

  /** The audit as stored afterwards (proposal dropped, applied or left for a person). */
  async propose(audit: ApprovalAudit): Promise<ApprovalAudit> {
    const proposal = proposalOfAudit(audit);
    if (!proposal) return audit;
    const settings = await this.settings.load();
    const config = resolveApprovalAuditConfig(settings?.approvalAudit);

    let next = audit;
    if (!isInboxOnly(proposal.kind)) {
      const current = await loadPolicyRules(this.policies, audit.scopeType, audit.scopeId);
      const result = current ? applyTightening(current.rules, proposal) : undefined;
      if (!current || !result?.ok) return this.dropProposal(audit);
      const autoApply =
        config.tighteningPolicy === GuardrailTighteningPolicy.ApplyTightening &&
        audit.severity === ApprovalAuditSeverity.High;
      if (autoApply) {
        await saveRules(this.policies, current.policy, result.rules);
        next = await this.save(audit, {
          previousRulesJson: JSON.stringify(current.rules),
          resolution: ApprovalAuditResolution.Applied,
        });
      }
    }

    if (settings?.featureFlags?.collaboration === true) await this.file(next, proposal);
    return next;
  }

  private async file(
    audit: ApprovalAudit,
    proposal: NonNullable<ReturnType<typeof proposalOfAudit>>
  ): Promise<void> {
    const feature = await this.features.findById(audit.featureId);
    if (!feature) return;
    const facts = { gate: audit.gate, mechanism: audit.mechanism, proposal };
    const applied = audit.resolution === ApprovalAuditResolution.Applied;
    const question = applied ? appliedQuestionText(facts) : proposedQuestionText(facts);
    await this.ask.execute({
      appId: await questionScopeForPath(this.applications, feature.repositoryPath),
      featureId: audit.featureId,
      agentRunId: audit.agentRunId,
      kind: AgentQuestionKind.question,
      prompt: question,
      decision: applied
        ? buildAppliedTighteningDecision(PENDING_DECISION_ID, audit.id, question)
        : buildProposedTighteningDecision(PENDING_DECISION_ID, audit.id, question),
      answerer: AgentQuestionAnswerer.user,
    });
  }

  private async dropProposal(audit: ApprovalAudit): Promise<ApprovalAudit> {
    const next = { ...audit, updatedAt: new Date() };
    delete next.proposalKind;
    delete next.proposalRuleId;
    delete next.proposalValue;
    await this.audits.update(next);
    return next;
  }

  private async save(audit: ApprovalAudit, change: Partial<ApprovalAudit>): Promise<ApprovalAudit> {
    const next = { ...audit, ...change, updatedAt: new Date() };
    await this.audits.update(next);
    return next;
  }
}
