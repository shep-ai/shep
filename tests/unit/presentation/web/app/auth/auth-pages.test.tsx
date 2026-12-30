/**
 * /auth/denied and /auth/error (spec 156) render without any data or session.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import DeniedPage from '../../../../../../src/presentation/web/app/auth/denied/page';
import ErrorPage from '../../../../../../src/presentation/web/app/auth/error/page';

describe('auth pages', () => {
  it('renders the denied page', () => {
    render(<DeniedPage />);

    expect(screen.getByRole('heading', { name: 'Access not granted' })).toBeInTheDocument();
  });

  it('renders the error page', () => {
    render(<ErrorPage />);

    expect(
      screen.getByRole('heading', { name: 'Sign-in could not be completed' })
    ).toBeInTheDocument();
  });
});
