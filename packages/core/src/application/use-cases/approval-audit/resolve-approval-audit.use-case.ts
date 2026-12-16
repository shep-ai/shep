/**
 * Settles an approval audit from any surface (spec 154): `shep fleet audits`,
 * the /audits page, or an answer to its GuardrailTightening inbox decision.
 *
 * - Acknowledge: a person read it; things stay as they are.
 * - Dismiss: a person rejects the disagreement.
 * - Apply: a person applies the proposed tightening, re-checked against the
 *   CURRENT rules so a proposal that no longer tightens is refused.
 * - Revert: restore the exact rules before an applied tightening.
 *
 * Every person's resolution releases the merge hold and closes the inbox
 * question, so the audit is never asked about twice.
 */

import { inject, injectable } from 'tsyringe';
import {
  ApprovalAuditAction,
  ApprovalAuditResolution,
  GuardrailGateType,
  GuardrailTighteningKind,
  type ApprovalAudit,
  type DecisionResponse,
  type Settings,
} from '../../../domain/generated/output.js';
import {
  auditVerdictFromResponses,
  proposalOfAudit,
} from '../../../domain/shared/approval-audit-decision.js';
import { applyTightening } from '../../../domain/shared/guardrail-tightening.js';
import { parseGuardrailRules } from '../../../domain/shared/guardrail-rules.js';
import type { IApprovalAuditRepository } from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { ISupervisorPolicyRepository } from '../../ports/output/repositories/supervisor-policy-repository.interface.js';
import { ApprovalAuditDecisionSettler } from './approval-audit-decision-settler.js';
import { loadPolicyRules, saveRules } from './guardrail-policy-rules.js';

export interface ResolveApprovalAuditInput {
  auditId: string;
  action: ApprovalAuditAction;
  /** Who resolved it, e.g. `user:<id>`. */
  actor: string;
}

export type ResolveApprovalAuditResult =
  | { ok: true; audit: ApprovalAudit }
  | { ok: false; reason: string };

const RESOLUTION_OF: Record<ApprovalAuditAction, ApprovalAuditResolution> = {
  [ApprovalAuditAction.Acknowledge]: ApprovalAuditResolution.Acknowledged,
  [ApprovalAuditAction.Dismiss]: ApprovalAuditResolution.Dismissed,
  [ApprovalAuditAction.Apply]: ApprovalAuditResolution.Applied,
  [ApprovalAuditAction.Revert]: ApprovalAuditResolution.Reverted,
};

/** An applied tightening waits for Keep (acknowledge) or Revert. */
const OPEN_FOR: Record<ApprovalAuditAction, readonly ApprovalAuditResolution[]> = {
  [ApprovalAuditAction.Acknowledge]: [
    ApprovalAuditResolution.Open,
    ApprovalAuditResolution.Applied,
  ],
  [ApprovalAuditAction.Dismiss]: [ApprovalAuditResolution.Open],
  [ApprovalAuditAction.Apply]: [ApprovalAuditResolution.Open],
  [ApprovalAuditAction.Revert]: [ApprovalAuditResolution.Applied],
};

type PreAuthorizedGateKey = 'allowPrd' | 'allowPlan' | 'allowMerge';
const GATE_SETTING: Partial<Record<string, PreAuthorizedGateKey>> = {
  [GuardrailGateType.prd]: 'allowPrd',
  [GuardrailGateType.plan]: 'allowPlan',
  [GuardrailGateType.merge]: 'allowMerge',
};

function fail(reason: string): ResolveApprovalAuditResult {
  return { ok: false, reason };
}

@injectable()
export class ResolveApprovalAuditUseCase {
  constructor(
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ISupervisorPolicyRepository') private readonly policies: ISupervisorPolicyRepository,
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject(ApprovalAuditDecisionSettler) private readonly settler: ApprovalAuditDecisionSettler
  ) {}

  async execute(input: ResolveApprovalAuditInput): Promise<ResolveApprovalAuditResult> {
    const audit = await this.audits.findById(input.auditId.trim());
    if (!audit) return fail(`No approval audit "${input.auditId}".`);
    if (!OPEN_FOR[input.action].includes(audit.resolution)) {
      return fail(`This audit is ${audit.resolution}; it cannot be ${input.action}ed.`);
    }

    const change =
      input.action === ApprovalAuditAction.Apply
        ? await this.apply(audit)
        : input.action === ApprovalAuditAction.Revert
          ? await this.revert(audit)
          : {};
    if (typeof change === 'string') return fail(change);

    const resolved: ApprovalAudit = {
      ...audit,
      ...change,
      resolution: RESOLUTION_OF[input.action],
      holdsMerge: false,
      updatedAt: new Date(),
    };
    await this.audits.update(resolved);
    await this.settler.settle(audit, input.action, input.actor);
    return { ok: true, audit: resolved };
  }

  /** Apply an answer to the audit's inbox decision; undefined when it is not one. */
  async answer(
    responses: readonly DecisionResponse[],
    actor: string
  ): Promise<ResolveApprovalAuditResult | undefined> {
    const verdict = auditVerdictFromResponses(responses);
    if (!verdict) return undefined;
    return this.execute({ auditId: verdict.auditId, action: verdict.action, actor });
  }

  private async apply(audit: ApprovalAudit): Promise<Partial<ApprovalAudit> | string> {
    const proposal = proposalOfAudit(audit);
    if (!proposal) return 'This audit has no proposed tightening to apply.';
    if (proposal.kind === GuardrailTighteningKind.DisablePreAuthorizedGate) {
      return this.disablePreAuthorizedGate(proposal.value);
    }
    const current = await loadPolicyRules(this.policies, audit.scopeType, audit.scopeId);
    if (!current) return 'The guardrail rules of this scope cannot be read.';
    const result = applyTightening(current.rules, proposal);
    if (!result.ok) return `The proposal no longer tightens the current rules (${result.reason}).`;
    await saveRules(this.policies, current.policy, result.rules);
    return { previousRulesJson: JSON.stringify(current.rules) };
  }

  private async revert(audit: ApprovalAudit): Promise<Partial<ApprovalAudit> | string> {
    const previous = parseGuardrailRules(audit.previousRulesJson);
    if (!audit.previousRulesJson || previous === null) {
      return 'There are no recorded rules to revert to.';
    }
    const current = await loadPolicyRules(this.policies, audit.scopeType, audit.scopeId);
    if (!current) return 'The guardrail rules of this scope cannot be read.';
    await saveRules(this.policies, current.policy, previous);
    return {};
  }

  /** New features stop pre-authorizing this gate; running features keep theirs. */
  private async disablePreAuthorizedGate(
    gate: string | undefined
  ): Promise<Partial<ApprovalAudit> | string> {
    const key = gate ? GATE_SETTING[gate] : undefined;
    const settings = await this.settings.load();
    if (!key || !settings) return 'The gate to stop pre-authorizing is unknown.';
    const next: Settings = {
      ...settings,
      workflow: {
        ...settings.workflow,
        approvalGateDefaults: { ...settings.workflow.approvalGateDefaults, [key]: false },
      },
    };
    await this.settings.update(next);
    return {};
  }
}
