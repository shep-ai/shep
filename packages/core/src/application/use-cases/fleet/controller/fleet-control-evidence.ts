/**
 * What the fleet controller sees on one tick (spec 155): the whole-fleet
 * current view, the candidate set the model may choose from, and a
 * fingerprint that changes whenever the facts a decision depends on change.
 * Built by ObserveFleetForControlUseCase; read by the prompt, the tick and
 * the re-observe-before-enforce step.
 */

import type {
  AgentType,
  FleetAdmissionHold,
  FleetControllerPolicy,
} from '../../../../domain/generated/output.js';
import type { ScopedFailureStat } from '../../../ports/output/repositories/fleet-repository.interface.js';
import type { FleetControlCandidates } from '../../../../domain/shared/fleet-control-answer.js';
import type { FeatureValueHint } from './resolve-feature-value-hints.use-case.js';

/** Longest feature name, hold reason or triage reason carried into evidence. */
export const MAX_EVIDENCE_TEXT_CHARS = 120;

export interface QueuedFeatureEvidence {
  id: string;
  name: string;
  agentType?: AgentType;
  repositoryPath: string;
  queuedAt: Date;
  /** 1-based arrival position. */
  fifoPosition: number;
  waitedMinutes: number;
  hint: FeatureValueHint;
}

export interface CrashEvidence {
  featureId: string;
  featureName: string;
  agentRunId: string;
  reason: string;
}

export interface FleetControlEvidence {
  observedAt: Date;
  policy: FleetControllerPolicy;
  paused: boolean;
  running: number;
  /** Configured ceiling; 0 means unlimited. */
  limit: number;
  queue: QueuedFeatureEvidence[];
  activeHolds: FleetAdmissionHold[];
  scopeStats: ScopedFailureStat[];
  crashes: CrashEvidence[];
  /** Fleet-wide audit disagreement rate (spec 154); absent while the audit flag is off. */
  auditDisagreementRate?: number;
  candidates: FleetControlCandidates;
  fingerprint: string;
}

export function capText(text: string): string {
  return text.length > MAX_EVIDENCE_TEXT_CHARS
    ? `${text.slice(0, MAX_EVIDENCE_TEXT_CHARS - 1)}…`
    : text;
}
