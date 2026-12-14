# stripe-truth

One lane, one rule: **what we store about a Stripe payment is what Stripe
holds when we write, and a sale is cancelled only when Stripe agrees.**
Tests first
(ruling 153). No migration, no screen change.

## A. A webhook event is a signal, not the state

`applyIntentEvent` (`transactions/webhook.ts`) re-reads the intent from
Stripe (`stripe.retrieveIntent(id)`, part of the `LIVE` world) and passes
the live object to `updateFromProvider`. An event that arrives late or twice
therefore writes the state Stripe holds at the read, whatever the event
says. The decisions after the write (settle, confirm, report) read the
live object too.
When the read fails, nothing is written and the error goes to the error
handler, so Stripe sends the event again.

When the order of the intent is cancelled, `applyIntentEvent` reports the
event through `reportError` and does not run `confirm`: no "order placed"
email goes out for a cancelled order. The settled payment lands
refundable.

## B. A sale cancel asks Stripe first

`cancelSale` (`orders/service.ts`) checks `assertSaleCancellable` on the
order it read. Then, before its transaction, it reads the live intent of
the order (`liveIntentFor(order_id)`, a door of the transactions service):
the intent Stripe holds for the order's payment intent row, whatever status
that row stores, or null when the order has no intent with a provider
reference.

- `processing` or `succeeded`: the cancel is refused with a Conflict that
  says to refund first (ruling 133). For `processing` the message also
  says to wait until the payment settles or fails, because a payment
  that is processing cannot be refunded. The order and the credit
  reserve are not written.
- `canceled`: no Stripe call follows.
- any other status: the intent is cancelled at Stripe first. When that
  call fails, its error goes to the error handler, the order is not
  cancelled and `cancelled_at` stays null.

Only then does the database cancel run, and it checks
`assertSaleCancellable` again under the lock. When Stripe cancelled the
intent and the database cancel does not commit, the order is open and its
intent is cancelled: a second cancel reads a live `canceled`, makes no
Stripe call and cancels the order.

`liveIntentFor` takes the place of `openIntentRefFor` in
`SALE_CANCEL_WORLD`, so the cancel tests keep their fakes, and
`openIntentRefFor` is deleted with its last caller. The refusal is a named
domain error raised in `rules.ts`. Nothing irreversible goes inside the
transaction: the Stripe calls are before `BEGIN`.

## C. Placing on a processing intent

`placeSale` (`orders/place.ts`) makes no `authorize` call when the intent is
`processing`: its amount is fixed and `assertRepairable` has already proved
it equals the cart. The placement returns the order.

## Tests (red first)

`transactions/tests/webhook-updates.test.ts`:
1. A settled intent, then a late `payment_failed` event: the stored status
   stays `succeeded` and `refundable` stays the settled amount (the test
   asserts the live state in place of the event's status).
2. An event for an intent whose order is cancelled: `confirm` is not called
   and the error reporter is.
2a. The live read fails: the call rejects and the stored row is unchanged.
1a. An event that says `processing` while Stripe holds `succeeded` for an
    order owed that amount: the order settles and `confirm` runs once.
1b. An event that says `succeeded` while Stripe holds `processing`:
    nothing settles and `confirm` does not run.
1c. With no world handed in, `applyIntentEvent` reads the provider (a
    cassette whose state differs from the event): the stored row takes
    the cassette's state.
2b. A cancelled order with a charge transfer, then a late settlement: the
    transfer is `Received` and the credit reserve stays `Released`.

`orders/tests/cancel-sale.test.ts`:
3. The live intent is `processing`, and the same for `succeeded`: 409 with
   a message that names the refund, the Reserve row stays `Reserve`,
   `cancelled_at` is null, no Stripe cancel is made. The `processing`
   message names the wait; the `succeeded` message does not.
4. The Stripe cancel fails: the call rejects with that error,
   `cancelled_at` is null, the Reserve row stays and no label is voided.
5. An open intent that Stripe cancels: the order cancels, and the Stripe
   cancel ran before the database cancel.
5a. An order with no intent cancels with no Stripe call.
5b. An order that is not cancellable is refused before any Stripe read.
5c. The live intent is `canceled`: the order cancels and no Stripe cancel
    is made.
5e. Stripe cancels the intent and the database cancel does not commit:
    `cancelled_at` is null and the Reserve row stays. A second cancel
    with a live `canceled` makes no Stripe call and cancels the order.

`transactions/tests` (beside the tests of the service's other doors):
5d. `liveIntentFor` for an order whose stored intent row is `processing`
    gives the intent the provider returns; for an order with no intent
    it gives null and makes no provider read.

`orders/tests/cancel-sale-race.test.ts`: the late-settlement test stays
green; its worlds take the renamed member and nothing else changes.

`orders/tests/place-sale.test.ts`:
6. Placing on a `processing` intent with no order makes no `authorize` call
   and returns the order.
6a. Placing on a `succeeded` intent makes no `authorize` call.
6b. Placing on an open intent whose stored amount differs from the cart
    makes one `authorize` call with the cents of the cart.

`shared/db/tests/transaction-side-effects.test.ts`: the scan also refuses
a Stripe intent read and a Stripe intent cancel inside a transaction. It
knows each door by its name, through any receiver: `retrieveIntent`,
`cancelIntent`, `cancelIntentByRef`, `cancelPaymentIntent` and
`liveIntentFor`. The scan reads the line that opens the transaction too,
so a callback written on that one line is read.

No test calls Stripe: each one hands the service a fake world or a
cassette, as the tests of these files do.

## Out of scope

Whether staff may ship a sale while its ACH debit is processing, and the
label such a sale reads (waits on Jacob). The abandoned-sale sweep
(`sweeps-and-matching`).

## Done

The new tests are green, every older test under `domains/transactions` and
`domains/orders` is green, `transaction-side-effects.test.ts` is green, and
the lints and typecheck pass.
