## Summary

Opt-in OpenID Connect SSO for the web control center, configured by environment variables, with
an optional required group. Delivered as 15 tasks across 6 phases: foundation, pure building
blocks, the guard, the sign-in flow, the UI, and verification and docs.

## Acceptance Checklist

Before marking feature complete:

- [ ] All tasks completed
- [ ] Tests passing (`pnpm test:unit && pnpm test:int`, plus the SSO e2e)
- [ ] Linting clean (`pnpm lint`, `pnpm format:check`)
- [ ] Types valid (`pnpm typecheck`)
- [ ] TypeSpec compiles and generated output is committed (`pnpm generate`)
- [ ] Builds (`pnpm build`, `pnpm build:web:prod`, `pnpm build:storybook`)
- [ ] Every spec success criterion checked off with the test that proves it
- [ ] PR created and reviewed

---

_Task details are in the tasks[] array of tasks.yaml_
