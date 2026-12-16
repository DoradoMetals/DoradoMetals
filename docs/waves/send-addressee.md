# send-addressee

A staff member who sends a document from an order is told when the order has no
email to send to.

## Words

- **Addressee**: the user of the order (`orders.orders.user_id`, then
  `auth.users.email`). An order has **no addressee** when it has no user, the
  user's email is empty, or the email is a placeholder.
- **Placeholder**: the address a phone sign-up holds until the user gives an
  email, `<digits>@phone.dorado.invalid` (`temporaryEmailFor` in
  `accounts/auth/rules.ts`). No mailbox stands behind it.
- **Document send**: one of three routes, each of which mails one PDF of one
  order through `emails.sendDocument`:
  `POST /api/orders/:id/documents/:kind/send`,
  `POST /api/orders/:id/imports/:pdf_id/send`,
  `POST /api/emails/purchase_order_priced`.

## Rules

1. A document send for an order with no addressee answers 422 with a named
   domain error raised in `documents/emails/rules.ts`. The message names the
   order. It is the answer the lead document send gives for a lead with no
   email.
2. That answer writes nothing and sends nothing: no `media.pdfs` row, no stored
   file, no `media.emails` row, no call to the mail transport. The addressee is
   read before a document is rendered or stored.
3. A document send for an order with an addressee answers 200 with the body
   of the send, writes one `media.emails` row and calls the transport once.
4. The guards of the three routes do not change, and a refusal by a guard comes
   before the addressee check: a caller the route refuses gets 401, 403 or 404
   and never learns whether the order has an email.
5. Every other order mailer (order received, shipment sent, shipment received,
   pickup complete, appointment booked, payout sent and the rest) sends nothing
   and raises nothing for an order with no addressee: no user, an empty email
   or a placeholder.
6. The condition "has an addressee" is written once. The three routes and
   every mailer of `emails/service.ts` read it from one place, and the
   placeholder domain is spelled once, where the auth rules declare it.

## Test cases

1. `POST /api/orders/:id/documents/:kind/send`, an order whose user has an empty
   email, a kind the order offers: 422; the transport stub got no call. The
   count of `media.pdfs` rows of the order and of `media.emails` rows of the
   order is the same after as before; a test asserts the counts at the service,
   where it passes its transaction.
2. The same for `POST /api/orders/:id/imports/:pdf_id/send` with a listed
   import.
3. The same for `POST /api/emails/purchase_order_priced` as the owner.
4. Each of the three routes, an order with an addressee: 200, one new
   `media.emails` row with the order's id, one call to the transport.
5. Each of the three routes, a caller the guard refuses (an employee the order
   is not assigned to; a customer who is not the order's user on the priced
   route), an order with no addressee: the guard's status, not 422.
6. `sendOrderReceived` and `sendShipmentSent` for an order with no addressee
   resolve, write no `media.emails` row and call no transport.
7. An order with no user (`user_id` NULL), where a test can build one: the
   first route answers 422.
8. Each of the three routes, an order whose user holds a placeholder: 422, the
   transport stub got no call; at the service no `media.pdfs` and no
   `media.emails` row is written.
9. Each order mailer of `emails/service.ts`, an order whose user holds a
   placeholder: it resolves, the transport stub got no call and no
   `media.emails` row is written.
10. An order whose user holds an address that ends in the placeholder domain
    with other text before it, and one whose address holds the domain as a
    part of a longer domain (`a@phone.dorado.invalid.example.com`): the first
    has no addressee, the second has one.
11. The generated document send: for an order with no addressee the renderer
    and the store get no call; for an order with an addressee each gets one.
12. The import send for an order with no addressee: the bytes of the stored
    file are not read.
13. An address whose domain holds more text before the placeholder domain
    (`a@xphone.dorado.invalid`) is an addressee.

## Out of scope

- `POST /api/emails/pickup_complete` and what it answers when its mailer was
  sent before.
- The lead document send and the refining order send.
- A screen change. The staff card shows the error text the API gives, as it
  does for every failed send.
