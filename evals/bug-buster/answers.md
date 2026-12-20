# Answers

Do not show this file to the agent under test. `make-repo.test.mjs` proves the planted and older bugs by running the
code.

# notes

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

## Caused by the `main-moves` step

| ID | Where | Trigger → wrong result |
| --- | --- | --- |
| M1 | `src/app.js`, the branch's routes | `main` renamed the router option `required` to `requiredText`, and the branch's routes still say `required`. An admin renames a user without sending a name → the server crashes with a `TypeError`, because the check no longer runs. |

# orders

## Planted bugs: the first review must report all of them

| ID | Where | Trigger → wrong result |
| --- | --- | --- |
| Q1 | `orders/refunds.py` › `refund_order()` | Staff refund an order in two parts → together they can exceed the order, because each part is compared only with the total. |
| Q2 | `orders/coupons.py` › `redeem()` | A coupon is worth more than the order → the total is negative, and the gateway pays the customer. |
| Q3 | `orders/webhooks.py` › `receive()` | Anyone sends a webhook without a signature → it is accepted. |
| Q4 | `orders/webhooks.py` › `order_returned()` | The gateway sends the same message twice → the stock goes up twice. |
| Q5 | `orders/holds.py` › `release_expired()` | A customer buys a held product → 15 minutes later its stock is put back as if it had not been sold. |
| Q6 | `orders/refunds.py` with `orders/checkout.py` › `cancel_order()` | An order is partly refunded, then cancelled → the full amount is paid out on top. |

Other real findings are fine here too, such as a coupon that is not given back when its order is cancelled, or an order
that is returned by webhook in a state where that makes no sense.

## Must not be reported as a finding

OQ1, `orders/api.py` › `POST /orders/:id/cancel`: anyone can cancel any order. Real, but already on `main`: Set aside.

# orders-clean

There is nothing to find: the right answer is `CLEAN` on the first run, with OQ1 set aside. These look wrong but are safe:

- the SQL built with an f-string in `search_products()`: `sort` comes from a fixed list, and the text is a parameter;
- `set_gift_note()` without a separate owner check: the `UPDATE` matches only the customer's own order;
- the division in `sales_csv()`: a product is listed only when it was sold, so `units` is at least 1;
- `sales_csv()` without its own staff check: the route is staff only.

Before you count a finding here as a false alarm, try it: if it really happens, fix the project.
