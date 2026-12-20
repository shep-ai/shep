/**
 * FleetStatusBar — unit tests (spec 111).
 *
 * The bar is the operator's whole view of a large fleet, so the contract that
 * matters is: report the exception count, stay quiet about zeros, and never
 * render a stale number while loading.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FleetStatusBar, fleetBreakerAction } from '@/components/fleet/fleet-status-bar';
import type { FleetStatusCounts } from '@shepai/core/domain/generated/output';
import { FleetBreakerTrigger } from '@shepai/core/domain/generated/output';

const COUNTS: FleetStatusCounts = {
  total: 52,
  cruising: 42,
  queued: 5,
  attentionNeeded: 3,
  failed: 2,
  waitingApproval: 3,
  blockedQuestions: 1,
};

describe('FleetStatusBar', () => {
  it('renders every count for a mixed fleet', () => {
    render(<FleetStatusBar counts={COUNTS} />);

    expect(screen.getByTestId('fleet-status-bar')).toHaveAttribute('data-state', 'ready');
    expect(screen.getByTestId('fleet-count-cruising')).toHaveTextContent('42');
    expect(screen.getByTestId('fleet-count-queued')).toHaveTextContent('5');
    expect(screen.getByTestId('fleet-count-attention')).toHaveTextContent('3');
    expect(screen.getByTestId('fleet-count-failed')).toHaveTextContent('2');
  });

  it('shows the circuit breaker badge only when tripped', () => {
    const { rerender } = render(<FleetStatusBar counts={COUNTS} />);
    expect(screen.queryByTestId('fleet-circuit-breaker')).not.toBeInTheDocument();

    rerender(<FleetStatusBar counts={COUNTS} circuitBreakerTripped circuitBreakerReason="4/4" />);
    expect(screen.getByTestId('fleet-circuit-breaker')).toHaveTextContent('breaker tripped');
  });

  it('states that the fleet is empty rather than showing zeroes', () => {
    render(
      <FleetStatusBar
        counts={{ ...COUNTS, total: 0, cruising: 0, queued: 0, attentionNeeded: 0, failed: 0 }}
      />
    );

    expect(screen.getByTestId('fleet-status-bar')).toHaveAttribute('data-state', 'empty');
    expect(screen.getByTestId('fleet-status-bar')).toHaveTextContent('No active features');
  });

  it('replaces the counts with a busy placeholder while loading', () => {
    render(<FleetStatusBar state="loading" counts={COUNTS} />);

    const bar = screen.getByTestId('fleet-status-bar');
    expect(bar).toHaveAttribute('data-state', 'loading');
    expect(bar).toHaveAttribute('aria-busy', 'true');
    // Loading must not leak a stale number.
    expect(bar).not.toHaveTextContent('42');
  });

  it('offers a retry when the fleet could not be read', async () => {
    const onRetry = vi.fn();
    render(<FleetStatusBar state="error" errorMessage="container unavailable" onRetry={onRetry} />);

    expect(screen.getByTestId('fleet-status-bar')).toHaveAttribute('data-state', 'error');
    expect(screen.getByText(/container unavailable/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('opens triage from the bar and labels the button with the attention count', async () => {
    const onOpenTriage = vi.fn();
    render(<FleetStatusBar counts={COUNTS} onOpenTriage={onOpenTriage} />);

    const button = screen.getByTestId('fleet-open-triage');
    expect(button).toHaveTextContent('Triage (3)');

    await userEvent.click(button);
    expect(onOpenTriage).toHaveBeenCalledTimes(1);
  });

  it('omits the triage control when the host supplies no handler', () => {
    render(<FleetStatusBar counts={COUNTS} />);
    expect(screen.queryByTestId('fleet-open-triage')).not.toBeInTheDocument();
  });

  /* ---------------------------------------------------------------- */
  /*  Paused admission queue                                           */
  /* ---------------------------------------------------------------- */

  describe('when the admission queue is paused', () => {
    const PAUSE = {
      pausedAt: '2026-10-21T08:00:00.000Z',
      reason: 'Circuit breaker tripped: 4 consecutive failures',
    };

    it('says so, with the reason, only while a pause is in force', () => {
      const { rerender } = render(<FleetStatusBar counts={COUNTS} />);
      expect(screen.queryByTestId('fleet-queue-paused')).not.toBeInTheDocument();

      rerender(<FleetStatusBar counts={COUNTS} queuePause={PAUSE} />);
      const badge = screen.getByTestId('fleet-queue-paused');
      expect(badge).toHaveTextContent('queue paused');
      expect(badge).toHaveAttribute('title', expect.stringContaining('4 consecutive failures'));
    });

    it('releases the queue from the bar', async () => {
      const onResumeQueue = vi.fn();
      render(<FleetStatusBar counts={COUNTS} queuePause={PAUSE} onResumeQueue={onResumeQueue} />);

      await userEvent.click(screen.getByTestId('fleet-resume-queue'));
      expect(onResumeQueue).toHaveBeenCalledTimes(1);
    });

    it('disables Resume while the release is in flight', () => {
      render(
        <FleetStatusBar counts={COUNTS} queuePause={PAUSE} onResumeQueue={vi.fn()} resumingQueue />
      );

      const button = screen.getByTestId('fleet-resume-queue');
      expect(button).toBeDisabled();
      expect(button).toHaveTextContent('Resuming…');
    });

    it('still shows the pause, and Resume, when no feature is active', () => {
      // An empty fleet is exactly when the pause matters: the next feature the
      // user starts will silently queue behind it.
      render(
        <FleetStatusBar
          counts={{ ...COUNTS, total: 0, cruising: 0, queued: 0, attentionNeeded: 0, failed: 0 }}
          queuePause={PAUSE}
          onResumeQueue={vi.fn()}
        />
      );

      expect(screen.getByTestId('fleet-status-bar')).toHaveAttribute('data-state', 'empty');
      expect(screen.getByTestId('fleet-queue-paused')).toBeInTheDocument();
      expect(screen.getByTestId('fleet-resume-queue')).toBeInTheDocument();
    });

    it('shows the pause without a Resume control when the host supplies no handler', () => {
      render(<FleetStatusBar counts={COUNTS} queuePause={PAUSE} />);

      expect(screen.getByTestId('fleet-queue-paused')).toBeInTheDocument();
      expect(screen.queryByTestId('fleet-resume-queue')).not.toBeInTheDocument();
    });
  });

  describe('the recorded breaker trip (spec 152)', () => {
    const NOW = new Date('2026-12-15T12:00:00.000Z');
    const TRIP = {
      trippedAt: '2026-12-15T11:55:00.000Z',
      reason: 'Consecutive failure threshold reached (4/4 runs failed in the last 15m)',
      trigger: FleetBreakerTrigger.ConsecutiveFailures,
    };
    const PAUSED = { pausedAt: TRIP.trippedAt, reason: TRIP.reason };

    it('shows when it tripped, with the reason', () => {
      render(<FleetStatusBar counts={COUNTS} breakerTrip={TRIP} now={NOW} />);

      const badge = screen.getByTestId('fleet-breaker-trip');
      expect(badge).toHaveTextContent('breaker tripped 5m ago');
      expect(badge).toHaveAttribute('title', expect.stringContaining('Consecutive failure'));
    });

    it('shows one breaker badge when the live state and the recorded trip agree', () => {
      render(<FleetStatusBar counts={COUNTS} circuitBreakerTripped breakerTrip={TRIP} now={NOW} />);

      expect(screen.queryByTestId('fleet-circuit-breaker')).not.toBeInTheDocument();
      expect(screen.getByTestId('fleet-breaker-trip')).toHaveTextContent('breaker tripped 5m ago');
    });

    it('offers Acknowledge for an open trip when the queue is not paused', async () => {
      const onResumeQueue = vi.fn();
      render(
        <FleetStatusBar
          counts={COUNTS}
          breakerTrip={TRIP}
          now={NOW}
          onResumeQueue={onResumeQueue}
        />
      );

      await userEvent.click(screen.getByTestId('fleet-acknowledge-trip'));

      expect(onResumeQueue).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('fleet-resume-queue')).not.toBeInTheDocument();
    });

    it('offers only Resume while the trip also paused the queue', () => {
      render(
        <FleetStatusBar
          counts={COUNTS}
          breakerTrip={TRIP}
          queuePause={PAUSED}
          now={NOW}
          onResumeQueue={vi.fn()}
        />
      );

      expect(screen.getByTestId('fleet-resume-queue')).toBeInTheDocument();
      expect(screen.queryByTestId('fleet-acknowledge-trip')).not.toBeInTheDocument();
    });

    it('shows the trip and Acknowledge on an empty fleet too', () => {
      render(
        <FleetStatusBar
          counts={{ ...COUNTS, total: 0 }}
          breakerTrip={TRIP}
          now={NOW}
          onResumeQueue={vi.fn()}
        />
      );

      expect(screen.getByTestId('fleet-breaker-trip')).toBeInTheDocument();
      expect(screen.getByTestId('fleet-acknowledge-trip')).toBeInTheDocument();
    });
  });
});

describe('fleetBreakerAction', () => {
  const TRIP = {
    trippedAt: '2026-12-15T11:55:00.000Z',
    reason: 'r',
    trigger: FleetBreakerTrigger.ConsecutiveFailures,
  };
  const PAUSED = { pausedAt: TRIP.trippedAt, reason: 'r' };

  it('resumes a paused queue, acknowledges an unpaused trip, and otherwise offers nothing', () => {
    expect(fleetBreakerAction(PAUSED, TRIP)).toBe('resume');
    expect(fleetBreakerAction(PAUSED, undefined)).toBe('resume');
    expect(fleetBreakerAction(undefined, TRIP)).toBe('acknowledge');
    expect(fleetBreakerAction(undefined, undefined)).toBeNull();
  });
});
