# Fleet controller

The fleet controller lets an agent manage the fleet within hard limits: start the most valuable
queued work first, hold an agent type or repository that keeps failing for a while, and retry
crashed runs. Design: [architecture](../architecture/fleet-controller.md).

## Turn it on

```bash
shep settings flags enable fleetController
```

It starts in **Advisory** mode: it only proposes. To let it act:

```bash
shep fleet controller set --mode autonomous
```

## Read what it decided

```bash
shep fleet controller
```

shows the mode, the next-up order (with priority and opportunity score when known), active
holds, proposals waiting for you and recent decisions with their rationale.
`shep fleet controller decisions --limit 50` lists more. In the web UI open the fleet drawer;
in the TUI press `m`.

## Override it

```bash
shep fleet controller apply <proposal-id>
shep fleet controller lift <hold-id>
shep fleet controller clear-plan
```

Ids can be shortened to the 8 characters shown. A lifted scope is not held again until it fails
again.

## Tune the limits

```bash
shep fleet controller set --max-shift 2 --max-wait 60 --hold-max 30 --retries-per-tick 1
```

| Option | Bound | Range |
| --- | --- | --- |
| `--interval` | Minutes between decisions | 1–60 |
| `--max-shift` | Places a feature can move back | 0–10 |
| `--max-wait` | Minutes after which a feature goes first | 10–1440 |
| `--hold-min-failures`, `--hold-min-sample`, `--hold-rate` | When a scope may be held | 1–20, 1–50, 1–100% |
| `--hold-max` | Longest hold in minutes | 5–240 |
| `--retries-per-tick`, `--retries-per-run` | Retry budgets | 0–10, 0–3 |

The controller never pauses or resumes the whole fleet, never changes your parallel limit and
never approves a gate.
