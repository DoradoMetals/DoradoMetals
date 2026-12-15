# order-reference: one form for the order reference

## Why

An order has one reference. The database builds it in
`api/src/db/orders/sql/order_reference.sql` (`PO-1042`, `SO-1042`). Every
view, list, search, timeline row, PDF, email subject, email body and
attachment file name prints that form, so a reference a person copies from
any of them is the one the order search and the wire match read.

## Rules

1. The reference a mail prints is built in SQL only. No file under
   `api/src/domains/documents` or `api/src/shared` builds a reference from
   a number and a prefix. `shared/utils/formatOrderNumbers.ts` is deleted,
   with its imports.
2. Every email subject, and every attachment file name that prints an order
   number, prints the `reference` of the order view, character for character. A body that prints an order
   number prints the reference; the status mails and the order-received
   mail print none in the body, and the refiner copy prints it.
3. Where an email is built from a row that has no reference, the statement
   that reads the row returns it as `order_reference` through the
   `order_reference.sql` fragment. No second spelling of the fragment.
4. A test proves the agreement: for one purchase order and one sales order,
   the subject, a body that prints an order number and each attachment file
   name that prints one hold the reference that `GET /api/orders/:id` returns,
   and none holds another form (`PO - `,
   `SO - `, a zero-padded number).
5. Tests that import `formatOrderNumbers.ts` read the reference from the
   order instead.

## Not in this lane

The Figma texts (a Figma pass makes them `PO-1042` when Jacob accepts the
form). The refiner lot references (`RP-`, `RS-`). A new number format.
`transactions/rails/rules.ts` `referenceFor`, which builds the transfer
reference of a charge and a payout in the same form.

## Done when

`grep -rn "formatOrderNumbers\|PO - \|SO - " api/src` finds nothing, the whole
API suite is green, and typecheck and every gate lint exit 0.
