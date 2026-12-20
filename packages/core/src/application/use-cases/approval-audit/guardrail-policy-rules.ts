/**
 * Reads and writes the guardrail rules of the supervisor policy an audit's
 * approval came from (spec 154). Shared by the propose and resolve use cases
 * so "which policy, which rules" has one definition.
 */

import type { GuardrailRule, SupervisorPolicy } from '../../../domain/generated/output.js';
import { parseGuardrailRules } from '../../../domain/shared/guardrail-rules.js';
import type { ISupervisorPolicyRepository } from '../../ports/output/repositories/supervisor-policy-repository.interface.js';

export interface PolicyRules {
  policy: SupervisorPolicy;
  rules: GuardrailRule[];
}

/** The scope's policy and its readable rules; undefined without either. */
export async function loadPolicyRules(
  policies: ISupervisorPolicyRepository,
  scopeType: string,
  scopeId: string | undefined
): Promise<PolicyRules | undefined> {
  const policy = await policies.findByScope(scopeType, scopeId);
  if (!policy) return undefined;
  const rules = parseGuardrailRules(policy.guardrailRulesJson);
  return rules === null ? undefined : { policy, rules };
}

export async function saveRules(
  policies: ISupervisorPolicyRepository,
  policy: SupervisorPolicy,
  rules: readonly GuardrailRule[]
): Promise<void> {
  await policies.update({
    ...policy,
    guardrailRulesJson: JSON.stringify(rules),
    updatedAt: new Date(),
  });
}
