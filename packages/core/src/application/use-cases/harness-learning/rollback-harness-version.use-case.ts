/**
 * RollbackHarnessVersionUseCase (spec 150) — undo the repository's current
 * learned harness: it becomes RolledBack and its parent is adopted again (or,
 * with no parent, the repository runs without a learned overlay). The actor —
 * a person or the regression policy (spec 153) — is recorded as the restored
 * version's adopter, and a pending regression question about the rolled-back
 * version is settled.
 */

import { inject, injectable } from 'tsyringe';
import { LearnedHarnessStatus, TelemetryEvent } from '../../../domain/generated/output.js';
import { normalizeRepositoryPath } from '../../../domain/shared/repository-path.js';
import type { ILearnedHarnessRepository } from '../../ports/output/repositories/learned-harness-repository.interface.js';
import type { ITelemetry } from '../../ports/output/services/telemetry.interface.js';
import { HarnessDecisionSettler } from './harness-decision-settler.js';

const DEFAULT_ROLLBACK_REASON = 'rolled back';
/** Recorded when a caller does not say who rolled back. */
const UNKNOWN_ACTOR = 'user';
const SETTLED_OUTCOME = 'Rolled back';

export interface RollbackHarnessVersionResult {
  rolledBack: boolean;
  reason?: string;
  /** The version adopted again, when the rolled-back one had a parent. */
  restoredVersionId?: string;
}

@injectable()
export class RollbackHarnessVersionUseCase {
  constructor(
    @inject('ILearnedHarnessRepository') private readonly harnesses: ILearnedHarnessRepository,
    @inject(HarnessDecisionSettler) private readonly settler: HarnessDecisionSettler,
    @inject('ITelemetry') private readonly telemetry: ITelemetry
  ) {}

  async execute(input: {
    repositoryPath: string;
    reason?: string;
    /** Who rolled back, e.g. `user:cli` or `policy`. */
    actor?: string;
  }): Promise<RollbackHarnessVersionResult> {
    const actor = input.actor ?? UNKNOWN_ACTOR;
    const repositoryPath = normalizeRepositoryPath(input.repositoryPath);
    const current = await this.harnesses.findAdopted({ repositoryPath });
    if (!current || current.repositoryPath !== repositoryPath) {
      return {
        rolledBack: false,
        reason: 'nothing is adopted for this repository — it already runs on the base harness',
      };
    }
    const reason = input.reason?.trim();
    await this.harnesses.updateStatus(
      current.id,
      LearnedHarnessStatus.RolledBack,
      reason && reason.length > 0 ? reason : DEFAULT_ROLLBACK_REASON
    );
    const parent = current.parentVersionId
      ? await this.harnesses.findVersion(current.parentVersionId)
      : null;
    const restore = parent && parent.status !== LearnedHarnessStatus.Rejected ? parent : null;
    if (restore) await this.harnesses.adopt(restore.id, actor);
    await this.settler.settleRegression(current, SETTLED_OUTCOME, actor);
    this.telemetry.record(TelemetryEvent.HarnessVersionRolledBack, {
      origin: current.origin,
      restoredPrevious: restore !== null,
    });
    return restore ? { rolledBack: true, restoredVersionId: restore.id } : { rolledBack: true };
  }
}
