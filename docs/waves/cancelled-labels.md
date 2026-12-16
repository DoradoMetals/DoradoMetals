# cancelled-labels

Ruling 186: a cancelled label stays on record and in view. Its tracking number
is kept and staff can see it, because a parcel can travel on a cancelled
label.

API, contracts, client and one migration. No frontend surface: the states are
drawn (`docs/design/state-catalogue.md`, "Cancelled label") and regrow with
the order page.

## Words

- **Live label**: the `tracking_number`, `label` and `label_type` on a
  `shipping.shipments` row.
- **Retire**: move a live label off the shipment row into a
  `shipping.cancelled_labels` row, in one transaction, and leave the
  shipment with no live label.
- **Cancelled label**: a `shipping.cancelled_labels` row.

## Schema

Migration `316_a_cancelled_label_stays_on_record.sql`, additive, `exchange`
neither read nor written, no row of an existing table changed.

`shipping.cancelled_labels`:

| column | type | |
|---|---|---|
| `id` | `uuid` PK `DEFAULT gen_random_uuid()` | |
| `shipment_id` | `uuid NOT NULL`, FK `shipping.shipments(id) ON DELETE RESTRICT` | |
| `tracking_number` | `text NOT NULL` | |
| `label` | `bytea` | the file, as the shipment held it |
| `label_type` | `text` | |
| `carrier_service_id` | `uuid`, FK `shipping.services(id)` | the service the label was bought on |
| `reason` | `text NOT NULL`, check in `cancelled` · `relabelled` · `edited` | |
| `cancelled_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `cancelled_by_id` | `uuid`, FK `auth.users(id)` | stamped by SQL from `app.actor_id` |

Index `(shipment_id, cancelled_at)`. The `audit_stamp` trigger as on the
sibling tables.

`shipping.tracking` gains `cancelled_label_id uuid`, FK
`shipping.cancelled_labels(id) ON DELETE CASCADE`, with an index. Empty: a
scan of the live label. Set: a scan of that cancelled label.

The generated contracts for both tables are written in the generator's form;
at merge the generator runs against dev and must produce the same files.

## Rules

1. **One way to take a label off a shipment.** One function retires: it
   writes the cancelled label (number, file, type, service, reason; time and
   actor by SQL), moves the shipment's scans to it (rule 4) and clears
   `tracking_number`, `label` and `label_type` on the shipment. All in the
   caller's transaction. No other statement sets a `tracking_number` that
   holds a value to NULL or to another value.
2. **Each path retires with its reason.**
   - `POST /api/shipping/cancel_label` and the sale cancel: after the carrier
     confirms the void, retire with `cancelled`; status `Cancelled`.
     `POST /api/shipping/cancel_label` on a shipment with no live label
     is refused (409): no carrier call, nothing written.
   - The address change (`relabel`): after the void, retire with
     `relabelled`; status `Cancelled`; then the new label is bought. A
     failed void leaves the number, the label, the status and the scans as
     they are and buys nothing.
   - `POST /api/shipments/:id/tracking` with a number that differs from the
     live one: retire with `edited`, then write the new number. The same
     number changes nothing and writes no cancelled label. A first number on
     a shipment that has none writes no cancelled label.
3. **A cancelled shipment that holds a number.** A shipment whose status is
   `Cancelled` and whose row holds a number: `POST /api/shipments/:id/label`
   retires that number with `cancelled`, with no carrier call, and then buys.
   No other answer for such a row changes.
4. **Scans follow their label.** Retiring sets `cancelled_label_id` on every
   scan of the shipment that has none. A refresh of the live label
   (`POST /api/shipping/get_tracking`) replaces only the scans whose
   `cancelled_label_id` is empty. No scan of a cancelled label is deleted by
   a refresh of another label.
5. **A shipment with no live label is not refreshed.**
   `POST /api/shipping/get_tracking` on it makes no carrier call, writes
   nothing, sends no mail and answers the view.
6. **Staff track a cancelled label.**
   `POST /api/shipments/:id/cancelled_labels/:label_id/tracking`, guards
   `requireEmployee` and the shipment's assignment guard. It asks the carrier
   for that number, replaces that cancelled label's scans, and answers the
   shipment view. It does not change the shipment's `shipping_status`,
   `est_delivery` or `delivered_at`, and it sends no mail. 404 for a label id
   the shipment does not hold.
7. **The view lists them.** `ShipmentView` gains:
   - `cancelled_labels`: for staff, each cancelled label of the shipment,
     oldest first: `id`, `tracking_number`, `label_type`, `carrier_service_id`,
     `reason`, `cancelled_at`, `cancelled_by_id` and its `tracking` scans.
     Never the `label` bytes. For a customer: an empty list.
   - `label_cancelled`: true when the shipment holds a cancelled label whose
     reason is `cancelled` or `relabelled`. Staff and customer.
   - `cancelled_label_moving`: true when a cancelled label holds a scan whose
     status is not `Label Created`. For a customer: false.
   - `tracking` holds the live label's scans only.
   The lists are built in `view.sql`; the two booleans are decisions in
   `rules.ts`.
8. **A cancelled shipment is not "sent".** The shipment-sent mail content
   counts a shipment as sent only when its status is none of `Label Pending`,
   `Label Created`, `Cancelled`.
9. **A shipment that holds a cancelled label is not deleted.** Each path that
   deletes a `shipping.shipments` row refuses it with a named domain error;
   the foreign key is the backstop.
10. **The carrier call stays outside the transaction** (the void before, the
    buy after). The retire and the status change are one
    transaction.
11. **The client reaches the new route** and its mutation invalidates the
    shipment and the order's shipments.
12. **A write that follows a carrier call is for the number the call
    named.**
    - The retire takes the number to retire and matches it against the
      shipment row, which it locks. A row that holds another number is not
      retired.
    - The cancel passes the number the carrier voided. When the row holds
      another number, it answers 409 and retires nothing.
    - The relabel and the sale cancel run after their caller's commit and
      raise no 409. The relabel of a shipment whose row holds
      another number retires nothing and buys nothing for that shipment;
      the address change stands. The sale cancel in that state stays
      cancelled and retires nothing.
    - The number edit reads the number it retires under the row lock.
    - The refresh locks the shipment row in its transaction and writes
      scans, status and dates only when the row holds the number the
      carrier was asked about. When it does not, the refresh writes nothing
      and answers the view.
    - The track of a cancelled label locks the shipment row in the
      transaction that writes its scans.
13. **`POST /api/shipments/:id/tracking` writes the shipment its URL
    names**, whichever shipment of the order it is, and sets
    `tracking_updated` on that shipment's order.
14. **A tracking repo verb reads or writes the scans of one label**: the
    live label's, or one cancelled label's. No verb deletes or lists a
    shipment's scans across labels.

Throws live in the domain's `rules.ts`. The database creates every id.

## Test cases

1. `cancel_label` on a labelled shipment (injected void): one cancelled label
   with the number, the file, the type, the service, reason `cancelled`,
   `cancelled_by_id` the staff user; the shipment has no number, no file, no
   type; status `Cancelled`.
2. `cancel_label` when the carrier refuses: no cancelled label; the shipment
   row is byte for byte what it was.
3. Sale cancel with a labelled Outbound shipment: as case 1. Carrier refusal:
   the sale stays cancelled, no cancelled label, the shipment row unchanged.
4. Address change with a labelled shipment: a cancelled label with reason
   `relabelled` holds the first number; the shipment holds the second
   number. Two address changes: two cancelled labels, oldest first.
5. Address change when the void fails: no cancelled label, first number
   stays, nothing bought.
6. `POST /api/shipments/:id/tracking`: another number writes a cancelled
   label `edited` with the first; the same number writes none; a first
   number writes none.
7. A shipment with status `Cancelled` and a number on the row:
   `POST /api/shipments/:id/label` (injected buy) writes a cancelled label
   with that number, makes no void call, and the shipment holds the new
   number.
8. Scans: a shipment with three scans is cancelled: the three carry the
   cancelled label's id and `ShipmentView.tracking` is empty. A new label is
   bought and refreshed with two scans: `tracking` holds the two, the
   cancelled label holds its three.
9. `get_tracking` on a shipment with no live label: the injected carrier
   function is not called, no row changes, no mail is recorded.
10. The new route: staff track a cancelled label (injected carrier function
    returns two scans): the cancelled label holds the two; the shipment's
    status, `est_delivery`, `delivered_at` and live scans are what they
    were; no mail. A customer, an unassigned employee, an unknown label id,
    a label id of another shipment: each refused as the guard or rule 6
    says, and nothing changes.
11. The view: staff see `cancelled_labels` with the keys of rule 7 and no
    `label` key; the order's customer sees an empty list, `label_cancelled`
    true and `cancelled_label_moving` false for the same shipment. An
    `edited` label alone leaves `label_cancelled` false.
    `cancelled_label_moving` is true for staff with one scan `Picked Up` and
    false with only `Label Created`.
12. The customer's `GET /api/orders/:id` after a cancel: the shipment carries
    no tracking number and no label file.
13. The shipment-sent content for a `Cancelled` shipment says not sent.
14. Deleting a shipment that holds a cancelled label is refused with the
    named error and both rows stay.
15. A source test: under `api/src`, outside the retire function's statement,
    no SQL and no patch sets `tracking_number` to NULL.
16. Each existing test that holds "the number stays on the row after a
    cancel" or "the number is cleared after a relabel" states rules 1 and 2
    in its place.
17. `POST /api/shipping/cancel_label` on a shipment with no number: 409,
    the carrier function is not called, the row is what it was. The same
    on a shipment whose only label is a cancelled one.
18. The client: the mutation of the new route sends
    `POST /api/shipments/:id/cancelled_labels/:label_id/tracking` and
    invalidates the shipment and the order's shipments.
19. A cancel that commits while a refresh waits for the carrier: the
    refresh writes no live scan, the status stays `Cancelled`, and the
    customer's view holds no scan.
20. A relabel that commits while a refresh of the first number waits for
    the carrier: the shipment holds the second number and no scan of the
    first as a live scan.
21. A number edit that commits while the cancel waits for the carrier's
    void: the cancel answers 409; the cancelled labels are the first
    number with `edited` and nothing else; the row holds the edited number.
    For the relabel: the address change succeeds, no label is bought and
    no label is retired with `relabelled`.
22. The sale cancel through its own carrier door (the handler mocked): the
    label is retired with `cancelled`.
23. Rule 10: the carrier's void runs with no transaction open on the
    connection that retires; when the status write fails, no cancelled
    label is written.
24. Rule 6, on a shipment in a state the shipment-sent mail goes out for:
    tracking a cancelled label sends no mail.
25. Tracking a cancelled label with the production carrier door (the
    handler mocked): the carrier is asked for the cancelled label's number,
    through the carrier of the cancelled label's service.
26. Rule 13: an order with two shipments; the route on the second one
    writes the second (retiring its number with `edited`), leaves the first
    as it is and sets `tracking_updated`.
27. Rule 14: the tracking repo exports no verb that deletes or lists a
    shipment's scans with no regard to `cancelled_label_id`.
28. Rule 12, the locks: the retire, the refresh, the number edit and the
    track of a cancelled label each read the shipment row `FOR UPDATE`
    in their transaction before their first write.

## Out of scope

- A timer that tracks open and cancelled numbers.
- The carrier pickup booked for a label that is then cancelled.
- The purchase cancel: the Inbound label stays live.
- The order list badge and the customer screens.
