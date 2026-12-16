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

import { RecordAutomaticApprovalUseCase } from '../../../application/use-cases/approval-audit/record-automatic-approval.use-case.js';

export function registerApprovalAudit(container: DependencyContainer): void {
  container.register<IApprovalAuditRepository>('IApprovalAuditRepository', {
    useFactory: (c) => new SQLiteApprovalAuditRepository(c.resolve<Database.Database>('Database')),
  });

  container.registerSingleton(RecordAutomaticApprovalUseCase);
}
