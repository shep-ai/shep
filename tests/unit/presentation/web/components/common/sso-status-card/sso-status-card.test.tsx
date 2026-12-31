/**
 * SsoStatusCard (spec 156): the denied and error pages' content.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SsoStatusCard, SsoStatusVariant } from '@/components/common/sso-status-card';

describe('SsoStatusCard', () => {
  it('explains a denied sign-in and offers another account', () => {
    render(<SsoStatusCard variant={SsoStatusVariant.Denied} />);

    expect(screen.getByRole('heading', { name: 'Access not granted' })).toBeInTheDocument();
    expect(screen.getByText(/not allowed to use this Shep control center/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with another account' })).toHaveAttribute(
      'href',
      '/api/auth/login'
    );
  });

  it('explains a failed sign-in and offers a retry', () => {
    render(<SsoStatusCard variant={SsoStatusVariant.Error} />);

    expect(
      screen.getByRole('heading', { name: 'Sign-in could not be completed' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute(
      'href',
      '/api/auth/login'
    );
  });
});
