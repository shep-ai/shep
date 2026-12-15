## Summary

Independent audit (S3*) of approvals made without a person — 16 tasks across 6
phases: foundation (1–3), pure rules (4–5), capture (6–7), audit run and return
paths (8–12), surfaces (13–15), docs (16).

## Acceptance Checklist

Before marking feature complete:

- [ ] All tasks completed
- [ ] Flag off is byte-identical: no rows, no prompts, no UI
- [ ] Each of the four automatic-approval paths records exactly one subject
- [ ] No transcript can reach the auditor; tools and MCP are off
- [ ] Disagree on an unmerged feature opens its merge gate; a person can still merge
- [ ] Only monotonic tightenings are filed or applied; Revert is exact
- [ ] CLI and web offer the same audit actions
- [ ] `pnpm validate`, `pnpm test:unit`, `pnpm test:int`, `pnpm build`, `pnpm build:storybook` and the audits e2e pass
