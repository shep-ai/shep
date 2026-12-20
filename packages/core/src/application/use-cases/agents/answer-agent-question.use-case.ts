/**
 * AnswerAgentQuestionUseCase
 *
 * Records an answer for a pending {@link AgentQuestion} and:
 *  - validates the answer against the question's options when present,
 *  - transitions status to `answered`,
 *  - resolves the matching {@link IDeferredQuestionRegistry} entry so the
 *    SDK V2 `canUseTool` callback awaiting the answer returns,
 *  - for background-emitted questions tied to an approval gate, forwards
 *    `approve` / `reject` answers to the existing
 *    {@link ApproveAgentRunUseCase} / {@link RejectAgentRunUseCase} so the
 *    underlying gate state machine remains the single source of truth.
 *
 * Gate-linkage detection: a question is treated as gate-linked when its
 * `agentRunId` references a run currently in `waitingApproval` AND the
 * caller's answer matches the gate-vocabulary (`approve` / `reject`).
 * This keeps the unified-inbox surface backwards-compatible with the
 * existing approval flow without inventing a parallel pause primitive.
 */

import { inject, injectable } from 'tsyringe';

import type { IAgentQuestionRepository } from '../../ports/output/repositories/agent-question-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { IAgentRunRepository } from '../../ports/output/agents/agent-run-repository.interface.js';
import type { ITelemetry } from '../../ports/output/services/telemetry.interface.js';
import type {
  AnswerAgentQuestionInput,
  IDeferredQuestionRegistry,
} from '../../ports/output/agents/agent-question-service.interface.js';
import {
  AgentQuestionStatus,
  AgentRunStatus,
  DecisionKind,
  DecisionSurface,
  TelemetryEvent,
  type AgentQuestion,
  type DecisionResponse,
} from '../../../domain/generated/output.js';
import {
  normalizeResponses,
  resolveResponsesFromText,
  responsesPickedRecommended,
  summariseResponses,
  validateResponses,
} from '../../../domain/shared/decision.js';
import { toDurationBucket } from '../../../domain/shared/telemetry/telemetry-delivery.js';
import {
  decisionForQuestion,
  gateVerdictFromResponses,
  isGateQuestion,
  type GateVerdict,
} from '../../../domain/shared/decision-builders.js';
import { ApproveAgentRunUseCase } from './approve-agent-run.use-case.js';
import { RejectAgentRunUseCase } from './reject-agent-run.use-case.js';
import { ResolveHarnessDecisionUseCase } from '../harness-learning/resolve-harness-decision.use-case.js';
import { ResolveApprovalAuditUseCase } from '../approval-audit/resolve-approval-audit.use-case.js';

/** Decisions the learned-harness resolver applies. */
const HARNESS_DECISION_KINDS: ReadonlySet<DecisionKind> = new Set([
  DecisionKind.HarnessChange,
  DecisionKind.HarnessRegression,
]);

export interface AnswerAgentQuestionResult {
  /** True when the collaboration feature flag is on and the answer was applied. */
  enabled: boolean;
  /** The updated question — populated only when `enabled` is true and the question existed. */
  question?: AgentQuestion;
  /** True when the answer was forwarded to the approval-gate use case. */
  forwardedToGate: boolean;
  /**
   * Set when the question was no longer pending — already answered or
   * cancelled, possibly by a concurrent caller. Nothing was written.
   */
  alreadySettledAs?: AgentQuestionStatus;
}

/** Canonical approve/reject vocabulary used by gate-linked questions. */
const GATE_APPROVE_ANSWERS: ReadonlySet<string> = new Set(['approve', 'approved', 'yes']);
const GATE_REJECT_ANSWERS: ReadonlySet<string> = new Set(['reject', 'rejected', 'no']);

@injectable()
export class AnswerAgentQuestionUseCase {
  constructor(
    @inject('IAgentQuestionRepository')
    private readonly questionRepository: IAgentQuestionRepository,
    @inject('IDeferredQuestionRegistry')
    private readonly deferredRegistry: IDeferredQuestionRegistry,
    @inject('ISettingsRepository')
    private readonly settings: ISettingsRepository,
    @inject('IAgentRunRepository')
    private readonly agentRunRepository: IAgentRunRepository,
    @inject(ApproveAgentRunUseCase)
    private readonly approveAgentRun: ApproveAgentRunUseCase,
    @inject(RejectAgentRunUseCase)
    private readonly rejectAgentRun: RejectAgentRunUseCase,
    @inject('ITelemetry')
    private readonly telemetry: ITelemetry,
    /** Applies answers to learned-harness candidates (spec 150); optional for older callers. */
    @inject(ResolveHarnessDecisionUseCase)
    private readonly harnessDecisions?: ResolveHarnessDecisionUseCase,
    /** Applies answers to approval-audit tightenings (spec 154); optional for older callers. */
    @inject(ResolveApprovalAuditUseCase)
    private readonly auditDecisions?: ResolveApprovalAuditUseCase
  ) {}

  async execute(input: AnswerAgentQuestionInput): Promise<AnswerAgentQuestionResult> {
    const flagOn = await this.isCollaborationEnabled();
    if (!flagOn) return { enabled: false, forwardedToGate: false };

    const existing = await this.questionRepository.findById(input.appId, input.questionId);
    if (!existing) return { enabled: true, forwardedToGate: false };
    if (existing.status !== AgentQuestionStatus.pending) {
      return this.alreadySettled(input, existing);
    }

    const { answer, responses } = resolveAnswer(existing, input);

    const now = new Date();
    const settled = await this.questionRepository.settlePending(
      input.appId,
      input.questionId,
      AgentQuestionStatus.answered,
      {
        answer,
        answeredBy: input.answeredBy,
        answeredAt: now,
        ...(responses ? { responses } : {}),
      }
    );
    // Another caller (CLI vs web) settled it between our read and our write.
    if (!settled) return this.alreadySettled(input, existing);
    this.recordAnswered(existing, input.surface, now, responses);

    // Resolve any in-process awaiter so the SDK callback returns.
    if (this.deferredRegistry.has(input.questionId)) {
      this.deferredRegistry.resolve(input.questionId, answer);
    }

    // Forward to the approval-gate use case when the question is gate-linked.
    const forwardedToGate = await this.maybeForwardToGate(existing, answer, responses);

    // A learned-harness decision: adopt or reject a candidate (spec 150), roll
    // back or keep a regressed version (spec 153).
    if (responses && existing.decision && HARNESS_DECISION_KINDS.has(existing.decision.kind)) {
      await this.harnessDecisions?.execute(responses, input.answeredBy);
    }
    if (responses && existing.decision?.kind === DecisionKind.GuardrailTightening) {
      await this.auditDecisions?.answer(responses, input.answeredBy);
    }

    const updated = await this.questionRepository.findById(input.appId, input.questionId);
    return { enabled: true, question: updated ?? existing, forwardedToGate };
  }

  /** One `decision.answered` per recorded answer (spec 136). Never throws. */
  private recordAnswered(
    question: AgentQuestion,
    surface: DecisionSurface | undefined,
    answeredAt: Date,
    responses: DecisionResponse[] | undefined
  ): void {
    const decision = question.decision ?? decisionForQuestion(question);
    this.telemetry.record(TelemetryEvent.DecisionAnswered, {
      kind: decision.kind,
      surface: surface ?? DecisionSurface.Other,
      latency: toDurationBucket(answeredAt.getTime() - new Date(question.createdAt).getTime()),
      pickedRecommended: responses ? responsesPickedRecommended(decision, responses) : false,
    });
  }

  private async alreadySettled(
    input: AnswerAgentQuestionInput,
    fallback: AgentQuestion
  ): Promise<AnswerAgentQuestionResult> {
    const current =
      (await this.questionRepository.findById(input.appId, input.questionId)) ?? fallback;
    return {
      enabled: true,
      question: current,
      forwardedToGate: false,
      alreadySettledAs: current.status,
    };
  }

  private async maybeForwardToGate(
    question: AgentQuestion,
    answer: string,
    responses: DecisionResponse[] | undefined
  ): Promise<boolean> {
    const gate = gateVerdictFor(question, answer, responses);
    if (!gate) return false;

    const run = await this.agentRunRepository.findById(question.agentRunId);
    if (!run || run.status !== AgentRunStatus.waitingApproval) return false;

    if (gate.verdict === 'approve') {
      await this.approveAgentRun.execute(run.id);
    } else {
      await this.rejectAgentRun.execute(run.id, gate.feedback ?? answer);
    }
    return true;
  }

  private async isCollaborationEnabled(): Promise<boolean> {
    const settings = await this.settings.load();
    return settings?.featureFlags?.collaboration === true;
  }
}

/**
 * The answer text and responses to record. A question with a stored decision
 * (spec 134) is answered by validated responses — given, or resolved from the
 * text — and its answer text is their readable summary. A pre-134 question
 * keeps its plain-string rules.
 */
function resolveAnswer(
  question: AgentQuestion,
  input: AnswerAgentQuestionInput
): { answer: string; responses?: DecisionResponse[] } {
  if (question.decision) {
    const responses = normalizeResponses(
      input.responses ?? resolveResponsesFromText(question.decision, input.answer ?? '')
    );
    validateResponses(question.decision, responses);
    return { answer: summariseResponses(question.decision, responses), responses };
  }
  if (input.responses) {
    const decision = decisionForQuestion(question);
    const responses = normalizeResponses(input.responses);
    validateResponses(decision, responses);
    return { answer: summariseResponses(decision, responses), responses };
  }
  const answer = input.answer ?? '';
  validateAnswerAgainstOptions(question, answer);
  return { answer };
}

function validateAnswerAgainstOptions(question: AgentQuestion, answer: string): void {
  if (!question.optionsJson) return;
  let options: unknown;
  try {
    options = JSON.parse(question.optionsJson);
  } catch {
    return; // Malformed options column; trust the answer rather than rejecting.
  }
  if (!Array.isArray(options) || options.length === 0) return;
  if (!options.includes(answer)) {
    throw new Error(
      `AnswerAgentQuestion: answer "${answer}" is not one of the allowed options for question ${question.id}`
    );
  }
}

/**
 * The gate verdict an answer carries: by option id for an approval-gate
 * decision; never for any other decision; by approve/reject vocabulary for a
 * pre-134 question.
 */
function gateVerdictFor(
  question: AgentQuestion,
  answer: string,
  responses: DecisionResponse[] | undefined
): GateVerdict | undefined {
  if (question.decision) {
    return question.decision.kind === DecisionKind.ApprovalGate && responses
      ? gateVerdictFromResponses(responses)
      : undefined;
  }
  // A pre-134 gate row (JSON prompt) answered through the decision UI.
  if (responses && isGateQuestion(question)) return gateVerdictFromResponses(responses);
  const normalized = answer.trim().toLowerCase();
  if (GATE_APPROVE_ANSWERS.has(normalized)) return { verdict: 'approve' };
  if (GATE_REJECT_ANSWERS.has(normalized)) return { verdict: 'reject' };
  return undefined;
}
