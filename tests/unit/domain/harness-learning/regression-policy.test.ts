import { describe, it, expect } from 'vitest';
import {
  HarnessAdoptionPolicy,
  HarnessComponentKind,
  HarnessOrigin,
  LearnedHarnessStatus,
  MemoryScope,
  type HarnessComponent,
  type LearnedHarnessVersion,
} from '@/domain/generated/output.js';
import { POLICY_ACTOR } from '@/domain/harness-learning/adoption-policy.js';
import { canAutoRollback } from '@/domain/harness-learning/regression-policy.js';

const T = new Date('2026-10-01T10:00:00Z');
const TEXT: HarnessComponent = {
  kind: HarnessComponentKind.Instructions,
  path: 'instructions.md',
  content: 'Prefer small diffs.',
  sha256: 'a',
};
const SCRIPT: HarnessComponent = {
  kind: HarnessComponentKind.Script,
  path: 'scripts/check.sh',
  content: 'pnpm test',
  sha256: 'b',
};

function version(
  origin: HarnessOrigin,
  adoptedBy: string | undefined,
  components: HarnessComponent[]
): LearnedHarnessVersion {
  return {
    id: 'v2',
    scope: MemoryScope.Project,
    repositoryPath: '/repo',
    parentVersionId: 'v1',
    status: LearnedHarnessStatus.Adopted,
    origin,
    components,
    ...(adoptedBy === undefined ? {} : { adoptedBy }),
    createdAt: T,
    updatedAt: T,
  };
}

const POLICIES = Object.values(HarnessAdoptionPolicy);
const ORIGINS = [HarnessOrigin.Reflect, HarnessOrigin.Explore, HarnessOrigin.Manual];
const ACTORS = [POLICY_ACTOR, 'user:web', undefined];

describe('canAutoRollback (spec 153)', () => {
  for (const policy of POLICIES) {
    for (const origin of ORIGINS) {
      for (const actor of ACTORS) {
        for (const components of [[TEXT], [TEXT, SCRIPT]]) {
          const executable = components.length > 1;
          const expected =
            actor === POLICY_ACTOR &&
            !executable &&
            (policy === HarnessAdoptionPolicy.Auto ||
              (policy === HarnessAdoptionPolicy.AutoTextOnly && origin === HarnessOrigin.Explore));
          it(`${policy} / ${origin} / adopted by ${actor ?? 'unknown'} / ${
            executable ? 'with scripts' : 'text only'
          } → ${expected}`, () => {
            expect(canAutoRollback(policy, version(origin, actor, components))).toBe(expected);
          });
        }
      }
    }
  }

  it('never rolls back a version whose adopter is unknown', () => {
    expect(
      canAutoRollback(HarnessAdoptionPolicy.Auto, version(HarnessOrigin.Explore, undefined, [TEXT]))
    ).toBe(false);
  });
});
