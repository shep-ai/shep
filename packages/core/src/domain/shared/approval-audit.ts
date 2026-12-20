/**
 * Approval audit rules (spec 154): which automatic approvals are audited,
 * how many audits a day may run, who audits, and what the audits add up to.
 *
 * Pure: no I/O. No .js extension: the web package consumes this subtree as
 * raw TypeScript.
 */

import {
  ApprovalAuditAction,
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism,
  GuardrailGateType,
  type AgentType,
  type ApprovalAudit,
  type ApprovalAuditConfig,
} from '../generated/output';

/** What sampling needs to know about one automatic approval. */
export interface AuditSubject {
  id: string;
  mechanism: AutomaticApprovalMechanism;
  gate: GuardrailGateType;
}

export interface AuditSelection {
  sampled: boolean;
  alwaysAudit: boolean;
}

/**
 * Every merge gate is audited, whatever approved it: a merge is the approval
 * that is hardest to take back. Every autonomous supervisor approval is
 * audited too: it is a model judging alone, the case an independent check
 * exists for.
 */
export function isAlwaysAudit(
  mechanism: AutomaticApprovalMechanism,
  gate: GuardrailGateType
): boolean {
  return (
    gate === GuardrailGateType.merge ||
    mechanism === AutomaticApprovalMechanism.SupervisorAutonomous
  );
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const UINT32_RANGE = 0x1_0000_0000;

/**
 * A stable fraction in [0, 1) for an id (32-bit FNV-1a). The same approval is
 * always in or out of the sample, so a retry or a second recorder cannot
 * change the answer.
 */
export function sampleFraction(id: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash / UINT32_RANGE;
}

export function shouldAudit(subject: AuditSubject, sampleRate: number): AuditSelection {
  if (isAlwaysAudit(subject.mechanism, subject.gate)) return { sampled: true, alwaysAudit: true };
  return { sampled: sampleFraction(subject.id) < sampleRate, alwaysAudit: false };
}

/** Audits that may still run in the rolling day. */
export function auditsLeft(config: ApprovalAuditConfig, auditedInLastDay: number): number {
  return Math.max(0, config.maxAuditsPerDay - auditedInLastDay);
}

export interface AuditorChoice {
  agentType: AgentType;
  model?: string;
  independence: AuditorIndependence;
}

export interface AuditorOptions {
  /** Agent types this install can run. */
  availableAgentTypes: readonly AgentType[];
  /** Catalogued models of the implementer's agent type. */
  models: readonly string[];
}

/**
 * The most independent auditor this install can offer: a configured,
 * available, different agent type; else the implementer's type with a
 * different model (the configured one, or another catalogued model); else a
 * fresh context on the same type and model. The answer never names an agent
 * type that is neither configured-and-available nor the implementer's own.
 */
export function chooseAuditor(
  implementer: { agentType: AgentType; model?: string },
  config: ApprovalAuditConfig,
  options: AuditorOptions
): AuditorChoice {
  const configured = config.auditorAgentType;
  if (
    configured !== undefined &&
    configured !== implementer.agentType &&
    options.availableAgentTypes.includes(configured)
  ) {
    return {
      agentType: configured,
      ...(config.auditorModel !== undefined && { model: config.auditorModel }),
      independence: AuditorIndependence.DifferentAgent,
    };
  }
  const differentModel = pickDifferentModel(implementer.model, config.auditorModel, options.models);
  if (differentModel !== undefined) {
    return {
      agentType: implementer.agentType,
      model: differentModel,
      independence: AuditorIndependence.DifferentModel,
    };
  }
  return {
    agentType: implementer.agentType,
    ...(implementer.model !== undefined && { model: implementer.model }),
    independence: AuditorIndependence.FreshContext,
  };
}

/**
 * A model that is known to differ from the implementer's: the configured one,
 * or another catalogued model when the implementer's model is known.
 */
function pickDifferentModel(
  implementerModel: string | undefined,
  configured: string | undefined,
  catalogue: readonly string[]
): string | undefined {
  if (configured !== undefined && configured !== implementerModel) return configured;
  if (implementerModel === undefined) return undefined;
  return catalogue.find((m) => m !== implementerModel);
}

/** A disagreement still holds a merge until a person resolves it. */
const HOLDING_RESOLUTIONS: ReadonlySet<ApprovalAuditResolution> = new Set([
  ApprovalAuditResolution.Open,
  ApprovalAuditResolution.Applied,
]);

/** What a set of audits adds up to. */
export interface ApprovalAuditCounts {
  /** Every automatic approval recorded. */
  recorded: number;
  /** Chosen for audit (sampled or always-audit). */
  sampled: number;
  /** Completed with Agree or Disagree. */
  audited: number;
  /** Completed without a judgement. */
  inconclusive: number;
  /** Chosen but not run (budget, no evidence). */
  skipped: number;
  disagreed: number;
  /** disagreed / audited; undefined when nothing was audited. */
  disagreementRate?: number;
  /** audited / sampled; undefined when nothing was sampled. */
  coverage?: number;
  /** Features whose automatic merge an open disagreement holds. */
  openHolds: number;
  /** How independent the completed audits were. */
  independence: Record<AuditorIndependence, number>;
}

export function summarizeAudits(audits: readonly ApprovalAudit[]): ApprovalAuditCounts {
  const independence: Record<AuditorIndependence, number> = {
    [AuditorIndependence.DifferentAgent]: 0,
    [AuditorIndependence.DifferentModel]: 0,
    [AuditorIndependence.FreshContext]: 0,
  };
  let sampled = 0;
  let audited = 0;
  let inconclusive = 0;
  let skipped = 0;
  let disagreed = 0;
  const heldFeatures = new Set<string>();
  for (const a of audits) {
    if (a.sampled) sampled++;
    if (a.status === ApprovalAuditStatus.Skipped) skipped++;
    if (a.status !== ApprovalAuditStatus.Completed) continue;
    if (a.independence !== undefined) independence[a.independence]++;
    if (a.verdict === ApprovalAuditVerdict.Inconclusive || a.verdict === undefined) {
      inconclusive++;
      continue;
    }
    audited++;
    if (a.verdict !== ApprovalAuditVerdict.Disagree) continue;
    disagreed++;
    if (a.holdsMerge && HOLDING_RESOLUTIONS.has(a.resolution)) heldFeatures.add(a.featureId);
  }
  return {
    recorded: audits.length,
    sampled,
    audited,
    inconclusive,
    skipped,
    disagreed,
    ...(audited > 0 && { disagreementRate: disagreed / audited }),
    ...(sampled > 0 && { coverage: audited / sampled }),
    openHolds: heldFeatures.size,
    independence,
  };
}

/** The resolutions from which each action may run. */
export const ACTION_ALLOWED_FROM: Readonly<
  Record<ApprovalAuditAction, readonly ApprovalAuditResolution[]>
> = {
  [ApprovalAuditAction.Acknowledge]: [
    ApprovalAuditResolution.Open,
    ApprovalAuditResolution.Applied,
  ],
  [ApprovalAuditAction.Dismiss]: [ApprovalAuditResolution.Open],
  [ApprovalAuditAction.Apply]: [ApprovalAuditResolution.Open],
  [ApprovalAuditAction.Revert]: [ApprovalAuditResolution.Applied],
};

/**
 * What a person can do with an audit now, in display order: the same answer
 * for every surface. Apply needs a proposal; Revert needs recorded rules.
 */
export function auditActions(
  audit: Pick<ApprovalAudit, 'resolution' | 'proposalKind' | 'previousRulesJson' | 'status'>
): ApprovalAuditAction[] {
  if (audit.status !== ApprovalAuditStatus.Completed) return [];
  return (Object.values(ApprovalAuditAction) as ApprovalAuditAction[]).filter((action) => {
    if (!ACTION_ALLOWED_FROM[action].includes(audit.resolution)) return false;
    if (action === ApprovalAuditAction.Apply) return audit.proposalKind !== undefined;
    if (action === ApprovalAuditAction.Revert) return audit.previousRulesJson !== undefined;
    return true;
  });
}

/** Whether an audit can be run on demand: anything not running or done. */
export function canRunAudit(audit: Pick<ApprovalAudit, 'status'>): boolean {
  return (
    audit.status !== ApprovalAuditStatus.Running && audit.status !== ApprovalAuditStatus.Completed
  );
}
