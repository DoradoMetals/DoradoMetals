# payout-method

One lane, one rule about which Moov payment method a bank link holds, and
one about who may start a bank link. Tests first (ruling 153). No migration,
no screen, no new endpoint.

## A. A bank link holds the payment method of its own bank account

`payments.bank_links` stores `moov_bank_account_id` (Moov's id for the bank
account, written when the link is made) and `payment_method_id` (the method a
payout is sent to). The rule: **a link's `payment_method_id` is always a
method of the link's own `moov_bank_account_id`, of the credit type for the
link's rail.**

- The Moov provider's payment method carries its bank account id:
  `MoovPaymentMethod.bankAccountID: string | null` (`providers/moov/types.ts`),
  mapped from `bankAccount.bankAccountID` in `live.ts`, and given by the fake
  for every method it offers.
- One table, rail to credit type, beside the provider's other constants:
  `ACH` -> `ach-credit-standard`, `ACH_SAME_DAY` -> `ach-credit-same-day`,
  `RTP` -> `rtp-credit`. A rail with no entry has no method.
- One decision in `domains/transactions/rails/rules.ts`,
  `methodFor(link, offered)`: keep the methods whose `bankAccountID` equals
  `link.moov_bank_account_id` and whose type is the credit type for
  `link.rail`. Exactly one: that is the method. None, or more than one: it
  returns null, the link's `payment_method_id` stays null and the bind
  raises nothing. `payTo` and `verifyMicroDeposits` return as they do today
  for a link with no method; `assertPayable` refuses a payout to it
  (`Conflict`, as today).
- The two places that bind a method call it and nothing else decides:
  `verifyMicroDeposits` (`banks/service.ts`) and `payTo`
  (`payouts/service.ts`). `payTo` lists the methods of each link's own
  `moov_account_id`.
- A last-four value takes no part in the choice.
- A payout is sent only to a link that belongs to the payout's customer:
  `assertPayable` refuses a link whose `user_id` is not the transfer's
  counterparty (`Conflict`).
  A transfer with no counterparty (a payment that is not to a customer)
  is judged as before.
- A link with no rail, or with no `moov_bank_account_id`, has no method.
- The fake records the destination method of every `createTransfer` in the
  detail of its recorded entry, so a test can read where money went. A
  method the fake makes itself (`linkByProcessorToken`,
  `confirmMicroDeposits`) carries the id of its bank account.

## B. A bank link starts only from a real account

`linkToken`, `linkFromPlaid`, `linkByMicroDeposits` and `verifyMicroDeposits`
(`banks/service.ts`) call `checkoutService.assertRealAccount(user_id, 'link a
bank account')` first. An anonymous session gets 403 and no provider call is
made.

## Tests (red first)

New file `api/src/domains/transactions/banks/tests/method-binding.test.ts`
(`LOCKS.ORDERS` and `LOCKS.USERS`, the fake Moov):

1. Two customers link by micro deposits with account numbers that end in the
   same four digits; the first customer's credit method is offered first.
   Verify the second: its `payment_method_id` is the method whose bank account
   id is its own `moov_bank_account_id`.
2. Two customers link through `linkFromPlaid`. `payTo(second)` then
   `payTo(first)`: each link holds its own method and neither call throws.
3. One bank account offered as `ach-debit-fund` then `ach-credit-standard`:
   an ACH link holds the credit method.
4. The only method offered belongs to another bank account with the same last
   four: `payTo` returns, the link's `payment_method_id` stays null and
   `sendPayout` refuses the link with `Conflict`.
5. End to end, after case 2: open and send a payout to the second customer;
   the fake's recorded `createTransfer` names the second customer's method.
6. A payout whose named link belongs to another customer is refused with
   `Conflict`; the same customer's own link is paid.
7. An anonymous session that posts `/api/payments/banks/micro_deposits` gets
   403 and the fake records no `linkByNumbers`.
8. An anonymous session that posts `/api/payments/banks/link_token` gets 403
   and no provider call is recorded.
9. An anonymous session that posts `/api/payments/banks/link` gets 403 and no
   provider call is recorded.
10. An anonymous session that posts `/api/payments/banks/{id}/verify` gets 403
    and no provider call is recorded.

New file `api/src/providers/moov/tests/live-parse.test.ts` (no network, a
stubbed `fetch`): a payment-method list whose items carry
`bankAccount.bankAccountID` maps to `bankAccountID`; an item with no
`bankAccount` (the wallet) maps to null.

`api/src/domains/transactions/tests/bank-links.test.ts` offers methods with
no bank account id today; its fixtures gain the id, and its assertions keep
their meaning.

## Rules added in the second round

1. **A link that staff record by hand pays a refiner order only.** The
   vaulted route (`POST /api/payments/banks/vaulted`, `linked_by`
   `vendor_form`) is the one place where a method does not come from
   `methodFor`: the link has no `moov_bank_account_id` and staff enter its
   `payment_method_id`. Rule A is about every other link. `assertPayable`
   refuses with `Conflict` a `vendor_form` link on a transfer that holds no
   `refining_order_id`. On a refiner order it is judged as before, and only
   an owner names or uses a link there (`assertOwnerUsesRefinerLink`). One
   check covers a payout and a charge, because both call `assertPayable`.
2. **Each sentence of rule A has a case.** A unit test of `methodFor`: the
   credit type of each rail in the table; a rail with no entry has no
   method; two matches give null; a link with no rail gives null; a null or
   empty bank account id on the link or on the method gives null. A `payTo`
   case with links on two Moov accounts: each link gets the method of its
   own account. A link the fake made through `linkByProcessorToken`, with no
   method offered by the test, gets a method at `payTo`. A verify of a
   micro-deposit link for which no method matches returns the link with a
   null method and raises nothing.

3. **A bank link is paid for a customer or for a refiner order, and for
   nothing else.** A transfer with no `counterparty_user_id` and no
   `refining_order_id` (the payout or the charge of an order with no
   customer) has nobody a link could belong to: `assertPayable` refuses
   every bank link on it with `Conflict`, before the other link checks.
   A refiner order is judged as before. The order can still be paid by a
   method that needs no bank link.

## Out of scope

- A Moov account per customer (owner decision).
- Deleting the four `/api/payments/banks/*` routes that no screen calls
  (owner decision); until then they keep working for a real account.
- The amount or the state of a payout (`payout-doors`).

## Done

The new tests are green, every older test in `domains/transactions` and
`providers/moov` is green, `lint:domain-errors`, `lint:no-throw-in-services`,
`lint:domain-boundaries`, `lint:type-homes` and typecheck pass.
