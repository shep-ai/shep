/**
 * Approval Audit Context (spec 154)
 *
 * Module-level hook that lets graph nodes report a gate the user
 * pre-authorized (allowPrd / allowPlan / allowMerge) without the nodes
 * importing application code or changing executeNode's public API — the
 * same shape as phase-timing-context.ts.
 *
 * The worker registers a recorder once after DI init; it closes over the
 * feature and run ids and calls RecordAutomaticApprovalUseCase. With no
 * recorder registered every call is a no-op, and a failing recorder never
 * blocks the graph.
 */

import { GuardrailGateType, type ApprovalGates } from '@/domain/generated/output.js';

export type PreAuthorizedGateRecorder = (gate: GuardrailGateType) => Promise<void>;

let recorder: PreAuthorizedGateRecorder | undefined;

/** Called once by the worker after DI init. */
export function setPreAuthorizedGateRecorder(fn: PreAuthorizedGateRecorder): void {
  recorder = fn;
}

/** Useful for testing. */
export function clearPreAuthorizedGateRecorder(): void {
  recorder = undefined;
}

/** Spec nodes whose approval gate the user can pre-authorize. */
const GATE_OF_NODE: Readonly<Record<string, GuardrailGateType>> = {
  requirements: GuardrailGateType.prd,
  plan: GuardrailGateType.plan,
  merge: GuardrailGateType.merge,
};

function preAuthorized(gate: GuardrailGateType, gates: ApprovalGates): boolean {
  if (gate === GuardrailGateType.prd) return gates.allowPrd;
  if (gate === GuardrailGateType.plan) return gates.allowPlan;
  return gates.allowMerge;
}

/**
 * Record that `nodeName`'s gate closed because the user pre-authorized it.
 * Does nothing for a node without a gate, without configured gates, or when
 * the gate was not pre-authorized. Never throws.
 */
export async function recordPreAuthorizedGate(
  nodeName: string,
  gates: ApprovalGates | undefined
): Promise<void> {
  const gate = GATE_OF_NODE[nodeName];
  if (!recorder || !gate || !gates || !preAuthorized(gate, gates)) return;
  try {
    await recorder(gate);
  } catch {
    // Recording is best effort: an approval audit must never stop a feature.
  }
}
