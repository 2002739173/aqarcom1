# Tender lifecycle: operational guide

This guide complements the lifecycle overview in the backend README. It describes the implementation in `../jobs/scheduler.js`, `../services/lifecycle.service.js` and `../services/evaluation/` without changing its behavior.

## Closing and recovery

| Trigger | Selection / guard | Behavior |
| --- | --- | --- |
| Scheduled tick | `open` and `deadline <= server time`, up to 200 records per tick | Counts non-withdrawn bids and attempts a conditional close. |
| Tender detail or expired bid operation | `closeIfDue(tenderId)` finds an overdue open tender | Attempts the same close without waiting for the next tick. |
| Recovery pass | `evaluating` and `closedAt` at least two minutes old, up to 50 records per tick | Re-runs evaluation and replaces existing evaluation results. |

The scheduler defaults to `* * * * *`; override with `CLOSE_TENDERS_CRON`. `SCHEDULER_ENABLED=false` disables scheduled ticks, not lazy closing. Its `running` flag prevents overlapping ticks within the same process.

The close operation counts bids with `isWithdrawn: false`, then conditionally updates the tender only if it is still open and due. It records `closedAt` and the closing price/duration weights in `frozenWeights`. A failed conditional update returns `null` (for example, another caller closed the tender or extended its deadline). No active bids leads to `closed_no_bids` and an owner notification; otherwise the tender enters `evaluating`.

## Evaluation and awarding

1. Evaluation loads non-withdrawn bids and uses the closing weights when present, otherwise the current tender weights.
2. The remote engine receives bid IDs, prices, durations and submission times at `/v1/evaluate`. A remote error or timeout invokes the JavaScript fallback; the actual engine and, when applicable, a bounded fallback reason are recorded.
3. The evaluator uses `env.shortlistSize` (currently five). Existing `EvaluationResult` rows for the tender are deleted before inserting the ranked results. A conditional transition from `evaluating` to `shortlist_ready` records the engine, evaluation time and number of bids considered; successful transition triggers an owner notification.
4. `GET /api/v1/tenders/:id/shortlist` is restricted to the owner or an administrator. Draft and open tenders return `SHORTLIST_NOT_READY`. The client should check `status` before treating returned results as final; the service does not reject every intermediate state.
5. `POST /api/v1/tenders/:id/award` requires the project owner, a tender in `shortlist_ready`, and a `bidId` present in its evaluation results. The conditional update records `awardedBid` and `awardedAt`. The selected bid receives `won`, other non-withdrawn bids receive `lost`, and the contractors are notified.

## Diagnostics and safe verification

Use a disposable development database and test accounts, never production data. The following are suggested manual checks, not a record of executed tests.

- Close an overdue tender with no active bids: expect `closed_no_bids`, no ranking step, and an owner notification.
- Close an overdue tender with active bids: expect `shortlist_ready`, ranked results, stored weights and engine metadata. Withdrawn bids should be excluded.
- Temporarily stop the scoring service in development: expect fallback results and a warning in server logs; restore the service afterward.
- In an isolated test fixture with an `evaluating` tender whose `closedAt` is over two minutes old, allow a scheduled tick: expect the evaluation to be retried. Inspect the persisted results and tender status.
- Attempt to award a bid outside the shortlist: expect `BID_NOT_SHORTLISTED`. Attempt another award after a successful award: expect `TENDER_ALREADY_AWARDED`.

The scheduler logs `closed` and `recovered` as the lengths of the selected batches, not counts of verified successful transitions. Inspect individual errors (`closing tender ... failed`, `re-evaluating tender ... failed`) and persisted states when diagnosing failures.

Conditional state updates protect the individual tender transitions, but ranking-row replacement, bid outcome updates and notifications are separate database operations, not one transaction. The process-local scheduler guard is not a distributed lock. Do not infer exactly-once execution or automatic repair of all partial award failures from the status guards alone. The recovery pass specifically targets old `evaluating` tenders.
