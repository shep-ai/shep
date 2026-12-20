/**
 * KeepHarnessVersionUseCase (spec 153) — a person keeps an adopted learned
 * harness that regressed against its parent. The choice is recorded on the
 * version (who and when), the regression check leaves it alone from then on,
 * and the pending regression question is settled.
 */

import { inject, injectable } from 'tsyringe';
import {
  LearnedHarnessStatus,
  type LearnedHarnessVersion,
} from '../../../domain/generated/output.js';
import { normalizeRepositoryPath } from '../../../domain/shared/repository-path.js';
import type { ILearnedHarnessRepository } from '../../ports/output/repositories/learned-harness-repository.interface.js';
import { HarnessDecisionSettler } from './harness-decision-settler.js';
import { resolveHarnessVersion } from './resolve-harness-version.js';

const SETTLED_OUTCOME = 'Kept';
const NOTHING_ADOPTED = 'nothing is adopted for this repository — there is nothing to keep';

export interface KeepHarnessVersionInput {
  /** The version to keep (full id or unique prefix). */
  versionId?: string;
  /** Or keep this repository's current version. */
  repositoryPath?: string;
  /** Who kept it, e.g. `user:cli`. */
  actor: string;
}

export interface KeepHarnessVersionResult {
  kept: boolean;
  versionId?: string;
  reason?: string;
}

@injectable()
export class KeepHarnessVersionUseCase {
  constructor(
    @inject('ILearnedHarnessRepository') private readonly harnesses: ILearnedHarnessRepository,
    @inject(HarnessDecisionSettler) private readonly settler: HarnessDecisionSettler
  ) {}

  async execute(input: KeepHarnessVersionInput): Promise<KeepHarnessVersionResult> {
    const version = await this.target(input);
    if (!version || version.status !== LearnedHarnessStatus.Adopted) {
      return { kept: false, reason: NOTHING_ADOPTED };
    }
    await this.harnesses.setRegressionKept(version.id, input.actor, new Date());
    await this.settler.settleRegression(version, SETTLED_OUTCOME, input.actor);
    return { kept: true, versionId: version.id };
  }

  private async target(input: KeepHarnessVersionInput): Promise<LearnedHarnessVersion | null> {
    if (input.versionId) return resolveHarnessVersion(this.harnesses, input.versionId);
    if (!input.repositoryPath) return null;
    const repositoryPath = normalizeRepositoryPath(input.repositoryPath);
    const current = await this.harnesses.findAdopted({ repositoryPath });
    return current && current.repositoryPath === repositoryPath ? current : null;
  }
}
