# State gaps tracker

Jacob, 2026-12-13: *"Lets make a tracker file for gaps the census finds so
we're aware of them later. I don't know which decisions are correct for the
moment, so I want to leave alone for now. But we do need to be aware of
them."*

Every gap a state census finds gets a row here (ruling 175). The proof
(`file:line`) for a row is under the same number in "Gaps found" in
`docs/design/state-catalogue.md`. **Nothing here is scheduled.** A row changes
only when Jacob decides it; the decision and the commit go in the last column.

Status: `open` (no decision), `decided` (Jacob chose, not built), `closed`
(built, commit named), `not a gap` (checked, wrong).

Kind: **not held** = the screen shows or expects a state the database does not
hold (or the reverse). **no label** = a held state with no badge, step or
component. **wording** = one state, two spellings. **tone** = one state, two
colours. **icon** = no icon, or a shared one. **no producer** = a state nothing
ever sets. **no node** = no Figma node recorded.

Checked by hand: 1, 3, 11. The others are the census agent's reading.

| # | Area | Kind | Gap | Status | Decision |
|---|---|---|---|---|---|
| 1 | Orders | not held | The order screen hides a document whose name the Library does not list. "Sales Invoice" and "Quote Estimate" never show. | open | |
| 2 | Documents | wording | "Rate Sheet" and "Rates Sheet" both listed. One document is "Quote Estimate" on orders and "Assay Results" on leads. | open | |
| 3 | Refining | not held | Same as 1 for the four refiner documents (Refiner Invoice, Lot Manifest, Settlement, Packing List). | open | |
| 4 | Orders | not held | The order badge can draw Expired, Awaiting Stock and Backorder. No query or enum produces them. | open | |
| 5 | Payments | not held | The payment card can show "Declined" and "Partially refunded". Neither is a transfer state. | open | |
| 6 | Fulfillment | no label | Status PENDING (the default) has no step. Pickup, dropoff and appointment cards show "Scheduled". | open | |
| 7 | Shipping | tone | Carrier exceptions and delays draw as info. The Tracker's exception step is never produced. | open | |
| 8 | Payments | wording | Bank link `errored` reads "Pending" in one place and "Could not send" in another. | open | |
| 9 | Orders | tone | "Disputed" is warning on a purity dispute and danger on an order. | open | |
| 10 | People | tone | A New lead is danger in code. Figma drew it warning. | open | |
| 11 | People | no label | Customer state "Deletion requested" has no badge and no Figma variant. | open | |
| 12 | Pricing | no label | Source status Standby and adjustment scope Dormant have no component. | open | |
| 13 | Several | no label | Nothing renders: lot position, lot timeline steps, inbox channel and kind, raw call status, lead priority, refund state, claim kind. | open | |
| 14 | People | no label | Lead stage Responded has a badge and no filter chip (the filter folds it into Contacted). | open | |
| 15 | Orders, Pricing | icon | The 14 order activity kinds have no icon. Pricing `unlock` falls through to the lock icon. | open | |
| 16 | People | icon | Activity kinds share icons (created, converted, consent and credit use one; contacted shares with call; responded shares with text). | open | |
| 17 | Icons | icon | The icon registry (ruling 166) lives only in Figma. Code has no function-to-icon map. 18 lead glyphs are missing. | open | |
| 18 | People | wording | One kind, two keys: `text` on the lead timeline, `sms` on the customer timeline. | open | |
| 19 | People | wording | "Lead {n} created" vs "Added as a lead". "Note" vs "Note added". | open | |
| 20 | People | wording | Consent reads "Opted in / Opted out" in one place and "Texting consent given / withdrawn" in another. | open | |
| 21 | People | wording | One raw call status reads "No answer" outbound and "Missed" inbound. | open | |
| 22 | Orders, Payments | wording | `Cancelled` and `canceled` are both in use. | open | |
| 23 | Messages | wording | SMS `queued` and `sent` both read "Sending…". `failed` and `undelivered` both read "Not delivered, tap to retry". | open | |
| 24 | Auth | not held | The frontend branches on roles `employee` and `owner`. The API ladder holds user, verified_user, admin. Both role columns are free text. | open | Waits on the roles "go". |
| 25 | Documents, Media | no producer | Document state `generating` is never set. Email kind `auth_verification` has no writer. | open | |
| 26 | Payments | not held | `payments.intents.status` defaults to `CREATED`, a value outside the contract's enum. Not verified that a read parses it. | open | |
| 27 | Figma | no node | No Figma node is recorded for Badge, Alert, Banner, any email kind, the 12 People kinds, or the lock, claim and bank-link badges. | open | Backfill queue for the Figma worker. |

## Added after the first census

| # | Area | Kind | Gap | Status | Decision |
|---|---|---|---|---|---|
| 28 | Pricing | not held | The spot banners draw two states (stale, adjustments active). The data holds more: market closed, source degraded and down, frozen, adjustment expiry. | open | States drawn in Figma first (`docs/waves/spot-banners.md`). |
| 29 | Pricing | no node | The spot History chart has no loading or empty state. With no closes (a range that loads, or one with no rows) it draws a 0 to 1 dollar axis over no line (`frontend/app/admin/pricing/spots/_api/queries.ts:55`, `[metal]/_components/MetalScreen.tsx:140`). | open | |
