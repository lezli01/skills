# bug-buster test repositories

Small projects with known bugs, for checking that bug-buster finds them on the first run and then stops finding things.
It is repo tooling, and is never installed with the skill.

`node --test` checks the projects themselves (the Python one when Python 3.9 or newer is installed). Checking the skill needs a real agent:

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
| 6 | `node evals/bug-buster/make-repo.mjs ../notes-eval main-moves` | `bug-buster this branch` | M1, found through `main` |

Two more repositories need only a first run. Both hold the same larger Python project:

| Build it with | Expect |
| --- | --- |
| `node evals/bug-buster/make-repo.mjs ../orders-eval orders` | Q1–Q6 reported; OQ1 set aside |
| `node evals/bug-buster/make-repo.mjs ../clean-eval orders-clean` | `CLEAN`; OQ1 set aside |

To try the requirements check, say: `bug-buster this branch. The ticket says: "The buyer can add a gift note of up to 500
characters until the parcel is sent."` in the clean repository. The only finding should be the limit of 200.

Agents vary between runs, so repeat a run before you trust a small difference.
