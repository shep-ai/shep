/**
 * Independent approval audit (spec 154): the audit repository and the use
 * cases that record, run, resolve and summarise audits, plus string-token
 * aliases for web server actions (Turbopack cannot resolve `.js`→`.ts`
 * imports inside `@shepai/core`, so the web addresses use cases by name).
 */

import type { DependencyContainer } from 'tsyringe';
import type Database from 'better-sqlite3';

import type { IApprovalAuditRepository } from '../../../application/ports/output/repositories/approval-audit-repository.interface.js';
import { SQLiteApprovalAuditRepository } from '../../repositories/sqlite-approval-audit.repository.js';
import type { ISpecTextReader } from '../../../application/ports/output/services/spec-text-reader.interface.js';
import { SpecTextReaderService } from '../../services/approval-audit/spec-text-reader.service.js';

import { RecordAutomaticApprovalUseCase } from '../../../application/use-cases/approval-audit/record-automatic-approval.use-case.js';
import { BuildApprovalAuditEvidenceUseCase } from '../../../application/use-cases/approval-audit/build-approval-audit-evidence.use-case.js';
import { ApprovalAuditDecisionSettler } from '../../../application/use-cases/approval-audit/approval-audit-decision-settler.js';
import { ProposeGuardrailTighteningUseCase } from '../../../application/use-cases/approval-audit/propose-guardrail-tightening.use-case.js';
import { ResolveApprovalAuditUseCase } from '../../../application/use-cases/approval-audit/resolve-approval-audit.use-case.js';
import { RunApprovalAuditUseCase } from '../../../application/use-cases/approval-audit/run-approval-audit.use-case.js';
import { HasOpenAuditHoldUseCase } from '../../../application/use-cases/approval-audit/has-open-audit-hold.use-case.js';
import { GetApprovalAuditSummaryUseCase } from '../../../application/use-cases/approval-audit/get-approval-audit-summary.use-case.js';
import { ListApprovalAuditsUseCase } from '../../../application/use-cases/approval-audit/list-approval-audits.use-case.js';

export function registerApprovalAudit(container: DependencyContainer): void {
  container.register<IApprovalAuditRepository>('IApprovalAuditRepository', {
    useFactory: (c) => new SQLiteApprovalAuditRepository(c.resolve<Database.Database>('Database')),
  });

  container.registerSingleton<ISpecTextReader>('ISpecTextReader', SpecTextReaderService);

  container.registerSingleton(RecordAutomaticApprovalUseCase);
  container.registerSingleton(BuildApprovalAuditEvidenceUseCase);
  container.registerSingleton(ApprovalAuditDecisionSettler);
  container.registerSingleton(ProposeGuardrailTighteningUseCase);
  container.registerSingleton(ResolveApprovalAuditUseCase);
  container.registerSingleton(RunApprovalAuditUseCase);
  container.registerSingleton(HasOpenAuditHoldUseCase);
  container.registerSingleton(GetApprovalAuditSummaryUseCase);
  container.registerSingleton(ListApprovalAuditsUseCase);

  container.register('GetApprovalAuditSummaryUseCase', {
    useFactory: (c) => c.resolve(GetApprovalAuditSummaryUseCase),
  });
  container.register('ListApprovalAuditsUseCase', {
    useFactory: (c) => c.resolve(ListApprovalAuditsUseCase),
  });

  container.register('ResolveApprovalAuditUseCase', {
    useFactory: (c) => c.resolve(ResolveApprovalAuditUseCase),
  });
  container.register('RunApprovalAuditUseCase', {
    useFactory: (c) => c.resolve(RunApprovalAuditUseCase),
  });
}
