# bug-buster

A code review that comes to an end. Ask an agent for a code review, fix what it finds, ask again, and you get another
10–15 findings, again and again. That happens because of how open-ended reviews are set up, not because the code is
getting worse:

- Every review covers the whole feature, and a large feature always has some edge case, wording, or test gap to flag.
- Each new review starts with no memory. It doesn't know what you fixed or chose to leave alone, so it brings back
  items you rejected and flags the code from your last round of fixes.
- A review that is asked for findings will produce findings. With no bar, the list fills up with nits, "could be
  cleaner" and hypothetical hardening.

bug-buster fixes all three:

- 🎯 **A strict bar.** A finding needs a concrete failure scenario, `trigger → wrong result`: wrong data, a leak, a
  missing guard, a crash, a broken side effect, or a race or data loss. Style, refactors, missing tests, and
  hypothetical hardening are dropped, not downgraded.
- 📒 **A ledger.** `.bug-buster/<branch>.md` keeps the project context and every decision you made (fixed, accepted, or
  rejected, with your reason). Anything you accepted or rejected is not raised again, unless the code it depended on
  has changed since.
- 🔍 **Verified findings.** Each candidate is re-traced by an independent verifier that tries to prove it wrong. Only
  confirmed bugs reach you.
- ✅ **Zero is a result.** "No bugs found" is the expected outcome on mature code, so the review loop can end.

## Install

```bash
npx skills add lezli01/skills --skill bug-buster
```

Install it globally (`-g`) so it can run from any project:

```bash
npx skills add lezli01/skills --skill bug-buster -g
```

Or, in Claude Code, install every skill in this repo as a plugin: `/plugin install lezli01 --marketplace lezli01/skills`.

## Usage

Ask your agent in plain words, from the repo you want reviewed:

```
> review this branch
> find bugs in PR 404 before I merge
> bug-buster the partner feature
> /bug-buster
```

The first run on a branch drafts a **Context & assumptions** section from your `AGENTS.md` / `CLAUDE.md` and the PR,
then asks you to confirm it. That's where you record the boundaries that matter ("a partner must never see the other's
data after unlinking") and the assumptions that narrow the review ("no backward compatibility needed").

The first run also asks once how git should treat `.bug-buster/`:

- **Commit** it, so the team shares the ledgers.
- **Ignore it for everyone**, through `.gitignore`.
- **Exclude it locally**, through `.git/info/exclude`. Only your clone ignores it, and no tracked file changes.

Every run reviews the whole branch at the bar. On later runs it also looks more deeply at what changed since the last
run, because fixes and new code are where new bugs are. The report looks like this:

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

Then you decide on every finding in one reply:

```
B7 fix · B8 reject: nudges are cancelled server-side in #412
```

Accept and reject need a one-line reason, which goes into the ledger. bug-buster fixes only what you marked **fix**,
records everything, and stops. It never re-runs itself. Run it again when you're ready; the next run checks your fixes.

## The ledger

`.bug-buster/<branch>.md` is plain Markdown in your repo, so you can read and edit it. A decision you write by hand
counts the same as one made in triage. The format is documented in
[references/ledger-format.md](references/ledger-format.md).

When a run sees ledgers for branches that are already merged or deleted, it offers to remove them. Nothing is deleted
without your confirmation.

## Requirements

- `git`.
- Optional: `gh`, for reviewing a PR by number.
- No Node.js or other runtime is needed. The skill is instructions only.

## Supported platforms

Windows, macOS, and Linux. Every command it runs is `git` or `gh`, which behave the same on all three.

## Supported agents

Works in any agent supported by the [`skills` CLI](https://github.com/vercel-labs/skills). In agents that can start
subagents (such as Claude Code), large diffs are split by area across subagents, and a separate subagent verifies the
findings. Other agents do the same steps one after another. Agents without a question tool get the confirmation and
triage prompts as normal chat messages.

## Safety

- Read-only until triage, apart from writing its own ledger. Code changes only for the findings you mark **fix**.
- It never edits your `.gitignore` or `.git/info/exclude`, never deletes a ledger, and never changes the
  Context & assumptions section without asking you first.
