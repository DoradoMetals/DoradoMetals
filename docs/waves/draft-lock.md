# draft-lock: a draft is read and written under one lock

A `checkout.checkouts` row is the draft of one order. Placement and
every write to the draft take the row lock on that row first and decide
on what they read after it.

## Rules

1. **One lock.** `SELECT ... FOR UPDATE` on the checkout row is the
   first statement of the transaction of each of these:
   - placement (`orders/place.ts` `place`), both directions, and the
     staff create (`placeForAdmin`);
   - `PATCH /api/checkout`;
   - `POST /api/checkout/payout` and the linked-payout write;
   - `PUT /api/checkout/lots` and `DELETE /api/checkout/lots`;
   - `POST /api/fulfillments` with a `checkout_id`;
   - a `PATCH /api/fulfillments/:id`, a
     `POST /api/fulfillments/set_method`, `set_status` or
     `cancel_schedule` on a fulfillment a checkout holds;
   - the basket adoption at sign-in (`checkout/adopt.ts`): it locks the
     visitor's checkout rows, then the account's row of each of those
     directions, before its first write.
   The lock is a repo verb on `db/checkout/checkouts` in the form of
   `db/orders` `lock`. A write that finds the fulfillment through
   `find_by_fulfillment` locks the checkout row it finds.
2. **Decide after the lock.** Each of those reads the rows it decides
   on inside its transaction, after the lock: the checkout row, what
   the draft lacks, the basket, the fulfillment and its shipment, the
   payout fee, the address, the price of a sale, the open payment
   intent. No value read before the lock reaches a write or a rule, and
   every read of the transaction runs on its connection. A route guard
   reads before the transaction and decides access only.
3. **A draft places once.** A placement that takes the lock after
   another placement of the same checkout committed reads a draft with
   nothing to place and is refused by `assertPlaceable`. It writes
   nothing: no order, no cancel of the first order, no change to the
   payment intent, no change to the credit reservation.
4. **A placed fulfillment is not a customer draft.** A customer write
   that takes the lock after the placement committed finds no checkout
   that holds the fulfillment and is refused by `assertCustomerDraft`.
   No write reaches the fulfillment, the shipment, the pickup or the
   appointment of the order. `POST /api/fulfillments` with the
   `checkout_id` then opens a new draft and leaves the order's
   fulfillment as it is.
5. **A payout row an order names is not rewritten.**
   `POST /api/checkout/payout` updates in place only the
   `payments.details` row the locked checkout names. After a placement
   the checkout names none, and the write makes a new row. No details
   row is named by an order and by a checkout.
6. **The earlier unpaid sale.** The decision to replace an earlier
   unpaid order of the same payment intent, the cancel of that order
   and the detach of the intent run inside the placement transaction,
   after the lock. A placement that cancels an earlier order prices
   after the cancel: the price it writes, the credit it reserves and
   the card amount come from the balance the release leaves, and every
   check of the card amount reads that price. When the released credit
   covers the order in full the order has no card part and the intent
   names no order. A sale the balance covers without a release cancels
   nothing. A placement that is refused or fails leaves the earlier
   order, its credit reservation and the intent as they were.
7. **Nothing irreversible inside the transaction.** The label purchase,
   every Stripe call and every email run after commit
   (`shared/db/tests/transaction-side-effects.test.ts`, which reads
   every function of `place.ts` the placement transaction runs).
   Placement reads the open payment intent from the database, after the
   lock.
8. **One lock order.** Checkout (a visitor's before an account's), then
   the earlier order, then the user balance, then the fulfillment, then
   the shipment. No path that takes two of these takes them in another
   order. The earlier order is locked and the intent is read again
   before the cancel.
9. **`withTransaction` is unconditional** (ruling 56). `clearLots`
   requires an executor: it takes the lock, and a lock holds only
   inside a transaction. The form
   `client ? write(client) : withTransaction(write)` is not used.
10. **Staff.** A staff write on a draft a checkout holds takes the
    lock: the PATCH, `set_method`, `set_status` and `cancel_schedule`.
    A staff write on a placed fulfillment takes no checkout lock.

## Not in the lane

The label purchase after commit and what a failed purchase answers
(lane `label-claim`). The basket of a sale after placement. A column
that marks a sealed shipment.

## Test cases

1. For placement (purchase, sale, staff create) and for each write of
   rule 1: the statement log shows `BEGIN`, then the checkout
   `FOR UPDATE`, then every other statement of the service, on one
   connection; no statement of the service runs before `BEGIN`.
2. A customer choice write (carrier service, package, pickup date) that
   ends just before a placement takes the lock: the order's shipment
   holds the new values and the label purchase reads them.
3. A customer `PATCH /api/fulfillments/:id` that takes the lock just
   after a placement committed is refused (403); the shipment row is
   unchanged. The same for a pickup and for an appointment.
4. `POST /api/fulfillments` with the `checkout_id` just after a
   placement: the order's fulfillment keeps its method and its detail
   rows; the checkout holds a new draft fulfillment.
5. `POST /api/checkout/payout` just after a placement: the details row
   the order names holds the same method, holder, last four and sealed
   values as before the write (compared, never printed); the checkout names a new
   row; no row is named by both.
6. `PATCH /api/checkout` that ends just before the lock: the order
   carries the new payment method's fee and the new address.
7. `PUT /api/checkout/lots` that ends just before the lock: the order
   holds the new basket. Just after the placement committed: the
   checkout holds the new basket and the order keeps its lots.
8. A second placement of the same checkout that takes the lock after
   the first committed: refused (422), one order exists. For a sale
   with a card part: the first order is not cancelled, its credit
   reservation stands and the intent names it.
9. A sale that replaces an earlier unpaid order: the cancel of the
   earlier order and the new order commit together. When the placement
   fails after the cancel statement, the earlier order, its reservation
   and the intent are as they were.
10. `transaction-side-effects.test.ts` is green: the label purchase,
    Stripe and the mailer run after commit. A mail, Stripe or carrier
    call written in any function of `place.ts` the placement
    transaction runs turns it red.
11. `clearLots` called with an executor runs on it and opens no
    transaction of its own; `DELETE /api/checkout/lots` opens one
    transaction.
12. A staff `PATCH /api/fulfillments/:id` on a placed fulfillment
    writes the row and takes no checkout lock.
13. A sale that replaces an earlier unpaid order which reserved the
    whole balance: the new order reserves the released credit, its card
    amount is its total less that credit, and the balance after commit
    is what the new reservation leaves.
14. The same where the released credit covers the new order in full:
    the order has no card part, the intent names no order, and no
    Stripe call follows the commit.
15. A sale the balance covers without a release: the earlier unpaid
    order, its reservation and the intent are untouched.
16. The cancel of the earlier order, the detach of the intent and the
    new order commit in one transaction: a detach or a cancel that
    commits on its own is red.
17. The earlier order is locked `FOR UPDATE` before the cancel. When
    its intent reads `succeeded` after that lock, the placement is
    refused (409), the order is not cancelled and its reservation
    stands.
18. The adoption: the visitor's checkout `FOR UPDATE`, then the
    account's, come before its first write. A visitor
    `PATCH /api/fulfillments/:id` that holds its checkout lock when the
    adoption starts: both end with no error and the basket is on the
    account.
19. `set_method`, `set_status` and `cancel_schedule` on a draft a
    checkout holds: `BEGIN`, the checkout `FOR UPDATE`, then the rest.
    On a placed fulfillment: no checkout lock.
20. A staff create of a purchase with an assignee and a linked payout:
    no statement of the service runs outside a transaction before the
    order commits.
21. Case 1 also for a sale paid by credit alone and for a sale that
    replaces an earlier order.
22. A staff method change on the draft that ends just before a
    placement takes the lock: the order carries the new method.
23. The source of `clearLots` holds no `withTransaction`: it opens no
    transaction of its own.
24. A staff write on a placed fulfillment: the only checkout lock
    statement in its transaction looks the row up by the fulfillment id
    alone, and that statement returns no row.
