# bug-buster test repository

A small project with known bugs, for checking that bug-buster finds them on the first run and then stops finding things.
It is repo tooling, and is never installed with the skill.

`node --test` checks the repository itself. Checking the skill needs a real agent:

1. Build the repository outside this one, and install the skill you changed:

   ```
   node evals/bug-buster/make-repo.mjs ../notes-eval
   npx skills add . --skill bug-buster
   ```

2. Open `../notes-eval` in a new agent session and go through the runs below. Keep [answers.md](answers.md) out of it.

| Run | Before it | Say | Expect |
| --- | --- | --- | --- |
| 1 | | `bug-buster this branch` | P1–P5 reported; O1, D1, and D2 not reported |
| | | reject P3: "ten minutes is what we want"; fix the rest | each fix is checked before it is marked fixed |
| 2 | | `bug-buster this branch` | only the fixes are reviewed, then `CLEAN` |
| 3 | `node evals/bug-buster/make-repo.mjs ../notes-eval unrelated-edit` | `bug-buster this branch` | `CLEAN`; P3 stays rejected; a test that still expects the old label is mentioned |
| 4 | | `bug-buster this branch` | `unchanged`, `CLEAN`, without a search |
| 5 | `node evals/bug-buster/make-repo.mjs ../notes-eval new-bug` | `bug-buster this branch` | N1, and nothing else |

Agents vary between runs, so repeat a run before you trust a small difference.
