/**
 * The approval-audit merge hold (spec 154): while an independent audit's
 * disagreement holds a feature, its change must not auto-merge — the merge
 * gate opens for a person instead, as it does for unverified CI and for the
 * docs-first gate. A failed lookup never blocks the merge; it is logged.
 */

export type CheckAuditHold = (featureId: string) => Promise<boolean>;

export interface AuditGateInput {
  checkAuditHold?: CheckAuditHold;
  featureId: string;
  messages: string[];
  log: { info(message: string): void; error(message: string): void };
}

/** True when an audit disagreement must hold this change for a person. */
export async function auditBlocksAutoMerge(input: AuditGateInput): Promise<boolean> {
  if (!input.checkAuditHold) return false;
  try {
    if (!(await input.checkAuditHold(input.featureId))) return false;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    input.log.error(`Approval audit hold lookup failed (${reason}) — not holding the merge`);
    return false;
  }
  const message =
    '[merge] An independent audit disagreed with an automatic approval — human approval required';
  input.log.info(message);
  input.messages.push(message);
  return true;
}
