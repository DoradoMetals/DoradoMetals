# State catalogue: every element with many states, its wording, intent, icon, store and Figma node
Ruling 175 (Jacob, 2026-12-13): anything with many states is catalogued and drawn before it is built; a new one is catalogued and drawn first; the existing ones are backfilled.
2026-12-13 · first pass: census from code; Figma column is the backfill queue. Node ids come from docs only (file name first, keys in `docs/design/worker-protocol.md:7`); "not recorded" = no doc names one. Unrendered states with identical cells share a row.

## Orders

### Order state
Kind: status (derived label; `orders.orders` has no status column). Held in: CASE `api/src/db/orders/sql/order_state.sql:16-90` (customer orders), `api/src/db/refining/orders/sql/refining_state.sql:17-31` (refiner orders); enum `OrderState` `packages/contracts/src/computed/orders.ts:8-23`. Rendered by: `frontend/app/admin/orders/_components/OrderState.tsx:9-45` (Badge; used in `OrderHeaderView.tsx`, `OrderCard.tsx`, `refiners/_components/RefinerHeader.tsx:105`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Cancelled` | Cancelled | danger, soft | — | Orders 664:12778 |
| `Draft` | Draft (refiner order not sent, `refining_state.sql:20`) | neutral, outline | — | Orders 664:12783 |
| `Awaiting Receipt` | Awaiting Receipt (purchase) | warning, soft | — | Orders 664:12714 |
| `Awaiting Finalize` | Awaiting Finalize (purchase) | warning, soft | — | Orders 664:12720 |
| `At Refiner` | At Refiner (purchase) | info, soft | — | Orders 664:12725 |
| `Ready to Pay` | Ready to Pay (purchase) | info, soft | — | Orders 664:12731 |
| `Awaiting Payment` | Awaiting Payment (sale, refiner buy) | warning, soft | — | Orders 664:12736 |
| `Preparing` | Preparing (sale) | warning, soft | — | Orders 664:12741 |
| `In Transit` | In Transit (sale) | info, soft | — | Orders 664:12746 |
| `Awaiting Delivery` | Awaiting Delivery (refiner buy) | warning, soft | — | Orders 664:12756 |
| `Pending Assay` | Pending Assay (refiner sell) | warning, soft | — | Orders 664:12751 |
| `Settled` | Settled (refiner sell) | success, soft | — | Orders 664:12761 |
| `Disputed` | Disputed (refiner sell) | danger, soft | — | Orders 664:12772 |
| `Completed` | Completed (customer purchase, customer sale, refiner buy) | success, soft | — | Orders 664:12767 |
| `Expired` | Expired (rendered, no SQL produces it, `OrderState.tsx:7,28`) | neutral, soft | — | Orders 1204:25758 |
| `Awaiting Stock` | Awaiting Stock (rendered, not held, `:29`) | warning, soft | — | Orders 1204:25766 |
| `Backorder` | Backorder (rendered, not held, `:30`) | warning, soft | — | Orders 1204:25773 |

### Order kind
Kind: eyebrow label (four kinds, frontend only). Held in: `orders.orders.direction` enum `orders.direction` (`api/migrations/000_genesis_schema.sql:263`: purchase, sale) and `refining.orders.direction` enum `refining.direction` (`:335`: sell, buy); `OrderKind` is not stored (`frontend/app/admin/orders/_lib/createOrder.ts:11`). Rendered by: `frontend/app/admin/orders/_lib/createOrderView.ts:7-31`, `_components/OrderHeaderView.tsx:80`, `refiners/_lib/format.ts:46`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `customer_purchase` | tile "Customer Purchase"; label "Customer purchase"; eyebrow "Purchase order" | — | — | not recorded |
| `customer_sale` | "Customer Sale"; "Customer sale"; "Sales order" | — | — | not recorded |
| `refiner_purchase` | "Refiner Purchase"; "Refiner purchase"; "Purchase order" ("Draft purchase order" when Draft) | — | — | not recorded |
| `refiner_sale` | "Refiner Sale"; "Refiner sale"; "Sales order" ("Draft sales order") | — | — | not recorded |

### Order activity kind
Kind: activity kind (order timeline). Held in: `OrderActivityKind` `packages/contracts/src/computed/orders.ts:114-129`; one merged read `api/src/db/orders/sql/activity.sql`, no kinds table. Rendered by: `frontend/app/admin/orders/[id]/_components/Activity.tsx:22-37` (text column, no glyph; detail `:39-55`). Figma: Activity card set Orders 1392:8839 (card only, kinds not drawn; card content in "Order card content" below).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `order_created` | Placed order | — | — | not recorded |
| `order_updated` | Updated order | — | — | not recorded |
| `order_cancelled` | Cancelled order | — | — | not recorded |
| `spots_locked` | Locked spots | — | — | not recorded |
| `spots_unlocked` | Unlocked spots | — | — | not recorded |
| `transfer_created` | Created payment | — | — | not recorded |
| `transfer_sent` | Sent payment | — | — | not recorded |
| `transfer_completed` | Payment completed | — | — | not recorded |
| `transfer_event` | Payment update | — | — | not recorded |
| `document_stored` | Stored document | — | — | not recorded |
| `email_sent` | Sent email | — | — | not recorded |
| `refiner_sent` | Sent to refiner | — | — | not recorded |
| `refiner_settled` | Refiner settled | — | — | not recorded |
| `arrived` | Arrived | — | — | not recorded |

## Fulfillment and shipping

### Fulfillment status
Kind: status. Held in: `fulfillments.fulfillments.status` enum `fulfillments.fulfillment_status` (`api/migrations/000_genesis_schema.sql:191`, default PENDING `:1274`); moves per category `api/src/domains/logistics/fulfillments/rules.ts:20-44`. Rendered by: step maps `frontend/app/admin/orders/[id]/_components/PickupCard.tsx:8-24`, `DropoffCard.tsx:8-24`, `AppointmentCard.tsx:38-50`. Figma: card sets in Admin (Components) 1371:53638..53653 (`docs/design/orders-comments-log.md:431`), Drop-off set Orders 319:5963; per-state variant ids not recorded.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `PENDING` | none; falls back to the Scheduled step (`PickupCard.tsx:53`) | — | — | not recorded |
| `SCHEDULED` | Scheduled | warning | — | not recorded |
| `IN_TRANSIT` | In Transit (pickup, drop-off) | info | — | not recorded |
| `PICKED_UP` | Picked Up (pickup) | success | — | not recorded |
| `IN_PROGRESS` | In Progress (appointment) | info | — | not recorded |
| `COMPLETED` | Completed (appointment) | success | — | not recorded |
| `DROPPED_OFF` | Dropped Off (drop-off) | success | — | not recorded |

### Fulfillment category
Kind: label (tab). Held in: enum `fulfillments.category` (`api/migrations/000_genesis_schema.sql:182`). Rendered by: `frontend/app/admin/orders/[id]/_components/CreateFulfillment.tsx:70-76`. Figma: Create Fulfillment drawer Orders 1270:27868 (Method axis, `orders-comments-log.md:335`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `SHIPMENT` | Shipment | — | — | Orders 1270:27868 |
| `PICKUP` | Pickup | — | — | Orders 1270:27868 |
| `DIRECT` | Appointment | — | — | Orders 1270:27868 |
| `DROPOFF` | Drop-off | — | — | Orders 1270:27868 |
| (`return`, a tab, not a category) | Return Shipment | — | — | Orders 1270:27868 |

### Shipment tracking status
Kind: status (free text, no CHECK). Held in: `shipping.shipments.shipping_status` and `shipping.tracking.status` (text); vocabulary `api/src/providers/fedex/constants.ts:47-99` (40 labels); written `api/src/domains/logistics/shipping/labels.ts:188,240`; ladder `TRACKING_STAGES` `api/src/domains/logistics/shipping/rules.ts:242-248`. Rendered by: `frontend/app/admin/orders/[id]/_components/ShipmentCard.tsx:39-44,82-84,122`. Figma: Tracker stage "Arrived · Dallas, TX" `179:2364;597:82` (`docs/design/api-gaps-orders.md:61`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Label Created` | Label Created | warning | — | not recorded |
| `Awaiting Tracking` (not held: no tracking number, `:82`) | Awaiting Tracking | warning | — | not recorded |
| `Delivered` | Delivered | success | — | not recorded |
| `Returned` (not held: delivered return shipment, `:84`) | Returned | success | — | not recorded |
| `Cancelled` | Cancelled | danger | — | not recorded |
| `Picked Up`, `Arrived`, `In Transit`, `Out for Delivery` | same words | info (default) | — | not recorded |
| 33 other carrier labels: `Address Change Requested`, `Address Changed`, `Address Corrected`, `At Canada Post`, `Clearance Delay`, `Clearance`, `Delivery Delayed`, `Delivery Exception`, `Delivery Option Cancelled`, `Delivery Option Requested`, `Delivery Option Updated`, `Delivery Updated`, `Dropped Off`, `Enroute to Delivery`, `Export Approved`, `Hold at Location Accepted`, `In Fedex Possession`, `In Progress`, `Information Sent To USPS`, `International Release`, `Location Changed`, `Manifest`, `On Demand Care Complete`, `Pickup Delayed`, `Return Label Cancelled`, `Return Label Expired`, `Return Label Expiring Soon`, `Return Label Sent`, `Return Requested`, `Returning to Shipper`, `Shipment Exception`, `Vehicle Dispatched`, `Vehicle Unused` | same words | info (default) | — | not recorded |

### Shipping claim status
Kind: status. Held in: `shipping.claims.status` CHECK (`api/migrations/000_genesis_schema.sql:5322`); `ClaimStatus` `packages/contracts/src/shipping/claims.ts:31`. Rendered by: `frontend/app/admin/orders/[id]/_components/Claim.tsx:23-27,51-53`. Figma: Claim card Orders 1208:15959 (card only).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Pending` | Pending | warning, soft | — | not recorded |
| `Paid` | Paid | success, soft | — | not recorded |
| `Denied` | Denied | danger, soft | — | not recorded |

### Label approval (proposed 2026-12-14, drawn before built)
Kind: status and banner. Held in: nothing yet. Ruling 187: a customer requests insurance and never sets it; a checkout that requests insurance creates no label; the request goes to staff and the label is created on approval. Source proposed with it: a request flag and a decision stamp on `shipping.shipments` (who decided, when, which way). The label call is the one placement runs (`api/src/domains/logistics/shipping/labels.ts` `buyLabel`), run on approval. Applies to a purchase order whose method buys a label (`fulfillments/rules.ts` `buysLabel`). Rendered by: nothing (the surfaces are not regrown). Figma: not drawn.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| checkout, no request | Checkbox "Request insurance" (off) · help "We review each request before we create your label." | default | — | not drawn: the Orders file holds no customer screen |
| checkout, requested | Checkbox on · Info alert "Your label arrives by email after we approve the request. Most requests are answered the same business day." | info | Info | not drawn: the Orders file holds no customer screen |
| placed, `awaiting approval` (customer) | Badge "Insurance requested" · line "We are reviewing your insurance request. Your label arrives by email when it is approved." · no label action | warning | Clock | not drawn: the Orders file holds no customer screen |
| `awaiting approval` (staff shipment card) | Badge "Awaiting approval" · line "{customer} asked for insurance. Order value {amount}; this service covers up to {ceiling}." · Approve and create label · Create label without insurance | warning | ShieldQuestion (Icons file; check the name) | `1514:5558`, `1514:5657` in `Shipment · proposed` `1514:5746`; screens `1519:54281`, `1519:54935` |
| `approved` | Badge "Label Created" · line "Insured for {amount} · approved by {employee}, {date}" | success | ShieldCheck | `1514:5597`, `1514:5692` |
| `created without insurance` | Badge "Label Created" · line "Not insured · decided by {employee}, {date}" · customer line "Your label is ready. Insurance was not added to this shipment." | neutral | Shield | `1514:5627`, `1514:5719` (customer line not drawn) |
| orders list, staff | Row badge "Awaiting approval" beside the order state; filter chip "Needs approval" | warning | — | not drawn: the order card and `Chips` need a component change |

Rules proposed with it (Jacob can veto on the page): with no request the label is created at placement as it is now; the customer types no amount (the declared value is the order value the server computes, up to the service's ceiling); additional coverage and bill-return-to-customer are staff fields on the approval card and never on a customer screen; a decision is changed by cancelling the label and deciding again (ruling 189); an order waiting for approval stays `Awaiting Receipt`.

### Cancelled label (proposed 2026-12-14, drawn before built)
Kind: status and banner. Held in: `shipping.shipments.shipping_status = 'Cancelled'` (the row, its tracking number and its label stay, `api/src/domains/logistics/shipping/operations/service.ts:57`); a label replaced after an address change clears the number (`relabel.ts:44-47`). Ruling 186: a cancelled label stays on record and in view. Source proposed with it: each cancelled tracking number is kept as a row the shipment lists (a `shipping.tracking` row or a table of its own; the lane decides), and a carrier scan on a cancelled number is shown, never dropped. Rendered by: nothing (the surfaces are not regrown). Figma: not drawn.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Cancelled`, no scan (staff) | Badge "Cancelled" · line "Label cancelled {date} by {employee} · {tracking number}" · Create new label | danger badge, muted line | Ban | `1517:5640`, `1517:5805` |
| `Cancelled`, scanned after the cancel (staff) | Danger alert "This label was cancelled on {date}, and FedEx scanned the parcel on {date}. It is moving." · the tracking timeline stays in view · Track | danger | TriangleAlert | `1517:5668`, `1517:5829`; screens `1520:5479`, `1520:6282` |
| replaced label (staff) | Under the live label: "Earlier labels" list, one row per cancelled number: "{tracking number} · cancelled {date}" · Track | muted | History | `1517:5776`, `1517:5944` |
| `Cancelled` (customer, purchase) | Warning alert "This label was cancelled. Do not use it." · when a new label exists: "Use the new label below." | warning | TriangleAlert | not drawn: the Orders file holds no customer screen |
| orders list, staff | Row badge "Cancelled label moving" when a cancelled number has a scan | danger | — | not drawn: the order card needs a component change |

Rules proposed with it (Jacob can veto on the page): a cancelled number is tracked for as long as an open order holds it; a scan on a cancelled number sends no customer mail; the customer never sees a cancelled number as a link.

## Payments

### Transfer state
Kind: status. Held in: `payments.transfers.state` enum `payments.transfer_state` (`api/migrations/000_genesis_schema.sql:326`); card sales with no transfer row derive it from the intent `api/src/db/payments/transfers/sql/payment_view.sql:16-21`. Rendered by: `frontend/app/admin/orders/[id]/_components/Payment.tsx:60-65,103-107,193-197` and `refiners/_components/RefinerPayment.tsx:11-18`. Figma payment card states: Failed 1204:25109, Dorado balance 1204:25180, No bank linked 1204:25250, Card declined 1204:25326, Partially refunded 1204:25384 (`orders-comments-log.md:322`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Not sent` | Not sent (also the label when no transfer exists, `:107`) | warning, soft | — | not recorded |
| `Due` | Due | warning, soft | — | not recorded |
| `Processing` | Processing; button "Processing…" (`:68`) | info, soft | — | not recorded |
| `Sent` | Sent; button "Payment sent" | success, soft | — | not recorded |
| `Received` | Received; button "Payment received" | success, soft | — | not recorded |
| `Failed` | Failed | danger, soft | — | Orders 1204:25109 |
| `Declined` (not held: card, failed or `requires_payment_method`, `:104`) | Declined | danger, soft | — | Orders 1204:25326 |
| `Partially refunded` (not held: refunds exist, `:106`) | Partially refunded | warning, soft (default) | — | Orders 1204:25384 |

### Bank link status
Kind: status. Held in: `payments.bank_links.status` enum `payments.link_status` (`api/migrations/000_genesis_schema.sql:290`, default pending `:2187`). Rendered by: `frontend/app/admin/orders/_components/CreateOrderDrawer/TransactionStep.tsx:211` (linked account), `:275-281` (pending link notice). Figma: Send link set Orders 1319:36307 (Ready 1319:36198, Pending 1319:36251, Failed 1455:53622, drawn 2026-12-14e).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `pending` | Pending | warning, soft | — | Orders 1319:36251 |
| `verified` | Verified | success, soft | — | not recorded |
| `errored` | "Pending" on a linked account (`:211`); "Could not send" on a pending link (`:275-281`) | warning, soft; danger, soft | — | pending link: Orders 1455:53622; linked account: not drawn, wording waits on Jacob |

### Order card content
Kind: card content. Held in: `SectionContent` `frontend/app/admin/orders/[id]/_components/OrderSection.tsx:5`. Rendered by: `OrderSection.tsx` (Empty State, three Skeleton lines, or Alert danger plus Try again). Figma: property `Content` on each card set, pattern of the Charges Card Orders 1392:8590; drawn 2026-12-14e, not yet approved.

| card | Loaded | Empty | Loading | Error |
|---|---|---|---|---|
| Activity 1392:8839 | first variants | "No activity yet": 1458:319, mobile 1458:397 | 1458:344, mobile 1458:422 | "Couldn’t load activity": 1458:365, mobile 1458:443 |
| Refunds 1207:15332 | first variants | "No refunds": 1459:170, mobile 1459:250 | 1459:196, mobile 1459:275 | "Couldn’t load refunds": 1459:217, mobile 1459:296 |
| Notes 1208:15545 | first variants | none (the note field always shows, `Notes.tsx:15`) | 1460:43, mobile 1460:97 | "Couldn’t load notes": 1460:64, mobile 1460:118 |
| Claim 1208:15959 | Pending, Paid, Denied | "No claim": 1461:91, mobile 1461:171 (Outcome=Pending only) | 1461:117, mobile 1461:196 | "Couldn’t load claim": 1461:138, mobile 1461:217 |

## Inventory and refining

### Lot position
Kind: status (derived, no column). Held in: CASE `api/src/db/inventory/lots/sql/position.sql:1-85`; enum `Position` `packages/contracts/src/inventory/lots.ts:82-90`. Rendered by: not rendered (no inventory screen in the tree).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `incoming`, `on hand`, `at refiner`, `pooled`, `sold`, `consumed` | — | — | — | Lot Header `Position` x6 690:36760; Lot Lineage 739:20318; Lot Card / Mobile 671:29223 (`docs/design/inventory-pool-screens.md:96-103`, drawn in Orders 2026-09-11; Inventory file `ZgJF9JWNY6BwxmWABRZ6I7` since; ids unverified there) |
| `removed` | — | — | — | not recorded (the drawn axis is x6) |

### Lot lineage kind
Kind: timeline kind. Held in: `inventory.lot_sources.kind` enum `inventory.lot_source_kind` (`api/migrations/000_genesis_schema.sql:218`); timeline steps `LotTimelineStep` `packages/contracts/src/computed/inventory.ts:12-22`, built `api/src/db/inventory/lots/sql/view_one.sql:175-235`. Rendered by: not rendered. Figma: Lot Lineage 739:20318 (steps not enumerated).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `split` | Split | — | — | not recorded |
| `combine` | Combined | — | — | not recorded |
| `batch` | Batched (`:202`) | — | — | not recorded |
| `sale` | — (the Sold step reads `orders.lots`, `:221-227`, not this kind) | — | — | not recorded |
| steps, not kinds: `Received`, `Assayed`, `Confirmed`, `Sent`, `Settled`, `Sold` | same words | — | — | not recorded |

### Refiner settlement state
Kind: badge. Held in: CASE `api/src/db/refining/orders/sql/view_body.sql:45-49`; `RefiningSettlementState` `packages/contracts/src/refining/views.ts:78-84`. Rendered by: `frontend/app/admin/orders/refiners/_components/RefinerSettlement.tsx:31-37,47-52,105`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Pending` | Pending Assay | warning | — | Orders 742:20529 (State=Pending, Type=Pooled) |
| `Partial` | "{n} of {m} settled" | info | — | Orders 1204:26123 (mobile 1204:26297) |
| `Settled` | Settled | success | — | not recorded |
| `Disputed` | Disputed | danger | — | Orders 1204:26174 (mobile 1204:26346) |
| `Cancelled` | Cancelled | danger | — | Orders 1204:26235 (mobile 1204:26407) |

### Settlement line status
Kind: status. Held in: `SettlementLineStatus` `packages/contracts/src/refining/views.ts:143-148`; derived `api/src/db/refining/lots/sql/settlement_lines.sql:36-38` (produces `matched`, `not_on_invoice`, `extra_on_invoice`; source of `unmatched` unverified). Rendered by: `frontend/app/admin/orders/refiners/_components/MatchLinesDrawer.tsx:179,191,203,215` (section titles).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `matched` | Matched | — | — | not recorded |
| `unmatched` | Unmatched | — | — | not recorded |
| `not_on_invoice` | Not on invoice | — | — | not recorded |
| `extra_on_invoice` | Extra on invoice | — | — | not recorded |

## Pricing

### Spot badge (state and trend)
Kind: badge. Held in: `spots.resolved.state` CASE `api/migrations/000_genesis_schema.sql:8903-8908` (`SpotState` `packages/contracts/src/spots/spots.ts:33`); trend CASE `api/src/db/spots/sql/board.sql:20-22` (`SpotTrend` `:64`). Rendered by: `frontend/app/admin/pricing/spots/_lib/state.ts:10-16`, `_components/SpotCard.tsx:62`, `[metal]/_components/MetalScreen.tsx:112`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `live` | no badge | — | — | Pricing "Spot Badge States" (page 401:3504, node not recorded) |
| `stale` | Stale | warning | — | same |
| `frozen` | Frozen | info | — | same |
| `up` | Up | success | — | same |
| `down` | Down | danger | — | same |
| `flat` | no badge | — | — | same |

### Spot lock status
Kind: status (derived). Held in: CASE `api/src/db/spots/locks/sql/view.sql:18-22`; `SpotLockStatus` `packages/contracts/src/spots/spots.ts:133`. Rendered by: `frontend/app/admin/pricing/spots/_components/LockRows.tsx:61-72`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `active` | Active | info | — | not recorded |
| `settled` | Settled | success | — | not recorded |
| `released` | Released | neutral | — | not recorded |

### Spot source health
Kind: status (derived). Held in: CASE `api/src/db/spots/sources/sql/view.sql:29-35`; `SpotSourceHealth` `packages/contracts/src/spots/sources.ts:33`. Rendered by: `frontend/app/admin/pricing/spots/_lib/state.ts:28-38`, `_components/SourcesPanel.tsx:68-70`, meta line `_lib/format.ts:160-176`. Figma: Row set Pricing 411:175 (`docs/design/pricing-comments-log.md:2115`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Live` | Live | success | — | Pricing 30:3404 (State=Live) |
| `Degraded` | Degraded; "Last poll failed {ago} · retrying" | warning | — | Pricing 411:148 |
| `Down` | Down; "{n} polls failed · last good tick {time}" | danger | — | Pricing 411:157 |
| `Off` | Off; "Turned off" | neutral | — | Pricing 411:166 |

### Pricing activity kind
Kind: activity kind. Held in: `SpotActivityKind` `packages/contracts/src/spots/spots.ts:109`; one merged read `api/src/db/spots/sql/activity.sql:24-100` (event words `:26,45-49,67-69,88`). Rendered by: `frontend/app/admin/pricing/spots/[metal]/_components/ActivitySection.tsx:10-15`, titles `[metal]/_lib/activity.ts:6-23`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `lock` | "{order} locked at {price}" | — | Lock | Pricing 313:4331 (drawn with a quantity the code title does not have) |
| `unlock` | "{order} released" | — | Lock (fallback; `LockOpen` exists, unused) | Pricing 313:4349 |
| `adjustment` | Active source set, Freeze set, Adjustment set, Adjustment changed, Adjustment cleared | — | SlidersHorizontal | Pricing 313:4340 (Adjustment set) |
| `source` | "{name} source turned on", "source turned off", "made the default source" | — | RefreshCw | Pricing 313:4356 ("nFusion made the default source", pass 2026-12-14f) |
| `rate` | "Rate changed: {field} {old} to {new}" | — | Percent | Pricing 496:1165 (pass 2026-12-14f; the mobile instance 328:4804 is repaired) |

### Spot feed notice
Kind: banner. Held in: `board.paused` (stale metals) `api/src/db/spots/sql/board.sql:34`; active adjustments. Rendered by: `frontend/app/admin/pricing/spots/_components/FeedNotice.tsx:5-49`, used `SpotsScreen.tsx:228-231,286-289`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| stale feed | "Spot feed stale" · "Orders still price from the last good tick." | danger | BadgeAlert | Pricing Feed Notice, page 401:3504 (Orders 694:45260 in the 2026-09 draft) |
| adjustments active | "Adjustments active · {metals}" | warning | BadgeAlert | same (Intent=Danger / Warning) |

Drawn 2026-12-13, every state (`docs/waves/spot-banners.md`): Feed Notice set `9:1935` (page Feed, State x Layout, 13 x 2), Adjustments Notice set `442:5674` (page Adjustments, 9 x 2), board "Banner states" `452:5955`. The variant ids per state are in `docs/design/pricing-comments-log.md`, pass 5, and on the board captions. Code still renders the two states above only.

## People (customers, leads, employees, inbox)

### Lead stage
Kind: badge (derived). Held in: CASE `api/src/db/leads/sql/lead_stage.sql:9-14` from `converted_at`, `responded_at`, `contacted_at`; `Archived` from `leads.leads.archived_at` (`api/src/db/leads/sql/export.sql:7`); `LeadStage` `packages/contracts/src/computed/crm.ts:100`. Rendered by: `frontend/app/admin/leads/_lib/status.ts:18-27`, `_components/LeadTable.tsx:39-45`, `[id]/_components/LeadHeader.tsx:62`. Figma: Lead Stage Orders 689:33851 (`docs/design/customers-leads-screens.md:158`, draws New and Contacted Warning/Soft; unverified that People still agrees).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `New` | New | danger, soft | — | Orders 689:33851 |
| `Contacted` | Contacted | warning, soft | — | Orders 689:33851 |
| `Responded` | Responded | info, soft | — | Orders 689:33851 |
| `Converted` | Converted | success, soft | — | Orders 689:33851 |
| `Archived` | Archived | neutral, soft | — | not recorded |

### Customer state
Kind: badge (derived). Held in: CASE `api/src/db/users/sql/customer_state.sql:16-20`; `CustomerState` `packages/contracts/src/auth/users.ts:38`. Rendered by: not rendered (no customer screen in the tree). Figma: Customer State Orders 689:33828 (`customers-leads-screens.md:142`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Active` | — | success, soft (drawn) | — | Orders 689:33828 |
| `Banned` | — | danger, soft (drawn) | — | Orders 689:33828 |
| `Deletion requested` | Deletion requested | danger, soft | — | People: Customer Header 172:5920 State=Deletion requested 741:119 (drawn 2026-12-14e, buttons wait on Jacob); badge 263:7611 in State set 172:6159 |

### People activity kind (lead timeline and activity feed)
Kind: timeline kind. Held in: `crm.timeline_kinds` rows (`api/migrations/235_a_timeline_kind_is_a_row.sql:49-57`, `255_an_activity_kind_is_a_row.sql:26-28`); read by `api/src/db/crm/timeline/sql/for_lead.sql:38-130` and `api/src/db/crm/activity/sql/list.sql:42-124`. Rendered by: `frontend/app/admin/leads/_lib/activity.ts:13-28` (icon; unknown kind falls back to `Cog`), `[id]/_components/TimelineCard.tsx:37-45`, `_components/LeadActivityFeed.tsx:39-46`; the screen draws the summary, not the row label. Figma: not recorded for these 12; the 23-kind proposal is People 655:3436.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `created` | "Lead {number} created" (timeline); "Added as a lead" (feed) | — | CircleDot | not recorded |
| `assigned` | "Assigned to {name}"; "Unassigned" | — | ClipboardList | not recorded |
| `call` | "Outgoing call"; "Incoming call" (feed adds the duration) | — | Phone | not recorded |
| `text` | "Text sent"; "Text received" | — | MessageSquare | not recorded |
| `email` | "Email sent" (timeline); "Email sent: {subject}" (feed) | — | Mail | not recorded |
| `note` | "Note" (timeline); "Note added" (feed) | — | File | not recorded |
| `consent` | "Texting consent given"; "Texting consent withdrawn" | — | CircleDot | not recorded |
| `estimate_item` | "{weight} {unit} {metal}" | — | Calculator | not recorded |
| `contacted` | "Marked contacted" | — | Phone | not recorded |
| `responded` | "Marked responded" | — | MessageSquare | not recorded |
| `converted` | "Converted to a customer" | — | CircleDot | not recorded |
| `credit` | "{type} of ${amount}" (feed only) | — | CircleDot | not recorded |

### Customer timeline kind
Kind: timeline kind. Held in: `CustomerTimelineKind` `packages/contracts/src/computed/crm.ts:49`; merged read `api/src/db/crm/timeline/sql/for_customer.sql:25-100`. Rendered by: `frontend/app/admin/orders/_components/OrderChat.tsx:50-58` (calls only) and the SMS thread.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `sms` | the message body | — | — | not recorded |
| `call` | the duration label, as a Call Event row (see Call kind) | — | see Call kind | not recorded |
| `email`, `order`, `note` | subject; "SO-"/"PO-" number; note body (status `noted`) | — | — | not rendered; timeline on Admin / Customer 37:2248 (`api-gaps-people.md:46`) |

### Call kind (call outcome)
Kind: timeline kind. Held in: `CallKind` `packages/contracts/src/computed/crm.ts:52`, derived `api/src/db/crm/timeline/sql/for_customer.sql:45-51` from `crm.calls.status` enum `crm.call_status` (`api/migrations/000_genesis_schema.sql:155`). Rendered by: `OrderChat.tsx:16-21` into `packages/components/src/chat/CallEvent.tsx:5-19`. Figma: Calls card instance `I37:2327;632:268` (`api-gaps-people.md:46`), per-kind variant not recorded.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Outgoing` | "Outgoing call" + duration | muted | PhoneOutgoing | not recorded |
| `No answer` | "Outgoing call" + "No answer" | muted | PhoneOutgoing | not recorded |
| `Incoming` | "Incoming call" + duration | muted | PhoneIncoming | not recorded |
| `Missed` | "Missed call" | destructive text and glyph | PhoneMissed | not recorded |
| raw `crm.call_status`: `queued`, `ringing`, `in-progress`, `completed`, `busy`, `no-answer`, `failed`, `canceled`, `voicemail` | — (outbound `no-answer`/`busy`/`canceled`/`failed` read No answer; inbound those and `voicemail` read Missed) | — | — | not recorded |

### SMS delivery status
Kind: status. Held in: `crm.sms_messages.status` enum `crm.sms_status` (`api/migrations/000_genesis_schema.sql:173`); `SmsDeliveryStatus` `packages/contracts/src/crm/enums.ts:26`. Rendered by: `OrderChat.tsx:23-28` into `packages/components/src/chat/Message.tsx:5,43-47` (outbound only). Figma: Message Library 619:19 (Status=Delivered named, `library-comments-log.md:268`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `received` | no status line (inbound) | — | — | not recorded |
| `queued` | "· Sending…" | — | — | not recorded |
| `sent` | "· Sending…" | — | — | not recorded |
| `delivered` | "· Delivered" | — | — | Library 619:19 |
| `failed` | "· Not delivered, tap to retry" | destructive text | — | not recorded |
| `undelivered` | "· Not delivered, tap to retry" | destructive text | — | not recorded |

### SMS consent
Kind: status. Held in: `crm.sms_consent_kinds` rows `opt_in`, `opt_out` (`api/migrations/254_a_consent_decision_is_a_row.sql:117-118`); method CHECK `api/migrations/000_genesis_schema.sql:3822`. Rendered by: timeline summary `for_lead.sql:94-97` with the `consent` glyph (`activity.ts:24`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `opt_in` | "Opted in" (row label); "Texting consent given" (timeline) | — | CircleDot | not recorded |
| `opt_out` | "Opted out" (row label); "Texting consent withdrawn" (timeline) | — | CircleDot | not recorded |
| method `web_form`, `verbal`, `via_text` | raw value in the timeline detail | — | — | not recorded |

### Inbox conversation
Kind: status (channel and kind). Held in: `InboxChannel` `packages/contracts/src/computed/crm.ts:103`, `InboxConversationKind` `:106`; derived `api/src/db/crm/inbox/sql/list.sql:27,53-56`. Rendered by: not rendered. Figma: Admin / Inbox Orders 694:78100 (list and Chat; per-state glyphs not recorded).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| channel `sms`, `call`, `voicemail` | — (list.sql:9-10 says each picks a glyph) | — | — | not recorded |
| kind `customer`, `lead` | — | — | — | People Conversation 735:24139 State=Default (drawn 2026-12-14d, not yet approved) |
| kind `unknown` | notice "This number is not a lead yet.", action "Add as lead", composer off | — | — | People Conversation 735:24139 State=Unknown number; mobile screen 737:24102 (drawn 2026-12-14d, not yet approved) |

### Credit ledger row
Kind: list row (kind). Held in: the customer's ledger, served by `GET /api/users/:id/transactions` (planned, G17 in `docs/waves/people-port.md`); credit is reserved at placement and released on cancel or expiry (CLAUDE.md, standing decisions). Rendered by: not rendered (People port batch P18). Figma: People Credit Row 262:8278.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| Credit | amount, reason, date | success text | — | People 262:8278 Kind=Credit |
| Debit | amount, reason, date | danger text | — | People 262:8278 Kind=Debit |
| Reserve | amount, "Held for {order}", date | warning text | — | People 717:23751 (drawn 2026-12-14d, not yet approved) |
| Released | amount, "Released from {order}", date | default text | — | People 717:23758 (drawn 2026-12-14d, not yet approved) |

### Record access for an employee
Kind: empty state (access). Held in: the assigned-record guards of `docs/waves/roles-and-assignment.md` (lane `roles-2`, not merged). Rendered by: not rendered. Figma: People Not assigned 726:23819.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| assigned to the viewer, or the viewer is an owner | the record | — | — | the record's own screen |
| assigned to a colleague or to nobody | "Assigned to someone else" / "Ask an owner to assign it to you." | neutral | the Empty State default (a choice waits on Jacob) | People 726:23819 (drawn 2026-12-14d, not yet approved) |

### Auto-assign rule
Kind: panel state. Held in: `crm.assignment_rules` (lane `roles-2`, not merged). Rendered by: not rendered. Figma: People Auto-assign 453:7669.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| a rule exists (per subject: enabled or disabled, strategy, eligible employees) | "Leads", "Orders", "Customers"; "Add employee" | — | — | People 453:7669 State=Default |
| no rule | "No rule yet" / "Create a rule to assign new leads, orders and customers automatically." / "Create rule" | neutral | the Empty State default | People 730:23847 (drawn 2026-12-14d, not yet approved) |

### Lead priority
Kind: status (free text). Held in: `leads.leads.priority` text default 'Medium' (`api/migrations/000_genesis_schema.sql:1631`), no CHECK; `packages/contracts/src/leads/leads.ts:23`. Rendered by: not rendered (filter only, `api/src/db/leads/repo.ts:49`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `Medium` (default); `Low`, `High` appear only in `api/src/db/leads/tests/repo.test.ts:152-154` | — | — | — | not recorded |

## Media (emails, PDFs, documents)

### Email kind
Kind: status (mail kind). Held in: `media.emails.kind` enum `media.email_kind` (`api/migrations/000_genesis_schema.sql:236`), status enum `media.email_status` (`:245`); subjects `api/src/domains/documents/emails/templates/*.ts`. Rendered by: the delivered subject line; Order Activity detail prints the kind as words (`frontend/app/admin/orders/[id]/_components/Activity.tsx:39,49-50`). Figma: Media file page "Mailers" (`docs/design/media-comments-log.md:19`), per-kind nodes not recorded.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `purchase_order_created`, `sales_order_created` | "We've got your order - {order}" (`order-received.ts:7`) | — | — | not recorded |
| `purchase_order_priced`, `document_sent` | "Your {document} - {order}" (`document-sent.ts:8`); lead document: "Your {label} from Dorado Metals" (`lead-document-sent.ts:6`) | — | — | not recorded |
| `sales_order_to_supplier` | "Dorado Metals Exchange - New Order {SO number}" (`service.ts:467`) | — | — | not recorded |
| `auth_verification` | — (no writer found under `api/src`) | — | — | not recorded |
| `sign_in_code` | "Your Dorado sign-in code" | — | — | not recorded |
| `account_created` | "Welcome to Dorado Metals Exchange" | — | — | not recorded |
| `details_changed` | "Your Dorado sign-in details changed" | — | — | not recorded |
| `payout_sent` | "Your payout is on its way - {order}" | — | — | not recorded |
| `shipment_sent` | "Your metals are on the move - {order}" | — | — | not recorded |
| `shipment_received` | "Your metals arrived - {order}" | — | — | not recorded |
| `pickup_booked` | "Your pickup is booked - {order}" | — | — | not recorded |
| `pickup_complete` | "We have your metals - {order}" | — | — | not recorded |
| `appointment_booked` | "You're booked - {order}" | — | — | not recorded |
| `appointment_tomorrow` | "See you tomorrow - {order}" | — | — | not recorded |
| `promo` | the promo headline (`promo.ts:6`) | — | — | not recorded |
| `voicemail_received` | "A caller left a voicemail" | — | — | not recorded |
| status `sent`, `failed` | "Sent", "Failed" in Order Activity detail | — | — | not recorded |

### PDF kind
Kind: status (document kind). Held in: `media.pdfs.kind` enum `media.pdf_kind` (`api/migrations/000_genesis_schema.sql:254`); names per context `api/src/domains/orders/rules.ts:465-501` (orders), `api/migrations/291_a_refiner_order_keeps_its_lots_and_its_documents_per_direction.sql:75-79` (refiner), `api/src/db/leads/documents/sql/document_name.sql:3-6` (leads). Rendered by: `packages/components/src/documents/Documents.tsx:13-28,156` (every row `FileText`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `packing_list` | "Shipment Manifest" (orders); "Packing List" (refiner buy) | — | FileText | Media 99:468 (Shipment Manifest) |
| `return_packing_list` | "Return Shipment Manifest" | — | FileText | not recorded |
| `invoice` | "Invoice" (purchase order); "Refiner Invoice" (refiner) | — | FileText | not recorded |
| `sales_order_invoice` | "Sales Invoice" | — | FileText | Media 309:2166 |
| `shipping_instructions` | "Shipping Instructions" | — | FileText | not recorded |
| `pickup_manifest` | "Pickup Manifest" | — | FileText | not recorded |
| `pickup_instructions` | "Pickup Instructions" | — | FileText | not recorded |
| `intake_receipt` | "Intake Receipt" | — | FileText | not recorded |
| `appointment_instructions` | "Appointment Instructions" | — | FileText | not recorded |
| `settlement` | "Settlement" (refiner) | — | FileText | not recorded |
| `lot_manifest` | "Lot Manifest" (refiner sell) | — | FileText | not recorded |
| `rate_sheet` | "Rates Sheet" (lead) | — | FileText | not recorded |
| `assay_results` | "Quote Estimate" (order); "Assay Results" (lead) | — | FileText | not recorded |
| `lead_document` | "Lead Document" (initcap fallback) | — | FileText | not recorded |

### Document row state
Kind: status (row state). Held in: `DocumentState` `packages/components/src/documents/Documents.tsx:32`; `available` derived `api/src/domains/orders/rules.ts:520`. Rendered by: `Documents.tsx:63-84,99-108`; callers `frontend/app/admin/orders/_components/OrderDocuments.tsx:26`, `refiners/_components/RefinerDocuments.tsx:25-27`. Figma: Library Documents 549:63 (Filled 549:11, Empty 549:47), Paperwork Row 548:41 (`library-comments-log.md:62-64,335`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `available` | "PDF · {size} · {date}" | foreground name, muted meta | FileText; row actions Send, Download | Library 548:41 (variant id not recorded) |
| `generating` | "Generating…" | placeholder meta | FileText; row action FilePlus | not recorded |
| `unavailable` | "Not yet available"; refiner: "Awaiting refiner · Import" | disabled foreground | FileText; row action Upload | Library 548:41 (State=Unavailable) |

### Imported document sharing (proposed 2026-12-14, drawn before built)
Kind: status (row state) and switch. Held in: nothing yet. Ruling 185: an imported document is internal until staff share it, one document at a time. Source proposed with it: a share stamp on `media.pdfs` (who shared, when; empty means internal). A generated document is not in this set: it follows `available` above. Rendered by: nothing (the surfaces are not regrown). Figma: not drawn.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| imported, `internal` (staff) | "{name}" · meta "Imported · PDF · {size} · {date}" · Badge "Internal" · Switch "Share with customer" off | neutral badge | FileText; Lock on the badge | `1521:3` in `Paperwork Row · proposed` `1521:58`; list `1522:397`; screen `1522:56249`; send confirm `1523:7498` |
| imported, `shared` (staff) | same row · Badge "Shared" · Switch on · meta adds "shared by {employee}, {date}" | info badge | FileText; Eye on the badge | `1521:31`; list `1522:397`; screen `1522:56249` |
| imported, `shared` (customer) | "{name}" · meta "PDF · {size} · {date}" · Download | default | FileText | a Library `Paperwork Row` as it is |
| imported, `internal` (customer) | the row is not shown | — | — | nothing to draw |
| refiner order document (staff) | no switch: a refiner order has no customer | — | — | not drawn |

Rules proposed with it (Jacob can veto on the page): the switch asks no confirmation to share and none to stop sharing; Send mail on an internal row asks "This file is internal. Send it to {customer}?" and sending does not share the row; a new import of a kind starts internal even when the last one was shared.

## Auth and admin

### Verification status and auth form state
Kind: status (computed, no column) and screen state. Held in: `VerificationStatus` `packages/contracts/src/computed/auth.ts:12`, computed `api/src/domains/accounts/auth/rules.ts:320`; `AuthFormState` `frontend/shared/utils/authForm.ts:3-24`. Rendered by: `frontend/shared/ui/auth/AuthForm.tsx:53-57,198-300`. Figma: Auth file screens, per-state nodes not recorded.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `sent` | form `otp` (`verify-its-you` for step_up) | — | — | not recorded |
| `invalid` | form `otp-error` | invalid input | — | not recorded |
| `verified` | form `otp-success` | — | — | not recorded |
| `locked` | form `locked` | — | — | not recorded |
| form only: `sign-in`, `sign-in-email`, `sign-up`, `change-email`, `change-phone`, `confirmed`, `session-expired` | screen copy | — | — | not recorded |

### User role
Kind: status (free text). Held in: `auth.users.role` (`api/migrations/000_genesis_schema.sql:937`, default 'user' `api/src/domains/accounts/auth/client.ts:23`), ladder `api/src/shared/middleware/authMiddleware.ts:35-39`, `auth.employees.role` (`:798`, unconstrained). Rendered by: not rendered as a label; branches at `frontend/shared/ui/AppShell.tsx:77`, `frontend/app/admin/orders/_components/CreateOrderDrawer/NewOrderButton.tsx:53`.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `user`, `verified_user`, `admin` | — | — | — | not recorded |
| `employee`, `owner` (frontend only; proposed in `docs/waves/roles-and-assignment.md`) | — | — | — | People Employees table 75:4353 shows "Owner" and "Employee" (drawn 2026-12-14d; `admin` shown as Owner waits on Jacob) |

## Shared (alerts, banners, toasts, badges)

### Intent (Badge and Alert)
Kind: intent. Held in: component props, no table. Rendered by: `packages/components/src/badge/Badge.tsx:5-44` (variants solid, soft, outline; optional `icon` prop), `packages/components/src/alert/Alert.tsx:10-37,61` (role `alert` for danger and warning). Figma: Library Badge and Alert nodes not recorded.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `neutral` | — | Badge soft bg-surface-soft; Alert border-border bg-card | Alert: Info | not recorded |
| `success` | — | Badge soft bg-success-soft text-success; Alert border-success bg-success-muted | Alert: CheckCircle2 | not recorded |
| `danger` | — | Badge soft bg-destructive-soft text-destructive; Alert border-destructive bg-destructive-muted | Alert: CircleAlert | not recorded |
| `warning` | — | Badge soft bg-warning-soft text-warning; Alert border-warning bg-warning-muted | Alert: TriangleAlert | not recorded |
| `info` | — | Badge soft bg-info-soft text-info; Alert border-info bg-info-muted | Alert: Info | not recorded |

### Banner, notice and toast
Kind: banner. Held in: component props. Rendered by: `packages/components/src/banner/Banner.tsx:7-33`, `frontend/app/admin/orders/_components/CardNotice.tsx:6-27,45`, the Pricing Spot feed notice (above); toast removed (`packages/components/README.md:76-77`). Figma: Global file `Z6veQwny6uWfx2qochRU4D` is empty (`docs/waves/inbox-banners.md`).

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| Banner (page band) | label, eyebrow, title, description, action | no intent | — | not recorded |
| Card notice `stale` | "This order changed since you opened it." · Reload | warning (Alert) | Alert default | not recorded |
| Card notice `error` | "Couldn’t save your change." · Try again | danger (Alert) | Alert default | not recorded |
| Toast | none (Toaster deleted, no drawing) | — | — | not recorded |

### Global banner: call (proposed 2026-12-13, drawn before built)
Kind: banner. Held in: nothing yet. Source: `crm.calls.status` enum `crm.call_status` (`api/migrations/000_genesis_schema.sql:155`) and the Twilio Voice device in the browser; the API already rings each online employee as a `<Client>` (`api/src/domains/crm/calls/service.ts:93-96`, ring time `RING_TIMEOUT_SECONDS` 20 s, `rules.ts:28`), so this banner needs no new transport. Rendered by: nothing (the frontend has no softphone). Figma: Global file `Z6veQwny6uWfx2qochRU4D`, page "Banners" 10:57, set `Call Banner` 12:302 (State x Viewport, 20 variants), placement samples 13:338; drawn 2026-12-13, not approved (pin 2045330583). Spec: `docs/waves/inbox-banners.md` section 2.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `ringing`, caller known | eyebrow "Incoming call" · title "{name}" · description "{Customer or Lead} · {phone}" · Answer · Send to voicemail | live; no dismiss | PhoneIncoming | Global 11:910, mobile 11:947 |
| `ringing`, number not known | eyebrow "Incoming call" · title "{phone}" · description "Unknown number" · Answer · Send to voicemail | live; no dismiss | PhoneIncoming | Global 12:14, mobile 12:35 |
| `connecting` (after Answer) | eyebrow "Connecting" · title "{name}" · Hang up | live | Phone | Global 12:54, mobile 12:70 |
| `on call` | eyebrow "On a call · {m:ss}" · title "{name}" · Mute · Hang up | live; no dismiss | Phone | Global 12:83, mobile 12:103 |
| `on call`, muted | eyebrow "Muted · {m:ss}" · title "{name}" · Unmute · Hang up | warning | MicOff (Icons file `mic-off`; not in `packages/icons`) | Global 12:119, mobile 12:140 |
| `calling` (outbound, from any screen) | eyebrow "Calling" · title "{name}" · Hang up | live | PhoneOutgoing | Global 12:156, mobile 12:171 |
| `answered elsewhere` | "{employee} answered {name}"; closes after 4 s | info | Phone | Global 12:183, mobile 12:190 |
| `missed` | eyebrow "Missed call" · title "{name}" · Call back · Dismiss | danger | PhoneMissed | Global 12:196, mobile 12:220 |
| `voicemail` | eyebrow "New voicemail · {m:ss}" · title "{name}" · Listen · Dismiss | info | Voicemail (Icons file `voicemail`; not in `packages/icons`) | Global 12:237, mobile 12:258 |
| `error` | title "The call did not connect." · description "Allow the microphone in the browser, then try again." · Dismiss | danger | CircleAlert | Global 12:275, mobile 12:290 |

Raw status to banner state. Inbound: `queued` and `ringing` read `ringing`; `in-progress` reads `on call` for the employee who answered and `answered elsewhere` for the others; `completed` closes the banner; `busy`, `no-answer`, `canceled` and `failed` read `missed`; `voicemail` reads `voicemail`. Outbound: `queued` and `ringing` read `calling`; `in-progress` reads `on call`; all others close the banner.

Rules proposed with it (Jacob can veto on the page): one banner per call; a second call stacks under the first and more fold into "+N more"; the banner is a band under the shell header on every admin screen (the other choice is a stack at the bottom right); on mobile it is one line, the title and two icon buttons; no sound is specified. `live` is not a Library Alert intent: it is drawn with the success tokens (`status/success-muted` ground, `status/success` hairline, eyebrow and icon), so "live" and "done" look the same until the Library has a live intent. The layout is the Library Banner's and the intent tokens are the Alert's; neither could be placed as one instance (no icon, eyebrow and two actions together).

### Tracker step state
Kind: badge (step marker). Held in: component prop `packages/components/src/tracker/Tracker.tsx:6`. Rendered by: `Tracker.tsx:27-98`; produced by `frontend/app/admin/orders/[id]/_components/ShipmentCard.tsx:51-60`. Figma: Tracker Node, node not recorded.

| state | wording shown | tone or intent | icon | Figma node |
|---|---|---|---|---|
| `complete` | stage, location, time | primary fill | Check | not recorded |
| `current` | stage, location, time | primary fill | Ellipsis | not recorded |
| `upcoming` | stage, "Pending", "—" | muted | Clock | not recorded |
| `exception` | stage | destructive | TriangleAlert (never produced) | not recorded |

## Proposed, not built
- Lead activity: 23 kinds in `docs/waves/lead-activity.md`; Figma People section 655:3436, Item set 645:145, 60 rows (`docs/design/people-comments-log.md:249`).
- Inbox banners: 14 banners and their rules in `docs/waves/inbox-banners.md` section 1; Figma node not recorded.
- Global admin banners: candidates in `docs/waves/inbox-banners.md` section 2; Global file `Z6veQwny6uWfx2qochRU4D`. The call banner is catalogued above ("Global banner: call"); the other candidates are not.
- Label approval, cancelled label and imported document sharing (rulings 187, 186, 185) are catalogued above and drawn in the Orders and Fulfillment files before any code.

## Gaps found
1. [not held] `frontend/app/admin/orders/_components/OrderDocuments.tsx:11,22` drops any document whose name is not in `DOCUMENT_NAMES` (`packages/components/src/documents/Documents.tsx:13-28`); the API names "Sales Invoice" (`api/src/domains/orders/rules.ts:491`) and "Quote Estimate" (`:465`), so those two rows never render.
2. [wording] `Documents.tsx:23-24` lists both "Rate Sheet" and "Rates Sheet" (the API says "Rates Sheet", `api/src/db/leads/documents/sql/document_name.sql:4`); `assay_results` is "Quote Estimate" on orders (`api/src/domains/orders/rules.ts:465`) and "Assay Results" on leads (`document_name.sql:5`) and in the component (`Documents.tsx:22`).
3. [not held] `frontend/app/admin/orders/refiners/_components/RefinerDocuments.tsx:25` casts names the component does not list: "Refiner Invoice", "Lot Manifest", "Settlement", "Packing List" (`api/migrations/291_a_refiner_order_keeps_its_lots_and_its_documents_per_direction.sql:75-79`).
4. [not held] `frontend/app/admin/orders/_components/OrderState.tsx:7,28-30` renders `Expired`, `Awaiting Stock`, `Backorder`; no CASE (`order_state.sql:16-90`) and no enum value (`packages/contracts/src/computed/orders.ts:8-23`) holds them.
5. [not held] `Payment.tsx:104,106` shows "Declined" and "Partially refunded"; neither is a `payments.transfer_state` (`api/migrations/000_genesis_schema.sql:326`).
6. [no label] Fulfillment `PENDING` (`genesis:191`, the default at `:1274`) has no step; `PickupCard.tsx:53`, `DropoffCard.tsx:59`, `AppointmentCard.tsx:57` fall back to "Scheduled".
7. [tone] Carrier exceptions ("Delivery Exception", "Shipment Exception", "Delivery Delayed", "Pickup Delayed", "Clearance Delay", `api/src/providers/fedex/constants.ts:47-99`) draw `info` (`ShipmentCard.tsx:39-44`); the Tracker `exception` step (`Tracker.tsx:6,76-90`) is never produced (`ShipmentCard.tsx:55-59`).
8. [wording] Bank link `errored` reads "Pending" on a linked account (`TransactionStep.tsx:210-213`) and "Could not send" on a pending link (`:274-277`).
9. [tone] "Disputed" is warning on a purity dispute (`PurityDispute.tsx:61-70`) and danger on an order (`OrderState.tsx:21`).
10. [tone] A `New` lead is danger (`frontend/app/admin/leads/_lib/status.ts:22`); Figma Lead Stage 689:33851 draws New Warning/Soft (`docs/design/customers-leads-screens.md:158`); unverified that People still agrees.
11. [no label] Customer state `Deletion requested` (`api/src/db/users/sql/customer_state.sql:17`) has no component in code; Figma has it since 2026-12-14e (People 741:119).
12. [no label] `Standby` source status (`api/src/db/spots/sources/sql/view.sql:28`) and `Dormant` adjustment scope (`api/src/db/spots/adjustments/sql/view.sql:24`) have no component (`SourcesPanel.tsx:68`, `AdjustmentRows.tsx:50-58`).
13. [no label] No component renders lot position (7 values, `api/src/db/inventory/lots/sql/position.sql`; Figma draws x6, `docs/design/inventory-pool-screens.md:96`, so `removed` is undrawn), lot timeline steps, inbox channel and kind, raw call status, lead priority (free text, `genesis:1631`), refund state (`genesis:4872`) or claim kind (`genesis:5292`).
14. [no label] Lead `Responded` has a badge but no filter chip (`status.ts:5-13`; `api/src/db/leads/sql/filter.sql:9-10` folds it into Contacted).
15. [icon] The 14 `OrderActivityKind` values have no glyph (`Activity.tsx:22-37`); Pricing `unlock` has none of its own and falls through to `Lock` (`ActivitySection.tsx:14`).
16. [icon] People kinds share glyphs: `created`, `converted`, `consent`, `credit` use CircleDot; `contacted` shares Phone with `call`, `responded` shares MessageSquare with `text` (`frontend/app/admin/leads/_lib/activity.ts:15-25`).
17. [icon] Ruling 166's registry lives only in Figma (Icons 39:28, `docs/design/icons-comments-log.md:6`); `packages/icons/src/index.ts` has no function-to-icon map, and the 60 proposed lead rows list 18 missing glyphs (`people-comments-log.md:249`).
18. [wording] One kind, two keys: `text` (`api/src/db/crm/timeline/sql/for_lead.sql:69`) vs `sms` (`for_customer.sql:25`, `computed/crm.ts:49,103`).
19. [wording] `created` reads "Lead {n} created" (`for_lead.sql:42`) vs "Added as a lead" (`api/src/db/crm/activity/sql/list.sql:107`); `note` reads "Note" (`for_lead.sql:88`) vs "Note added" (`list.sql:79`).
20. [wording] Consent reads "Opted in" and "Opted out" (`api/migrations/254_a_consent_decision_is_a_row.sql:117-118`) vs "Texting consent given" and "withdrawn" (`for_lead.sql:95-96`).
21. [wording] The same raw call status reads "No answer" outbound and "Missed" inbound (`for_customer.sql:45-50`).
22. [wording] Two spellings: `Cancelled` (`order_state.sql:17`, `refining_state.sql:17`, `constants.ts:29`) vs `canceled` (`genesis:155`, `genesis:5352`, `packages/contracts/src/payments/transfers.ts:132`).
23. [wording] SMS `queued` and `sent` both read "Sending…"; `failed` and `undelivered` both read "Not delivered, tap to retry" (`OrderChat.tsx:23-28`, `Message.tsx:43-47`).
24. [not held] The frontend branches on roles `employee` and `owner` (`NewOrderButton.tsx:53`, `CreateOrderDrawer/index.tsx:43,60`) and `admin` (`AppShell.tsx:77`); the ladder holds user, verified_user, admin (`api/src/shared/middleware/authMiddleware.ts:35-39`); both role columns are unconstrained text (`genesis:798,937`).
25. [no producer] Document state `generating` (`Documents.tsx:32`) is never set (`OrderDocuments.tsx:26`, `RefinerDocuments.tsx:25-27` pass only available or unavailable), and email kind `auth_verification` (`genesis:236`) has no writer under `api/src`.
26. [not held] `payments.intents.status` defaults to `CREATED` (`genesis:2351`), outside `IntentStatus` (`transfers.ts:126-134`); unverified that any read parses it.
27. [no node] No Figma node is recorded for Badge, Alert, Banner, any email kind, the 12 People kinds, or the lock, claim and bank-link badges; no toast or global banner exists in code (`packages/components/README.md:76-77`).

Not catalogued (selectors, two-state or never shown; `genesis` = `api/migrations/000_genesis_schema.sql`): `auth.factor` `:110`, `otp_channel` `:119`, `otp_purpose` `:128`, `throttle_kind` `:137`, `payments.rail` `:308`, `transfer_kind` `:317`, `inbound_source` `:272`, `link_method` `:281`, `match_state` `:299`, `inventory.lot_source` `:209`, `pool_entry` `:227`, `lock_purpose` `:200`, `shipping.direction` `:353`, `shipping.pickups.status` `:5352`, `spots.source_events.kind` `:5622`, `reviews.reviews.hidden` (boolean, no review states), purity dispute, adjustment status, refiner settlement type, Stepper `complete`/`current`/`upcoming` (`Stepper.tsx:26`), card content of cards other than the four in "Order card content".
