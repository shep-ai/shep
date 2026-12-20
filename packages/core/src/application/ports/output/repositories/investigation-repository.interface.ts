/** Work item investigation repository (spec 123). */

import type { WorkItemInvestigation } from '../../../../domain/generated/output.js';

export interface IInvestigationRepository {
  findById(id: string): Promise<WorkItemInvestigation | null>;
  /** A work item's investigations, newest first. */
  listByWorkItem(workItemId: string): Promise<WorkItemInvestigation[]>;
  /** The newest investigation that became this feature (spec 155), or null. */
  findByFeatureId(featureId: string): Promise<WorkItemInvestigation | null>;
  create(investigation: WorkItemInvestigation): Promise<void>;
  update(investigation: WorkItemInvestigation): Promise<void>;
}
