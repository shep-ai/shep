/** Row ⇄ entity conversion for approval audits (spec 154). */

import type {
  AgentType,
  ApprovalAudit,
  ApprovalAuditEvidenceSource,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditSkipReason,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism,
  GuardrailGateType,
  GuardrailTighteningKind,
  SupervisorScopeType,
} from '../../../../domain/generated/output.js';
import { defined, millis, optionalDate, optionalMillis } from './row-values.js';

export interface ApprovalAuditRow {
  id: string;
  feature_id: string;
  agent_run_id: string;
  gate: string;
  mechanism: string;
  actor_id: string | null;
  scope_type: string;
  scope_id: string | null;
  guardrail_rule_id: string | null;
  supervisor_decision_id: string | null;
  checkpoint_commit: string | null;
  approved_at: number;
  sampled: number;
  always_audit: number;
  status: string;
  skip_reason: string | null;
  verdict: string | null;
  severity: string | null;
  findings: string | null;
  proposal_kind: string | null;
  proposal_rule_id: string | null;
  proposal_value: string | null;
  previous_rules_json: string | null;
  auditor_agent_type: string | null;
  auditor_model_id: string | null;
  independence: string | null;
  evidence_source: string | null;
  holds_merge: number;
  resolution: string;
  audited_at: number | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

/** Every column, in the order the repository's INSERT uses. */
export const APPROVAL_AUDIT_COLUMNS = [
  'id',
  'feature_id',
  'agent_run_id',
  'gate',
  'mechanism',
  'actor_id',
  'scope_type',
  'scope_id',
  'guardrail_rule_id',
  'supervisor_decision_id',
  'checkpoint_commit',
  'approved_at',
  'sampled',
  'always_audit',
  'status',
  'skip_reason',
  'verdict',
  'severity',
  'findings',
  'proposal_kind',
  'proposal_rule_id',
  'proposal_value',
  'previous_rules_json',
  'auditor_agent_type',
  'auditor_model_id',
  'independence',
  'evidence_source',
  'holds_merge',
  'resolution',
  'audited_at',
  'error',
  'created_at',
  'updated_at',
] as const satisfies readonly (keyof ApprovalAuditRow)[];

function parseFindings(value: string | null): string[] | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((f): f is string => typeof f === 'string') : null;
  } catch {
    return null;
  }
}

export function approvalAuditToDatabase(audit: ApprovalAudit): ApprovalAuditRow {
  return {
    id: audit.id,
    feature_id: audit.featureId,
    agent_run_id: audit.agentRunId,
    gate: audit.gate,
    mechanism: audit.mechanism,
    actor_id: audit.actorId ?? null,
    scope_type: audit.scopeType,
    scope_id: audit.scopeId ?? null,
    guardrail_rule_id: audit.guardrailRuleId ?? null,
    supervisor_decision_id: audit.supervisorDecisionId ?? null,
    checkpoint_commit: audit.checkpointCommit ?? null,
    approved_at: millis(audit.approvedAt),
    sampled: audit.sampled ? 1 : 0,
    always_audit: audit.alwaysAudit ? 1 : 0,
    status: audit.status,
    skip_reason: audit.skipReason ?? null,
    verdict: audit.verdict ?? null,
    severity: audit.severity ?? null,
    findings: audit.findings ? JSON.stringify(audit.findings) : null,
    proposal_kind: audit.proposalKind ?? null,
    proposal_rule_id: audit.proposalRuleId ?? null,
    proposal_value: audit.proposalValue ?? null,
    previous_rules_json: audit.previousRulesJson ?? null,
    auditor_agent_type: audit.auditorAgentType ?? null,
    auditor_model_id: audit.auditorModelId ?? null,
    independence: audit.independence ?? null,
    evidence_source: audit.evidenceSource ?? null,
    holds_merge: audit.holdsMerge ? 1 : 0,
    resolution: audit.resolution,
    audited_at: optionalMillis(audit.auditedAt),
    error: audit.error ?? null,
    created_at: millis(audit.createdAt),
    updated_at: millis(audit.updatedAt),
  };
}

export function approvalAuditFromDatabase(row: ApprovalAuditRow): ApprovalAudit {
  return {
    id: row.id,
    featureId: row.feature_id,
    agentRunId: row.agent_run_id,
    gate: row.gate as GuardrailGateType,
    mechanism: row.mechanism as AutomaticApprovalMechanism,
    scopeType: row.scope_type as SupervisorScopeType,
    approvedAt: new Date(row.approved_at),
    sampled: row.sampled === 1,
    alwaysAudit: row.always_audit === 1,
    status: row.status as ApprovalAuditStatus,
    holdsMerge: row.holds_merge === 1,
    resolution: row.resolution as ApprovalAuditResolution,
    ...defined({
      actorId: row.actor_id,
      scopeId: row.scope_id,
      guardrailRuleId: row.guardrail_rule_id,
      supervisorDecisionId: row.supervisor_decision_id,
      checkpointCommit: row.checkpoint_commit,
      skipReason: row.skip_reason as ApprovalAuditSkipReason | null,
      verdict: row.verdict as ApprovalAuditVerdict | null,
      severity: row.severity as ApprovalAuditSeverity | null,
      findings: parseFindings(row.findings),
      proposalKind: row.proposal_kind as GuardrailTighteningKind | null,
      proposalRuleId: row.proposal_rule_id,
      proposalValue: row.proposal_value,
      previousRulesJson: row.previous_rules_json,
      auditorAgentType: row.auditor_agent_type as AgentType | null,
      auditorModelId: row.auditor_model_id,
      independence: row.independence as AuditorIndependence | null,
      evidenceSource: row.evidence_source as ApprovalAuditEvidenceSource | null,
      auditedAt: optionalDate(row.audited_at),
      error: row.error,
    }),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
