/** Storybook stand-ins for the /audits server actions: every call succeeds. */

const ok = async (..._args: unknown[]) => ({ ok: true as const });

export const resolveApprovalAudit = ok;
export const runApprovalAudit = ok;
