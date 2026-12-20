import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HarnessVersionList } from '@/components/features/learning/harness-version-list';
import { HarnessVersionDetailView } from '@/components/features/learning/harness-version-detail';
import { LearningPageClient } from '@/components/features/learning/learning-page-client';
import {
  AUTO_ROLLED_BACK_DETAIL,
  KEPT_DETAIL,
  KEPT_HISTORY,
  REGRESSED_HISTORY,
  REPOSITORIES,
} from '@/components/features/learning/learning-fixtures';
import { learningHref } from '@/components/features/learning/learning-types';

const actions = vi.hoisted(() => ({
  adoptHarnessVersion: vi.fn(),
  rejectHarnessVersion: vi.fn(),
  rollbackHarness: vi.fn(),
  keepHarnessVersion: vi.fn(),
}));
vi.mock('@/app/actions/learning', () =>
  Object.fromEntries(
    Object.entries(actions).map(([name, fn]) => [name, (...a: unknown[]) => fn(...a)])
  )
);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('harness regression on the Learning page (spec 153)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(actions)) fn.mockResolvedValue({ ok: true });
  });

  it('marks a kept regression in the version list', () => {
    render(
      <HarnessVersionList
        versions={KEPT_HISTORY.versions}
        hrefFor={(id) => learningHref(KEPT_HISTORY.repositoryPath, id)}
      />
    );
    expect(screen.getByTestId('version-regressed')).toBeInTheDocument();
    expect(screen.getByTestId('version-kept')).toHaveTextContent('kept');
  });

  it('says who kept a regressed version and when', () => {
    render(<HarnessVersionDetailView detail={KEPT_DETAIL} onAdopt={vi.fn()} onReject={vi.fn()} />);
    expect(screen.getByTestId('harness-kept')).toHaveTextContent('user:web');
  });

  it('shows why a version was rolled back automatically', () => {
    render(
      <HarnessVersionDetailView
        detail={AUTO_ROLLED_BACK_DETAIL}
        onAdopt={vi.fn()}
        onReject={vi.fn()}
      />
    );
    expect(screen.getByTestId('harness-version-detail')).toHaveTextContent('friction +32%');
  });

  it('offers Keep beside Roll back for a regressed current version', async () => {
    render(<LearningPageClient repositories={REPOSITORIES} history={REGRESSED_HISTORY} />);
    expect(screen.getByTestId('learning-rollback')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('learning-keep'));
    expect(actions.keepHarnessVersion).toHaveBeenCalledWith(REGRESSED_HISTORY.repositoryPath);
  });

  it('offers no Keep once the regression is kept', () => {
    render(<LearningPageClient repositories={REPOSITORIES} history={KEPT_HISTORY} />);
    expect(screen.queryByTestId('learning-keep')).toBeNull();
  });
});
