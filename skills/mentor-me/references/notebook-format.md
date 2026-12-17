# Notebook format

The `.mentor-me/` folder at the repo root is the learner's notebook for this project. It is plain Markdown, so the
learner can read and edit it. Respect their edits: an entry they wrote or changed by hand counts the same as one you
recorded.

```text
.mentor-me/
  profile.md                         # level, sessions, concepts taught
  glossary.md                        # domain terms and abbreviations
  lessons/2026-12-16-order-refunds.md
```

## profile.md

```markdown
# mentor-me profile

Level: medior · Since: 2026-12-02 · Sessions: 7 · Last level check: session 0

## Concepts taught

- **Refund saga** (domain): a refund runs as a sequence of steps that undo each other on failure.
  Taught: [2026-12-16 order refunds](lessons/2026-12-16-order-refunds.md) · Status: solid
- **`PaymentGateway` interface** (code): the port every payment provider implements.
  Taught: [2026-12-16 order refunds](lessons/2026-12-16-order-refunds.md) · Status: shaky (check 2026-12-16)
```

- **Level**: `junior`, `medior`, or `senior`. Change it only when the learner asks.
- **Sessions**: the number of lessons started (counted when the lesson file is written). **Last level check**: the
  session number of the last level-review
  suggestion; suggest again only 10 or more sessions later.
- **Concepts taught**: one entry per concept, with its kind (`domain`, `code`, `architecture`, `pattern`, or
  `tooling`), a one-line meaning, the lessons that taught it, and a status:
  - `taught`: explained in a walkthrough step the learner walked, never checked or quizzed.
  - `solid`: answered correctly in a step's check question or a quiz.
  - `shaky`: missed in a step's check question or a quiz; the next lesson that uses it explains it again in full, then sets it back to `taught`.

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

## lessons/

One file per lesson, named `<YYYY-MM-DD>-<topic-slug>.md`, where the slug is a few lowercase words joined by `-`.
Add `-2`, `-3`, … when the name is taken.

```markdown
# Order refunds (branch feat/ABC-123-refunds)

Date: 2026-12-16 · Level: medior · Topic: branch changes · Head: 3f2a9c1

## Walkthrough

- [x] 1. Why refunds need a saga · teaches: Refund saga (domain) · needs: none
  - Covered: a refund undoes a payment in several steps; each step has an undo; ABC-123 asks for partial refunds.
- [x] 2. Where it sits: billing and payments · teaches: billing module, PSP (Payment Service Provider) · needs: Refund
  saga
  - Covered: billing owns refunds and calls payments through the PSP; diagram of billing → payments → PSP.
- [ ] 3. Hierarchy: `RefundSaga` and its steps · teaches: `RefundSaga`, `PaymentGateway` interface · needs: Refund saga,
  billing module
- [ ] 4. How it works (1/2): from the API (Application Programming Interface) call to the saga · teaches:
  `RefundController` · needs: `RefundSaga`
- [ ] 5. How it works (2/2): the provider call and the ledger write · teaches: Ledger entry · needs: `PaymentGateway`
  interface, PSP
- [ ] 6. Patterns and conventions: ports and adapters · teaches: ports and adapters · needs: `PaymentGateway` interface
- [ ] 7. Wrap-up: watch-outs, sources, quiz · needs: steps 1–6

## Why
## Domain terms
## Where it sits
## Hierarchy
## How it works
## Patterns and conventions
## Watch-outs and next steps
## Sources
```

**Walkthrough** is the plan the chat follows, one step per reply: each line is a step's number and short name, the
concepts it `teaches`, and the concepts it `needs`, each of which an earlier step teaches, the profile holds, or the
level assumes. Tick a step when its reply is sent, and add a `Covered:` line under it with the concepts and key facts
the reply actually explained, including bridges and deeper detours. Check questions, quizzes, and recaps draw only on
`Covered:` lines.
A lesson with unticked steps is unfinished, and `/mentor-me continue` resumes the most recent one. **Head** is the
short commit the lesson was studied at; a resume compares it with the current one.

The other sections hold the full lesson that the steps teach, with each diagram drawn in Mermaid instead of ASCII (a
`classDiagram` for the hierarchy, a `flowchart` or `sequenceDiagram` for the flow), and the key code snippets, each
under its `path/to/file.ext:12-26` citation. Line numbers refer to the Head commit. The abbreviation rule applies again
within the file: it must read on its own.
