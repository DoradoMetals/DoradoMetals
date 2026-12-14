# payout-doors

One lane, four sets of rules about when money may leave. Tests first (ruling 153). No
migration, no screen change, no new endpoint. It starts after `payout-method`
is merged: both edit `transactions/payouts/service.ts` and
`transactions/rails/rules.ts`. The doors are `openPayout` and `sendPayout`
(`transactions/payouts/service.ts`), `requestCharge`
(`transactions/charges/service.ts`), `addFunds` (`orders/service.ts`),
`patchDetails` (`transactions/details/service.ts`),
`assertOneMethodChangeable` and `actionsFor` (`orders/rules.ts`).

## A. A transfer with an unknown outcome stays one transfer

A call to Moov ends in one of three ways, and the code names each:

- **sent**: Moov answered with a transfer.
- **refused**: Moov answered with a definite 4xx other than 408, 409 or 429.
- **unknown**: anything else. A network failure, a timeout, a 5xx, a body
  that does not parse.

Rules:

1. `providers/moov/live.ts` `ask` throws a typed error that carries the HTTP
   status, or no status for a network failure. The token call that runs
   before it throws the same error by the same rule: a refused token is a
   refused call, and nothing was sent. The fake can be told to record a
   transfer and then throw either kind.
2. One helper in `shared/`, beside `attempt.ts`, runs an outbound call and
   answers `sent | refused | unknown` (`lint:one-catch` allows a catch only
   under `shared/`).
3. `sendPayout` and `requestCharge` use it. On `refused` the row moves to
   `Failed`, unchanged. On `unknown` the row stays `Processing` with the
   `failure_reason` "provider outcome unknown - resend this row, do not open
   a new one".
4. A `Processing` row is a standing transfer: `openPayout` for the same
   order refuses without an override reason and a step-up (the rule for every
   standing row, unchanged). A resend of the same row uses the same idempotency
   key, so Moov answers with the transfer it already made.
5. `sendPayout` and `requestCharge` return the `Processing` row on
   `unknown`; they do not throw. A resend that Moov answers writes the
   transfer's `provider_ref` and clears the `failure_reason`.
6. A charge has the same door as a payout, and a narrower one.
   `requestCharge` runs again on a charge that is `Processing` and holds
   no `provider_ref`, with an override reason and a step-up
   (`RequestChargeBody` gains the optional `override_reason` that
   `SendPayoutBody` has; the controller passes the session). It sends the
   same idempotency key. A charge in any other state past `Due`, and a
   `Processing` charge that holds a `provider_ref`, is refused, unchanged.
   Without this door the only way out of an unknown outcome is to fail
   the charge and open a new one, and a new row has a new key.
7. A resend ends by the same three answers. `refused`: the row moves to
   `Failed`. `unknown` again: the row stays `Processing` and keeps the
   note. `sent`: rule 5.
8. `requestCharge` is `(transfer_id, bank_link_id, body: OverrideBody,
   session_id, is_owner)`; the first two arguments stay as they are.

## B. Each door that moves money checks the order first

1. `openPayout` takes a purchase order only (`assertDirection`), and refuses
   a cancelled order.
2. `openPayout` on an order with no split needs an override reason and a
   step-up, the same as a standing transfer, when the order's method is
   `DORADO_ACCOUNT` or when the ledger has already credited the order
   (`ledger.hasCreditFor`). A split order opens its bank share unchanged.
3. `addFunds` refuses a cancelled order. On an order with no split it
   needs an override reason and a step-up when a payout transfer for the
   order stands past `Not sent` and `Failed`. On a split the account share
   is a share of its own: the bank share's transfer does not count, and
   the ledger rule (`ledger.hasCreditFor`) is the only one.
4. `patchDetails` runs the checks of `assertOneMethodChangeable` before
   `setMethod`.
5. `actionsFor` offers no `send_payment` and no `add_funds` on a cancelled
   order.

The override reasons live in `transactions/rails/rules.ts` with the ones
that exist; every refusal is a named domain error.

## C. A charge draws from the debit method of the link's own bank account

`payout-method` binds the CREDIT method of a link, which is right for a
payout and wrong as the source of a charge. `requestCharge` lists the
methods of the link's `moov_account_id` and takes the one debit method of
the link's `moov_bank_account_id` (one function in `rails/rules.ts`, beside
`methodFor`, with its own type table). None, or more than one: the charge is
refused with `Conflict` and nothing is sent. The debit method is not stored.
The debit type is `ach-debit-collect`: Moov's documents name it as the
method that pulls from a customer's verified bank account, and
`ach-debit-fund` as the method that tops up our own wallet
(docs.moov.io/guides/money-movement/payment-methods, read 2026-12-14). The
documents do not agree on the capability the destination needs; the build
does not depend on it, and the first live charge will say. The rail of
the link plays no part: a charge is an ACH debit whatever rail the link is
paid on. The refusal is its own assert in `rails/rules.ts`; the function
that finds the method (`debitMethodFor`) returns the method or null.

## D. Small rules on links and rails

1. `payTo` never raises on a link whose method another link already holds:
   it leaves that link unbound (the read stays a 200).
2. A verify of a link that is already verified and bound changes nothing.
3. `sendPayout` refuses a transfer whose rail is not the rail of the link
   it pays (`Conflict`).
4. A link that staff recorded by hand (`linked_by` `vendor_form`) is not
   offered and not accepted for a customer's order: `payTo` leaves it out
   and `assertPayoutLink` refuses it with `Conflict`. `assertPayable` already refuses it at
   the send; this rule says so at the choice. The refiner order path does
   not change.

## E. Rules added in the second round

1. **The send reads the order too.** `sendPayout` on a customer order's
   payout runs the checks of `openPayout` again before anything is
   sent: the order is a purchase order and is not cancelled (B.1), and
   on an order with no split the send needs an override reason and a
   step-up when the order's method is `DORADO_ACCOUNT` or the ledger
   has credited the order (B.2). One reason and one step-up serve this
   rule and the standing-row rule together. A refiner order's payout
   is sent as before.
2. **A failure by hand of a row with no answer is an override.** A row
   that is `Processing` and holds no `provider_ref` moves to `Failed`
   by hand only with an override reason and a step-up, for a payout
   and for a charge. The two patch bodies gain the optional
   `override_reason`; it does not count as the one field the patch
   names; the two controllers pass the session and the owner flag. The
   reason is written on the row. Every other failure by hand is
   unchanged.
3. **An answer is never lost.** When the answer of a send arrives for a
   row that is no longer `Processing`: `sent` writes the `provider_ref`
   on the row, keeps the state, and writes the `failure_reason`
   "provider answered after this row left Processing - the provider
   holds this transfer"; `refused` and `unknown` change nothing, whatever
   the row's state is (`Failed`, or `Sent` or `Received` by hand). The
   call returns the row and does not throw.
4. **A charge resend names the row's own link.** On a resend (a
   `Processing` charge with no `provider_ref`), a `bank_link_id` that is
   not the row's own is refused with `Conflict` and nothing is sent.
5. **A provider's status is not our status.** `ProviderError` names its
   field `provider_status`. A `ProviderError` that reaches the error
   handler is answered 502 with the message "payment provider error";
   the provider's status and path go to the log and not to the answer.
   The message of a `ProviderError` holds the method, the path and the
   status, and no part of a response body.
6. **A method that any link holds stays with that link.** D.1 holds
   whoever's link holds the method: `payTo` leaves the link unbound and
   answers 200. Every place that binds a method (`payTo`, the verify of
   micro-deposits) goes through one function with that rule, so a
   verify answers as before and leaves the link verified and unbound.
7. **"A payout transfer stands" reads every payout row of the order.**
   B.3, `assertPayoutMethodChangeable` and the two checks of
   `setPayoutMethods` (one method, a split) count any payout row of the
   order past `Not sent` and `Failed`, not the newest row only. So a
   `Sent` payout still stands after a later row is opened with an
   override.
8. **Cases over HTTP and at the edges.** Over HTTP, a charge resend with a
   reason and a fresh step-up is answered 200 and one without a step-up
   403. On a split order whose account share is credited, the bank
   share opens with no reason. `payTo` leaves out a link recorded by
   hand when another link of the customer is bound in the same call.
   A 422 answer whose body holds a marker text, and a 200 answer that
   is not JSON and starts with a marker text, each give a `ProviderError`
   whose message does not hold the marker. A charge resend writes its
   `override_reason` and a test reads it back.
9. **A late answer overwrites nothing.** This adds to rule 3. When the
   row holds no `provider_ref`, the late `sent` answer writes it. When
   the row holds one that is not the provider's (staff typed it when
   they marked the row `Sent`), the row keeps its own and the note ends
   with ` as <the provider's transfer id>`. When the row held a
   `failure_reason`, the note ends with ` (before: <that text>)`; with
   both, the note reads `<text> as <id> (before: <that text>)`. A
   second late answer with the same transfer id changes nothing, on a
   row that held no reference and on one that keeps its own.
10. **The override of rule 2 on a refiner order's row is the owner's.**
    A failure by hand of an unanswered row of a refiner order that
    holds a bank link is refused 403 for staff who are not an owner,
    as the send of that row is. With no override needed, the failure
    by hand is unchanged for every member of staff.

Tests for section E (red first): the two rails test files, the orders
`addFunds` and method-change tests, `shared/tests` for the error
handler and `outbound`, and one HTTP test per new door.

## Tests (red first)

`domains/transactions/tests/payout-rail.test.ts`:
1. The fake records the transfer, then throws a network error: the row is
   `Processing`, not `Failed`; a second `openPayout` with no reason is 409;
   a resend of the row sends the same idempotency key and the fake holds one
   transfer.
2. The fake answers 422: the row is `Failed` (stays green).
3. A credited `DORADO_ACCOUNT` order: `openPayout` with no reason is 409;
   with a reason and a step-up it opens.
4. `openPayout` on a sale is refused as `Invalid` (422, what
   `assertDirection` raises). `openPayout` on a cancelled purchase is 409,
   with a reason and a step-up too.
5. `addFunds` after a `Sent` ACH payout with no reason is 409; on a
   cancelled order it is 409.
6. `patchDetails` to another method while a payout stands is refused.

`domains/transactions/tests/charge-rail.test.ts`:
7. The same unknown outcome for `requestCharge`: the row stays `Processing`.
   Then rule A.6: with no reason the second request is 409; with a reason
   and a fresh step-up it sends the same idempotency key, the fake holds
   one transfer, the row holds a `provider_ref` and no `failure_reason`.
   A `Processing` charge that holds a `provider_ref` is refused with a
   reason too. A `Failed` charge is refused with a reason too.

`domains/orders/tests/rules.test.ts`:
8. `actionsFor` a cancelled order holds no `send_payment` and no
   `add_funds`.

A unit test for the new helper: each of the three answers, and the 408, 409
and 429 cases answer `unknown`. A test of `ask` in `providers/moov/tests`
with a stubbed `fetch`: a non-2xx answer throws the typed error with its
status, a network failure throws it with no status, and a 2xx body that
does not parse gives `unknown` through the helper.

Section C changes what a charge needs, so the older tests that send a
charge give the link's bank account a debit method in their fixtures (the
test agent edits them before the build; they are green before and after).

`domains/transactions/rails/tests/charge-source.test.ts` (section C):
9. The link's bank account has one `ach-debit-collect` method: the charge
   is sent, and the transfer the fake records draws from that method and
   not from the credit method the link holds.
10. The Moov account has a debit method of another bank account only: 409,
    no transfer, the charge stays `Due`.
11. The link's bank account has two `ach-debit-collect` methods: 409, no
    transfer.
12. The link's bank account has an `ach-debit-fund` method only: 409, no
    transfer.
13. After a charge that was sent, the link row holds the same
    `payment_method_id` as before.
A unit test for the new function beside `method-for.test.ts`: one match,
none, two, another bank account, another type, a link with no bank account
id.

`domains/transactions/banks/tests/method-binding.test.ts` (section D):
14. Two links of one customer whose bank account is the same: `payTo`
    answers 200, one link holds the method and the other holds none.
15. A second verify of a verified and bound link: the answer is as the
    first, the row is unchanged (status, method, `updated_at`) and the fake
    recorded no new call.

`domains/transactions/tests/payout-rail.test.ts` (section D):
16. A transfer whose rail is not the rail of its link: send is 409, no
    transfer, the row stays `Not sent`.
17. A customer's `payTo` list holds no `vendor_form` link, and the choice
    of one for a customer's payout is refused.

## Out of scope

Which purchase cancels are blocked or need an override, and whether a
cancelled sale may reopen (both wait on Jacob). The Payment card's text for
a provider error (frontend; it lands in Figma first, ruling 154).

## Done

The new tests are green, every older test under `domains/transactions`,
`domains/orders` and `providers/moov` is green, and the lints
(`lint:one-catch`, `lint:domain-errors`, `lint:no-throw-in-services`) and
typecheck pass.
