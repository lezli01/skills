# On request

Two things the user can ask for besides a review. Do neither of them unasked.

## How is bug-buster doing?

Run `review stats`. It adds up the decisions in every ledger, including the totals of ledgers that were removed. Answer in
a few lines:

```
bug-buster: 6 branches, 14 runs, 31 findings
Fixed 24 (80%) · accepted 2 · rejected 4 (13%) · open 1
```

- The percentages are of the decided findings. With fewer than about 20 decided, say that this is too few to judge by.
- **Fixed** is the share that was worth reporting. **Rejected** is the share of false alarms.
- Read the reasons in `rejections`. When two or more rest on the same fact about the project, propose one line for
  `.bug-buster/rules.md` that would have prevented them. Add it only if the user approves.

Report only what the numbers show. Do not compare them with other tools.

## Post findings to a pull request

This publishes under the user's name, so it happens only when they ask for it, and only after they have seen the exact text.
It needs a GitHub pull request and `gh`, signed in. Without them, show the comments so the user can paste them.

1. The PR has to have been reviewed, with the findings in the ledger. Take `base` and `head` from
   `review scope --pr <n>`.
2. Run `review comments --ledger <ledger> --base <base> --head <head>`, with `--ids B1,B3` when the user chose some. Without
   it, all open findings are used.
   - `review` is the request body. Each comment sits on a line the PR shows; a finding on any other line is in `body`.
   - `skipped` findings have no matching code in the PR, usually because it is not pushed yet. Tell the user.
3. Leave out findings whose Posted line in the ledger says they are already on this PR, unless the user wants them again.
4. Improve the wording if needed: it is for the PR's author, who does not know the ledger. Keep it short, factual, and
   polite, without IDs such as `B3`, and without anything from the ledger that is not about this bug. Do not change `event`:
   bug-buster never approves a PR or requests changes.
5. Show the user the PR, and every comment in full with its file and line. Ask whether to post exactly that, and wait for a
   clear yes. A yes to an earlier version does not cover a changed one.
6. Save `review` as JSON in a temporary file outside the repo, and post it once:
   `gh api --method POST repos/<owner>/<repo>/pulls/<n>/reviews --input <file>`. Use the owner and repo of the PR, not of a
   fork. Delete the file afterwards.
7. Add `- Posted: <the html_url in the answer>` to each posted finding in the ledger, and give the user the link. If the
   request fails, show the error. Look at the PR before you try again, because it may have been posted anyway.
