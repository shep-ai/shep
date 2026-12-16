/**
 * CheckHarnessRegressionUseCase (spec 153) — acts on a learned harness that
 * did worse than the version before it.
 *
 * Runs after each recorded run outcome. When the adopted version's friction
 * has regressed against its parent (the same comparison the Learning history
 * shows), it either rolls the version back — only when the adoption policy
 * adopted it and would still adopt it today — or files ONE Roll back / Keep
 * decision for a person. A version that recovers settles a pending question.
 * Never throws: learning must never change how a run ends.
 */

import { inject, injectable } from 'tsyringe';
import {
  AgentQuestionAnswerer,
  AgentQuestionKind,
  HarnessRegressionCheckOutcome,
  HarnessVersionTrend,
  LearnedHarnessStatus,
  TelemetryEvent,
  type LearnedHarnessVersion,
} from '../../../domain/generated/output.js';
import { resolveLearningConfig } from '../../../domain/harness-learning/learning-config.js';
import { POLICY_ACTOR } from '../../../domain/harness-learning/adoption-policy.js';
import { canAutoRollback } from '../../../domain/harness-learning/regression-policy.js';
import {
  buildHarnessRegressionDecision,
  regressionQuestionText,
  regressionReason,
  type RegressionSummary,
} from '../../../domain/harness-learning/regression-decision.js';
import type { IApplicationRepository } from '../../ports/output/repositories/application-repository.interface.js';
import type { IHarnessRefinementRepository } from '../../ports/output/repositories/harness-refinement-repository.interface.js';
import type { ILearnedHarnessRepository } from '../../ports/output/repositories/learned-harness-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { ITelemetry } from '../../ports/output/services/telemetry.interface.js';
import { AskAgentQuestionUseCase } from '../agents/ask-agent-question.use-case.js';
import { questionScopeForPath } from '../agents/question-scope.js';
import { HarnessDecisionSettler } from './harness-decision-settler.js';
import { RollbackHarnessVersionUseCase } from './rollback-harness-version.use-case.js';
import { compareVersionWithParent } from './version-comparison.js';

/** How a pending regression question is closed when the version recovers. */
const RECOVERED_OUTCOME = 'Recovered';

export interface CheckHarnessRegressionInput {
  versionId: string;
  /** The run whose outcome was just recorded; a filed question belongs to it. */
  agentRunId: string;
}

export interface CheckHarnessRegressionResult {
  outcome: HarnessRegressionCheckOutcome;
  /** The inbox question filed, when one was. */
  questionId?: string;
}

@injectable()
export class CheckHarnessRegressionUseCase {
  constructor(
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('ILearnedHarnessRepository') private readonly harnesses: ILearnedHarnessRepository,
    @inject('IHarnessRefinementRepository') private readonly runs: IHarnessRefinementRepository,
    @inject(RollbackHarnessVersionUseCase) private readonly rollback: RollbackHarnessVersionUseCase,
    @inject(AskAgentQuestionUseCase) private readonly ask: AskAgentQuestionUseCase,
    @inject(HarnessDecisionSettler) private readonly settler: HarnessDecisionSettler,
    @inject('IApplicationRepository') private readonly applications: IApplicationRepository,
    @inject('ITelemetry') private readonly telemetry: ITelemetry
  ) {}

  async execute(input: CheckHarnessRegressionInput): Promise<CheckHarnessRegressionResult> {
    try {
      return await this.check(input);
    } catch {
      return { outcome: HarnessRegressionCheckOutcome.Failed };
    }
  }

  private async check(input: CheckHarnessRegressionInput): Promise<CheckHarnessRegressionResult> {
    const settings = await this.settings.load();
    if (settings?.featureFlags?.selfLearning !== true) {
      return { outcome: HarnessRegressionCheckOutcome.Disabled };
    }
    const version = await this.harnesses.findVersion(input.versionId);
    if (!version || version.status !== LearnedHarnessStatus.Adopted) {
      return { outcome: HarnessRegressionCheckOutcome.NotAdopted };
    }
    const config = resolveLearningConfig(settings.learning);
    const comparison = await compareVersionWithParent(
      this.runs,
      version,
      config.regressionMinSample
    );
    if (comparison.trend !== HarnessVersionTrend.Regressed) {
      await this.settler.settleRegression(version, RECOVERED_OUTCOME, POLICY_ACTOR);
      return { outcome: HarnessRegressionCheckOutcome.NotRegressed };
    }
    if (version.regressionKeptAt) return { outcome: HarnessRegressionCheckOutcome.Kept };

    const summary: RegressionSummary = {
      relativeChange: comparison.relativeChange,
      runs: comparison.runs,
      parentRuns: comparison.parentRuns,
    };
    if (canAutoRollback(config.adoptionPolicy, version)) {
      const rolled = await this.rollback.execute({
        repositoryPath: version.repositoryPath,
        reason: regressionReason(summary),
        actor: POLICY_ACTOR,
      });
      if (rolled.rolledBack) {
        this.recordDetected(version, true);
        return { outcome: HarnessRegressionCheckOutcome.RolledBack };
      }
    }
    if (await this.settler.hasPendingRegression(version)) {
      return { outcome: HarnessRegressionCheckOutcome.AlreadyAsked };
    }
    const questionId = await this.askPerson(version, summary, input.agentRunId);
    this.recordDetected(version, false);
    return {
      outcome: HarnessRegressionCheckOutcome.Asked,
      ...(questionId ? { questionId } : {}),
    };
  }

  private async askPerson(
    version: LearnedHarnessVersion,
    summary: RegressionSummary,
    agentRunId: string
  ): Promise<string | undefined> {
    const question = regressionQuestionText(summary, version.origin);
    const asked = await this.ask.execute({
      appId: await questionScopeForPath(this.applications, version.repositoryPath),
      ...(version.sourceFeatureId ? { featureId: version.sourceFeatureId } : {}),
      agentRunId,
      kind: AgentQuestionKind.question,
      prompt: question,
      decision: buildHarnessRegressionDecision('pending', version.id, question),
      answerer: AgentQuestionAnswerer.user,
    });
    return asked.question?.id;
  }

  private recordDetected(version: LearnedHarnessVersion, autoRolledBack: boolean): void {
    this.telemetry.record(TelemetryEvent.HarnessRegressionDetected, {
      origin: version.origin,
      autoRolledBack,
    });
  }
}
