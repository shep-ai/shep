import type { Meta, StoryObj, Decorator } from '@storybook/react';
import { SidebarMenu, SidebarProvider } from '@/components/ui/sidebar';
import { SsoAccountProvider } from '@/hooks/sso-account-context';
import { SsoAccountMenu, SsoAccountMenuSlot } from './sso-account-menu';

const inSidebarFooter: Decorator = (Story) => (
  <SidebarProvider>
    <div className="w-64 border-t p-2">
      <SidebarMenu>
        <Story />
      </SidebarMenu>
    </div>
  </SidebarProvider>
);

const meta: Meta<typeof SsoAccountMenu> = {
  title: 'Common/SsoAccountMenu',
  component: SsoAccountMenu,
  decorators: [inSidebarFooter],
  args: { name: 'Alice Admin' },
};

export default meta;
type Story = StoryObj<typeof SsoAccountMenu>;

export const Default: Story = {};

/** The provider sent no name, preferred_username or email. */
export const Unnamed: Story = { args: { name: null } };

export const LongName: Story = {
  args: { name: 'Alexandra Maximiliane von Langnamen-Mustermann' },
};

export const Collapsed: Story = { args: { collapsed: true } };

/** After Sign out was pressed, while the browser leaves for the provider. */
export const Loading: Story = { args: { signingOut: true } };

/** What the sidebar renders while SSO is off: nothing. */
export const SsoOff: Story = { render: () => <SsoAccountMenuSlot /> };

/** What the sidebar renders while SSO is on. */
export const SsoOn: Story = {
  render: () => (
    <SsoAccountProvider account={{ name: 'Alice Admin' }}>
      <SsoAccountMenuSlot />
    </SsoAccountProvider>
  ),
};
