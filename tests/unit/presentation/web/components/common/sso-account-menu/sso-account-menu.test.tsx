/**
 * SsoAccountMenu (spec 156): the signed-in name and a Sign out form POST,
 * shown only while single sign-on is on.
 */

import { describe, it, expect } from 'vitest';
import type { ReactNode } from 'react';
import { fireEvent, render as renderPlain, screen } from '@testing-library/react';
import { SidebarMenu, SidebarProvider } from '@/components/ui/sidebar';
import { SsoAccountMenu, SsoAccountMenuSlot } from '@/components/common/sso-account-menu';
import { SsoAccountProvider } from '@/hooks/sso-account-context';

/** The menu lives in the sidebar footer's menu list. */
function render(ui: ReactNode) {
  return renderPlain(
    <SidebarProvider>
      <SidebarMenu>{ui}</SidebarMenu>
    </SidebarProvider>
  );
}

describe('SsoAccountMenu', () => {
  it('names the signed-in user', () => {
    render(<SsoAccountMenu name="Alice Admin" />);

    expect(screen.getByText('Signed in as Alice Admin')).toBeInTheDocument();
  });

  it('says only "Signed in" when the provider sent no name', () => {
    render(<SsoAccountMenu name={null} />);

    expect(screen.getByText('Signed in')).toBeInTheDocument();
  });

  it('signs out with a form POST to the logout route', () => {
    render(<SsoAccountMenu name="Alice" />);

    const button = screen.getByRole('button', { name: 'Sign out' });
    const form = button.closest('form');
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('action', '/api/auth/logout');
    expect(button).toHaveAttribute('type', 'submit');
  });

  it('disables the button while signing out', () => {
    render(<SsoAccountMenu name="Alice" />);
    const button = screen.getByRole('button', { name: 'Sign out' });
    const form = button.closest('form');
    if (!form) throw new Error('no form');
    form.addEventListener('submit', (event) => event.preventDefault());

    fireEvent.submit(form);

    expect(button).toBeDisabled();
  });

  it('hides the name in the collapsed sidebar but keeps Sign out', () => {
    render(<SsoAccountMenu name="Alice" collapsed />);

    expect(screen.queryByText('Signed in as Alice')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });
});

describe('SsoAccountMenuSlot', () => {
  it('renders nothing while SSO is off', () => {
    const { container } = renderPlain(<SsoAccountMenuSlot />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders the menu for the signed-in account', () => {
    render(
      <SsoAccountProvider account={{ name: 'Alice' }}>
        <SsoAccountMenuSlot />
      </SsoAccountProvider>
    );

    expect(screen.getByText('Signed in as Alice')).toBeInTheDocument();
  });
});
