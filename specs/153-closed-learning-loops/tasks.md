## Summary

Foundation (task-1) first; the calibration track (tasks 2-6) and the
regression track (tasks 7-13) are independent after it; docs (task-14) and
verification (task-15) close the feature.

## Acceptance Checklist

- [ ] Calibrated line and score, raw and calibrated shown everywhere
- [ ] No calibration below the floor, with the switch off, or with `outcomes` off
- [ ] Stored estimates never rewritten
- [ ] Policy-adopted regressed version rolled back automatically
- [ ] Person-adopted regressed version gets exactly one inbox decision
- [ ] Decision settled by every path that decides it
- [ ] Web, CLI and TUI parity for Roll back / Keep
- [ ] Docs updated; full local verification green
