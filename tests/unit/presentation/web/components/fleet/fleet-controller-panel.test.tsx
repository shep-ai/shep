/**
 * FleetControllerPanel (spec 155): every state, and every button comes from
 * the core action list and calls back with its item.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FleetControllerPanel } from '@/components/fleet/fleet-controller-panel';
import { FleetControllerBadge } from '@/components/fleet/fleet-controller-badge';
import {
  ADVISORY_WITH_PROPOSALS,
  AUTONOMOUS_WITH_HOLDS,
} from '@/components/fleet/fleet-controller-fixtures';
import { FleetControllerAction } from '@shepai/core/domain/generated/output';

describe('FleetControllerPanel', () => {
  it('shows the mode, the next-up order with value hints and the proposals', () => {
    render(<FleetControllerPanel snapshot={ADVISORY_WITH_PROPOSALS} onAction={vi.fn()} />);
    expect(screen.getByText('Mode: Advisory')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-controller-queue-f-login')).toHaveTextContent(
      '1. Fix login redirect (priority Urgent, score 4.25)'
    );
    expect(
      screen.getAllByText('The urgent login fix should start before the charts.').length
    ).toBeGreaterThan(0);
  });

  it('calls back with the action item for apply and mode switch', async () => {
    const onAction = vi.fn();
    render(<FleetControllerPanel snapshot={ADVISORY_WITH_PROPOSALS} onAction={onAction} />);
    await userEvent.click(screen.getByTestId('fleet-controller-apply_proposal-prop-1'));
    await userEvent.click(screen.getByTestId('fleet-controller-switch_to_autonomous'));
    expect(onAction).toHaveBeenNthCalledWith(1, {
      action: FleetControllerAction.ApplyProposal,
      targetId: 'prop-1',
    });
    expect(onAction).toHaveBeenNthCalledWith(2, {
      action: FleetControllerAction.SwitchToAutonomous,
    });
  });

  it('lists holds with Lift, marks held features and offers Clear plan', async () => {
    const onAction = vi.fn();
    render(<FleetControllerPanel snapshot={AUTONOMOUS_WITH_HOLDS} onAction={onAction} />);
    expect(screen.getByTestId('fleet-controller-queue-f-codex')).toHaveTextContent('held');
    expect(screen.getByText(/codex-cli/, { selector: 'span' })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('fleet-controller-lift_hold-hold-1'));
    await userEvent.click(screen.getByTestId('fleet-controller-clear_plan-dec-plan'));
    expect(onAction).toHaveBeenCalledWith({
      action: FleetControllerAction.LiftHold,
      targetId: 'hold-1',
    });
    expect(onAction).toHaveBeenCalledWith({
      action: FleetControllerAction.ClearPlan,
      targetId: 'dec-plan',
    });
  });

  it('disables only the action in flight', () => {
    render(
      <FleetControllerPanel
        snapshot={AUTONOMOUS_WITH_HOLDS}
        pending="lift_hold:hold-1"
        onAction={vi.fn()}
      />
    );
    expect(screen.getByTestId('fleet-controller-lift_hold-hold-1')).toBeDisabled();
    expect(screen.getByTestId('fleet-controller-switch_to_advisory')).toBeEnabled();
  });

  it('shows loading and error states, and nothing without a snapshot', () => {
    const { rerender, container } = render(<FleetControllerPanel loading onAction={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    rerender(<FleetControllerPanel error="locked" onAction={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('locked');
    rerender(<FleetControllerPanel onAction={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('FleetControllerBadge', () => {
  it('summarises mode, holds and proposals, and renders nothing with the flag off', () => {
    const { rerender, container } = render(
      <FleetControllerBadge snapshot={AUTONOMOUS_WITH_HOLDS} />
    );
    expect(screen.getByTestId('fleet-controller-badge')).toHaveTextContent(
      'Controller: Autonomous · 1 holds · 0 proposals'
    );
    rerender(<FleetControllerBadge snapshot={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
