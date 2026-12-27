# Administration operations

This guide describes the existing `admin.routes.js` and `admin.service.js` implementation. All routes below are relative to `/api/v1/admin` and require authentication and the admin role.

## Account decisions

| Action | Allowed current state | Result | Reason required |
| --- | --- | --- | --- |
| approve | pending, rejected | active | No |
| reject | pending | rejected | Yes |
| suspend | active, pending | suspended | Yes |
| reactivate | suspended | active | No |

Use `POST /users/:id/:action` with a JSON body containing `reason` when required. The service rejects attempts to change an administrator's status. It uses a conditional update on the current state; a competing decision can return `409 INVALID_TRANSITION`. Rejection and suspension revoke outstanding refresh tokens. Each successful decision records an audit entry and sends a notification. The legacy `POST /users/:id/status` maps the boolean `suspend` to suspend or reactivate.

## Role changes and account inspection

`POST /users/:id/role` requires a registrable role and a nonblank reason. Changing to or from admin is prohibited, and selecting the existing role is rejected. The implementation updates the role and review metadata, clears engineering verification when the new role is not contractor, revokes refresh tokens, records the decision and notifies the user. It does not itself change account status; do not assume that role changes automatically put accounts back into pending approval.

`GET /users` supports role, status, verification status and literal case-insensitive text search over name, email and company name. `GET /users/:id` includes property, tender and bid counts, latest verification request, up to 20 recent moderation records and up to 10 recent login attempts.

## Content moderation

Use `POST /properties/:id/moderate` or `POST /tenders/:id/moderate` with action `hide`, `delete` or `restore` and a nonblank reason. These operations preserve the record. Properties use the `status` field; tenders use `visibility`, independently of their lifecycle status. Property deletion also records deletion time and administrator. The service saves moderation metadata, writes a moderation log and notifies the owner. History endpoints return newest entries first. The review queue supports content status and, for tenders, a separate lifecycle status filter.

## Dashboard statistics and verification

`GET /stats` returns aggregate counters for users, properties, tenders and bids, including pending approvals, pending verification requests and evaluation engines. Active bid count is total bids minus withdrawn bids; the average uses tenders with non-withdrawn bids as its denominator. User growth covers the previous 30 days. Engineering verification has separate list, detail, document and decision routes under `/verifications`; account activation and engineering verification are distinct operations.

## Operational checks

On an isolated development database, verify that a non-admin cannot access these routes, invalid transitions are rejected, required reasons are enforced, successful decisions appear in history, and hidden content disappears from public results. Check that moderation does not physically delete records. The account-state update is conditional, but subsequent audit and notification writes are separate operations; do not assume a single transaction covers all side effects. These are suggested checks, not results of a new test run.
