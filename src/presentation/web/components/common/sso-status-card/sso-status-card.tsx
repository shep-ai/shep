'use client';

/**
 * The /auth/denied and /auth/error page content (spec 156). Rendered without
 * a session, so it shows no data: the denied page never names the required
 * group, and neither page shows who tried to sign in.
 */

import { useTranslation } from 'react-i18next';
import { CircleAlert, ShieldX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { AUTH_LOGIN_PATH } from '@/lib/auth-paths';

export const SsoStatusVariant = {
  /** Signed in at the provider, but not in the required group. */
  Denied: 'denied',
  /** The sign-in could not be completed. */
  Error: 'error',
} as const;

export type SsoStatusVariant = (typeof SsoStatusVariant)[keyof typeof SsoStatusVariant];

export interface SsoStatusCardProps {
  variant: SsoStatusVariant;
}

export function SsoStatusCard({ variant }: SsoStatusCardProps) {
  const { t } = useTranslation('web');
  const denied = variant === SsoStatusVariant.Denied;
  const Icon = denied ? ShieldX : CircleAlert;

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <Icon className="text-destructive mb-2 h-8 w-8" aria-hidden />
        <CardTitle>
          <h1>{denied ? t('sso.deniedTitle') : t('sso.errorTitle')}</h1>
        </CardTitle>
        <CardDescription>{denied ? t('sso.deniedBody') : t('sso.errorBody')}</CardDescription>
      </CardHeader>
      {denied ? (
        <CardContent className="text-muted-foreground text-sm">{t('sso.deniedHint')}</CardContent>
      ) : null}
      <CardFooter>
        <Button asChild>
          {/* A route handler, not a page: a full navigation, never a client transition. */}
          <a href={AUTH_LOGIN_PATH}>
            {denied ? t('sso.signInWithAnotherAccount') : t('sso.retry')}
          </a>
        </Button>
      </CardFooter>
    </Card>
  );
}
