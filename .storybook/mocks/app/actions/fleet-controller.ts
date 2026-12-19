/** Storybook stand-ins for the fleet controller server actions (spec 155): every call succeeds. */

export const getFleetControllerSnapshot = async () => undefined;
export const performFleetControllerAction = async (..._args: unknown[]) => ({ ok: true as const });
