'use client';

/**
 * Sidebar-footer account menu for single sign-on (spec 156): who is signed
 * in and a Sign out button. Sign out is a plain form POST, so the browser
 * follows the route's redirect to the provider's logout page.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogOut } from 'lucide-react';
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useSsoAccount } from '@/hooks/sso-account-context';
import { AUTH_LOGOUT_PATH } from '@/lib/auth-paths';

export interface SsoAccountMenuProps {
  /** Display name from the provider; null shows a generic "Signed in". */
  name: string | null;
  /** Icon-only, for the collapsed sidebar. */
  collapsed?: boolean;
  /** Start in the signing-out state (stories). */
  signingOut?: boolean;
}

export function SsoAccountMenu({
  name,
  collapsed = false,
  signingOut = false,
}: SsoAccountMenuProps) {
  const { t } = useTranslation('web');
  const [pending, setPending] = useState(signingOut);
  const label = name ? t('sso.signedInAs', { name }) : t('sso.signedIn');
  const signOut = pending ? t('sso.signingOut') : t('sso.signOut');

  return (
    <SidebarMenuItem>
      <form
        method="post"
        action={AUTH_LOGOUT_PATH}
        onSubmit={() => setPending(true)}
        className="flex items-center gap-1"
      >
        {!collapsed && (
          <span
            className="text-muted-foreground min-w-0 flex-1 truncate px-2 text-xs"
            title={label}
          >
            {label}
          </span>
        )}
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarMenuButton
                type="submit"
                className="w-auto flex-none"
                disabled={pending}
                aria-label={t('sso.signOut')}
              >
                <LogOut className="h-4 w-4" />
              </SidebarMenuButton>
            </TooltipTrigger>
            <TooltipContent side="top">{signOut}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </form>
    </SidebarMenuItem>
  );
}

/** The menu for the signed-in account; renders nothing while SSO is off. */
export function SsoAccountMenuSlot({ collapsed = false }: { collapsed?: boolean }) {
  const account = useSsoAccount();
  if (!account) return null;
  return <SsoAccountMenu name={account.name} collapsed={collapsed} />;
}
