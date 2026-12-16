/**
 * When a regressed learned harness may be rolled back without a person
 * (spec 153).
 *
 * The policy may undo only what the policy itself did: a version a person
 * adopted, or one adopted before spec 153 recorded who adopted it, always
 * goes to a person. And it may undo only what the current policy would still
 * adopt on its own — so a tighter policy, or a version holding scripts or
 * hooks, also goes to a person.
 */

// No .js extension: the web package consumes this subtree as raw TypeScript.
import type { HarnessAdoptionPolicy, LearnedHarnessVersion } from '../generated/output';
import { POLICY_ACTOR, canAutoAdopt } from './adoption-policy';

export function canAutoRollback(
  policy: HarnessAdoptionPolicy,
  version: Pick<LearnedHarnessVersion, 'adoptedBy' | 'origin' | 'components'>
): boolean {
  return (
    version.adoptedBy === POLICY_ACTOR && canAutoAdopt(policy, version.origin, version.components)
  );
}
