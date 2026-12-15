# address-lock

An address in a customer's book is locked while an order in work uses
it: the customer's routes do not edit it and do not delete it. This lane
states what "uses it" means, in the one statement that decides.

## Rules

1. **An order in work is one whose state is neither `Completed` nor
   `Cancelled`.** The state is the derived label of
   `db/orders/sql/order_state.sql`, spliced in as it is in the other
   reads.
2. **An address is `locked` when an order in work of the same customer
   uses it**, in one of two ways:
   a. the order's `orders.addresses` row holds it as
      `source_address_id`;
   b. a shipment or a pickup of a fulfillment of that order names it
      (`shipping.shipments.shipper_address_id`,
      `shipping.shipments.recipient_address_id`,
      `fulfillments.pickups.pickup_address_id`).
   The customer is the order's customer: a parcel whose own `user_id`
   is empty locks for the order's customer.
3. **A draft does not lock.** A fulfillment with no order follows the
   book: deleting the address clears the draft's column, as the foreign
   key says.
4. **A `Completed` or `Cancelled` order does not lock.** Its own
   `orders.addresses` rows are its record.
5. **One statement decides.** `locked` is the expression of
   `db/places/user-addresses/sql/view.sql`; `PATCH /api/addresses/:id`
   and `DELETE /api/addresses/:id` read it through
   `rules.assertNotOnAnActiveOrder` and answer its `Conflict`, and no row
   changes. No second check in TypeScript. The statements
   `db/places/addresses/sql/is_active.sql` and `active_among.sql`, and
   the repo and service functions that run them, are deleted: no code
   calls them.

## Test cases

1. An order in work whose shipment names the customer's second address
   as `shipper_address_id` (set by staff after placement through
   `PATCH /api/fulfillments/:id`; the order's
   address rows name the first): the second address reads
   `locked: true`; `DELETE` answers the `Conflict`, the book row and the
   address row stay, and the shipment's column holds the id; `PATCH`
   answers the `Conflict` and the address row is equal before and after.
2. The same for `recipient_address_id` and for a pickup's
   `pickup_address_id`.
3. The order becomes `Completed`: `locked: false`; `DELETE` answers 200.
4. The order is `Cancelled`: `locked: false` for an address held by
   rule 2a and for one held by rule 2b; `DELETE` answers 200.
5. A draft names the address: `locked: false`; `DELETE` answers 200 and
   the draft's column is empty.
6. Rule 2a as before: the source address of an order in work is locked.
7. Another customer's order in work does not lock this customer's
   address.
8. The list (`GET /api/addresses`) and the one-row read agree on
   `locked` for each case above.
9. A `PATCH` that changes the label only is refused for a locked
   address.
10. A parcel with no `user_id` locks the address for the order's
    customer.
11. An address a `Completed` order held and an order in work names is
    locked.
12. Under `db/places`, `user-addresses/sql/view.sql` is the one file
    that splices the order state.

## Out of scope

The foreign keys of migration 140. Which address a label prints. The
staff routes.
