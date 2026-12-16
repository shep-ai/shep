/**
 * ResolveHarnessRegressionUseCase (spec 153) — applies an inbox answer to a
 * HarnessRegression decision: Roll back returns the repository to the
 * previous version, Keep records that a person keeps the regressed one. An
 * answer about a version that is no longer adopted changes nothing.
 */

import { inject, injectable } from 'tsyringe';
import { LearnedHarnessStatus, type DecisionResponse } from '../../../domain/generated/output.js';
import { regressionVerdictFromResponses } from '../../../domain/harness-learning/regression-decision.js';
import type { ILearnedHarnessRepository } from '../../ports/output/repositories/learned-harness-repository.interface.js';
import { KeepHarnessVersionUseCase } from './keep-harness-version.use-case.js';
import { RollbackHarnessVersionUseCase } from './rollback-harness-version.use-case.js';

const ROLLBACK_REASON = 'regressed: rolled back from the inbox';

@injectable()
export class ResolveHarnessRegressionUseCase {
  constructor(
    @inject('ILearnedHarnessRepository') private readonly harnesses: ILearnedHarnessRepository,
    @inject(RollbackHarnessVersionUseCase) private readonly rollback: RollbackHarnessVersionUseCase,
    @inject(KeepHarnessVersionUseCase) private readonly keep: KeepHarnessVersionUseCase
  ) {}

  /** @returns true when the responses answered a regression and were applied. */
  async execute(responses: readonly DecisionResponse[], actor: string): Promise<boolean> {
    const verdict = regressionVerdictFromResponses(responses);
    if (!verdict) return false;
    const version = await this.harnesses.findVersion(verdict.versionId);
    if (!version || version.status !== LearnedHarnessStatus.Adopted) return false;
    if (verdict.verdict === 'keep') {
      return (await this.keep.execute({ versionId: version.id, actor })).kept;
    }
    return (
      await this.rollback.execute({
        repositoryPath: version.repositoryPath,
        reason: ROLLBACK_REASON,
        actor,
      })
    ).rolledBack;
  }
}
