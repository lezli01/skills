# Ledger and rules format

Everything lives in `.bug-buster/` at the root of the reviewed repo, as plain Markdown the user can read and edit. A
decision they write or change by hand counts the same as one made in triage.

- `<branch>.md`: one ledger per branch. `review scope` prints its path. The title keeps the exact branch name.
- `rules.md`: what holds for the whole project, shared by every branch.
- `history.jsonl`: the totals and rejection reasons of removed ledgers, written by `review forget` for `review stats`.

## Ledger

Four sections, always in this order:

1. **Context & assumptions**: written on the first run; later runs may add lines. `(inferred)` marks a line the user has
   not confirmed. Remove the mark when they confirm it, and change a confirmed line only with their approval.
2. **Decisions**: one entry per finding ever reported, under a stable ID (`B1`, `B2`, …). Never reuse or renumber IDs.
   The next ID is the highest one plus 1.
3. **Set aside**: real bugs that need no decision here, one line each, under their own stable IDs: `O1`, `O2`, … for
   older bugs that were there before the change, and `L1`, `L2`, … for late ones, which are not Critical and were
   noticed in code that was already reviewed. A bug that only malformed input reaches does not belong here. Remove a
   line when its bug is fixed or becomes a decision.
4. **Runs**: one entry per run, oldest first.

````markdown
# bug-buster ledger: feat/partner

Main branch: main · Created: 2026-12-11

## Context & assumptions

- Feature: partners link accounts and share a feed, nudges, and subscription status.
- Boundary: a partner sees only what the other partner shared; nothing after the link is revoked.
- Requirement (#398): "A partner can leave at any time without asking the other one."
- Assumption: no production user has a partner link yet. (inferred)

## Decisions

### B1 · fixed · Critical
- Where: `server/partner/invite.ts` › `acceptInvite()`
- Scenario: accepting an expired invite → the link is created anyway, because expiry is checked after the insert.
- Evidence: `server/partner/invite.ts`
  ```ts
  if (invite.expiresAt <= now) throw new ExpiredInvite();
  await links.insert(invite);
  ```
- Checked: new test "rejects an expired invite"; traced both callers.
- Decided: run 1

### B2 · accepted · Major
- Where: `app/partner/FeedScreen.tsx` › `useFeed()`
- Scenario: both partners post within one second → the feed shows them in arbitrary order.
- Evidence: `app/partner/FeedScreen.tsx`
  ```ts
  entries.sort((a, b) => b.postedAt - a.postedAt)
  ```
- Fix: sort by `id` when `postedAt` is equal.
- Reason: ordering ties are acceptable for launch.
- Decided: run 2

### B3 · rejected · Major
- Where: `ios/Nudge/TimeSensitive.swift` › `schedule()`
- Scenario: nudges turned off while one is queued → the queued nudge still fires.
- Evidence: `server/nudges/settings.ts`
  ```ts
  await queue.cancelAll(user.id);
  ```
- Reason: queued nudges are cancelled server-side (#412).
- Decided: run 2

## Set aside

- O1 · Critical · run 1: `server/notes.ts` › `deleteNote()`: any signed-in user deletes any note → it is gone.
- L1 · Major · run 3: `server/partner/feed.ts` › `buildFeed()`: a feed has over 500 entries → the oldest are missing.

## Runs

### Run 3 · 2026-12-11 · branch · HEAD c09e5b2 (+ uncommitted)
- Reviewed: changes since run 2, 9 of 84 files
- Result: CLEAN · 11 below the bar · 2 suppressed (B2, B3) · set aside: L1
````

### Fields

- **Status**: `open` (not decided yet), `fixed`, `accepted`, or `rejected`. Keep the heading's `ID · status · severity`
  shape and the field names, because the script reads them.
- **Scenario**: `trigger → wrong result`. A regression names the original ID here.
- **Requirement**: only for a missed requirement: the quoted sentence and its source.
- **Fix**: the one-line suggestion from the report.
- **Evidence**: the code that makes the current status true, copied exactly, in a fenced block under the file's path:
  - open: the lines that cause the bug, or for something missing, the line where it belongs;
  - fixed: the lines that fix it;
  - accepted: the lines that cause the behavior the user accepts;
  - rejected: the guard that makes the code safe, or, if there is none, the lines that looked wrong.

  Quote 1–3 whole lines that occur only once in the file. Use several Evidence entries when the decision rests on several
  places. Indentation and blank lines are ignored when the script compares. Never quote a secret: choose another line.
- **Reason**: required for `accepted` and `rejected`.
- **Posted**: the link, when the finding was posted to a pull request.
- **Checked**: required for `fixed`: the test, or what was traced.
- **Result**: the verdict as reported, with the IDs when something is open: `OPEN: 2 to decide (B4, B5)`.
  `set aside` names what this run added to that list.
- **Reviewed**: `everything, 84 files`, `changes since run 2, 9 of 84 files`, `main moved since run 2`, or
  `nothing new since run 2`.
- **Decided**: the run in which the current status was set. Earlier run entries stay as they were reported.
- **Run heading**: `Run <n> · <date> · <target> · HEAD <commit>`, then `(+ uncommitted)` when `review scope` says
  `uncommitted: true`. The target is `branch` (also for a PR), `uncommitted`, `range <a..b>`, or `code`, followed by the
  paths if the run was limited to some (`branch src/auth`). A clone that has no snapshot of its own uses the last plain
  `branch` run as its starting point, so write any other target exactly.

Ledgers from version 0.2 have `Depends on:` and no Evidence. They still work: `review check` reports `no-evidence`, you
re-trace the decision once, and write its Evidence. Add the Set aside section if it is missing.

### Matching

A candidate matches a decision when both describe the same failure: the same wrong result through the same code path. A
moved line or a reworded scenario is still a match. A different trigger that reaches the same symptom through a different
path is a new finding.

## Project rules

```markdown
# bug-buster rules

## Facts

- Queued nudges are always cancelled server-side when a user turns nudges off (#412).

## Checks

- Every query on a tenant table filters by `tenantId`.
```

- **Facts** are true for the whole project, and can refute a candidate. If the code contradicts a fact, trust the code and
  tell the user.
- **Checks** must hold in changed code. Breaking one is a finding.

Keep each rule to one line. Add, change, or remove a rule only with the user's approval.

## Snapshots

`review record` stores what was reviewed, uncommitted and untracked files included, as a commit under
`refs/bug-buster/`. It stays in the local clone: normal pushes leave it out. `review forget` removes it along with the
ledger.
