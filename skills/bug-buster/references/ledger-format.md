# Ledger format

One ledger per branch, at `.bug-buster/<branch>.md` (every `/` in the branch name becomes `-`). It is plain Markdown,
so the user can read and edit it. Respect any edits they made: a decision they wrote or changed by hand counts the same
as one made in triage.

The ledger has three sections, always in this order:

1. **Context & assumptions**: confirmed by the user on the first run. Edit it only with the user's approval.
2. **Decisions**: one entry per finding ever reported, under a stable ID (`B1`, `B2`, …). IDs are never reused or
   renumbered. To pick the next ID, add 1 to the highest existing one.
3. **Runs**: one entry per run, appended at the end, oldest first.

## Template

```markdown
# bug-buster ledger: feat/partner

Main branch: main · Created: 2026-12-11

## Context & assumptions

- Feature: partners link accounts and share a feed, nudges, and subscription status.
- Boundary: a partner sees only what the other partner shared; nothing after the link is revoked.
- Boundary: partner features require an active subscription on the inviting account.
- Assumption: no backward compatibility needed; no production user has a partner link yet.

## Decisions

### B1 · fixed · Critical
- Where: `server/partner/invite.ts` › `acceptInvite()`
- Scenario: accepting an expired invite → the link is created anyway, because expiry is checked after the insert.
- Depends on: `server/partner/invite.ts`
- Decided: run 1 @ 3f2a9c1 · Fixed: run 1

### B2 · accepted · Major
- Where: `app/partner/FeedScreen.tsx` › `useFeed()`
- Scenario: both partners post within one second → the feed shows them in arbitrary order.
- Depends on: `app/partner/FeedScreen.tsx`, `server/partner/feed.ts`
- Reason: ordering ties are acceptable for launch.
- Decided: run 2 @ 8b41d07

### B3 · rejected · Major
- Where: `ios/Nudge/TimeSensitive.swift` › `schedule()`
- Scenario: nudges turned off while one is queued → the queued nudge still fires.
- Depends on: `ios/Nudge/TimeSensitive.swift`
- Reason: queued nudges are cancelled server-side (#412).
- Decided: run 2 @ 8b41d07

### B4 · open · Major
- Where: …
- Scenario: …
- Depends on: …
- Reported: run 3

## Runs

### Run 3 · 2026-12-11 · HEAD c09e5b2 (+ uncommitted)
- Base: 1d7e0aa · Full pass: 84 files · Delta since run 2: 9 files
- Result: 1 finding (B4) · 11 dropped below the bar · 2 suppressed (B2, B3)
```

## Fields

- **Status**: `open` (reported, not yet triaged), `fixed`, `accepted`, or `rejected`. A regression of a fixed
  decision gets a new ID, and its Scenario line names the original ID.
- **Where**: the file and the function, method, or component.
- **Scenario**: the failure scenario, as `trigger → wrong result`.
- **Depends on**: the files whose code makes the scenario true or false. Matching uses these files to decide whether
  an accepted or rejected decision still holds.
- **Reason**: required for `accepted` and `rejected`.
- **Decided**: the run number and head SHA at the moment of the decision. Matching diffs the Depends on files from that
  SHA.
- **Runs › HEAD**: the head commit reviewed, plus `(+ uncommitted)` when the working tree had changes. The next run's
  delta pass starts from this SHA.

## Matching a candidate to a decision

A candidate matches a decision when both describe the same failure: the same wrong result, reached through the same
code path. A changed line number or a reworded scenario is still a match. A different trigger that leads to the same
symptom through a different path is a new finding.
