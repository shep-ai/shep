# Approval audit

Shep can approve a gate without you: a guardrail rule, an autonomous supervisor,
`shep fleet approve --low-risk`, or a gate you pre-approved (allow PRD / plan / merge,
which autopilot uses). The approval audit re-checks a sample of those approvals with an
independent auditor and tells you when it disagrees.

## Turning it on

```bash
shep settings flags enable approvalAudit
```

or Settings → Feature flags → Approval audit. With it off nothing is recorded.

## What gets audited

Every automatic merge and every autonomous supervisor approval, plus 20% of the rest
(Settings → Approval audit → Sample rate). At most 20 audits run a day; the daemon runs them
in the background and they never block the approved run.

## Choosing an auditor

The auditor sees only the request, the spec, the diff as it was approved, the gate metrics
and why the gate closed — never the implementing agent's conversation. Pick an **auditor
agent** different from the one that builds your features for the strongest check. If you set
none, Shep uses the same agent with a different catalogued model when there is one, and
otherwise only a fresh context with no tools: the same agent and model judging its own kind of
work. Every audit records which of the three it got, and `/audits` shows the mix.

## Reading the results

- `/audits` or `shep fleet audits` lists every audited approval; `shep fleet status` and the
  factory page show the disagreement rate.
- A **disagreement** on a feature that has not merged holds its automatic merge: the merge
  gate waits for you. You can still approve the merge.
- If the auditor proposes a stricter guardrail rule, you get an inbox decision: **Apply** or
  **Dismiss**. With the policy set to apply high-severity ones, Shep applies it and asks
  **Keep** or **Revert**. A proposal is only ever stricter than the rules it changes.
- `shep fleet audits ack|dismiss|apply|revert <id>` does the same from the terminal.
