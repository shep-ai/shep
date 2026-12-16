/**
 * Row ⇄ entity conversion for the fleet controller tables (spec 155):
 * timestamps as epoch milliseconds, arrays as JSON text, repository paths
 * normalized to forward slashes on write.
 */

import type {
  AgentType,
  FleetAdmissionHold,
  FleetControlDecision,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetControllerPolicy,
  FleetHoldScope,
} from '../../../../domain/generated/output.js';
import { normalizeRepositoryPath } from '../../../../domain/shared/repository-path.js';
import {
  defined,
  millis,
  optionalDate,
  optionalJsonArray,
  optionalMillis,
  stringArrayFromJson,
} from './row-values.js';

export interface FleetControllerPolicyRow {
  id: string;
  mode: string;
  min_decision_interval_minutes: number;
  max_position_shift: number;
  max_queue_wait_minutes: number;
  hold_min_failures: number;
  hold_min_sample: number;
  hold_failure_rate_percent: number;
  hold_max_minutes: number;
  max_retries_per_tick: number;
  max_auto_retries_per_feature: number;
  created_at: number;
  updated_at: number;
}

export interface FleetControlDecisionRow {
  id: string;
  kind: string;
  batch_id: string;
  status: string;
  mode: string;
  rationale: string;
  evidence_fingerprint: string;
  admission_order: string | null;
  hold_id: string | null;
  hold_scope: string | null;
  hold_agent_type: string | null;
  hold_repository_path: string | null;
  hold_minutes: number | null;
  retry_feature_ids: string | null;
  retry_agent_run_ids: string | null;
  retry_result: string | null;
  failure_reason: string | null;
  applied_at: number | null;
  expires_at: number | null;
  overridden_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface FleetAdmissionHoldRow {
  id: string;
  scope: string;
  agent_type: string | null;
  repository_path: string | null;
  reason: string;
  decision_id: string;
  expires_at: number;
  lifted_at: number | null;
  created_at: number;
  updated_at: number;
}

export const FLEET_CONTROLLER_POLICY_COLUMNS = [
  'id',
  'mode',
  'min_decision_interval_minutes',
  'max_position_shift',
  'max_queue_wait_minutes',
  'hold_min_failures',
  'hold_min_sample',
  'hold_failure_rate_percent',
  'hold_max_minutes',
  'max_retries_per_tick',
  'max_auto_retries_per_feature',
  'created_at',
  'updated_at',
] as const satisfies readonly (keyof FleetControllerPolicyRow)[];

export const FLEET_CONTROL_DECISION_COLUMNS = [
  'id',
  'kind',
  'batch_id',
  'status',
  'mode',
  'rationale',
  'evidence_fingerprint',
  'admission_order',
  'hold_id',
  'hold_scope',
  'hold_agent_type',
  'hold_repository_path',
  'hold_minutes',
  'retry_feature_ids',
  'retry_agent_run_ids',
  'retry_result',
  'failure_reason',
  'applied_at',
  'expires_at',
  'overridden_at',
  'created_at',
  'updated_at',
] as const satisfies readonly (keyof FleetControlDecisionRow)[];

export const FLEET_ADMISSION_HOLD_COLUMNS = [
  'id',
  'scope',
  'agent_type',
  'repository_path',
  'reason',
  'decision_id',
  'expires_at',
  'lifted_at',
  'created_at',
  'updated_at',
] as const satisfies readonly (keyof FleetAdmissionHoldRow)[];

function optionalPath(path: string | undefined): string | null {
  return path === undefined ? null : normalizeRepositoryPath(path);
}

export function policyToDatabase(policy: FleetControllerPolicy): FleetControllerPolicyRow {
  return {
    id: policy.id,
    mode: policy.mode,
    min_decision_interval_minutes: policy.minDecisionIntervalMinutes,
    max_position_shift: policy.maxPositionShift,
    max_queue_wait_minutes: policy.maxQueueWaitMinutes,
    hold_min_failures: policy.holdMinFailures,
    hold_min_sample: policy.holdMinSample,
    hold_failure_rate_percent: policy.holdFailureRatePercent,
    hold_max_minutes: policy.holdMaxMinutes,
    max_retries_per_tick: policy.maxRetriesPerTick,
    max_auto_retries_per_feature: policy.maxAutoRetriesPerFeature,
    created_at: millis(policy.createdAt),
    updated_at: millis(policy.updatedAt),
  };
}

export function policyFromDatabase(row: FleetControllerPolicyRow): FleetControllerPolicy {
  return {
    id: row.id,
    mode: row.mode as FleetControllerMode,
    minDecisionIntervalMinutes: row.min_decision_interval_minutes,
    maxPositionShift: row.max_position_shift,
    maxQueueWaitMinutes: row.max_queue_wait_minutes,
    holdMinFailures: row.hold_min_failures,
    holdMinSample: row.hold_min_sample,
    holdFailureRatePercent: row.hold_failure_rate_percent,
    holdMaxMinutes: row.hold_max_minutes,
    maxRetriesPerTick: row.max_retries_per_tick,
    maxAutoRetriesPerFeature: row.max_auto_retries_per_feature,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function decisionToDatabase(decision: FleetControlDecision): FleetControlDecisionRow {
  return {
    id: decision.id,
    kind: decision.kind,
    batch_id: decision.batchId,
    status: decision.status,
    mode: decision.mode,
    rationale: decision.rationale,
    evidence_fingerprint: decision.evidenceFingerprint,
    admission_order: optionalJsonArray(decision.admissionOrder),
    hold_id: decision.holdId ?? null,
    hold_scope: decision.holdScope ?? null,
    hold_agent_type: decision.holdAgentType ?? null,
    hold_repository_path: optionalPath(decision.holdRepositoryPath),
    hold_minutes: decision.holdMinutes ?? null,
    retry_feature_ids: optionalJsonArray(decision.retryFeatureIds),
    retry_agent_run_ids: optionalJsonArray(decision.retryAgentRunIds),
    retry_result: decision.retryResult ?? null,
    failure_reason: decision.failureReason ?? null,
    applied_at: optionalMillis(decision.appliedAt),
    expires_at: optionalMillis(decision.expiresAt),
    overridden_at: optionalMillis(decision.overriddenAt),
    created_at: millis(decision.createdAt),
    updated_at: millis(decision.updatedAt),
  };
}

export function decisionFromDatabase(row: FleetControlDecisionRow): FleetControlDecision {
  return {
    id: row.id,
    kind: row.kind as FleetControlDecisionKind,
    batchId: row.batch_id,
    status: row.status as FleetControlDecisionStatus,
    mode: row.mode as FleetControllerMode,
    rationale: row.rationale,
    evidenceFingerprint: row.evidence_fingerprint,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    ...defined({
      admissionOrder: stringArrayFromJson(row.admission_order),
      holdId: row.hold_id,
      holdScope: row.hold_scope as FleetHoldScope | null,
      holdAgentType: row.hold_agent_type as AgentType | null,
      holdRepositoryPath: row.hold_repository_path,
      holdMinutes: row.hold_minutes,
      retryFeatureIds: stringArrayFromJson(row.retry_feature_ids),
      retryAgentRunIds: stringArrayFromJson(row.retry_agent_run_ids),
      retryResult: row.retry_result,
      failureReason: row.failure_reason,
      appliedAt: optionalDate(row.applied_at),
      expiresAt: optionalDate(row.expires_at),
      overriddenAt: optionalDate(row.overridden_at),
    }),
  };
}

export function holdToDatabase(hold: FleetAdmissionHold): FleetAdmissionHoldRow {
  return {
    id: hold.id,
    scope: hold.scope,
    agent_type: hold.agentType ?? null,
    repository_path: optionalPath(hold.repositoryPath),
    reason: hold.reason,
    decision_id: hold.decisionId,
    expires_at: millis(hold.expiresAt),
    lifted_at: optionalMillis(hold.liftedAt),
    created_at: millis(hold.createdAt),
    updated_at: millis(hold.updatedAt),
  };
}

export function holdFromDatabase(row: FleetAdmissionHoldRow): FleetAdmissionHold {
  return {
    id: row.id,
    scope: row.scope as FleetHoldScope,
    reason: row.reason,
    decisionId: row.decision_id,
    expiresAt: new Date(row.expires_at),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    ...defined({
      agentType: row.agent_type as AgentType | null,
      repositoryPath: row.repository_path,
      liftedAt: optionalDate(row.lifted_at),
    }),
  };
}
