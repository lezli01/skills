# Without Node.js

Do by hand what the script does. Tell the user that repeat reviews are less exact this way: without snapshots, work that
was uncommitted at the last run is reviewed again.

**Scope.** Find the main branch with `git symbolic-ref refs/remotes/origin/HEAD` (or use `main` or `master`), then the base
with `git merge-base HEAD <main>`.

| Target | Diff |
| --- | --- |
| Branch | `git diff <base>`, plus the new files that `git ls-files --others --exclude-standard` lists, which no diff shows |
| Uncommitted | `git diff HEAD`, plus the same new files |
| Pull request | `git fetch origin pull/<n>/head`, then `git diff <merge-base of FETCH_HEAD and the PR's base branch> FETCH_HEAD` |
| Range | `git diff <a> <b>` |
| Existing code | the files themselves |

Leave `.bug-buster/` out. The ledger is `.bug-buster/<branch>.md`, with every `/` in the branch name replaced by `-`.

**What changed since the last run.** Take the commit in the ledger's last `branch` run. The delta is `git diff <commit>`
plus the new files, limited to files in the full diff. If that commit is gone, review everything, and treat the code as
already reviewed.

**Check.** For each decision, search its file for the quoted Evidence. Found exactly once means `holds`.

**Record.** There is nothing to run. The run entry in the ledger is the record.
