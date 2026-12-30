import type { Meta, StoryObj } from '@storybook/react';
import { SsoStatusCard } from './sso-status-card';
import { SsoStatusVariant } from './sso-status-variant';

const meta: Meta<typeof SsoStatusCard> = {
  title: 'Common/SsoStatusCard',
  component: SsoStatusCard,
  decorators: [
    (Story) => (
      <div className="flex min-h-[24rem] items-center justify-center p-6">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof SsoStatusCard>;

/** /auth/denied — signed in, but not in the required group. */
export const Denied: Story = { args: { variant: SsoStatusVariant.Denied } };

/** /auth/error — the sign-in could not be completed. */
export const Error: Story = { args: { variant: SsoStatusVariant.Error } };

/** The default page an operator sees most: a failed or expired sign-in attempt. */
export const Default: Story = { args: { variant: SsoStatusVariant.Error } };
