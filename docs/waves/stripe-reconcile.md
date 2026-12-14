# Lane `stripe-reconcile`: one door stores the live state of a payment

API only, no migration. Tests first (ruling 153). The rules this lane
builds on are in `docs/waves/stripe-truth.md`.

## Why

A webhook event makes the API read the payment from Stripe and store
that state. A sale cancel reads the same live payment, and decides by
it, but stores nothing. One door does both: every place that reads the
live payment of an order stores what it read, the way the webhook
stores it.

## A. The door

`transactions/service.ts` `reconcileIntentFor(order_id)` resolves to
the live Stripe object of the order's intent, or to null when the
order has no intent row with a provider reference. Before it resolves
it has done, for that provider reference, what `applyIntentEvent`
does for an event, except the order placed email: the stored row takes
the live state, and a live `succeeded` for a sale settles or reports by
the rules of the webhook. The door sends no email. The order placed
email is the webhook's: the event that follows finds it not sent and
sends it, or sends none for an order cancelled by then. The door
records no payment instrument.
`applyIntentEvent` and the door share one function for the stored
state and the settlement, `storeLiveIntent` in `transactions/service.ts`
beside the door. `storeLiveIntent` resolves to the id of the order
whose placed email is due (a sale it settled while the order is open)
and to null for every other case; the webhook confirms on that id and
the door does not read it. The webhook imports that file, and the
service never imports the webhook, so there is no import cycle; nothing
is written twice. `liveIntentFor` is deleted. The door makes a Stripe
call, so it is never called inside a transaction: the side-effect scan
(`shared/db/tests/transaction-side-effects.test.ts`) names
`reconcileIntentFor` where it named `liveIntentFor`.

## B. The sale cancel stores what it read

`cancelSale` calls `reconcileIntentFor` where it called
`liveIntentFor`. So:

1. A live `canceled` is stored. A row that is `canceled` is not an
   open intent: `findOpenForUser` does not return it to a later
   placement.
2. A live `processing` or `succeeded` is stored before the cancel is
   refused. For `succeeded` the payment lands refundable, so the admin
   who is told to refund first sees a payment to refund.
3. When the cancel cancels the intent at Stripe, the row takes the
   object Stripe returned from that call (its status and its amounts),
   not an object built in the API.
4. When the order is refused under the lock after Stripe cancelled the
   intent, the Conflict also says the payment was cancelled at Stripe.
   The refusal of an order that is cancelled already takes no such
   words.

## C. The webhook reads Stripe only for a row it holds

`applyIntentEvent` looks for the stored row by the event's intent id
first. With no row for that reference it makes no Stripe read and
answers as before for an event that matches no row.

## D. One order placed email for a sale

The email service records the order placed email of a sale as
`sales_order_created`. The webhook looks for that kind before it
confirms, so a repeated `succeeded` event for a sale sends no second
email.

## E. Amounts come from an object that holds them

`updateFromProvider` writes the stored amounts only from an object that
holds an `amount`. The answer of a Stripe cancel for an intent Stripe
holds cancelled carries a status and no amount: the row takes the
status and keeps its amounts.

## Tests

1. `reconcileIntentFor`: no intent row, and a row with no provider
   reference: null, no Stripe read. A row whose stored state differs
   from the live state: the row takes the live state and the live
   object is returned. A live `succeeded` on a sale owed that amount:
   settled once; a second call settles nothing more. The door records
   no email; the event that follows through `applyIntentEvent` calls
   `confirm` once.
2. Cancel with a live `canceled`: the stored row is `canceled`, and
   `findOpenForUser` for that customer does not return it.
3. Cancel with a live `processing`: refused, the stored row is
   `processing`. With a live `succeeded`: refused, the stored row is
   `succeeded` and the order's payment is refundable.
4. Cancel of an open intent: the stored row holds the status and the
   amounts of the object the Stripe cancel returned.
5. A refusal under the lock after the Stripe cancel: the message
   names the cancelled payment.
6. A webhook event for an intent id with no row: no `retrieveIntent`
   call; the answer is unchanged.
7. Every case of `stripe-truth` passes with the door's new name in
   its test world and no other change. A case that C changes (an
   event for an intent id with no row) is rewritten to C.
8. The side-effect scan refuses `reconcileIntentFor` inside a
   transaction, and finds no hit in the code.
9. A `succeeded` event for a sale whose order placed email is recorded
   as `sales_order_created`: `confirm` is not called. With no recorded
   email: once. A case that seeds the recorded email of a sale seeds
   that kind.
10. A cancel whose Stripe call answers that the intent is cancelled
    already (the answer holds no amount): the stored row is `canceled`
    and its amounts are unchanged. An object that holds an amount
    writes it, as before. The same holds for `cancelIntentByRef` with
    the recorded answer of Stripe for an intent it does not hold.
11. A live `succeeded` for the intent of a purchase order, through the
    webhook and through the door: the row stores `succeeded`, the
    charge transfer stays `Due`, no transfer event is recorded and
    `confirm` is not called.
12. A live `succeeded` that covers less than the order owes, through
    `cancelSale` and through the webhook: the stored row is
    `succeeded`, the error reporter is called once with the order id,
    the charge transfer stays `Due` and the credit reserve stays
    reserved. The cancel is refused.
13. The webhook event first, then the door: the door adds no settlement
    row, no transfer event and no ledger move, and sends no email.
14. A sale cancel whose live intent is `requires_capture`: the intent
    is cancelled at Stripe once, the stored row is `canceled` and the
    order is cancelled.

No test calls Stripe: each one hands the service a fake world or a
cassette.

## Out of scope

Placement reads the stored status of the open intent (a live read on
every placement is Jacob's call). The abandoned-sale sweep (lane
`sweeps-and-matching`).

## Gate

`pnpm check` green.
