import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetControllerSection } from './fleet-controller-section';
import { ADVISORY_WITH_PROPOSALS, AUTONOMOUS_WITH_HOLDS } from './fleet-controller-fixtures';

const meta: Meta<typeof FleetControllerSection> = {
  title: 'Fleet/FleetControllerSection',
  component: FleetControllerSection,
  args: { onChanged: fn() },
  decorators: [(Story) => <div className="max-w-md">{Story()}</div>],
};
export default meta;

type Story = StoryObj<typeof FleetControllerSection>;

export const Advisory: Story = { args: { snapshot: ADVISORY_WITH_PROPOSALS } };
export const Autonomous: Story = { args: { snapshot: AUTONOMOUS_WITH_HOLDS } };
export const Loading: Story = { args: { loading: true } };
export const FlagOff: Story = { args: { snapshot: undefined } };
