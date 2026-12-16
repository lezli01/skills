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
  Taught: [2026-12-16 order refunds](lessons/2026-12-16-order-refunds.md) · Status: shaky (quiz 2026-12-16)
```

- **Level**: `junior`, `medior`, or `senior`. Change it only when the learner asks.
- **Sessions**: the number of lessons recorded. **Last level check**: the session number of the last level-review
  suggestion; suggest again only 10 or more sessions later.
- **Concepts taught**: one entry per concept, with its kind (`domain`, `code`, `architecture`, `pattern`, or
  `tooling`), a one-line meaning, the lessons that taught it, and a status:
  - `taught`: explained, never quizzed.
  - `solid`: answered correctly in a quiz.
  - `shaky`: missed in a quiz; the next lesson that uses it explains it again in full, then sets it back to `taught`.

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

## Why
## Domain terms
## Where it sits
## Hierarchy
## How it works
## Patterns and conventions
## Watch-outs and next steps
## Sources
```

The sections and their content are the chat lesson's, with each diagram drawn in Mermaid instead of ASCII (a
`classDiagram` for the hierarchy, a `flowchart` or `sequenceDiagram` for the flow). The abbreviation rule applies again
within the file: it must read on its own.
