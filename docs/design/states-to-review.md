# States that wait on Jacob's review

Jacob, 2026-12-13: *"We can iron these out later. List all of them
separately, the states that I need to review."*

One row per **state set** a Figma worker drew or changed and Jacob has not
approved in any log. Answer by row number ("S3: keep Split"); the answer and
its date go in the last column, and the row moves to "Reviewed" at the
bottom. Nothing here is scheduled, and no code builds a state from a row
that is still open. Gaps in the data are a different list:
`docs/design/state-gaps.md`. Compiled from the comment logs, the handoffs
and the wave docs on 2026-12-13; node ids come from those docs.

## Pricing

| # | State set | Node | States drawn | Jacob decides | Answer |
|---|---|---|---|---|---|
| S1 | Feed Notice (spot feed banner) | [9:1935](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=9-1935) | 13 states, desktop and mobile: Stale (one, several, every metal), Source degraded, Source down, Market closed, Frozen (one, several), Action running, Action failed, Feed restored, plus two the worker added: No price, Feed off | Keep or drop No price and Feed off. Stale action: "View sources" (Figma) or "Retry now" (code; no refresh route exists). "Unfreeze all" and "Feed restored" need new API. | |
| S2 | Adjustments Notice (banner) | [442:5674](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=442-5674) | 9 states, desktop and mobile: One metal, Several, Every metal, With an end, No end, Long list, Dormant only, Expired only, plus one the worker added: Split | Keep or drop Split. "Set by {name}" is gone (no read returns the author): OK or put it back. Dormant only and Expired only show no banner: OK? | |
| S3 | Banner rules board | [452:5955](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=452-5955) | Every state of S1 and S2 with a Held / Needs API tag, and the rules | The rules: one banner at a time, worst first (down, stale, degraded, frozen, closed); market closed beats stale; no dismiss while the cause stands. | |
| S4 | Source row health badge | [411:175](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=411-175) | Live, Degraded, Down, Off | Wording and tones. Off was not in the ask (Live, Degraded, Down). Built in code since gate 39. | |
| S5 | Chart range states and tooltip | [413:1982](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=413-1982), tooltip [413:1518](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=413-1518) | Range chips all on; some chips disabled; tooltip | The disabled-chip look and the tooltip text. Built in code since gate 39. The line itself is redrawn smooth in the next Pricing pass. | |
| S6 | Adjustment card History | [423:3804](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=423-3804) | Default, Empty ("No adjustments yet") | The list and its empty state. | |
| S23 | Spot chart as the "Timeline" accordion | closed 1Y [470:6347](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=470-6347), closed 1W [470:6359](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=470-6359), samples [470:6371](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=470-6371) | Range by Open. Open: header "Timeline", chips, chart. Closed: the change in the mid price, "+$468.00 (20.72%)", and the range label; a down sample | The change at Body or Small; change then range, or range first; whether the open header shows the change; whether the samples board stays. Not built. | |

## People

| # | State set | Node | States drawn | Jacob decides | Answer |
|---|---|---|---|---|---|
| S7 | Lead activity row and feed | row [645:145](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=645-145), feed [207:4792](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=207-4792) | 8 kinds with icons: Note, Call, Text, Email, Estimate, Assignment, Status change, System. Feed: "Last 7 days", "View more", "System" for no actor | The 8 kinds and icons. Do the customer Timeline rows use the same icons? | |
| S8 | Lead activity proposal | [655:3436](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=655-3436) | 23 kinds, 60 rows in 8 groups (Lifecycle, Assignment, Conversations, Estimate, Documents, Appointments and shipping, Details) | Strike or add kinds. Decided already: one "Became a lead from {source}" row. 18 icons are not in the registry yet. | |
| S9 | Inbox banners (parked by Jacob) | [669:691](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=669-691) | 14 banners in 4 groups: Calls, Messages, Delivery and consent, Follow-up | Nothing until he reopens it. | Parked 2026-12-13 |
| S10 | Customers list tiles | tile [603:21158](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=603-21158), unassigned list [612:22414](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=612-22414), tiles [603:21354](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=603-21354) | Tile and list: Default, Loading, Empty | Pick the KPI cards one at a time, then Top 10, Activity, Map. | |
| S11 | Response rate tile options | [661:3319](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=661-3319) | A Rings, B Numbers, C Concentric arcs, D Sparkline | Pick one. Jacob does this himself, later. | |

## Icons

| # | State set | Node | States drawn | Jacob decides | Answer |
|---|---|---|---|---|---|
| S12 | Registry rows for activity kinds | [39:28](https://www.figma.com/design/qxJf2XlhEFwy4uGHaH0L0n/Icons?node-id=39-28) | Note (sticky note), Estimate (calculator), Status change (circle dot), System (cog) | The four icons S7 uses. | |

## Orders

| # | State set | Node | States drawn | Jacob decides | Answer |
|---|---|---|---|---|---|
| S13 | Order card hover and lot tile | card [1392:8098](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1392-8098), tile [618:4497](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=618-4497) | Default, Hover | The hover fill and the hit target (whole card opens the order; lots area and checkbox excluded). Built in code since gate 39. | |
| S14 | Order header, refiner cancel | [1240:25417](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1240-25417), [1240:25460](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1240-25460) | Cancelled with lots at the refiner ("Mark returned", "Reopen"); Cancelled with lots returned | The Mark returned states. | |
| S15 | Refiner lots on mobile | [1235:25741](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1235-25741) | Drawn read-only; code keeps them editable | Read-only or editable on mobile. | |
| S16 | Card notice | [1235:15715](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1235-15715) | Stale, Error; desktop and mobile | Wording and tone ("This order changed since you opened it.", "Couldn't save your change."). | |
| S17 | Other states drawn for code | address change [1235:15716](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1235-15716), void label confirm [1235:15601](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1235-15601), partial settle confirm [1235:15647](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1235-15647), adopt refiner assay drawer [1235:25531](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1235-25531) | One dialog, drawer or disabled state each | Approve or veto each. | |
| S18 | Order status chips | [1369:53747](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1369-53747) | Chip row under the Admin Header on both list screens | Placement: a second filter row, or chips in place of the "Show" select. | |
| S19 | Create Order drawer, four loose states | [1371:53635](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1371-53635) | Review error (desktop), Review default (mobile), ACH with no accounts, Dorado pickup (mobile) | Back into the set, or left loose. | |

## Inventory, Payments, Library

| # | State set | Node | States drawn | Jacob decides | Answer |
|---|---|---|---|---|---|
| S20 | Lot Images against Lot Photos (Inventory) | images [143:13136](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=143-13136), photos [1:3940](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=1-3940) | Images: None, One, Several, More, Uploading. Photos: Filled, Empty | Which one stays. Photos live on the Lot screen only (staging-fixes item 52). | |
| S21 | Bank link and payout flow (Payments) | [59:1169](https://www.figma.com/design/GPSOCeWTjc7pDsQBs4gFt4/Payments?node-id=59-1169) | Bank Link: Payout or Payment by Idle, Linking, Linked, Failed. Provider option. Add payout account drawer, 8 states. Payout accounts card: Default, Empty | The whole flow. | |
| S22 | Focus ring on controls (Library) | Button [25:510](https://www.figma.com/design/8A73quhBLBqotJlX95jN9j/Library?node-id=25-510) and Icon Button, Chip, Checkbox, Radio, Switch, Tab, Radio Tile / Chip / Card, Multiselect | State=Focus, 2 px ring | The look. Ruling 170 took the ring off text fields; the other controls were never approved. | |

## Global

| # | State set | Node | States drawn | Jacob decides | Answer |
|---|---|---|---|---|---|
| S24 | Call Banner (global, every admin screen) | set [12:302](https://www.figma.com/design/Z6veQwny6uWfx2qochRU4D/Global?node-id=12-302), placement [13:338](https://www.figma.com/design/Z6veQwny6uWfx2qochRU4D/Global?node-id=13-338) | 10 states, desktop and mobile: Ringing, Ringing unknown, Connecting, On call, Muted, Calling, Answered elsewhere, Missed, Voicemail, Error. Placement: one banner under the shell header, two stacked with "+2 more", mobile | The states and wording (my proposal, from `crm.call_status`). A band under the header, or a stack at the bottom right. The live look (success green today; the Library has no live intent). Sound. Outbound "Calling" in the same banner. Not built; the frontend has no softphone. | |

## Not sure: drawn in October, no approval logged, built or reviewed around since

Jacob may have approved these by silence. Each stays here until he says so.

- **Orders, ruling 152 states** (drawn 2026-10-15): order state Expired,
  Awaiting Stock, Backorder; payment Failed, Dorado balance, No bank linked,
  Card declined, Partially refunded; settlement Partial, Disputed,
  Cancelled; Empty, Loading and Error on cards. State gaps 4 and 5 say the
  data holds none of several of these.
- **Create Order drawer family**: footer, 78 drawer variants, Send Link.
  Review attempt 3 was accepted and the drawer is built.
- **People, October pins**: Lead Header Archived, Leads actions for an
  archived selection, New Lead form (Default, Saving, Error), Assign picker
  (Default, Empty search, Assigning), Estimate actions, Add Item and Edit
  Contact drawers. The Leads port is built from them.
- **Pricing, October sets**: Spot Badge states, lock states (Active,
  Released, Settled), empty-state placement.
- **Library Message image states** (inbound, outbound).
- **Admin "Uncontacted leads" card** (Default, Empty, Loading; Lead Status;
  Lead Assignee).
- **Fulfillment cards** (Shipment, Pickup, Drop-off, Appointment): no
  per-state ids recorded.

## Not drawn yet

- Global file "Banners" page: every banner but the call banner (S24); the
  candidates are in `docs/waves/inbox-banners.md` section 2.
- The Chart redrawn smooth with the rest point in the series colour (a
  Library ask, item 64).
- Ruling 175 backfill (state gap 27): no node recorded for Badge, Alert,
  Banner, Toast, the email and PDF kinds, the People, order and pricing
  activity kinds, the lock, claim and bank-link badges, "Deletion
  requested", call kinds, SMS states and consent, inbox channel and kind,
  lead priority, fulfillment and tracking statuses, settlement line status,
  lot lineage kinds, tracker steps, user roles, auth states.

## Reviewed

| # | State set | Answer | Date |
|---|---|---|---|
| | Spot header, desktop 306:3516 and mobile 328:4430 | "Good for now. Update in code." | 2026-12-13 |
| | Order Locks default filter "All" | "Yes that's fine." | 2026-12-13 |
