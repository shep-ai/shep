/**
 * Closes the inbox questions about a learned-harness version when it is
 * decided anywhere else (the Learned harness page, `shep learn`, the TUI, the
 * regression check), so no surface keeps asking about a settled version:
 *
 * - the HarnessChange question of a candidate (spec 150) — adopted, rejected
 *   or replaced;
 * - the HarnessRegression question of an adopted version (spec 153) — rolled
 *   back, kept, superseded by a newer adoption, or recovered.
 */

import { inject, injectable } from 'tsyringe';
import {
  AgentQuestionStatus,
  type AgentQuestion,
  type LearnedHarnessVersion,
} from '../../../domain/generated/output.js';
import { HARNESS_QUESTION_PREFIX } from '../../../domain/harness-learning/harness-decision.js';
import { HARNESS_REGRESSION_PREFIX } from '../../../domain/harness-learning/regression-decision.js';
import type { IAgentQuestionRepository } from '../../ports/output/repositories/agent-question-repository.interface.js';
import type { IApplicationRepository } from '../../ports/output/repositories/application-repository.interface.js';
import { questionScopeForPath } from '../agents/question-scope.js';

type Version = Pick<LearnedHarnessVersion, 'id' | 'repositoryPath' | 'sourceFeatureId'>;

@injectable()
export class HarnessDecisionSettler {
  constructor(
    @inject('IAgentQuestionRepository') private readonly questions: IAgentQuestionRepository,
    @inject('IApplicationRepository') private readonly applications: IApplicationRepository
  ) {}

  /** Settle the pending candidate question about this version, if any. Never throws. */
  async settle(version: Version, outcome: string, actor: string): Promise<void> {
    await this.settleQuestion(version, HARNESS_QUESTION_PREFIX, outcome, actor);
  }

  /** Settle the pending regression question about this version, if any. Never throws. */
  async settleRegression(version: Version, outcome: string, actor: string): Promise<void> {
    await this.settleQuestion(version, HARNESS_REGRESSION_PREFIX, outcome, actor);
  }

  /** Whether a regression question about this version still waits for a person. */
  async hasPendingRegression(version: Version): Promise<boolean> {
    try {
      return (await this.findPending(version, HARNESS_REGRESSION_PREFIX)) !== undefined;
    } catch {
      return false;
    }
  }

  private async findPending(
    version: Version,
    prefix: string
  ): Promise<{ appId: string; question: AgentQuestion } | undefined> {
    const appId = await questionScopeForPath(this.applications, version.repositoryPath);
    const pending = await this.questions.listByScope(appId, version.sourceFeatureId, {
      status: AgentQuestionStatus.pending,
    });
    const questionId = `${prefix}${version.id}`;
    const question = pending.find((q) => q.decision?.questions.some((d) => d.id === questionId));
    return question ? { appId, question } : undefined;
  }

  private async settleQuestion(
    version: Version,
    prefix: string,
    outcome: string,
    actor: string
  ): Promise<void> {
    try {
      const found = await this.findPending(version, prefix);
      if (!found) return;
      await this.questions.settlePending(
        found.appId,
        found.question.id,
        AgentQuestionStatus.answered,
        { answer: outcome, answeredBy: actor, answeredAt: new Date() }
      );
    } catch {
      // The decision is recorded on the version; a stale inbox entry is cosmetic.
    }
  }
}
