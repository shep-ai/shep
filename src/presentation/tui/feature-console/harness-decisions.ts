/**
 * Learned-harness decisions in the console (specs 150, 153).
 *
 * Two kinds wait in the unified inbox: a candidate harness change the adoption
 * policy did not adopt (HarnessChange: Adopt / Reject with feedback), and an
 * adopted harness that regressed against its parent (HarnessRegression: Roll
 * back / Keep). The console reads them from the inbox and answers through
 * AnswerAgentQuestionUseCase — the path the web and CLI inboxes answer through
 * — which applies the answer and closes the question, so every surface stays
 * in sync.
 */

import type { TFunction } from 'i18next';
import {
  AgentQuestionStatus,
  DecisionKind,
  DecisionSurface,
  type AgentQuestion,
  type DecisionResponse,
} from '@/domain/generated/output.js';
import {
  HARNESS_ADOPT_OPTION_ID,
  HARNESS_QUESTION_PREFIX,
  HARNESS_REJECT_OPTION_ID,
} from '@/domain/harness-learning/harness-decision.js';
import {
  HARNESS_KEEP_OPTION_ID,
  HARNESS_REGRESSION_PREFIX,
  HARNESS_ROLLBACK_OPTION_ID,
} from '@/domain/harness-learning/regression-decision.js';
import type { FeatureConsoleActionResult } from '@/application/use-cases/feature-console/feature-console.types.js';
import type { ListAgentQuestionInboxUseCase } from '@/application/use-cases/agents/list-agent-question-inbox.use-case.js';
import type { AnswerAgentQuestionUseCase } from '@/application/use-cases/agents/answer-agent-question.use-case.js';
import { NS } from './console-labels.js';

/** Who answered, as the inbox records it. */
export const HARNESS_DECISION_ACTOR = 'user:tui';

export type HarnessDecisionKind = DecisionKind.HarnessChange | DecisionKind.HarnessRegression;

/** How the console answers each harness decision kind. */
interface HarnessKindShape {
  /** Question-id prefix that carries the version id. */
  prefix: string;
  /** The `a` answer (Adopt / Roll back) and the `r` answer (Reject / Keep). */
  acceptOptionId: string;
  declineOptionId: string;
  /** Whether `r` asks why, and sends it as typed feedback. */
  declineTakesFeedback: boolean;
  /** Status-line messages, under `${NS}.harness`. */
  acceptedKey: string;
  declinedKey: string;
}

const KIND_SHAPES: Record<HarnessDecisionKind, HarnessKindShape> = {
  [DecisionKind.HarnessChange]: {
    prefix: HARNESS_QUESTION_PREFIX,
    acceptOptionId: HARNESS_ADOPT_OPTION_ID,
    declineOptionId: HARNESS_REJECT_OPTION_ID,
    declineTakesFeedback: true,
    acceptedKey: 'adopted',
    declinedKey: 'rejected',
  },
  [DecisionKind.HarnessRegression]: {
    prefix: HARNESS_REGRESSION_PREFIX,
    acceptOptionId: HARNESS_ROLLBACK_OPTION_ID,
    declineOptionId: HARNESS_KEEP_OPTION_ID,
    declineTakesFeedback: false,
    acceptedKey: 'rolledBack',
    declinedKey: 'kept',
  },
};

function isHarnessKind(kind: DecisionKind | undefined): kind is HarnessDecisionKind {
  return kind !== undefined && kind in KIND_SHAPES;
}

/** Whether `r` on this decision asks for feedback first (a candidate) or answers at once. */
export function declineTakesFeedback(item: Pick<HarnessDecisionItem, 'kind'>): boolean {
  return KIND_SHAPES[item.kind].declineTakesFeedback;
}

/** One waiting harness decision, as the console shows and answers it. */
export interface HarnessDecisionItem {
  /** The inbox question. */
  questionId: string;
  /** The scope the question was filed under; answering needs it. */
  appId: string;
  /** The decision's question, which names the version. */
  decisionQuestionId: string;
  kind: HarnessDecisionKind;
  featureId?: string;
  /** What changes, in counts, as core wrote it. */
  summary: string;
  /** Each changed component with its new content. */
  preview: string;
}

export interface HarnessAnswer {
  /** The `a` answer: Adopt a candidate, Roll back a regression; else Reject / Keep. */
  accept: boolean;
  /** With a candidate's reject: why, to steer the next proposal. */
  feedback?: string;
}

export interface HarnessDecisionDeps {
  loadHarnessDecisions: () => Promise<HarnessDecisionItem[]>;
  answerHarnessDecision: (
    item: HarnessDecisionItem,
    answer: HarnessAnswer
  ) => Promise<FeatureConsoleActionResult>;
}

export interface HarnessDecisionUseCases {
  inbox: Pick<ListAgentQuestionInboxUseCase, 'execute'>;
  answer: Pick<AnswerAgentQuestionUseCase, 'execute'>;
}

/** The pending harness decisions among these questions, in the order given. */
export function harnessDecisionItems(questions: readonly AgentQuestion[]): HarnessDecisionItem[] {
  return questions.flatMap((q) => {
    const decision = q.decision;
    if (q.status !== AgentQuestionStatus.pending || !q.appId) return [];
    if (!isHarnessKind(decision?.kind)) return [];
    const shape = KIND_SHAPES[decision.kind];
    const asked = decision.questions.find((d) => d.id.startsWith(shape.prefix));
    if (!asked) return [];
    const accept = asked.options.find((o) => o.id === shape.acceptOptionId);
    return [
      {
        questionId: q.id,
        appId: q.appId,
        decisionQuestionId: asked.id,
        kind: decision.kind,
        ...(q.featureId ? { featureId: q.featureId } : {}),
        summary: q.prompt,
        preview: accept?.preview ?? '',
      },
    ];
  });
}

/** The decision responses for an answer: the chosen option, and feedback as typed text. */
export function harnessResponses(
  item: HarnessDecisionItem,
  answer: HarnessAnswer
): DecisionResponse[] {
  const shape = KIND_SHAPES[item.kind];
  const feedback = shape.declineTakesFeedback ? answer.feedback?.trim() : undefined;
  return [
    {
      questionId: item.decisionQuestionId,
      optionIds: [answer.accept ? shape.acceptOptionId : shape.declineOptionId],
      ...(!answer.accept && feedback ? { customText: feedback } : {}),
    },
  ];
}

/** The console's decision dependencies, carried out by the inbox use cases. */
export function harnessDecisionDeps(
  useCases: HarnessDecisionUseCases,
  t: TFunction
): HarnessDecisionDeps {
  return {
    loadHarnessDecisions: async () =>
      harnessDecisionItems(await useCases.inbox.execute({ status: AgentQuestionStatus.pending })),
    answerHarnessDecision: async (item, answer) => {
      try {
        const result = await useCases.answer.execute({
          appId: item.appId,
          questionId: item.questionId,
          responses: harnessResponses(item, answer),
          answeredBy: HARNESS_DECISION_ACTOR,
          // DecisionSurface has no terminal member yet; `other` is its catch-all.
          surface: DecisionSurface.Other,
        });
        if (!result.enabled) return { ok: false, message: t(`${NS}.harness.collaborationOff`) };
        if (result.alreadySettledAs) {
          return { ok: false, message: t(`${NS}.harness.alreadySettled`) };
        }
        const shape = KIND_SHAPES[item.kind];
        return {
          ok: true,
          message: t(`${NS}.harness.${answer.accept ? shape.acceptedKey : shape.declinedKey}`),
        };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
