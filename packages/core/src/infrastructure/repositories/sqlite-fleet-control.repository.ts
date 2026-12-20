/** SQLite fleet controller repository (spec 155): policy, decisions and holds. */

import type Database from 'better-sqlite3';
import type {
  FleetAdmissionHold,
  FleetControlDecision,
  FleetControllerPolicy,
} from '../../domain/generated/output.js';
import type {
  FleetControlDecisionFilter,
  IFleetControlRepository,
} from '../../application/ports/output/repositories/fleet-control-repository.interface.js';
import {
  FLEET_ADMISSION_HOLD_COLUMNS,
  FLEET_CONTROLLER_POLICY_COLUMNS,
  FLEET_CONTROL_DECISION_COLUMNS,
  decisionFromDatabase,
  decisionToDatabase,
  holdFromDatabase,
  holdToDatabase,
  policyFromDatabase,
  policyToDatabase,
  type FleetAdmissionHoldRow,
  type FleetControlDecisionRow,
  type FleetControllerPolicyRow,
} from '../persistence/sqlite/mappers/fleet-control.mapper.js';

function insertSql(table: string, columns: readonly string[]): string {
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((c) => `@${c}`).join(', ')})`;
}

function updateSql(table: string, columns: readonly string[]): string {
  const sets = columns
    .filter((c) => c !== 'id')
    .map((c) => `${c} = @${c}`)
    .join(', ');
  return `UPDATE ${table} SET ${sets} WHERE id = @id`;
}

export class SQLiteFleetControlRepository implements IFleetControlRepository {
  constructor(private readonly db: Database.Database) {}

  async getPolicy(): Promise<FleetControllerPolicy | null> {
    const row = this.db.prepare('SELECT * FROM fleet_controller_policy LIMIT 1').get() as
      | FleetControllerPolicyRow
      | undefined;
    return row ? policyFromDatabase(row) : null;
  }

  async savePolicy(policy: FleetControllerPolicy): Promise<void> {
    const row = policyToDatabase(policy);
    this.db.transaction(() => {
      // One row: the policy replaces whatever was stored, whatever its id.
      this.db.prepare('DELETE FROM fleet_controller_policy').run();
      this.db
        .prepare(insertSql('fleet_controller_policy', FLEET_CONTROLLER_POLICY_COLUMNS))
        .run(row);
    })();
  }

  async createDecision(decision: FleetControlDecision): Promise<void> {
    this.db
      .prepare(insertSql('fleet_control_decisions', FLEET_CONTROL_DECISION_COLUMNS))
      .run(decisionToDatabase(decision));
  }

  async updateDecision(decision: FleetControlDecision): Promise<void> {
    this.db
      .prepare(updateSql('fleet_control_decisions', FLEET_CONTROL_DECISION_COLUMNS))
      .run(decisionToDatabase(decision));
  }

  async findDecision(id: string): Promise<FleetControlDecision | null> {
    const row = this.db.prepare('SELECT * FROM fleet_control_decisions WHERE id = ?').get(id) as
      | FleetControlDecisionRow
      | undefined;
    return row ? decisionFromDatabase(row) : null;
  }

  async listDecisions(filter: FleetControlDecisionFilter = {}): Promise<FleetControlDecision[]> {
    if (filter.statuses?.length === 0 || filter.kinds?.length === 0) return [];
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.statuses) {
      where.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`);
      params.push(...filter.statuses);
    }
    if (filter.kinds) {
      where.push(`kind IN (${filter.kinds.map(() => '?').join(', ')})`);
      params.push(...filter.kinds);
    }
    if (filter.since) {
      where.push('created_at >= ?');
      params.push(filter.since.getTime());
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = filter.limit !== undefined ? 'LIMIT ?' : '';
    if (filter.limit !== undefined) params.push(filter.limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM fleet_control_decisions ${clause} ORDER BY created_at DESC, rowid DESC ${limit}`
      )
      .all(...params) as FleetControlDecisionRow[];
    return rows.map(decisionFromDatabase);
  }

  async createHold(hold: FleetAdmissionHold): Promise<void> {
    this.db
      .prepare(insertSql('fleet_admission_holds', FLEET_ADMISSION_HOLD_COLUMNS))
      .run(holdToDatabase(hold));
  }

  async updateHold(hold: FleetAdmissionHold): Promise<void> {
    this.db
      .prepare(updateSql('fleet_admission_holds', FLEET_ADMISSION_HOLD_COLUMNS))
      .run(holdToDatabase(hold));
  }

  async findHold(id: string): Promise<FleetAdmissionHold | null> {
    const row = this.db.prepare('SELECT * FROM fleet_admission_holds WHERE id = ?').get(id) as
      | FleetAdmissionHoldRow
      | undefined;
    return row ? holdFromDatabase(row) : null;
  }

  async listActiveHolds(now: Date): Promise<FleetAdmissionHold[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM fleet_admission_holds
         WHERE lifted_at IS NULL AND expires_at > ?
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(now.getTime()) as FleetAdmissionHoldRow[];
    return rows.map(holdFromDatabase);
  }

  async listLiftedHolds(since: Date): Promise<FleetAdmissionHold[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM fleet_admission_holds
         WHERE lifted_at IS NOT NULL AND lifted_at >= ?
         ORDER BY lifted_at DESC, rowid DESC`
      )
      .all(since.getTime()) as FleetAdmissionHoldRow[];
    return rows.map(holdFromDatabase);
  }
}
