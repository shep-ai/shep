import type { Meta, StoryObj } from '@storybook/react';
import { HarnessVersionTrend } from '@shepai/core/domain/generated/output';
import { HarnessVersionList } from './harness-version-list';
import { CANDIDATE, HISTORY, KEPT_HISTORY, REGRESSED_HISTORY } from './learning-fixtures';
import { learningHref } from './learning-types';

const meta: Meta<typeof HarnessVersionList> = {
  title: 'Features/Learning/HarnessVersionList',
  component: HarnessVersionList,
  tags: ['autodocs'],
  args: { hrefFor: (id: string) => learningHref('/Users/dev/shop', id) },
};

export default meta;
type Story = StoryObj<typeof HarnessVersionList>;

/** A candidate waiting, the adopted version (improved) and an older regressed one. */
export const Default: Story = {
  args: { versions: HISTORY.versions, selectedId: CANDIDATE.id },
};

/** No version learned yet. */
export const Empty: Story = { args: { versions: [] } };

/** The adopted version is doing worse than its parent: the regression flag shows. */
export const Regressed: Story = {
  args: {
    versions: HISTORY.versions.map((v) => ({ ...v, trend: HarnessVersionTrend.Regressed })),
  },
};

/** Versions without outcome data yet ("loading" metrics: not enough runs). */
export const Loading: Story = {
  args: {
    versions: HISTORY.versions.map((v) => ({
      ...v,
      metrics: { ...v.metrics, count: 0 },
      trend: HarnessVersionTrend.InsufficientData,
    })),
  },
};

/** Spec 153: the adopted version regressed and waits for Roll back / Keep. */
export const RegressedCurrent: Story = { args: { versions: REGRESSED_HISTORY.versions } };

/** Spec 153: a person kept the regressed version. */
export const Kept: Story = { args: { versions: KEPT_HISTORY.versions } };
