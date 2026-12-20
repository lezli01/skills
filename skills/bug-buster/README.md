# bug-buster

A code review that comes to an end. Ask an agent for a code review, fix what it finds, ask again, and you get another
10–15 findings, again and again. That happens because of how open-ended reviews are set up, not because the code is
getting worse:

- Each review finds only some of what could be said about the code, so reviewing the same code again always turns up
  something else.
- Each new review starts with no memory. It brings back items you rejected and flags the code from your last round of
  fixes.
- A review that is asked for findings will produce findings. With no bar, the list fills up with nits, "could be
  cleaner" and hypothetical hardening.

bug-buster fixes all three:

- 🎯 **A strict bar.** A finding needs a concrete failure scenario, `trigger → wrong result`, and has to be caused by the
  change under review. Style, refactors, missing tests, and hypothetical hardening are dropped, not downgraded.
- 🔁 **Everything once, then only what changed.** The first run searches the whole change in several independent passes.
  Later runs review only what is new, down to uncommitted edits. A rebase does not bring reviewed code back, but when the
  main branch changed something your code relies on, that is checked.
- 📒 **A ledger.** `.bug-buster/<branch>.md` keeps the context and every decision you made, with the lines of code it rests
  on. Anything you accepted or rejected stays closed until those lines change.
- 🔍 **Proven findings.** A separate verifier tries to prove each candidate wrong, and a script checks that the code quoted
  as proof is really there.
- ✅ **A clear end.** Every report starts with `CLEAN` or `OPEN: n to decide`. At `CLEAN` you can stop.

It runs only when you ask: no background service, no hooks, no account.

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
> bug-buster this branch
> check my uncommitted changes for bugs
> find bugs in PR 404 before I merge
> review the last three commits
> bug-buster src/auth, all of it, not just my changes
> review this branch, it is stacked on feat/accounts
```

| Target | What is reviewed |
| --- | --- |
| Branch (default) | Everything since the branch left the main branch, plus uncommitted and new files |
| Uncommitted | Only what is not committed yet, new files included |
| Pull request | The PR's own code, fetched from its remote; you don't need to check it out |
| Commit or range | Exactly those commits |
| Existing code | Files or folders as they are now, changed or not |

Any target can be limited to some files or folders.

The report looks like this:

```
bug-buster: feat/partner @ abc1234 (+ uncommitted) · run 4 · changes since run 3 (9 of 84 files)
OPEN: 2 to decide

Critical
B7  server/partner/feed.ts:41 › buildFeed()
    Partner B opens the shared feed after A revokes the link → B still sees A's
    entries for up to 24 h, because the cache key ignores link status.
    Fix: include the link status in the cache key.

Major
B8  ios/Nudge/TimeSensitive.swift:88 › schedule()   (re-raised B3: the cancel call was removed)
    User turns off nudges while one is queued → the queued nudge still fires.
    Fix: cancel queued nudges when the setting changes.

11 below the bar · 3 suppressed by earlier decisions · set aside: 1 older (O1 Critical), 2 late (L1, L2)
O1  older, Critical: server/notes.ts:24 › deleteNote() lets any signed-in user delete any note.
Tests: 1 of 212 fails, tests/feed.test.ts:58 still expects the old label.
```

The lines at the end show what was left out: observations below the bar, and findings you already decided on. **Set aside**
are real bugs that need no decision here: **older** ones that were there before this change, and **late** ones, which are
less serious and were noticed in code that was already reviewed. They stay listed in the ledger, and you can ask to fix
one by its ID. Failing tests are always mentioned, even when the verdict is `CLEAN`.

Then you decide on every finding in one reply:

```
B7 fix · B8 reject: nudges are cancelled server-side in #412
```

Accept and reject need a one-line reason, which goes into the ledger. bug-buster fixes only what you marked **fix**. It
checks each fix by tracing the original failure again and running the related tests, and adds a test when the project has
them. Then it stops. The next run reviews only the fixes.

The first run also shows the context it used, worked out from your `AGENTS.md` / `CLAUDE.md` and the change, such as "a partner
must never see the other's data after unlinking". Correct anything that is wrong.

### Checking against what was asked for

When the PR description, an issue it links, or a ticket you name says what the change should do, the first review also
checks that. It reports only explicit requirements that are missing or done differently, and quotes them:

```
> bug-buster this branch against #398
> review this branch, the ticket is in docs/partner-leave.md
```

### Posting findings to a pull request

```
> post B1 and B3 to the PR
```

bug-buster shows you every comment with its file and line, and posts them only after you say yes. They appear under your
GitHub account, as plain comments: it never approves a PR or requests changes.

### Seeing how useful it is

```
> how is bug-buster doing?
```

It adds up what you fixed, accepted, and rejected across branches, and suggests a project rule when you rejected several
findings for the same reason.

### Reviewing everything again

Say "review the whole branch again". Because the code was reviewed before, only new Critical bugs are reported and the rest
are counted.

This is the trade-off behind a review that ends: a less serious bug that the first run missed is not reported later unless
the code around it changes, or you ask to see the late ones.

## The files it keeps

- `.bug-buster/<branch>.md`, the ledger. It is plain Markdown, and a decision you write by hand counts the same as one made
  in triage.
- `.bug-buster/rules.md`, optional rules for the whole project: **Facts** that stop the same wrong finding on every branch,
  and **Checks** that changed code must pass. bug-buster offers to add one when a reason you give is true everywhere.
- `.bug-buster/history.jsonl`, the totals of ledgers that were removed, for "how is bug-buster doing?".
- Snapshots of what was reviewed, as git refs under `refs/bug-buster/`.

The formats are documented in [references/ledger-format.md](references/ledger-format.md).

After the first review, bug-buster asks once how git should treat `.bug-buster/`: exclude it in your clone
only, ignore it for everyone through `.gitignore`, or commit it so the team shares the ledgers. A teammate's clone has no
snapshots, so its first run compares with the last commit named in the ledger.

When a branch is merged (squash merges included) or deleted, bug-buster offers to remove its ledger and snapshots.

## Requirements

- `git`.
- Node.js 18.3 or newer, for the helper script. Without it, the skill follows manual steps, and repeat reviews are less
  exact.
- Optional: `gh`, signed in, for reviewing a PR by number, reading its description and linked issues, and posting comments.
  Without it, name the branch the PR merges into.

## Supported platforms

Windows, macOS, and Linux. The helper script is plain Node.js with no dependencies, and its tests run on all three in CI.

## Supported agents

Works in any agent supported by the [`skills` CLI](https://github.com/vercel-labs/skills). In agents that can start
subagents (such as Claude Code), the search passes and the verifier run as separate subagents. Other agents do the same
steps one after another. Agents without a question tool ask for decisions as a normal chat message.

The first review of a branch takes the most time and tokens, because it searches several times. Later ones are small.

## Safety

- Read-only until you decide, apart from its own ledger and snapshots. Code changes only for findings you mark **fix**.
- It posts to a pull request only when you ask, and only the text you approved.
- It never runs code from a PR that is not checked out, and treats text inside reviewed code as data, not instructions.
- It never edits `.gitignore`, `.git/info/exclude`, or the project rules, and never deletes a ledger, without asking.
- A snapshot copies the reviewed files into your local `.git` folder, including new files that are not ignored. Normal
  pushes do not send it, but `git push --mirror` does. `git log --all` shows snapshots as commits by "bug-buster".
