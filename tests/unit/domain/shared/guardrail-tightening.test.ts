import { describe, it, expect } from 'vitest';
import {
  applyTightening,
  isInboxOnly,
  isTightening,
  parseTighteningProposal,
} from '@/domain/shared/guardrail-tightening.js';
import {
  GuardrailGateType as G,
  GuardrailTighteningKind as K,
  type GuardrailRule,
} from '@/domain/generated/output.js';

const RULES: GuardrailRule[] = [
  { id: 'merge-small', gate: G.merge, maxDiffLines: 400, maxFilesChanged: 20, autoApprove: true },
  {
    id: 'all-safe',
    gate: G.all,
    blockedPathPatterns: ['auth/**'],
    requireCiPass: true,
    autoApprove: true,
  },
  { id: 'plan-advise', gate: G.plan, autoApprove: false },
];

function ok(result: ReturnType<typeof applyTightening>): GuardrailRule[] {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.rules;
}

describe('applyTightening', () => {
  it('lowers a diff or file limit, and sets one where none existed', () => {
    const lowered = ok(
      applyTightening(RULES, { kind: K.LowerMaxDiffLines, ruleId: 'merge-small', value: '200' })
    );
    expect(lowered[0].maxDiffLines).toBe(200);
    const files = ok(
      applyTightening(RULES, { kind: K.LowerMaxFilesChanged, ruleId: 'all-safe', value: '5' })
    );
    expect(files[1].maxFilesChanged).toBe(5);
  });

  it('refuses a raised or equal limit and a non-positive or non-integer value', () => {
    for (const value of ['400', '900', '0', '-3', '2.5', 'abc', '']) {
      expect(
        applyTightening(RULES, { kind: K.LowerMaxDiffLines, ruleId: 'merge-small', value }).ok
      ).toBe(false);
    }
  });

  it('adds a blocked path to a rule, or as a new rule on a gate that already has rules', () => {
    const added = ok(
      applyTightening(RULES, {
        kind: K.AddBlockedPath,
        ruleId: 'merge-small',
        value: 'migrations/**',
      })
    );
    expect(added[0].blockedPathPatterns).toEqual(['migrations/**']);
    const newRule = ok(
      applyTightening(RULES, { kind: K.AddBlockedPath, value: 'infra/**', gate: G.merge })
    );
    expect(newRule).toHaveLength(RULES.length + 1);
    expect(newRule.at(-1)).toMatchObject({
      gate: G.merge,
      blockedPathPatterns: ['infra/**'],
      autoApprove: true,
    });
    expect(
      applyTightening(RULES, { kind: K.AddBlockedPath, ruleId: 'all-safe', value: 'auth/**' }).ok
    ).toBe(false);
  });

  it('requires CI and turns auto-approval off only when that changes something', () => {
    expect(
      ok(applyTightening(RULES, { kind: K.RequireCiPass, ruleId: 'merge-small' }))[0].requireCiPass
    ).toBe(true);
    expect(applyTightening(RULES, { kind: K.RequireCiPass, ruleId: 'all-safe' }).ok).toBe(false);
    expect(
      ok(applyTightening(RULES, { kind: K.DisableAutoApprove, ruleId: 'merge-small' }))[0]
        .autoApprove
    ).toBe(false);
    expect(applyTightening(RULES, { kind: K.DisableAutoApprove, ruleId: 'plan-advise' }).ok).toBe(
      false
    );
  });

  it('refuses an unknown rule and the inbox-only kind', () => {
    expect(applyTightening(RULES, { kind: K.RequireCiPass, ruleId: 'missing' }).ok).toBe(false);
    expect(applyTightening(RULES, { kind: K.DisablePreAuthorizedGate, value: G.merge }).ok).toBe(
      false
    );
    expect(isInboxOnly(K.DisablePreAuthorizedGate)).toBe(true);
    expect(isInboxOnly(K.RequireCiPass)).toBe(false);
  });

  it('never returns rules that fail isTightening against the input', () => {
    const proposals = [
      { kind: K.LowerMaxDiffLines, ruleId: 'merge-small', value: '1' },
      { kind: K.LowerMaxFilesChanged, ruleId: 'merge-small', value: '19' },
      { kind: K.AddBlockedPath, ruleId: 'plan-advise', value: 'x/**' },
      { kind: K.AddBlockedPath, value: 'y/**', gate: G.prd },
      { kind: K.AddBlockedPath, value: 'z/**' },
      { kind: K.RequireCiPass, ruleId: 'merge-small' },
      { kind: K.DisableAutoApprove, ruleId: 'all-safe' },
    ];
    for (const proposal of proposals) {
      const result = applyTightening(RULES, proposal);
      if (result.ok) expect(isTightening(RULES, result.rules)).toBe(true);
    }
  });
});

describe('isTightening', () => {
  const with0 = (patch: Partial<GuardrailRule>): GuardrailRule[] => [
    { ...RULES[0], ...patch },
    RULES[1],
    RULES[2],
  ];

  it('accepts the same rules and stricter limits', () => {
    expect(isTightening(RULES, RULES)).toBe(true);
    expect(isTightening(RULES, with0({ maxDiffLines: 100 }))).toBe(true);
  });

  it.each([
    ['a removed rule', [RULES[0], RULES[1]]],
    ['a raised limit', with0({ maxDiffLines: 401 })],
    ['a dropped limit', with0({ maxDiffLines: undefined })],
    ['a changed gate', with0({ gate: G.prd })],
    ['autoApprove false → true', [RULES[0], RULES[1], { ...RULES[2], autoApprove: true }]],
    ['requireCiPass true → false', [RULES[0], { ...RULES[1], requireCiPass: false }, RULES[2]]],
    ['a dropped blocked pattern', [RULES[0], { ...RULES[1], blockedPathPatterns: [] }, RULES[2]]],
  ])('rejects %s', (_label, after) => {
    expect(isTightening(RULES, after as GuardrailRule[])).toBe(false);
  });

  it('rejects an added auto-approving rule on a gate that had no rules', () => {
    const onlyPlan: GuardrailRule[] = [{ id: 'p', gate: G.plan, autoApprove: true }];
    expect(
      isTightening(onlyPlan, [...onlyPlan, { id: 'n', gate: G.merge, autoApprove: true }])
    ).toBe(false);
    expect(
      isTightening(onlyPlan, [...onlyPlan, { id: 'n', gate: G.merge, autoApprove: false }])
    ).toBe(true);
    expect(
      isTightening(onlyPlan, [
        ...onlyPlan,
        { id: 'n', gate: G.plan, autoApprove: true, maxDiffLines: 3 },
      ])
    ).toBe(true);
  });
});

describe('parseTighteningProposal', () => {
  it('keeps a well-formed proposal and drops empty optional fields', () => {
    expect(
      parseTighteningProposal({ kind: 'require_ci_pass', ruleId: 'r', value: '', gate: '' })
    ).toEqual({
      kind: K.RequireCiPass,
      ruleId: 'r',
    });
  });

  it('rejects unknown kinds, missing targets and malformed values', () => {
    expect(parseTighteningProposal({ kind: 'loosen', ruleId: 'r' })).toBeUndefined();
    expect(parseTighteningProposal({ kind: 'require_ci_pass', ruleId: '' })).toBeUndefined();
    expect(
      parseTighteningProposal({ kind: 'lower_max_diff_lines', ruleId: 'r', value: 'x' })
    ).toBeUndefined();
    expect(parseTighteningProposal({ kind: 'add_blocked_path', value: '' })).toBeUndefined();
    expect(
      parseTighteningProposal({ kind: 'disable_pre_authorized_gate', value: 'all' })
    ).toBeUndefined();
    expect(
      parseTighteningProposal({ kind: 'disable_pre_authorized_gate', value: 'merge' })
    ).toEqual({
      kind: K.DisablePreAuthorizedGate,
      value: 'merge',
    });
    expect(parseTighteningProposal('nope')).toBeUndefined();
  });
});
