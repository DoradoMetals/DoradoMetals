# label-claim

A shipment's label claim (`shipping_status = 'Label Pending'`) stands only
while a purchase is in work or its result is not known, and staff can end
one. One shipment gets one label.

API and contracts. No migration. No frontend surface.

## Words

- **Claim**: the committed statement `claim_for_label.sql`, which sets
  `Label Pending` on a shipment with no tracking number.
- **Refusal**: the carrier's answer to a label purchase with an HTTP status
  from 400 to 499. No label exists.
- **Unknown result**: every other way a purchase ends without a label in
  hand: a time-out, a network error, a 5xx answer, a process stop.
- **Release**: `shipping_status` set to empty on a shipment that is
  `Label Pending` and has no tracking number. A release does not bring back
  the status the shipment had before the claim.
- **Empty**: NULL.
- **Charge**: the `shipping` and `shipping_service` rows of
  `orders.transactions`. The **cost** is on the shipment.

## Rules

1. **Everything that can fail without the carrier runs before the claim.**
   In `buyLabel` and `buyReturnLabel` each read, each assertion and the rate
   quote come first. The claim is the last database statement before the
   purchase call, and no statement stands between its commit and that call.
2. **A refusal releases the claim.** The carrier client answers a purchase
   with a label or with a refusal, and throws on an unknown result. On a
   refusal the claim is released in its own transaction and the route
   answers 422 with the carrier's message. The shipment can be bought again.
3. **An unknown result keeps the claim.** Nothing releases a claim by age or
   on a thrown error. The route answers 500 or above. A purchase answered
   with neither a tracking number nor a file is an unknown result.
4. **A label with no file is voided, and a void releases the claim.** When
   the carrier confirms the void, the claim is released and the route
   answers as a refusal. When the void fails, the claim stands and the route
   answers an error. A label voided this way is not a cancelled label: the
   shipment never holds its tracking number and no `shipping.cancelled_labels`
   row is written.
5. **The label is recorded before the pickup is booked.** After a purchase
   returns a label, one transaction writes the tracking number, the file,
   `Label Created`, the charge and the cost. The pickup booking comes after
   it, in `attempt`; its row is written when the carrier confirms. A pickup
   that fails leaves a recorded label and no pickup row, and the buy answers
   200.
6. **Staff release a claim.** `POST /api/shipments/:id/label/release`, the
   guards of `POST /api/shipments/:id/label`, no body. One statement:
   release where the id matches, the status is `Label Pending` and the
   tracking number is empty, returning the row. No row: 409. The answer is
   the shipment as the shipment read gives it (`ShipmentRead`). `@dorado/client` gains the call beside the label buy.
7. **The order offers what the routes accept.** `OrderActions` is a list of
   named actions. While a shipment is `Label Pending` and has no tracking
   number, the staff list holds an action named `release_label_claim` and
   none named `buy_label`, in each direction. A shipment with a tracking
   number is offered neither. The customer's actions do not change. The
   contract does not change.
8. **A claimed parcel does not change.** While a shipment is `Label Pending`,
   `POST /api/fulfillments/set_method` away from SHIPMENT and a
   `carrier_service_id` change on `PATCH /api/shipments/:id` answer 409 and
   write nothing. Each of the two reads the shipment row `FOR UPDATE` inside
   its transaction before its first write.
9. **Placement and cancel answer for the order.** The label purchase after a
   placement commit (`orders/place.ts`) and the return label after a cancel
   commit (`orders/service.ts`) run in `attempt`. The basket clear and the
   confirmation run whatever the purchase did, and the answer is the order.
   `POST /api/orders/:id/cancel` answers 200 with the cancelled order when
   the return label purchase fails.
10. **A carrier call ends.** The FedEx client sets a time-out of 30 seconds
    on every call.
11. **Tracking with no number asks the carrier nothing.**
    `POST /api/shipping/get_tracking` on a shipment with no tracking number,
    claimed or not, answers the view and calls no carrier (`cancelled-labels`
    rule 5). No code changes for this rule; the cases hold it over HTTP.
12. **The record needs the claim.** The record transaction of rule 5, and
    the one of `buyReturnLabel`, writes onto the shipment only while it is
    `Label Pending` and has no tracking number; one statement holds the
    condition and the write. When it matches no row the transaction writes
    nothing: no number, no file, no status, no charge, no cost. The label
    the purchase returned is voided after the rollback, as rule 4 voids one:
    the shipment never holds its number and no `shipping.cancelled_labels`
    row is written. The route answers 409 when the carrier confirms the
    void and 500 or above when the void fails. Neither answer releases a
    claim or changes the shipment. A claim has no owner: of the purchases
    that return a label for one shipment, the first to record stands and
    the label of each other one is voided.

Check order on the new route: the guard, the strict parse of the id (400),
then the rule (404, 409). Throws live in `logistics/shipping/rules.ts`.

## Test cases

1. Order of events in `buyLabel`: with the rate quote failing, with the
   order link missing, and with no parcel chosen, the shipment's status
   after the call is what it was before it and the purchase is not called.
   The same three for `buyReturnLabel` where the read exists there.
2. A purchase the carrier refuses (status 400, and 422): the route answers
   422 with the carrier's message; the status is empty; no tracking number,
   no file, no charge row, no pickup row. A second buy on the same shipment
   reaches the purchase call.
3. A purchase that throws (a time-out; a 503): the status is
   `Label Pending`; a second buy answers 409 and the purchase is called
   once in all.
4. A label with no file: the void is called once; with the void confirmed
   the status is empty and the route answers 422; with the void failing the
   status is `Label Pending`.
5. A purchase with a label and a pickup that fails: the shipment has the
   tracking number, the file and `Label Created`; the charge row exists
   once; no pickup row; the buy answers 200. With the pickup confirmed: the
   same and one pickup row.
6. The record transaction fails after a label is bought: the status is
   `Label Pending` and a second buy answers 409.
7. Release: on a `Label Pending` shipment with no tracking number, staff get
   200 and the row with the status empty; a second call answers 409. On a
   shipment with a tracking number, on one with an empty status and on a
   `Label Created` one: 409 and the row is what it was. A customer, a
   visitor and an employee the order is not assigned to get what the guard
   of the label route answers. A malformed id: 400. An unknown id: 404. The
   `@dorado/client` call posts to the route with no body.
8. Actions, read by name: the staff actions of an order whose inbound
   shipment is `Label Pending` hold `release_label_claim` and not
   `buy_label`; with an empty status `buy_label` and not
   `release_label_claim`; a shipment with a tracking number is offered
   neither; the customer's actions hold neither.
9. `set_method` to PICKUP and a `carrier_service_id` change during
   `Label Pending`: 409; the fulfillment, the shipment and the pickup rows
   are what they were. The same two calls with an empty status answer as
   they do in the neighbouring tests.
10. Placement of a purchase order whose label purchase throws (a service
    case): the answer is the order; the basket is cleared; the confirmation is queued once;
    the shipment is `Label Pending`. With a refusal: the same and the status
    is empty.
11. Cancel of an order whose return label purchase throws (a service case):
    the answer is the cancelled order; `cancelled_at` is set.
12. The FedEx client passes a 30 second time-out on each of its calls (the
    request options the stub records).
13. `get_tracking` on a shipment with no tracking number, with an empty
    status and with `Label Pending`, for staff and for the customer: 200 with
    the view and the carrier stub records no call.
14. Two buys of one shipment at the same time: one reaches the purchase
    call, the other answers 409 (`statement-log` helpers).
15. `shared/db/tests/transaction-side-effects.test.ts` is green: no carrier
    call stands inside a transaction.
16. Staff release the claim while a purchase is out, then the purchase
    returns a label: the shipment has an empty status and no number, the
    charge and the cost are what they were, the void is called once with
    the label's number, no `shipping.cancelled_labels` row is written and
    the buy answers 409. A buy after it answers 200. With the void failing:
    500 or above and the shipment is what the release left. The same for
    `buyReturnLabel`.
17. Staff release the claim while purchase A is out; buy B claims, buys and
    records; then A returns a label: the shipment holds B's number, file,
    charge and cost; A's label is voided once; A answers 409; no
    `shipping.cancelled_labels` row. The carrier stub gives each purchase
    its own number by the order the calls came in.
18. Staff release the claim while purchase A is out; buy B claims and is
    out; A is refused; buy C claims, buys and records; then B returns a
    label: the shipment holds C's number; B's label is voided once; B
    answers 409. No statement of the lane sets a tracking number on a row
    that holds one.
19. The record transaction fails after a label is bought (case 6): the
    order's shipping charge and service and the shipment's cost are what
    they were before the buy.
20. Each request the FedEx client sends (the token request, a rate quote, a
    purchase, a void, a pickup booking, a tracking read) goes out through
    the client that holds the 30 second time-out; the test tells that
    client's calls from a call on the HTTP library itself, and counts none
    of the second kind.
21. The `@dorado/client` release call sends a request with no body at all.
22. `set_method` away from SHIPMENT and the `carrier_service_id` patch: the
    statement log of each holds a `FOR UPDATE` read of the shipment row
    before the first write of its transaction.
23. A purchase answered 200 with neither a tracking number nor a file: the
    status is `Label Pending`, no release ran, and the route answers 500 or
    above.
24. A record that writes no row (case 16): the fulfillment row of the
    shipment, `updated_at` and status included, is what it was.
25. While the void of a label that lost its claim is out, a second buy
    claims the shipment: after the first buy answers 409 the shipment is
    `Label Pending` with no tracking number.
26. A recorded label sets the fulfillment of the shipment to `PENDING`.
27. A recorded label holds `label_type` `Generated`.
28. A return buy whose label carries no cost keeps the cost the leg held.
29. A record that writes no row on a shipment with a `Carrier Pickup`
    handoff: no pickup is booked and no pickup row is written.
30. A buy whose label carries a cost, on a shipment that holds another
    cost: the shipment holds the cost of the label.
31. A second buy claims the shipment after a record wrote no row and
    before its label is voided: after the first buy answers 409 the
    shipment is `Label Pending` with no tracking number.

## Out of scope

- The frontend surface for the release (drawn with the shipments pass).
- A carrier look-up of a claim's result.
- The text the customer sees for `Label Pending`.
- Pickup booking after a failed one.
