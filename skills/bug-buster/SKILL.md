---
name: bug-buster
description: Reviews a branch, PR, or diff for real bugs only, where a finding needs a concrete failure scenario, and keeps a per-branch ledger of fixed, accepted, and rejected findings so repeated reviews converge on zero instead of resurfacing nits. Use when the user asks for a code review of a branch, PR, diff, or feature, asks to find bugs before merging, or names bug-buster.
license: MIT
metadata:
  author: lezli01
  version: "0.2.0"
---

# bug-buster

A code review that can finish. Three rules make it converge:

- **The bar.** Only a bug with a concrete **failure scenario** is a finding. Everything else is dropped, not downgraded.
- **The ledger.** `.bug-buster/<branch>.md` in the reviewed repo remembers the project context, every past run, and
  every decision. A decided item stays decided.
- **Zero is a result.** "No bugs found" is the expected outcome on mature code. Report it plainly, with nothing added
  to fill the space.

Steps 1–5 are read-only, except for writing the ledger. The code changes only in step 7, and only for the findings the
user approves.

The commands below are `git` and `gh`, which work the same on Windows, macOS, and Linux.

## The bar

A **finding** names a reachable path that produces a wrong outcome:

> **trigger** (specific input, state, or sequence) → **wrong result** (what the user or system observes)

Look for these classes of bug:

- **Wrong data**: the wrong record, value, or user's data is shown, stored, or sent.
- **Leak**: data crosses a boundary it must not cross, such as between users, tenants, roles, or a privacy setting.
- **Guard gap**: a missing or bypassable auth, permission, entitlement, subscription, or validation check.
- **Crash**: an unhandled error, null dereference, or infinite loop on a path that real use reaches.
- **Broken side effect**: a notification, email, write, payment, webhook, or job that is lost, duplicated, misrouted,
  or fired at the wrong time.
- **Race or loss**: concurrency, ordering, retries, or a migration that corrupts or drops data.

Severity:

- **Critical**: data loss, a leak, a guard gap, or a crash on a main path.
- **Major**: any other wrong behavior on a reachable path.

Everything else falls below the bar and gets dropped, however true it is. That includes style, naming, refactors,
"could be cleaner", missing tests, docs, performance without a user-visible failure, and hardening against a path
nothing reaches. Count the dropped observations for the report's closing line, and keep the observations themselves out
of the report.

## 1. Scope

1. Find the **target**. It is the user's PR number, commit range, or paths when they give one. Otherwise it is the
   current branch.
2. Find the main branch (`git symbolic-ref refs/remotes/origin/HEAD`, falling back to `main` or `master`) and the
   **base**, `git merge-base HEAD <main>`. For a PR, use `gh pr view <n> --json baseRefName,headRefName,headRefOid`
   and review its head commit.
3. The **full diff** is the base to the working tree: `git diff <base>`, which includes uncommitted changes. Note
   whether `git status --porcelain` shows uncommitted work, because the ledger records it.
4. The ledger path is `.bug-buster/<branch>.md` at the repo root, with every `/` in the branch name replaced by `-`
   (`feat/partner` → `.bug-buster/feat-partner.md`).

Done when you have the base, the head SHA, the full diff's file list, and the ledger path.

## 2. Ledger

Read [references/ledger-format.md](references/ledger-format.md) for the format, then follow the branch that applies.

**The ledger exists.** Load its Context & assumptions section, every decision, and the head SHA of the last run.

**First run on this branch.**

1. Draft the Context & assumptions section from `AGENTS.md` / `CLAUDE.md`, the PR or issue description, and the diff.
   Cover what the feature does, the boundaries that matter most (who must never see whose data, which actions need
   which entitlement), and any assumption that narrows the review (for example "no backward compatibility needed,
   nothing in production uses this yet").
2. Show the draft to the user and ask them to confirm or edit it. Use the agent's question tool when it has one, and a
   plain chat message otherwise. Wait for the answer.
3. If the `.bug-buster/` folder does not exist yet and `git check-ignore .bug-buster/ledger.md` prints nothing, ask once
   how git should treat the ledgers, and apply the answer:
   - **Commit**: the ledgers are shared with the team. Change nothing.
   - **Ignore for everyone**: add the line `.bug-buster/` to the repo's `.gitignore`.
   - **Exclude locally**: ignored only in this clone, with no change to a tracked file. Add the line `.bug-buster/` to
     the file whose path `git rev-parse --git-path info/exclude` prints (relative to the current folder), creating the
     file and its folder if missing.

   When the folder already exists or is already ignored, the choice was already made.

**Merged branches.** List the other ledgers in `.bug-buster/`. For each one whose branch is merged into the main branch
(`git branch --merged <main>` lists it) or no longer exists locally or on the remote, offer to delete that ledger. Delete
only the ones the user confirms.

Done when the context is confirmed and every decision is loaded.

## 3. Hunt

Do two passes at the bar.

- **Full pass**: the whole full diff.
- **Delta pass**: on repeat runs, `git diff <last-run-head>` (the fixes since then and any new code), reviewed more
  deeply, because new code is where new bugs are. If the last run's head is not an ancestor of HEAD (after a rebase),
  skip the delta pass and say so in the report.

For every changed hunk, trace the callers and callees it touches outside the diff, so you check how the change behaves
in context. Read unrelated code only as far as that tracing needs. Test each changed path against each class of bug in
the bar, and against every boundary in the Context & assumptions section.

**Large diffs.** When the agent can start subagents and the full diff spans several areas (for example a client and a
backend), give each area to its own subagent. Pass each one the bar, the context section, the decisions, and its file
list. Each subagent returns candidates in the finding format, along with its count of observations dropped below the
bar. Without subagents, review the areas one after another yourself.

Write each candidate as: location (file and function), failure scenario, severity, and the code it depends on.

Done when every hunk of the full diff, and of the delta, has been checked against every class of bug in the bar.

## 4. Match decisions

Compare each candidate with the ledger's decisions:

- It matches an **accepted** or **rejected** decision, and `git diff <decided-at> -- <decision's files>` shows the code
  that decision depended on is unchanged: **suppress** it. Count it, and leave it out of the report.
- It matches such a decision, but that code has changed since: report it, marked "re-raised", with the decision's ID
  and reason.
- It matches a **fixed** decision: report it under a new ID, marked as a **regression** of the fixed one.
- It matches an **open** decision (reported earlier, never triaged): report it again under the same ID.

Done when every candidate is new, re-raised, a regression, still open, or suppressed.

## 5. Verify

Each candidate that survives matching must be confirmed before it is reported. The verifier tries to **refute** it: it
re-reads the code path from the trigger to the wrong result, looks for an upstream guard, a validation, a type, or a
caller that makes the path unreachable, and checks it against the Context & assumptions section.

When the agent can start subagents, give the candidates to a fresh verifier subagent, with the bar, the context section,
and the code locations. Leave out your reasoning for why each one is a bug, so the verification stays independent.
Otherwise, re-trace each one yourself and try to prove it wrong.

Keep only the **confirmed** candidates. Drop the refuted and the uncertain ones, and add them to the dropped count.

Done when every candidate is confirmed or dropped.

## 6. Report

Record the run in the ledger first, then report. Give each confirmed finding the next free ID with status **open**, and
append the run entry to the ledger (see the format file).

Report in this shape, ranked Critical first:

```
bug-buster: feat/partner @ abc1234 (+ uncommitted) · run 4
Full pass: 84 files · Delta since run 3: 9 files

Critical
B7  server/partner/feed.ts › buildFeed()
    Partner B opens the shared feed after A revokes the link → B still sees A's
    entries for up to 24 h, because the cache key ignores link status.

Major
B8  ios/Nudge/TimeSensitive.swift › schedule()   (re-raised B3: code changed since rejection)
    User turns off nudges while one is queued → the queued nudge still fires.

2 findings · 11 dropped below the bar · 3 suppressed by earlier decisions
```

With nothing confirmed, the body is one line: `No bugs found.` The footer line stays.

Done when the ledger holds the run and the user has the report.

## 7. Triage and fix

When there are findings, ask for every decision in one prompt: **fix**, **accept**, or **reject** each ID. Accept and
reject each need a one-line reason. For example: `B7 fix · B8 reject: nudges are cancelled server-side in #412`. Use
the agent's question tool when it has one, and a plain chat message otherwise. Wait for the answer, and ask again for
any missing reason.

Then:

1. Write each decision to the ledger: the status, the reason, and the head SHA it was decided at.
2. Fix only the findings marked **fix**. After each fix, mark that decision **fixed**.
3. Stop. The next run's delta pass checks the fixes; tell the user to run bug-buster again when they are ready.

Done when every finding in the report has a status other than open in the ledger, or the user has deferred triage, in
which case the findings stay open.
