## Summary

Bounded, agent-owned whole-fleet control (VSM S3) — 13 tasks across 7 phases. The safety core
(bounds, ordering, validation) is pure and tested first; the only hot-path change is one injected
policy in the capacity drain, regression-locked to FIFO when the flag is off.

## Acceptance Checklist

Before marking feature complete:

- [ ] All tasks completed
- [ ] Flag off is byte-identical (drain order and zero controller reads asserted)
- [ ] Controller cannot resume pauses, change limits or approve gates (architecture test)
- [ ] Starvation bounds and hold caps proven by domain tests
- [ ] CLI, web and TUI offer the same actions
- [ ] All nine locales updated
- [ ] Local CI sequence green and spec validator passes
