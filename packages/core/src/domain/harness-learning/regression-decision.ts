/**
 * A regressed learned harness as a Decision (spec 153, kind
 * HarnessRegression): Roll back to the parent, or Keep it. The version id
 * travels in the question id, so an answer from any inbox (web, CLI, TUI,
 * MCP) maps back to exactly one version — the same shape as the spec 150
 * HarnessChange decision.
 *
 * The question states numbers and the origin only; it never quotes a
 * component's content.
 */

// No .js extension: the web package consumes this subtree as raw TypeScript.
import {
  DecisionKind,
  DecisionResponseMode,
  type Decision,
  type DecisionResponse,
  type HarnessOrigin,
} from '../generated/output';

export const HARNESS_REGRESSION_PREFIX = 'harness-regression:';
export const HARNESS_ROLLBACK_OPTION_ID = 'rollback';
export const HARNESS_KEEP_OPTION_ID = 'keep';

const PERCENT = 100;

/** What the regression check found: friction change and the runs behind it. */
export interface RegressionSummary {
  /** (child − parent) / parent friction; positive is worse. */
  relativeChange: number;
  /** Runs on the regressed version. */
  runs: number;
  /** Runs on its parent. */
  parentRuns: number;
}

function percent(change: number): number {
  return Math.round(change * PERCENT);
}

export function regressionQuestionText(s: RegressionSummary, origin: HarnessOrigin): string {
  return (
    `The adopted learned harness (${origin}) has ${percent(s.relativeChange)}% more friction ` +
    `than the version before it, over ${s.runs} runs against ${s.parentRuns}. ` +
    'Roll it back to the previous version, or keep it?'
  );
}

/** The status reason an automatic rollback records. */
export function regressionReason(s: RegressionSummary): string {
  return `regressed: friction +${percent(s.relativeChange)}% vs parent over ${s.runs}/${s.parentRuns} runs`;
}

export function buildHarnessRegressionDecision(
  id: string,
  versionId: string,
  question: string
): Decision {
  return {
    id,
    kind: DecisionKind.HarnessRegression,
    responseMode: DecisionResponseMode.Async,
    title: 'The learned harness regressed',
    questions: [
      {
        id: `${HARNESS_REGRESSION_PREFIX}${versionId}`,
        header: 'Harness',
        question,
        multiSelect: false,
        allowCustom: false,
        options: [
          {
            id: HARNESS_ROLLBACK_OPTION_ID,
            label: 'Roll back',
            description: 'Return to the previous version for later features',
          },
          {
            id: HARNESS_KEEP_OPTION_ID,
            label: 'Keep',
            description: 'Keep this version; the regression stays visible on the Learning page',
          },
        ],
      },
    ],
  };
}

export interface RegressionVerdict {
  versionId: string;
  verdict: 'rollback' | 'keep';
}

/** Read the verdict from responses; undefined when they do not answer a regression. */
export function regressionVerdictFromResponses(
  responses: readonly DecisionResponse[]
): RegressionVerdict | undefined {
  const response = responses.find((r) => r.questionId.startsWith(HARNESS_REGRESSION_PREFIX));
  if (!response) return undefined;
  const versionId = response.questionId.slice(HARNESS_REGRESSION_PREFIX.length);
  if (response.optionIds.includes(HARNESS_ROLLBACK_OPTION_ID)) {
    return { versionId, verdict: 'rollback' };
  }
  if (response.optionIds.includes(HARNESS_KEEP_OPTION_ID)) return { versionId, verdict: 'keep' };
  return undefined;
}
