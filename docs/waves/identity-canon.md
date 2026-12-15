# identity-canon

One spelling for an identity value, set where it enters.

## Rules
1. **A uuid leaves the edge in lower case.** `uuidParam` and `uuidField`
   (`api/src/shared/http/validate.ts`) return the lower-case form, and
   `uuidLike` does the same; every id field of a parsed body does the same
   (one change in the contracts generator, not one per field). The
   database returns lower case, so a TypeScript compare of a request id
   with a row id then compares one spelling. Tests: `strictBody` returns
   lower-case ids for a contract of each of four domains; a lead, user,
   order or refiner `PATCH` and a bulk lead assign that name the present
   assignee in upper case write no assignment-history row; a settlement
   and an assay adoption that name a lot in upper case find it.
   A `user_id` that names the subject of a checkout read (the query
   string of the checkout doors and of the checkout quote, or the body
   of a checkout door that parses no body) is read through `uuidValue`:
   a caller who names their own id in upper case is the caller, staff
   who name a customer in upper case get that customer, and a value that
   is not a uuid is 400. An absent or an empty `user_id` names no subject:
   the caller gets their own. A body uuid with a space or a brace around it is
   400; the edge changes case only. `lint:contracts-derived` reads a
   hand-written `Uuid` field as it reads a hand-written
   `z.string().uuid()`.
2. **An email is stored in lower case and trimmed; a phone is stored in
   E.164.** `usersService.createFromLead` normalises both before the
   lookups and the insert, with the same rule migration 172 uses for
   phones (a US number: area code and exchange code each start 2 to 9). A
   phone that does not normalise is refused (422) in `rules.ts`, also
   when it is the lead's stored phone; the convert body can name another,
   and a correct phone in the body over a lead's stored phone that does
   not normalise converts (201). A blank phone is no phone: the customer
   is stored with none.
   Tests: a lead converted with `Jane@Example.com ` and `(512) 555-0199`
   gives a user row with `jane@example.com` and `+15125550199`; a second
   convert with another spelling of the same email or phone answers the
   same "taken" error as the same spelling. The welcome text goes to the
   E.164 number.
3. **A guard does not skip on an id it cannot read.** `refining/rules.ts`
   `assertUnsettled` refuses when a named lot is not in the list it is
   given (a unit rule: the settlement door refuses a lot that is not held
   before it). `crm/sms` `getConversation` answers 400 for a `user_id`
   that is not a uuid, and `crm/calls` `startCall` answers 400 for a
   `From` of `client:<id>` whose id is not a uuid.
4. **The wire reference rung matches a whole order number.**
   `db/payments/inbound/sql/candidates.sql`: `PO-12` does not match a memo
   that holds `PO-123` or `XPO-12`, and matches `PO-12.`, `PO-12/INV` and
   `po-12`. The same for `SO-`.

## Not in the lane
- Rows already stored in another spelling: a read-only count on dev and
  staging first; a backfill only if the count is not zero, as its own
  migration.

Tests first (ruling 153).
