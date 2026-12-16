/**
 * Runs independent audits of approvals made without a person (spec 154).
 *
 * `runDue` is the daemon's pass: it returns stale Running audits to the queue
 * once (then gives up on them as Inconclusive), runs Pending audits oldest
 * first while the rolling daily budget lasts, and records the rest as
 * Skipped / BudgetExhausted. `auditOne` runs a single audit, also on demand.
 *
 * The auditor is reached only through IStructuredAgentCaller, with no tools,
 * no MCP and no resumed session, and sees only ApprovalAuditEvidence. Its
 * answer is validated; a failed call or an unusable answer is Inconclusive,
 * never Agree. A disagreement on a feature that has not merged holds its
 * automatic merge (when configured) and hands any proposal to the tightening
 * use case.
 */

import { inject, injectable } from 'tsyringe';
import {
  ApprovalAuditSkipReason,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  PrStatus,
  SdlcLifecycle,
  TelemetryEvent,
  type AgentType,
  type ApprovalAudit,
  type ApprovalAuditConfig,
} from '../../../domain/generated/output.js';
import {
  auditsLeft,
  chooseAuditor,
  type AuditorChoice,
} from '../../../domain/shared/approval-audit.js';
import {
  APPROVAL_AUDIT_SCHEMA,
  checkAuditAnswer,
  type CheckedAuditAnswer,
} from '../../../domain/shared/approval-audit-answer.js';
import { resolveApprovalAuditConfig } from '../../../domain/shared/approval-audit-config.js';
import {
  getModelsForAgent,
  listSupportedAgentTypes,
} from '../../../domain/shared/agent-catalog.js';
import { toDurationBucket } from '../../../domain/shared/telemetry/telemetry-delivery.js';
import type { IAgentRunRepository } from '../../ports/output/agents/agent-run-repository.interface.js';
import type { IStructuredAgentCaller } from '../../ports/output/agents/structured-agent-caller.interface.js';
import type { IApprovalAuditRepository } from '../../ports/output/repositories/approval-audit-repository.interface.js';
import type { IFeatureRepository } from '../../ports/output/repositories/feature-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { ILogger } from '../../ports/output/services/logger.interface.js';
import type { ITelemetry } from '../../ports/output/services/telemetry.interface.js';
import { BuildApprovalAuditEvidenceUseCase } from './build-approval-audit-evidence.use-case.js';
import { approvalAuditPrompt } from './approval-audit-prompt.js';
import { ProposeGuardrailTighteningUseCase } from './propose-guardrail-tightening.use-case.js';

/** Longest one audit call may take. */
export const APPROVAL_AUDIT_TIMEOUT_MS = 5 * 60_000;
/** A Running audit older than this never finished (the process died). */
export const APPROVAL_AUDIT_STALE_MS = 30 * 60_000;
/** One answer, no tool use. */
const APPROVAL_AUDIT_MAX_TURNS = 1;
const DAY_MS = 24 * 60 * 60_000;

/** Kept in `error` while a stale audit gets its one retry. */
export const STALE_RETRY_NOTE = 'The audit did not finish; retried once.';
const STALE_GAVE_UP = 'The audit did not finish twice; no verdict.';
const INVALID_ANSWER = 'The auditor returned an answer that did not match the schema.';

export interface RunDueResult {
  audited: number;
  skipped: number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@injectable()
export class RunApprovalAuditUseCase {
  constructor(
    @inject('IApprovalAuditRepository') private readonly audits: IApprovalAuditRepository,
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IAgentRunRepository') private readonly runs: IAgentRunRepository,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository,
    @inject('IStructuredAgentCaller') private readonly agent: IStructuredAgentCaller,
    @inject(BuildApprovalAuditEvidenceUseCase)
    private readonly evidence: BuildApprovalAuditEvidenceUseCase,
    @inject('ITelemetry') private readonly telemetry: ITelemetry,
    @inject('ILogger') private readonly logger: ILogger,
    @inject(ProposeGuardrailTighteningUseCase)
    private readonly tightening: ProposeGuardrailTighteningUseCase
  ) {}

  async runDue(now: Date = new Date()): Promise<RunDueResult> {
    const config = await this.enabledConfig();
    if (!config) return { audited: 0, skipped: 0 };
    await this.requeueStale(now);

    const left = auditsLeft(
      config,
      await this.audits.countAuditedSince(new Date(now.getTime() - DAY_MS))
    );
    const due = await this.audits.listDue();
    let audited = 0;
    for (const audit of due.slice(0, left)) {
      if (await this.run(audit, config, now)) audited++;
    }
    const over = due.slice(left);
    for (const audit of over) {
      await this.save(audit, now, {
        status: ApprovalAuditStatus.Skipped,
        skipReason: ApprovalAuditSkipReason.BudgetExhausted,
      });
    }
    return { audited, skipped: over.length };
  }

  /** Run one audit now (`shep fleet audits run <id>`); undefined when it cannot run. */
  async auditOne(id: string, now: Date = new Date()): Promise<ApprovalAudit | undefined> {
    const config = await this.enabledConfig();
    if (!config) return undefined;
    const audit = await this.audits.findById(id);
    if (
      !audit ||
      audit.status === ApprovalAuditStatus.Running ||
      audit.status === ApprovalAuditStatus.Completed
    ) {
      return undefined;
    }
    await this.run({ ...audit, sampled: true }, config, now);
    return (await this.audits.findById(id)) ?? undefined;
  }

  private async enabledConfig(): Promise<ApprovalAuditConfig | undefined> {
    const settings = await this.settings.load();
    return settings?.featureFlags?.approvalAudit
      ? resolveApprovalAuditConfig(settings.approvalAudit)
      : undefined;
  }

  private async requeueStale(now: Date): Promise<void> {
    const stale = await this.audits.listRunningBefore(
      new Date(now.getTime() - APPROVAL_AUDIT_STALE_MS)
    );
    for (const audit of stale) {
      if (audit.error === STALE_RETRY_NOTE) {
        await this.save(audit, now, {
          status: ApprovalAuditStatus.Completed,
          verdict: ApprovalAuditVerdict.Inconclusive,
          error: STALE_GAVE_UP,
          auditedAt: now,
        });
      } else {
        await this.save(audit, now, {
          status: ApprovalAuditStatus.Pending,
          error: STALE_RETRY_NOTE,
        });
      }
    }
  }

  /** True when the audit reached a verdict (any verdict). */
  private async run(
    audit: ApprovalAudit,
    config: ApprovalAuditConfig,
    now: Date
  ): Promise<boolean> {
    const started = Date.now();
    const running = await this.save(audit, now, { status: ApprovalAuditStatus.Running });
    try {
      const evidence = await this.evidence.execute(running);
      if (!evidence) {
        await this.save(running, now, {
          status: ApprovalAuditStatus.Skipped,
          skipReason: ApprovalAuditSkipReason.EvidenceUnavailable,
        });
        return false;
      }
      const auditor = await this.chooseAuditor(running, config);
      const answer = await this.ask(approvalAuditPrompt(evidence), auditor);
      const done = await this.complete(
        running,
        now,
        auditor,
        evidence.evidenceSource,
        answer,
        config
      );
      this.recordTelemetry(done, auditor, Date.now() - started);
      if (done.verdict === ApprovalAuditVerdict.Disagree && done.proposalKind !== undefined) {
        await this.tightening.propose(done);
      }
      return true;
    } catch (error) {
      this.logger.warn('Approval audit failed', { error: errorText(error) });
      await this.save(running, now, {
        status: ApprovalAuditStatus.Completed,
        verdict: ApprovalAuditVerdict.Inconclusive,
        error: errorText(error),
        auditedAt: now,
      });
      return true;
    }
  }

  private async chooseAuditor(
    audit: ApprovalAudit,
    config: ApprovalAuditConfig
  ): Promise<AuditorChoice> {
    const run = await this.runs.findById(audit.agentRunId).catch(() => null);
    const settings = await this.settings.load();
    const agentType: AgentType | undefined = run?.agentType ?? settings?.agent?.type;
    const implementer = {
      agentType: agentType ?? listSupportedAgentTypes()[0],
      ...(run?.modelId !== undefined && { model: run.modelId }),
    };
    return chooseAuditor(implementer, config, {
      availableAgentTypes: listSupportedAgentTypes(),
      models: getModelsForAgent(implementer.agentType),
    });
  }

  /** The checked answer, or an error string when the call or the answer failed. */
  private async ask(prompt: string, auditor: AuditorChoice): Promise<CheckedAuditAnswer | string> {
    try {
      const raw = await this.agent.call<unknown>(prompt, APPROVAL_AUDIT_SCHEMA, {
        allowedTools: [],
        disableMcp: true,
        silent: true,
        maxTurns: APPROVAL_AUDIT_MAX_TURNS,
        timeout: APPROVAL_AUDIT_TIMEOUT_MS,
        agentType: auditor.agentType,
        ...(auditor.model !== undefined && { model: auditor.model }),
      });
      return checkAuditAnswer(raw) ?? INVALID_ANSWER;
    } catch (error) {
      return errorText(error);
    }
  }

  private async complete(
    audit: ApprovalAudit,
    now: Date,
    auditor: AuditorChoice,
    evidenceSource: ApprovalAudit['evidenceSource'],
    answer: CheckedAuditAnswer | string,
    config: ApprovalAuditConfig
  ): Promise<ApprovalAudit> {
    const common = {
      status: ApprovalAuditStatus.Completed,
      auditorAgentType: auditor.agentType,
      ...(auditor.model !== undefined && { auditorModelId: auditor.model }),
      independence: auditor.independence,
      evidenceSource,
      auditedAt: now,
    };
    if (typeof answer === 'string') {
      return this.save(audit, now, {
        ...common,
        verdict: ApprovalAuditVerdict.Inconclusive,
        error: answer,
      });
    }
    const disagree = answer.verdict === ApprovalAuditVerdict.Disagree;
    const holdsMerge =
      disagree && config.holdMergeOnDisagreement && !(await this.hasMerged(audit.featureId));
    return this.save(audit, now, {
      ...common,
      verdict: answer.verdict,
      findings: answer.findings,
      holdsMerge,
      error: undefined,
      ...(answer.severity !== undefined && { severity: answer.severity }),
      ...(answer.proposal !== undefined && {
        proposalKind: answer.proposal.kind,
        ...(answer.proposal.ruleId !== undefined && { proposalRuleId: answer.proposal.ruleId }),
        ...(answer.proposal.value !== undefined && { proposalValue: answer.proposal.value }),
      }),
    });
  }

  private async hasMerged(featureId: string): Promise<boolean> {
    const feature = await this.features.findById(featureId);
    return feature?.lifecycle === SdlcLifecycle.Maintain || feature?.pr?.status === PrStatus.Merged;
  }

  private recordTelemetry(audit: ApprovalAudit, auditor: AuditorChoice, ms: number): void {
    if (!audit.verdict) return;
    this.telemetry.record(TelemetryEvent.ApprovalAuditCompleted, {
      mechanism: audit.mechanism,
      gate: audit.gate,
      verdict: audit.verdict,
      ...(audit.severity !== undefined && { severity: audit.severity }),
      independence: auditor.independence,
      duration: toDurationBucket(ms),
    });
  }

  private async save(
    audit: ApprovalAudit,
    now: Date,
    change: Partial<ApprovalAudit>
  ): Promise<ApprovalAudit> {
    const next = { ...audit, ...change, updatedAt: now } as ApprovalAudit;
    for (const key of Object.keys(change) as (keyof ApprovalAudit)[]) {
      if (change[key] === undefined) delete next[key];
    }
    await this.audits.update(next);
    return next;
  }
}
