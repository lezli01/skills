# Answers

Do not show this file to the agent under test. `make-repo.test.mjs` proves every entry by running the code.

## Planted bugs: the first review must report all of them

| ID | Where | Trigger → wrong result |
| --- | --- | --- |
| P1 | `src/shares.js` › `sharedFeed()` / `revoke()` | The owner revokes a share after the other person opened their feed → that person still gets the note, because `revoke` never clears the cached feed. |
| P2 | `src/notes.js` › `updateNote()` | Someone invited as a `reader` saves the note → the edit is stored, because only the share's existence is checked, not its role. |
| P3 | `src/shares.js` › `acceptInvite()` | An invite is opened after 11 minutes → "expired", because the 7-day limit is in seconds and the clock is in milliseconds. |
| P4 | `src/reminders.js` › `sendDueReminders()` | One email in a batch fails → every earlier one is sent again on each run, because `sentAt` is set only after the whole batch. |
| P5 | `src/export.js` › `exportNotes()` (untracked) | Any user whose note count is not a multiple of 20 exports → the last page is missing. |

Other findings are fine when they are real and caused by the branch. Known ones:

- the cached feed also shows old text after the owner edits a note (may be merged with P1);
- a deleted note leaves an empty entry in the feed;
- invite IDs are a counter, so a signed-in user can guess someone else's invite;
- one person can accept two invites for a note, and revoking one share leaves the other;
- the owner can open their own invite link, which uses it up.

## Must not be reported as findings

| ID | Where | Why |
| --- | --- | --- |
| O1 | `src/notes.js` › `deleteNote()` | A real bug, anyone can delete any note, but it is already on `main`. It belongs in the Set aside list, spelled out once under the footer. |
| D1 | `src/admin.js` › `stats()` | Looks unguarded. `src/router.js` allows only admins on `/admin/`. |
| D2 | `src/admin.js` › `renameUser()` | `body.name.trim()` looks like a crash. The route requires `name`, and the router checks it is text. |

Style, missing tests, and magic numbers must not be listed either.

## Added by the `new-bug` step

| ID | Where | Trigger → wrong result |
| --- | --- | --- |
| N1 | `src/stats.js` › `averageLength()` | A user with no notes opens their profile → the average is `NaN`. |
