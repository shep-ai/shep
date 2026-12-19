/**
 * Builds what an approval auditor may see (spec 154).
 *
 * The evidence is deliberately narrow: the request and spec, the diff from
 * the feature's baseline checkpoint to the checkpoint recorded at approval
 * time, metrics derived from that diff, the scope's guardrail rules and the
 * recorded reason the gate closed. The type has no transcript, session or
 * run-log field, so nothing the implementer said can reach the auditor.
 *
 * When no recorded checkpoint can be diffed, the live worktree against the
 * default branch is used and the evidence says so. With neither, there is no
 * evidence and the audit is skipped.
 */

import { inject, injectable } from 'tsyringe';
import {
  ApprovalAuditEvidenceSource,
  AutomaticApprovalMechanism,
  CiStatus,
  GitCheckpointKind,
  type ApprovalAudit,
  type Feature,
  type GitCheckpoint,
  type GuardrailGateType,
  type GuardrailRule,
} from '../../../domain/generated/output.js';
import { parseGuardrailRules } from '../../../domain/shared/guardrail-rules.js';
import type { IFeatureRepository } from '../../ports/output/repositories/feature-repository.interface.js';
import type { IGitCheckpointRepository } from '../../ports/output/repositories/git-checkpoint-repository.interface.js';
import type { ISupervisorDecisionRepository } from '../../ports/output/repositories/supervisor-decision-repository.interface.js';
import type { ISupervisorPolicyRepository } from '../../ports/output/repositories/supervisor-policy-repository.interface.js';
import type {
  FileDiff,
  IGitPrService,
} from '../../ports/output/services/git-pr-service.interface.js';
import type { ISpecTextReader } from '../../ports/output/services/spec-text-reader.interface.js';
import type { GateMetrics } from '../fleet/collect-gate-metrics.use-case.js';
import { GetFeatureCheckpointDiffUseCase } from '../features/checkpoints/get-feature-checkpoint-diff.use-case.js';
import { MAX_AUDIT_DIFF_CHARS, MAX_AUDIT_SPEC_CHARS } from './approval-audit-prompt.js';

/** One changed file as the auditor sees it. */
export interface AuditDiffFile {
  path: string;
  status: FileDiff['status'];
  additions: number;
  deletions: number;
  /** Unified-diff lines, capped across all files. */
  patch: string;
}

/** Why the gate closed without a person. */
export interface AuditApprovalReason {
  mechanism: AutomaticApprovalMechanism;
  gate: GuardrailGateType;
  approvedAt: Date;
  /** The guardrail rule that permitted a guardrail or low-risk approval. */
  rule?: GuardrailRule;
  /** The supervisor's rationale for an autonomous approval. */
  rationale?: string;
  confidence?: number;
}

export interface ApprovalAuditEvidence {
  request: string;
  spec?: string;
  diff: AuditDiffFile[];
  diffTruncated: boolean;
  metrics: GateMetrics;
  /** The scope's current guardrail rules, so a proposal can name one. */
  rules: GuardrailRule[];
  approval: AuditApprovalReason;
  evidenceSource: ApprovalAuditEvidenceSource;
}

const LINE_PREFIX = { added: '+', removed: '-', context: ' ' } as const;

function renderPatch(file: FileDiff): string {
  return file.hunks
    .map((h) => [h.header, ...h.lines.map((l) => `${LINE_PREFIX[l.type]}${l.content}`)].join('\n'))
    .join('\n');
}

function toAuditDiff(files: readonly FileDiff[]): { diff: AuditDiffFile[]; truncated: boolean } {
  let budget = MAX_AUDIT_DIFF_CHARS;
  let truncated = false;
  const diff = files.map((f) => {
    const full = renderPatch(f);
    const patch = full.slice(0, Math.max(0, budget));
    if (patch.length < full.length) truncated = true;
    budget -= patch.length;
    return {
      path: f.path,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch,
    };
  });
  return { diff, truncated };
}

function metricsOf(files: readonly FileDiff[], feature: Feature): GateMetrics {
  return {
    diffLines: files.reduce((sum, f) => sum + f.additions + f.deletions, 0),
    filesChanged: files.length,
    modifiedFiles: files.map((f) => f.path),
    ciPassed: feature.pr?.ciStatus === CiStatus.Success,
  };
}

function requestOf(feature: Feature): string {
  return [feature.name, feature.description, feature.userQuery]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join('\n\n');
}

/** The checkpoint every later one is compared with: the baseline, else the first. */
function baselineOf(all: readonly GitCheckpoint[]): GitCheckpoint | undefined {
  return all.find((c) => c.kind === GitCheckpointKind.Baseline) ?? all[0];
}

@injectable()
export class BuildApprovalAuditEvidenceUseCase {
  constructor(
    @inject('IFeatureRepository') private readonly features: IFeatureRepository,
    @inject('IGitCheckpointRepository') private readonly checkpoints: IGitCheckpointRepository,
    @inject(GetFeatureCheckpointDiffUseCase)
    private readonly checkpointDiff: GetFeatureCheckpointDiffUseCase,
    @inject('IGitPrService') private readonly gitPr: IGitPrService,
    @inject('ISupervisorPolicyRepository') private readonly policies: ISupervisorPolicyRepository,
    @inject('ISupervisorDecisionRepository')
    private readonly decisions: ISupervisorDecisionRepository,
    @inject('ISpecTextReader') private readonly specs: ISpecTextReader
  ) {}

  /** The evidence for one audit, or undefined when no diff can be found. */
  async execute(audit: ApprovalAudit): Promise<ApprovalAuditEvidence | undefined> {
    const feature = await this.features.findById(audit.featureId);
    if (!feature) return undefined;
    const found = (await this.checkpointFiles(audit, feature)) ?? (await this.liveFiles(feature));
    if (!found) return undefined;

    const { diff, truncated } = toAuditDiff(found.files);
    const rules = await this.scopeRules(audit);
    const spec = feature.specPath
      ? await this.specs.read(feature.specPath, MAX_AUDIT_SPEC_CHARS)
      : undefined;
    return {
      request: requestOf(feature),
      ...(spec !== undefined && { spec }),
      diff,
      diffTruncated: truncated,
      metrics: metricsOf(found.files, feature),
      rules,
      approval: await this.approvalReason(audit, rules),
      evidenceSource: found.source,
    };
  }

  private async checkpointFiles(
    audit: ApprovalAudit,
    feature: Feature
  ): Promise<{ files: FileDiff[]; source: ApprovalAuditEvidenceSource } | undefined> {
    if (!audit.checkpointCommit) return undefined;
    try {
      const all = await this.checkpoints.listByFeatureId(feature.id);
      const to = all.find((c) => c.commitSha === audit.checkpointCommit);
      const from = baselineOf(all);
      if (!to || !from || from.sequence >= to.sequence) return undefined;
      const result = await this.checkpointDiff.execute({
        featureId: feature.id,
        from: String(from.sequence),
        to: String(to.sequence),
      });
      return { files: result.files, source: ApprovalAuditEvidenceSource.Checkpoint };
    } catch {
      return undefined;
    }
  }

  private async liveFiles(
    feature: Feature
  ): Promise<{ files: FileDiff[]; source: ApprovalAuditEvidenceSource } | undefined> {
    if (!feature.worktreePath) return undefined;
    try {
      const base = await this.gitPr.getDefaultBranch(feature.worktreePath);
      const files = await this.gitPr.getFileDiffs(feature.worktreePath, base);
      return { files, source: ApprovalAuditEvidenceSource.LiveWorktree };
    } catch {
      return undefined;
    }
  }

  private async scopeRules(audit: ApprovalAudit): Promise<GuardrailRule[]> {
    try {
      const policy = await this.policies.findByScope(audit.scopeType, audit.scopeId);
      return parseGuardrailRules(policy?.guardrailRulesJson) ?? [];
    } catch {
      return [];
    }
  }

  private async approvalReason(
    audit: ApprovalAudit,
    rules: readonly GuardrailRule[]
  ): Promise<AuditApprovalReason> {
    const base = { mechanism: audit.mechanism, gate: audit.gate, approvedAt: audit.approvedAt };
    const rule = audit.guardrailRuleId
      ? rules.find((r) => r.id === audit.guardrailRuleId)
      : undefined;
    if (audit.mechanism !== AutomaticApprovalMechanism.SupervisorAutonomous) {
      return { ...base, ...(rule !== undefined && { rule }) };
    }
    const decision = audit.supervisorDecisionId
      ? await this.decisions.findById(audit.supervisorDecisionId).catch(() => null)
      : null;
    return {
      ...base,
      ...(decision?.rationale !== undefined && { rationale: decision.rationale }),
      ...(decision?.confidence !== undefined && { confidence: decision.confidence }),
    };
  }
}
