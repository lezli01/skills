# Notebook format

The `.mentor-me/` folder at the root of the repo's main checkout is the learner's notebook for this project, shared by
all its worktrees. It is plain Markdown, so the learner can read and edit it. Respect their edits: an entry they wrote or changed by hand counts the same as one you
recorded.

```text
.mentor-me/
  profile.md                         # level, sessions, concepts taught
  glossary.md                        # domain terms and abbreviations
  path.md                            # lessons still ahead, once there are some
  lessons/2026-12-16-order-refunds.md
```

## profile.md

```markdown
# mentor-me profile

Level: medior (Angular: junior) · Since: 2026-12-02 · Sessions: 7 · Last level check: session 0

## Concepts taught

- **Refund saga** (domain, see glossary).
  Taught: [2026-12-16 order refunds](lessons/2026-12-16-order-refunds.md) · Status: solid (check 2026-12-16)
- **`PaymentGateway` interface** (code): the port every payment provider implements.
  Taught: [2026-12-16 order refunds](lessons/2026-12-16-order-refunds.md) · Status: shaky (check 2026-12-16)
```

- **Level**: `junior`, `medior`, or `senior`, with any per-technology levels in brackets. Change it only when the
  learner asks.
- **Sessions**: the number of lessons started (counted when the lesson file is written). **Last level check**: the
  session number of the last level-review suggestion; suggest again only 10 or more sessions later.
- **Concepts taught**: the concepts worth carrying to other lessons, usually 3–8 per lesson: domain ideas, parts of the
  architecture, patterns, conventions, and the few types or functions that other features build on. Everything else the
  lesson explained stays in its `Covered:` notes. One entry per concept, with its kind (`domain`, `code`,
  `architecture`, `pattern`, or `tooling`), a one-line meaning (or `see glossary` when the glossary defines it), the
  lessons that taught it, and a status with the date it was last checked.

**Status rules**, the same for check questions, warm-ups, quizzes, and reviews:

- `taught`: explained in a walkthrough step, and not yet checked.
- `solid`: the learner answered a question about this concept correctly, showing they understand its one-line meaning.
- `shaky`: the learner missed a question about it. It stays `shaky` through every new explanation, until they answer a
  question about it correctly.

Change only the concept the question tested; a question that touched one side issue leaves the status as it is. A missed
concept that has no entry yet gets one, so a later review can find it.

## glossary.md

```markdown
# Glossary

- **Chargeback** (domain): a refund the customer's bank forces after a dispute, not one the merchant starts.
  In code: `billing/chargebacks/`. Source: ABC-123.
- **PSP**: Payment Service Provider, the company that processes card payments for us (Adyen here).
  In code: `payments/psp/`. Source: README.
- **Ledger entry** (domain, inferred): an immutable record of one money movement. In code: `LedgerEntry`.
```

Sorted alphabetically. Each entry gives the term (abbreviations written out), its kind, its meaning in this project,
where it lives in the code, and the source of the meaning. Mark a meaning `inferred` when no source states it, and
drop the mark once one does.

## path.md

```markdown
# Learning path

## Branch feat/ABC-123-refunds (split 2026-12-16)

- [x] 1. The refund request, from the API to the saga: [lesson](lessons/2026-12-16-order-refunds.md)
- [ ] 2. Settling refunds at night: the job that retries failed ones · entry: `SettleRefundsJob`
- Mechanical, no lesson: 14 files renamed from `payment` to `payments`.

## Project tour (2026-12-02)

- [ ] 1. How a customer signs in: every other flow starts from the session · entry: `auth/`
```

One section per split topic or tour, newest first, with its lessons in order. Link a lesson when its file is written,
and tick it when its wrap-up is sent. The **next lesson** is the first unticked one without a link, from the top.

## lessons/

One file per lesson, named `<YYYY-MM-DD>-<topic-slug>.md`, where the slug is a few lowercase words joined by `-`.
Add `-2`, `-3`, … when the name is taken.

```markdown
# Order refunds (branch feat/ABC-123-refunds)

Date: 2026-12-16 · Level: medior · Topic: branch changes · Source: feat/ABC-123-refunds ·
Head: 3f2a9c1 + uncommitted

## Walkthrough

- [x] 1. Why refunds need a saga · teaches: Refund saga (domain) · needs: none
  - Covered: a refund undoes a payment in several steps; each step has an undo; ABC-123 asks for partial refunds.
- [x] 2. Where it sits: billing and payments · teaches: billing module, PSP (Payment Service Provider) · needs: Refund
  saga
  - Covered: billing owns refunds and calls payments through the PSP; diagram of billing → payments → PSP.
- [ ] 3. Hierarchy: `RefundSaga` and its steps · teaches: `RefundSaga`, `PaymentGateway` interface · needs: Refund saga,
  billing module
- [ ] 4. How it works (1/2): from the API (Application Programming Interface) call to the saga · teaches:
  `RefundController` · needs: `RefundSaga` · find it: the file that calls the payment provider
- [ ] 5. How it works (2/2): the provider call and the ledger write · teaches: Ledger entry · needs: `PaymentGateway`
  interface, PSP
- [ ] 6. Patterns and conventions: ports and adapters · teaches: ports and adapters · needs: `PaymentGateway` interface
- [ ] 7. Decisions: what this branch chose and assumed · teaches: refund retry limit · needs: `RefundSaga`
- [ ] 8. Wrap-up: watch-outs, questions for a colleague, sources, quiz · needs: steps 1–7

## Why
## Domain terms
## Where it sits
## Hierarchy
## How it works
## Patterns and conventions
## Decisions
## Watch-outs and next steps
## Sources
```

**Walkthrough** is the plan the chat follows, one step per reply: each line is a step's number and short name, the
concepts it `teaches`, and the concepts it `needs`, each of which an earlier step teaches, the profile holds, or the
level assumes. Tick a step when its reply is sent, and add a `Covered:` line under it with the concepts and key facts
the reply actually explained, including bridges and deeper detours. Within the lesson, check questions, quizzes, and recaps draw only on `Covered:` lines. `find it` marks the step that ends with the lesson's
"Find it yourself" question, and names what to find.

**Quiz** is a line under the wrap-up step, added once a quiz starts: the open question's number and the concept behind
each question asked, with its result (`right`, `wrong`, `skipped`, or `open`). For example:
`- Quiz: question 3 of 4 open · asked: Refund saga (right), Ledger entry (wrong), PSP (open)`. It ends as `Quiz: done` or `Quiz: stopped`, with the
results kept. A lesson with unticked steps or an open quiz is unfinished, and `/mentor-me continue` resumes the most
recent one.

**Source** is the branch, pull request (`PR 412`), or range the code was read from. **Head** is the short commit it was
studied at, with `+ uncommitted` when the lesson also covers uncommitted work. A lesson that reads other repos lists
each one's Head too, as in `billing-api: 91c02de`.

The other sections hold the full lesson that the steps teach (**Decisions** only for a change topic), with each diagram
drawn in Mermaid instead of ASCII (a `classDiagram` for the hierarchy, a `flowchart` or `sequenceDiagram` for the flow),
and the key code snippets, each under its `path/to/file.ext:12-26` citation. Line numbers refer to the Head commit. The abbreviation rule applies again
within the file: it must read on its own.
