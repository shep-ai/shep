import { describe, it, expect } from 'vitest';
import { DecisionKind, HarnessOrigin } from '@/domain/generated/output.js';
import {
  HARNESS_KEEP_OPTION_ID,
  HARNESS_REGRESSION_PREFIX,
  HARNESS_ROLLBACK_OPTION_ID,
  buildHarnessRegressionDecision,
  regressionQuestionText,
  regressionReason,
  regressionVerdictFromResponses,
  type RegressionSummary,
} from '@/domain/harness-learning/regression-decision.js';

const SUMMARY: RegressionSummary = { relativeChange: 0.324, runs: 6, parentRuns: 5 };

describe('harness regression decision (spec 153)', () => {
  it('builds a HarnessRegression decision whose question id carries the version', () => {
    const decision = buildHarnessRegressionDecision(
      'q-1',
      'v2',
      regressionQuestionText(SUMMARY, HarnessOrigin.Reflect)
    );
    expect(decision.kind).toBe(DecisionKind.HarnessRegression);
    expect(decision.questions[0]?.id).toBe(`${HARNESS_REGRESSION_PREFIX}v2`);
    expect(decision.questions[0]?.options.map((o) => o.id)).toEqual([
      HARNESS_ROLLBACK_OPTION_ID,
      HARNESS_KEEP_OPTION_ID,
    ]);
  });

  it('round-trips Roll back and Keep through the decoder', () => {
    const questionId = `${HARNESS_REGRESSION_PREFIX}v2`;
    expect(
      regressionVerdictFromResponses([{ questionId, optionIds: [HARNESS_ROLLBACK_OPTION_ID] }])
    ).toEqual({ versionId: 'v2', verdict: 'rollback' });
    expect(
      regressionVerdictFromResponses([{ questionId, optionIds: [HARNESS_KEEP_OPTION_ID] }])
    ).toEqual({ versionId: 'v2', verdict: 'keep' });
    expect(
      regressionVerdictFromResponses([{ questionId: 'harness-change:v2', optionIds: ['adopt'] }])
    ).toBeUndefined();
    expect(regressionVerdictFromResponses([{ questionId, optionIds: [] }])).toBeUndefined();
  });

  it('states numbers and origin only', () => {
    const text = regressionQuestionText(SUMMARY, HarnessOrigin.Explore);
    expect(text).toContain('32%');
    expect(text).toContain('6');
    expect(text).toContain('5');
    expect(text).toContain('explore');
    expect(regressionReason(SUMMARY)).toBe('regressed: friction +32% vs parent over 6/5 runs');
  });
});
