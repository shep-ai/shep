/** SQLite approval audit repository (spec 154). */

import type Database from 'better-sqlite3';
import {
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  type ApprovalAudit,
} from '../../domain/generated/output.js';
import type {
  ApprovalAuditFilter,
  IApprovalAuditRepository,
} from '../../application/ports/output/repositories/approval-audit-repository.interface.js';
import {
  APPROVAL_AUDIT_COLUMNS,
  approvalAuditFromDatabase,
  approvalAuditToDatabase,
  type ApprovalAuditRow,
} from '../persistence/sqlite/mappers/approval-audit.mapper.js';

const COLUMNS = APPROVAL_AUDIT_COLUMNS.join(', ');
const VALUES = APPROVAL_AUDIT_COLUMNS.map((c) => `@${c}`).join(', ');
const UPDATES = APPROVAL_AUDIT_COLUMNS.filter((c) => c !== 'id')
  .map((c) => `${c} = @${c}`)
  .join(', ');

export class SQLiteApprovalAuditRepository implements IApprovalAuditRepository {
  constructor(private readonly db: Database.Database) {}

  async create(audit: ApprovalAudit): Promise<void> {
    this.db
      .prepare(`INSERT INTO approval_audits (${COLUMNS}) VALUES (${VALUES})`)
      .run(approvalAuditToDatabase(audit));
  }

  async update(audit: ApprovalAudit): Promise<void> {
    this.db
      .prepare(`UPDATE approval_audits SET ${UPDATES} WHERE id = @id`)
      .run(approvalAuditToDatabase(audit));
  }

  async findById(id: string): Promise<ApprovalAudit | null> {
    const row = this.db.prepare('SELECT * FROM approval_audits WHERE id = ?').get(id) as
      | ApprovalAuditRow
      | undefined;
    return row ? approvalAuditFromDatabase(row) : null;
  }

  async listDue(limit?: number): Promise<ApprovalAudit[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM approval_audits WHERE status = ? ORDER BY created_at, id${
          limit === undefined ? '' : ' LIMIT ?'
        }`
      )
      .all(
        ...(limit === undefined
          ? [ApprovalAuditStatus.Pending]
          : [ApprovalAuditStatus.Pending, limit])
      ) as ApprovalAuditRow[];
    return rows.map(approvalAuditFromDatabase);
  }

  async listRunningBefore(before: Date): Promise<ApprovalAudit[]> {
    const rows = this.db
      .prepare(
        'SELECT * FROM approval_audits WHERE status = ? AND updated_at < ? ORDER BY created_at, id'
      )
      .all(ApprovalAuditStatus.Running, before.getTime()) as ApprovalAuditRow[];
    return rows.map(approvalAuditFromDatabase);
  }

  async list(filter: ApprovalAuditFilter = {}): Promise<ApprovalAudit[]> {
    if (filter.featureIds?.length === 0) return [];
    const where: string[] = [];
    const params: (string | number)[] = [];
    const eq = (column: string, value: string | undefined): void => {
      if (value === undefined) return;
      where.push(`${column} = ?`);
      params.push(value);
    };
    eq('feature_id', filter.featureId);
    eq('verdict', filter.verdict);
    eq('resolution', filter.resolution);
    eq('mechanism', filter.mechanism);
    eq('status', filter.status);
    eq('scope_type', filter.scopeType);
    eq('scope_id', filter.scopeId);
    if (filter.featureIds) {
      where.push(`feature_id IN (${filter.featureIds.map(() => '?').join(', ')})`);
      params.push(...filter.featureIds);
    }
    if (filter.since) {
      where.push('approved_at >= ?');
      params.push(filter.since.getTime());
    }
    const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '';
    const limit = filter.limit === undefined ? '' : ' LIMIT ?';
    if (filter.limit !== undefined) params.push(filter.limit);
    const rows = this.db
      .prepare(`SELECT * FROM approval_audits${clause} ORDER BY approved_at DESC, id DESC${limit}`)
      .all(...params) as ApprovalAuditRow[];
    return rows.map(approvalAuditFromDatabase);
  }

  async countAuditedSince(since: Date): Promise<number> {
    const row = this.db
      .prepare(
        'SELECT COUNT(*) AS n FROM approval_audits WHERE status = ? OR (status = ? AND audited_at >= ?)'
      )
      .get(ApprovalAuditStatus.Running, ApprovalAuditStatus.Completed, since.getTime()) as {
      n: number;
    };
    return row.n;
  }

  async findOpenHold(featureId: string): Promise<ApprovalAudit | null> {
    const row = this.db
      .prepare(
        `SELECT * FROM approval_audits
          WHERE feature_id = ? AND verdict = ? AND resolution IN (?, ?) AND holds_merge = 1
          ORDER BY approved_at DESC LIMIT 1`
      )
      .get(
        featureId,
        ApprovalAuditVerdict.Disagree,
        ApprovalAuditResolution.Open,
        ApprovalAuditResolution.Applied
      ) as ApprovalAuditRow | undefined;
    return row ? approvalAuditFromDatabase(row) : null;
  }
}
