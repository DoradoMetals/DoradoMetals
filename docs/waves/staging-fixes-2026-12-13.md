# Staging fixes, 2026-12-13

Jacob, from staging, 2026-12-13 (a Sunday, right after the 23:00 UTC market
open). Every UI change lands in Figma first (ruling 154); tests first (153).

## Pricing

1. **Trend lines still blank.** Root cause, read on staging: the sparkline
   SQL took the wall-clock day ending at the newest minute candle and
   bucketed it into 48 half-hour slots. After a weekend only 23 minutes of
   candles fell inside that day, so every metal had one point and nothing
   drew. Decision: the sparkline window is the newest 1440 minute candles
   on the metal's resolved source (a trading day of candles, not a
   wall-clock day), downsampled by rank into at most 48 points, the newest
   candle in each slot. The frontend draws the points evenly spaced by
   index, not on a time axis, so a Friday-to-Sunday gap does not stretch
   the line. No candles reads `[]`; one candle reads one point.
2. **Charts move to TanStack Charts.** `chart.js` and `react-chartjs-2`
   leave `@dorado/components`; `@tanstack/react-charts` 1.5.0 renders
   `LineChart`, `AreaChart`, `BarChart`, `DonutChart` and `Sparkline`
   behind the same props. The five chart test files are the spec and stay
   as they are; appearance matches the Library Chart components.
3. **Spot entity screen.** The Spot section (the "price card": Bid and Ask
   with their changes) is removed; the two figures sit on the right side of
   the Entity Header, desktop and mobile. The "Using" row leaves the Source
   section (Last tick and Last attempt stay). The Entity Header shows the
   breadcrumb Admin › Pricing › Spots › Metal. Figma: Pricing file, spot
   entity screens, before the code.
   - Jacob, on the first render: the breadcrumb stays top right; the
     figures looked like a loose column under it. The right column now
     mirrors the identity block row for row: breadcrumb on the eyebrow row,
     the two amounts on the title baseline with "Bid" / "Ask" as inline
     micro prefixes, the change lines on the reference row.
   - Third layout, after "don't love this either": the figures leave the
     right column. "Gold" stays the headline and, on the same line, "Bid
     $2,411.20 +$18.40 (0.76%)" then "Ask $2,412.80 +$18.60 (0.77%)" (micro
     label, Stat-xs amount, small change), through the Entity Header's
     identity slot (Quote Layout=Inline). The right column holds only the
     breadcrumb. Mobile keeps the stacked figures under the hairline.
   - Fourth layout, Jacob after the inline render: "put the spot prices back
     where they were on the right side, stacked in a column with
     bid/spot/velocity." The right column holds the breadcrumb at the top
     and, at the bottom, three right-aligned rows: Bid $2,411.20, Spot
     $2,412.80 (the ask), Velocity +$18.40 (0.76%) (the day's change). The
     title row is "Gold" again. Mobile keeps Bid left and Ask right-justified
     under the hairline ("ask should be justified right here").
   - Fifth layout, Jacob from staging: "Not quite. It should just look like
     how the mobile one does, with it underneath the breadcrumb, bid and ask
     left and right aligned. Literally that same styling tbh. Same as it is
     on the Spots cards in the main screen." Desktop takes the mobile Quote:
     one row under the breadcrumb, Bid at the left and Ask at the right, the
     same labels, type and change lines as the Spot Metal Card. No
     Bid / Spot / Velocity column, no "Spot" or "Velocity" words. One Quote
     component serves the card, the mobile header and the desktop header.
   - The reference line reads "nFusion · last updated 14s ago": no "Source"
     word, "last updated" for "last tick". Under it, the meta line counts the
     metal's active order locks: "12 active locks".
   - The Spots page Order Locks panel defaults to All, not Active (proposal;
     an empty Active table read as broken on staging where every order from
     the dump is settled).
   - One Adjustments card, not two: the left "Adjustments" accordion goes;
     the right-hand Adjustment card carries a History section at the
     bottom (the rows the list had, minus the metal name; "No adjustments
     yet" when empty).

4. **The Spots card row shares one height (ruling 174, narrowed).** The
   Spots page's Adjustments / Global Default / Sources row: the two grids in
   `SpotsScreen.tsx` set `items-start`, which is what makes them
   content-sized; drop it. Figma: the cards in that row are "Fill container"
   tall. Jacob narrowed this the same day: it is not a rule, it holds on the
   Spots page only, and he points out any other row. The Rates page's metal
   card grid also lost `items-start` in gate 41; Jacob, asked whether it
   goes back to content height: "No, I like those heights matching." It
   stays stretched, and ruling 174 names that row too.

## Documents

5. **Shipment row's TO block right-justified like Payment.** Jacob, from the
   Sales Invoice: "shipment right side should be justified right just like
   the payment is." The header details already reached the right edge; the
   TO block's lines were stacked left while Payment's METHOD column stacks
   right. Figma: the Shipping component's End · TO frame now aligns right
   (Sales Invoice and Shipment Manifest follow). Code: `Pair` in
   `packages/components/src/document/primitives.ts` left-aligns the right
   `End` block whenever `connector` is on; the right block is always
   right-aligned, connector or not.

## Leads

6. **Ten per page.** Jacob: "lets only show 10 per pagination for now."
   `PAGE_SIZE` in `LeadsScreen.tsx` goes 25 to 10.
7. **The table matches the Figma layout.** Jacob: "the figma table looks
   WAY better in terms of layout?" On staging the Name column swallows the
   width and the other five hug their content at the right edge. The All
   leads table in the People file (34:2477) spreads its columns the way the
   design does; the code table takes those proportions (a `DataTable`
   column-width mode if one is missing, never a per-page hack), desktop and
   mobile.

8. **Response rate needs another shape.** Jacob: "come up wit ha better
   vizualization for the response rate since we are already using the
   horizontal bar thing in these lead stats cards." The tile shows the overall
   rate (62%), its change in points and three channel rates (Text 71%, Call
   54%, Email 38%), all from `GET /api/leads/summary`. Median time to first
   contact and Needs attention keep their bars. The Figma worker draws three or
   four options beside the Leads stat tiles (People `34:2477`), from Library
   chart components where one fits. An option that needs data the summary does
   not return (a history per channel) says so. Jacob picks one; then the code.

   - Jacob, after the pixel-width build: "I don't know if we should be
     doing fixed px columns like that." The column model changes before the
     lane merges: a column is **fit** (as wide as its widest value, never
     clipped: Status, Estimated value, Created, the checkbox) or **fill**
     (shares the spare width by weight, has a minimum, clips with an
     ellipsis: Name 2, Source 1, Assigned to 1). No pixel width on a text
     column. In Figma this is Hug and Fill with a min width, which the worker
     protocol already asks of tables. The lane (`leads-table`, commit
     4eb4c198, reviewed) holds until the Figma table is redrawn that way.

9. **Spot banners, every state.** `docs/waves/spot-banners.md`. Figma first
   (two sets on the Pricing Cards page); code after.

10. **New order button looks wrong.** Jacob: "does not look right at all.
    Audit figma, component, and call site." Read-only audit of the Library
    Button, `packages/components` Button and `NewOrderButton.tsx` beside the
    Orders Admin Header; fix in the `orders-header` lane after the report.

11. **Breadcrumbs mirror the URL (ruling 176).** The Orders list reads
    Admin › Orders (the Purchases / Sales chip is a query parameter, not a
    path). Every other breadcrumb is checked against its route in the same
    audit. Figma: the Orders Admin Header, then code.

    **Audit, 2026-12-13** (captures in `tools/orders-header-audit/`). The
    button: the call site is at fault. `NewOrderButton.tsx` sets
    `size="sm"` (32 px, 12 px text); every Figma instance is Size=Default
    (40 px, 13 px text), and on mobile it has no leading icon. Figma and the
    Button component are right. Fix: drop `size="sm"`; no icon on mobile.
    The breadcrumb: the Orders list adds a chip crumb in code and on six
    Figma list frames (Purchases, Sales, Refiners, Completed); both become
    Admin > Orders. The refiner screens wait on Jacob: `/admin/orders/refiners`
    has no route, `RefinerHeader` skips the segment and `RefinerDraft` links
    it to `/admin/orders`. Every other breadcrumb matches its URL.
    Two differences found on the way, not scheduled: Figma draws the
    breadcrumb on mobile (Orders, Leads, entity screens) and code hides it
    on mobile everywhere (`EntityHeader.tsx:75`, list screens pass
    `undefined`); the Primary button carries `border border-transparent`,
    so it is 2 px wider than Figma's (120 against 118).

## Documents, again

12. **"Gold" where "14K Gold" belongs.** Jacob, from a shipment manifest: a
    26.0 g line at 56.3% reads "Gold"; the 73.0% line reads "18K Gold". The
    name is the purity label within the label's tolerance
    (`metals.purity_labels`, migration 176: 14K covers 0.5633 to 0.6033). The
    line holds 0.563, the band's lower edge rounded to three places, so it
    misses by 0.0003; 18K at 0.730 lands exactly on its edge and matches.
    Jacob, the same day: "Purity label match thresholds can be a little
    higher probably ... can match when purity is further away than label
    states. If no purity label, just needs to be like Scrap Metal X."
    Ruling 177. The real cause is wider than one rounding: a payable purity
    is about half a karat under its standard (0.0208), so 0.02 misses most of
    them (10K at 0.396, 22K at 0.896). Fix: a data migration sets each
    label's reach to half the distance to that metal's next standard, capped
    at 0.03 (was 0.02); the comparison stays a plain `<=`. A scrap line with
    no label in reach is named "Scrap Gold", never the bare metal. Every
    statement that names a line from its purity follows. Tests first. Lane
    `purity-label`.

## Decided by Jacob, 2026-12-13 (second round)

13. **Kitco and LBMA are deleted.** Jacob: "Delete kitco and LBMA. From
    database and frontend. Those were just placeholder examples." Checked
    read-only on dev before anything is written
    (`tools/kitco-refs-dev.txt`): both rows are disabled, never the default,
    never ticked, and no row in any table that references `spots.sources`
    names them (ticks, candles, current, active sources, adjustments and
    their history, source events: all 0). The lane, after the purity lane
    merges: a migration that asserts no row references either id and then
    deletes the two `spots.sources` rows; the provider filter in the
    sources read goes if it exists only to hide them (delete, do not
    neuter); the tests that pin the two rows are replaced by one that pins
    their absence. Figma: every Kitco and LBMA sample in the Pricing file
    becomes nFusion or goes. Changed by item 43: the migration deletes the
    two sources' own event rows first (staging holds two) and refuses on
    every other reference.
14. **Leads mobile row keeps selection.** A checkbox in its own column,
    upper left of the row. The only other mobile selection drawn is the
    Orders card, whose checkbox sits top right of the card header; it stays
    unless Jacob says to match.
15. **Lead activity: one "Became a lead from {source}" row.** Jacob: not
    every source drawn out. One row in the Activity component; the source
    is a component property whose options are the `leads.sources` labels.
    The section `655:3436` proposal is redrawn to that.
16. **Unused Pricing components are deleted.** Jacob: "yeah can delete."
    The worker counts instances, writes
    `tools/pricing/snapshots/deletion-list-unused-2026-12-13.json`, and
    deletes only proven zero-instance components; never a screen.
17. **Response rate tile: deferred.** Jacob works on it himself later; the
    four options (661:3319) stay as drawn and nothing is built.

## Decided by Jacob, 2026-12-13 (third round)

18. **No Refiners crumb.** Jacob: "we have refiner orders as a filter on the
    orders screen ... If we ever end up with individual customer/refiner
    order screens, then we can have a breadcrumb for it." No
    `/admin/orders/refiners` list page is built. A path segment with no page
    of its own has no crumb: the refiner screens read Admin › Orders ›
    {page}; the URLs do not move. Figma: the two refiner draft screens in
    the Orders file lose "Refiners" from the crumb; then code
    (`RefinerDraft`, `RefinerHeader` already skips it). Ruling 176 amended.
19. **Mobile shows the breadcrumb.** Figma is right ("probably figma"); code
    hid it on every mobile screen (`EntityHeader.tsx:75`, the list screens
    pass `undefined`). Code follows the Figma mobile headers.
20. **12K gold gets a label.** "I guess we can add a 12k label, why not?" A
    `metals.purity_labels` row for gold at 0.500, reach by the migration 309
    rule. In the ruling 177 follow-up lane.
21. **The Orders card checkbox stays top right.** "Leave where it is. This
    one is different from what the rest will be." The Leads mobile row keeps
    its own column, upper left (item 14).
22. **Rates metal cards keep one height.** See item 4; ruling 174 names the
    row.
23. **Search title and order-received email follow ruling 177 as written:**
    the karat label within reach, "Scrap {Metal}" only outside it.
24. **The Primary button matches Figma.** "I think it should just match
    figma personally." The `border border-transparent` that makes it 2 px
    wider (120 against 118) goes, without a height or width shift on the
    bordered variants beside it.
25. **Go ahead:** Leads table columns as fit / fill; label reach stays 0.03;
    the spot header code follows Figma on review differences 1 to 5.
26. **Publishes are done** (Jacob: Library, Orders, Inventory, Fulfillment).
    Unblocks the Inventory and Fulfillment component moves and the next
    Library sync to code.
27. **Later:** lane keys (Twilio, Moov, Plaid, Google Places, Railway staging
    token) and production day.

Asked again in plain words; all five answered in the fourth round (items 31 to 37).

## From the order screen on staging, 2026-12-13

28. **The "Lot photos" card is in no design.** Jacob: "where did this lot
    photos section come from..? Figma doesn't have this." The Orders file
    has the part, set `Photos` 1209:15264 (ruling 137; None / One / Several
    / More / Uploading), and its description puts the tiles in the lot row;
    it has 0 instances, so no screen shows it. The `orders-customer` lane
    (`ead6e0cf`, 2026-10-16) built `LotPhotosCard.tsx` and mounted it as its
    own card (`OrderScreen.tsx:843`) to give the part a home; the review did
    not catch a card with no frame. Plan: the card goes; the tiles move into
    the lot row, drawn in the Orders file first (pinned NEW), then code.
29. **The Lots row shifts when a lot is selected.** The selected row gains a
    highlight and its content moves about 1 px. Selection changes no box
    size; the Figma Lots Row `1392:4650` has no selected variant. In the
    `orders-header` lane.
30. **A disabled button shows the disabled cursor.** Button and Icon Button
    in `@dorado/components`. In the `orders-header` lane.

## Decided by Jacob, 2026-12-13 (fourth round)

31. **The chart line stays smooth.** "Smoothness is fine. I like it." Code
    keeps the monotone curve and the rest point in the series colour; the
    Figma Chart is redrawn to that (it has straight segments and a grey
    rest point), so the two agree.
32. **The y axis holds the whole line.** "We probably need the chart axes
    increased so the line doesn't go out of bounds." On the gold 1Y chart
    the line runs above the top gridline ($4,100) and below the bottom one
    ($3,600). The y domain is rounded outward to the tick step, so a
    gridline and its label sit at or beyond the lowest and the highest
    value. In `packages/components/src/chart/Chart.tsx`, for every chart,
    never a per-page fix. Tests first.
33. **The spot chart card is an accordion named "Timeline".** "This chart
    doesn't seem to have an accordion? It needs one. Title should just be
    'Timeline' and when closed it can show total velocity within selected
    range." The card collapses like every other card; the title is
    "Timeline" (the range chips already say the range, so "Gold spot, this
    year" goes); closed, the header shows the movement over the selected
    range. Read as: the change in the bid from the first to the last point
    of the range, amount and percent, signed and coloured. Jacob corrects
    this if "velocity" means something else. The number comes from the
    pricing API (the frontend computes no money). Figma first (Pricing
    file, spot entity screen), then code (`HistoryChart.tsx`).
34. **Customer screen: New order moves to the header.** "We should go ahead
    and add new order button to the customer entity header, and remove all
    of those action buttons for the customer entity orders card." The
    orchestrator had said the header already held New order; it did not.
    People file: the customer Entity Header row reads Assigned to, New
    order, Ban; the Orders card loses Export, Delete and New order. The
    customer screen is not in code yet, so this is Figma only.
35. **Roles: go.** "Ah right. Go." The `roles` lane (ruling 155, spec
    `docs/waves/roles-and-assignment.md`) is rebased on dev (145 commits
    behind), reviewed again, merged; migrations 296 to 298 (renumbered 311 to 313) then run on dev,
    genesis is re-baselined, gate, push.
36. **Inventory file: restore all.** "Restore all of it for now. We'll work
    on inventory later." Everything `docs/design/audit-2026-10-20.md` lists
    as still missing comes back from version `2408194016944016515`: the
    four lot screens, the Pool and On hand drilldowns, the Lots list state
    screens, the eight sets.
37. **Library Entity Header: the action row gets a show/hide property.**
    "Yes def need that one." One named Library edit by a worker; Jacob
    publishes; the override on the Pricing spot screen is then replaced by
    the property, and the code header follows. **Done in the file,
    2026-12-13, unpublished:** `Show action row` (true by default) hides
    the desktop row that holds Assigned to and the buttons (`Assign and
    buttons` 1134:583). `Show buttons` was there already and is unchanged.
    No placed instance changes its look. After the publish, a Pricing pass
    sets `Show action row=false` on 306:3516 and removes the direct
    override.

## Found while building, 2026-12-13

38. **Mobile breadcrumbs: three screens, not all.** The audit under item 11
    misread `EntityHeader.tsx:75` (that line is the desktop column). Entity
    screens already show the breadcrumb on mobile, first in the card, as
    Figma draws it. Only three list screens hide it: `OrdersScreen.tsx:325`,
    `LeadsScreen.tsx:235` and `PricingHeader.tsx:44` (Spots and Rates). Item
    19 is those three gates.
39. **Refiners crumb: thirteen Figma frames, not two.** The two drafts
    (`380:4833`, `396:4895`), eight desktop refiner order frames and six
    mobile ones all draw "Refiners". All lose it (item 18).
40. **Secondary button matches Figma too.** Figma draws the Secondary
    stroke inside the box, so Primary and Secondary are the same size for
    the same label (item 24 said the bordered variants keep their box; that
    kept them 2 px wider than drawn). No variant carries a border width;
    Secondary draws an inside 1 px stroke. Every Secondary button gets 2 px
    narrower.
41. **The row shift is the checkbox.** Selected and unselected Lots rows
    carry the same classes. The Checkbox box is inline; ticked, Radix mounts
    the check mark inside it and the box's baseline moves, so the header row
    shrinks 2 px on Select all and a row's checkbox moves half a pixel. The
    check mark leaves the flow (`Checkbox.tsx`), which cures every table and
    card that uses the Checkbox.
42. **Disabled cursor: buttons now, the rest after.** Button swaps
    `disabled:pointer-events-none` for `disabled:cursor-not-allowed`. Chip,
    Tabs, Quantity Stepper, Textarea, Link, Menu, Upload and Table have the
    same flaw; a follow-up lane takes them. A disabled `asChild` link is not
    built (no caller).
43. **Kitco on staging has two event rows.** Read-only counts
    (`tools/kitco-refs-2026-12-13b.txt`): dev holds no row naming either id
    in any table or in the history's text values. Staging holds two
    `spots.source_events` rows for kitco (enabled, then disabled four
    seconds later, 2026-10-15), so a migration that refuses on any reference
    would fail the staging deploy. Migration 310 deletes a retired source's
    own events with it and still refuses on every other reference (ticks,
    candles, current, adjustments, active sources, and the active-source
    values `spots.adjustment_history` keeps as text with no foreign key,
    which the first guard missed). **Waits on Jacob's word before the push
    to staging,** because the deploy deletes those two rows.
44. **Loss audit after the Pricing pass: clean.** `tools/history.mjs`,
    2026-12-13: the only Pricing nodes gone today are the five components on
    `deletion-list-unused-2026-12-13.json` and their children.

## Decided by Jacob, 2026-12-13 (fifth round)

45. **Spot header approved.** Desktop 306:3516 and mobile 328:4430: "Good
    for now. Update in code." The spot-screen lane builds it.
46. **Banner states wait.** "We can iron these out later. List all of them
    separately, the states that I need to review." Every state set that
    waits on his review is in `docs/design/states-to-review.md`, one row per
    set with its link and its open choices (for the spot banners: the three
    worker additions, "View sources" against "Retry now", "set by"). No
    banner code until he has been through a set.
47. **The six unused Pricing components go.** "Delete." Badge 342:3565,
    Activity empty 369:4883, Empty 339:3512, Loading 339:3802, Empty
    339:3706, Empty 369:4904, each with 0 instances. Next Pricing pass, from
    a written deletion list with proof, loss audit after.
48. **Quote label style: asked again with links.** Jacob could not tell
    what item 4 of the review list meant. Spot Metal Card 31:7599 draws the
    label Micro / Medium and the change Tag=Micro; the header Quote set
    421:1452 draws Micro / Regular and Tag=Small. Open.
49. **Two "Scrap Gold" lines on one order: open.** "What happens if they
    have multiple scrap golds falling outside of label thresholds? Probably
    shouldn't have two lots called 'Scrap Gold' on same order." Ruling 177
    has no answer yet. Proposal put to Jacob: a line with no label in reach
    carries its purity ("Scrap Gold 52.0%"), so two lines differ unless
    they are the same metal at the same purity.
50. **Order Locks opens on "All".** "Yes that's fine."
51. **No same-height pass on any other screen.** "Do not make that same
    pass. If we made that a rule somewhere, remove it. Spots and Rates that
    makes sense, other places either it won't make sense or I haven't made
    a decision yet." Ruling 174 already says this (withdrawn as a rule, two
    named rows); nothing to remove.
52. **No lot photos on the order screen.** "Yes, remove that accordion.
    Photos can just stay in the Lot entity screen, having the link to the
    lot in the orders screen is enough." Replaces the plan in item 28: the
    card goes and no tiles move into the lot row. The Figma proposal is
    cancelled. Code: `LotPhotosCard.tsx`, its test and its mount in
    `OrderScreen.tsx` are deleted; the photo endpoints stay. Until the Lot
    screen regrows (no `frontend/app/admin/inventory` exists), no screen
    shows or adds a lot photo.
53. **Timeline closed state: the mid price.** "Should probably just take
    the average of Ask/Bid or something." Replaces the bid reading in item
    33: closed, the header shows the change in the mid (the average of bid
    and ask) from the first to the last point of the selected range, amount
    and percent. From the pricing API. Figma first, next Pricing pass.
54. **The chart rest point keeps the series colour.** "Sure, that's fine."
    Figma is redrawn to match the code.
55. **State gaps: tracked is enough.** "We'll keep track of them and that's
    good enough for now." `docs/design/state-gaps.md` stays unscheduled.

## Figma pass 2026-12-13c (Orders, People): done, and left

56. **Refiner breadcrumbs: drawn.** 16 refiner screens read Admin › Orders ›
    {page} (ruling 176). The six Orders list frames (620:5115, 620:5789,
    634:12204, 634:13082, 917:13005, 673:20375) still show the chip crumb:
    the Library Breadcrumb `126:16` cannot draw two items. **Library ask,
    waits on Jacob:** a `Show crumb 2` boolean (default on) on both Depth
    variants.
57. **Leads table Hug/Fill: stopped on the Library.** The Library Table
    columns are fixed (`table/col-N`) and each row is its own auto layout, so
    a hug column does not line up between header and body. **Library ask,
    waits on Jacob:** head and body cells in one grid (Select hug, Name 2,
    Source 1, Status hug, Assigned to 1, Estimated value hug, Created hug), a
    min-width token (`table/col-min`, or `table/col-N` S = 88) and
    truncation. The leads-table code lane waits on this.
58. **Mobile lead row has its checkbox.** Row set 625:17406, new axis
    `Selectable`; variant 688:23679; the three rows on 34:2661 use it.
59. **One "Became a lead from {source}" row.** Item `Kind=Lead created`
    692:23622 with the Source set 692:23611 (the five `leads.sources`
    labels). Six superseded rows (655:3001, 3008, 3015, 3022, 3029, 3036)
    are on a deletion list and NOT deleted; 655:3043 ("added as a lead") is
    asked. Waits on Jacob.
60. **Customer header holds New order; the Orders card has no buttons.**
    37:2248 and 37:2558; Assigned to, New order, Ban. Open: whether a banned
    customer's header shows New order (172:5936 unchanged), and whether the
    employee screen 78:2727 should carry the customer header with Ban.
61. **Lot row photos proposal: removed** (item 52), from a deletion list;
    the order screens render the same as before.

62. **Loss audit after pass 2026-12-13c: clean.** `tools/history.mjs` (and
    `tools/history-one.mjs orders`, after the API answered 500 once on one
    Orders version): no Orders or People node is gone on 2026-12-13; the
    only Pricing nodes gone are the five of item 44.

## Figma pass 6 (Pricing), 2026-12-13: done, and left

63. **Timeline accordion: drawn, waits on Jacob's review.** Chart set
    413:1982 is Range x Open. Open: header "Timeline", chips and chart.
    Closed 470:6347 (1Y) and 470:6359 (1W): "+$468.00 (20.72%)" and the
    range label. Samples board 470:6371 (a down sample; mobile width). Open
    choices: the change at Tag=Body or Tag=Small; change then range, or
    range first; whether the open header shows the change too; whether the
    samples board stays. Code waits on his review and on a pricing read for
    the mid change.
64. **Chart curve and y axis sample: Library, not the Pricing file.** The
    line, its points and the axis sample are Library Chart / Line geometry;
    an instance cannot override them. The rest point is already the series
    colour. **Library asks, wait on Jacob:** monotone series (path data in
    `tools/pricing/snapshots/library-ask-chart-line-monotone-2026-12-13.txt`),
    resting points at full colour, a `Show title` boolean on Chart / Line,
    a trailing slot on Accordion, and the mobile Admin Header action row
    collapsing when hidden (Spots and Rates mobile show a double hairline).
65. **Six unused Pricing components: deleted** (item 47), from
    `deletion-list-unused-2026-12-13b.json`; each 0 instances, in no set.
66. **Mobile Spots and Rates headers read Pricing texts.** 303:2556,
    304:3461.
67. **"???" is Jacob's.** TEXT 202:2279 on the Spots screen, from his
    2026-10-09 wireframe (his pin 1960981683). Not changed. Keep or delete
    is his.

## Found by the test agents, 2026-12-13 (lanes `spot-header`, `chart-axis`)

68. **The 12 px line is the meta, not the reference.** "nFusion · last
    updated 14s ago" is Small/Regular 13 px in Figma and in code. The
    "12 active locks" meta is 12 px only because the Pricing file overrides
    the Tag inside the Library Entity Header instance (`I306:3516;848:17`,
    mobile `I328:4430;848:58`); the Library Meta `848:17` is 13 px and no
    Entity Header property sets its size. The code keeps 13 px. The next
    Pricing pass resets the override, which also closes the 153 against
    155 px header height.
    **Done, Pricing pass 7:** the nested Meta is a Text instance; its `Tag`
    went from Micro back to Small on both screens. Header 153 to 155 px
    (mobile 285 to 287). No other Entity Header instance is in the file.
69. **History rows flush is out of `spot-header`.** The Library Table has
    no flush property: its mobile Row `1120:4288` is padded 12 px and its
    Divider inset `1236:5555` is 16 px, while the Pricing History
    `423:3804` draws rows and hairlines edge to edge. Flush rows with an
    inset hairline look worse than today, so nothing ships until the
    Library has it. Library ask: a Table `Flush` property (no side padding
    on the row, a full-width divider). The Adjustments, Locks and Changes
    lists have the same gap.
70. **`Amount` line boxes follow Figma for every tag.** The header figure
    is Stat-sm (46 px in code, 34.5 px in Figma), not Stat-xs. The fix sets
    the NumberFlow mask height to 0 and the character height to the text
    style's line height on every tag, so a rolling digit is clipped at the
    line box with no fade. The reviewer checks the roll in a browser.
71. **An area chart fills to the bottom gridline.** With the y domain
    rounded outward (item 32) the fill floor is the domain bottom, not the
    lowest value.
72. **The photo helpers go with the Lot photos card** (item 52):
    `OrderPhotos`, `LotPhotos`, `useLotPhotos`, `useLotPictures` and their
    tests. Only the card used them. The endpoints and `@dorado/client`
    stay.
73. **The spot History chart never repeats a y label.** `formatAxisMoney`
    rounds to whole dollars, so a range under a few dollars (silver 1D,
    31.02 to 31.35) reads "$31" on every gridline; dev has it today. The
    route's `axisMoney(closes)` picks the fraction digits from the span of
    the closes, so that no label repeats at TanStack's maximum of 7 y
    ticks: 0 digits for a span of 5 dollars or more, 2 from 5 cents, 3 from
    half a cent, 4 under that, and 2 for a span of 0 (a flat line or no
    closes, where the chart widens the axis itself). The second review
    computed 0 repeats over 1.8 million cases. A range that moves less
    than 5 cents therefore shows a third decimal ("$31.025"); the other
    choice is that the chart widens a very small range. In lane
    `chart-axis`.
74. **A value that is not finite does not break a chart.** The explicit y
    domain threw on `NaN` or `Infinity`; the extent now reads finite
    values only, as TanStack's own inference does. In lane `chart-axis`.
75. **Tabular digits against proportional.** `Amount` draws tabular digits
    (its contract) and the Figma Stat styles draw proportional ones, so the
    header Bid figure is about 7 px wider in code. Left as it is; a Library
    change (tabular digits in the Stat styles) would close it.
76. **Not this lane, seen in review.** `Amount tag="micro"` draws muted
    grey, because `.micro` in `typography.css:238` wins over
    `text-foreground` (no caller today); the dash for a missing price has
    no accessible name; the Spot card keeps its own `Side` beside the new
    Quote until item 48 is settled.

77. **The History chart with no closes draws a 0 to 1 dollar axis.** The
    chart is always mounted and gets an empty list while a range loads or
    has no rows, so it draws gridlines "$0.00" to "$1.00" over no line. No
    loading or empty state is drawn in Figma for it. State gap 29; not
    changed in lane `chart-axis` beyond the labels being distinct.

## Inventory restore pass (item 36), 2026-12-13: done, and left

Add-only from version `2408194016944016515`: 26 items restored (7 sets, 8
Lots screens, 7 Pool screens, 4 On hand screens), nothing deleted, moved or
restyled. The loss audit after the pass is clean. The record is in
`docs/design/inventory-comments-log.md`.

78. **Restored screens draw today's Library.** The instances link to
    today's components, so a restored screen has the spot ticker in the
    Header, the Admin Header without a Pool tab or a Record entry action,
    the Entity Header with its breadcrumb and second action row, and "toz".
    The old description line and Pagination on page 1 are overrides.
79. **Two frames are named "Admin / Inventory — Pool".** [194:393](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=194-393) is
    the restored Pool screen; [109:2614](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=109-2614) has the name and draws On
    hand. Default: 194:393 is the Pool screen and 109:2614 stays untouched
    until Jacob says (a screen frame is never deleted by a worker).
80. **Two old sets were not rebuilt, because a living set does the same
    job.** Old "Lot Row" 1:4469 against [1:4034](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=1-4034) and [20:10607](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=20-10607);
    old "Pool Metal Card" 1:705 against [111:2979](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=111-2979). No restored
    screen uses either old set. Default: the living sets stay and the old
    two are not restored.
81. **The Entity Header breadcrumb on the Inventory entity screens reads
    "Admin › Orders › PO-2481".** It is the Library default, on the 10
    restored and the 20 earlier lot screens (for example [190:9225](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=190-9225)).
    Hiding it removed slot nodes and was rolled back. It gets the right
    path (Admin › Inventory › Lot 2481-A) in the next Inventory pass.
82. **The restored sets keep their old names and sit on the Cards and Table
    pages** ([183:66](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=183-66) Lock Row, [187:1989](https://www.figma.com/design/ZgJF9JWNY6BwxmWABRZ6I7/Inventory?node-id=187-1989) Unassigned Card). The
    names carry the group ("Pool Ledger Row"), which ruling 171 retired,
    and the pages are named for part types, which ruling 172 does not
    allow. Left as restored; they move and rename when the Inventory file
    gets its ruling 172 pass ("We'll work on inventory later").

## Global "Banners" page, 2026-12-13: the call banner is drawn

83. **Call Banner: drawn, waits on Jacob's review (S24).** Global file, page
    "Banners" 10:57, set [12:302](https://www.figma.com/design/Z6veQwny6uWfx2qochRU4D/Global?node-id=12-302): State (Ringing, Ringing unknown,
    Connecting, On call, Muted, Calling, Answered elsewhere, Missed,
    Voicemail, Error) by Viewport (Desktop, Mobile). Placement samples
    [13:338](https://www.figma.com/design/Z6veQwny6uWfx2qochRU4D/Global?node-id=13-338): one banner as a band under the shell header, two
    stacked with "+2 more", and mobile. The states are the orchestrator's
    proposal in `docs/design/state-catalogue.md`, from `crm.call_status` and
    the Twilio Voice device; the API already rings each online employee in
    the browser, so this banner needs no new transport. Add-only pass; the
    loss audit is clean. No code.
84. **The set is a direct child of its page** (ruling 169), not in a frame as
    the brief asked. The brief was wrong; the ruling stands.
85. **Library asks from it, wait on Jacob:** a `live` intent (ground, colour,
    text, pulse or not; success tokens stand in today); a Tertiary Icon
    Button LG that is a 40 px target (it is a bare 20 px glyph, so mobile
    Dismiss uses the Secondary one). **Icons:** `mic-off` and `voicemail`
    are in the Icons file and not in `packages/icons`; the ruling 166
    registry needs rows for Answer, Hang up, Mute, Unmute, Send to voicemail
    and Listen.
86. **Text properties are bound only where the sample equals the default.**
    Figma keeps one default per text property for a whole set, so a bound
    eyebrow on Connecting read "Incoming call". Title is bound in 7 states,
    Eyebrow in the two Ringing states, Description in Ringing. The other
    wording is the variant's own layer. Code is not affected: the component
    takes the state and the caller.

## Decided by Jacob, 2026-12-14 (sixth round)

87. **Kitco and LBMA: delete, the two staging event rows too.** "But we
    don't even grab prices from Kitco...? Unless some web scraping got spun
    up or something? Unsure. I think we just delete?" No code ever fetched
    either source: both were seed rows with no client (migration 277), and
    the two staging events are one admin's toggle on 2026-10-15 (item 43).
    `sources-delete` is merged (b1e3f33e), migration 310 is applied on dev,
    genesis is at baseline 002-310 (64b652ed). It goes to staging with gate
    46.
88. **Quote label style: the header's.** "I don't care just pick whichever
    one you think is best." Picked: label Micro / Regular and the change at
    Tag=Small, as the header Quote set 421:1452 draws it. The Spot Metal
    Card 31:7599 changes to match; Figma first, then a small code pass.
89. **A scrap line with no label carries its purity** (ruling 178, amends
    177): "Scrap Gold 52.0%", purity last, one decimal. Figma samples
    change where a scrap line has no label; code lane `scrap-purity`.
90. **Library Breadcrumb `Show crumb 2`: approved.** "Approved I guess, not
    sure what this really means but you do you." It lets the six Orders
    list frames read Admin › Orders (item 56). Jacob publishes after.
91. **Library Table, one grid for head and body, min-width token:
    approved.** "Sure. Yeah go for it." Built so that no placed Table
    instance in any file changes (additive, or it stops and reports).
92. **Lead activity: one row.** The six per-source rows are deleted
    ("Yes"); "added as a lead" 655:3043 is the Self created case and goes
    too ("Self created case, we just want one 'lead has been created from
    wherever source etc...'"). The row that stays is 692:23632.
93. **The row does not name a referrer.** "I'm not sure we'll ever have a
    referrer, but I guess it's ok. I doubt the data supports it tbh." It
    does not: `leads.leads` has no referrer column. A refer-a-friend
    programme would add the column and the name together.
94. **A banned customer's header shows no New order.** "Probably not."
95. **The employee screen does not carry the customer's actions.** Asked
    whether the customer header with Ban is intended there: "Probably not."
    Decided (Jacob can veto): no Ban, no New order, no Assigned to on the
    employee header; employee actions come with the roles work.
96. **Jacob publishes the Library** (Entity Header `Show action row`, item
    37) on the night of 2026-12-14, and asks for one web page with what
    waits on his review, what is next, and progress.

## Figma pass 2026-12-14a (People): done, and left

The loss audit after the pass is clean. The record is in
`docs/design/people-comments-log.md`.

97. **The seven superseded lead rows are deleted** (item 92): 655:3001,
    655:3008, 655:3015, 655:3022, 655:3029, 655:3036 and 655:3043, from
    `deletion-list-lead-source-rows-2026-12-14-executed.json` with proof per
    node (an instance in Lifecycle 655:2999, nothing instances it, the text
    matched). Node delta -49 as predicted; components, sets and sections
    unchanged. [692:23632](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=692-23632) is the one lead-created row. The worker also
    resized section 655:3436 from 4720 to 4272 high to close the empty
    space; kept. Bot pin 2045219280 is answered.
98. **The banned customer header needed no change** (item 94). State=Banned
    [172:5936](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=172-5936) already shows Assigned to and Unban only. No screen
    draws a banned customer, and the set has no mobile banned variant.
99. **Item 95 rested on a wrong reading by the orchestrator.** The employee
    screen [78:2727](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=78-2727) uses the customer header set, but its buttons are
    relabelled: it shows Message and Disable, not Ban, and no New order or
    Assigned to. The mobile twin [77:4959](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=77-4959) has a hand-built header frame
    77:4962 with Edit and Disable. Nothing changed. An Employees Header set
    [442:6218](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=442-6218) (Viewer Owner or Employee, by Layout) exists and no
    screen uses it. Waits on Jacob: whether the two screens move onto that
    set and with which variant (Owner adds Save; Employee has no buttons),
    whether Message and Edit stay, and a delete word for frame 77:4962
    (a worker does not delete it without one).
100. **The Active customer header main hides New order and both screens
    override it on.** 172:5921 has `Show button 1` false; 37:2248 and
    37:2558 set it true. The main takes the screens' value in the next
    People pass, so a new instance is right by default.
101. **The Library Entity Header in People has no `Show action row`.** The
    publish had not reached the file at 00:15 CST on 2026-12-14; a file
    takes a Library update when someone accepts it (Assets, Libraries,
    Update).

## Figma pass 2026-12-14b (Pricing): done, and left

102. **The spot card quote reads like the header quote** (item 88). Spot
     Card set `31:7599`: the Bid and Ask labels are Micro / Regular (were
     Micro / Medium) and the change figure is Tag Small (was Micro). The
     card grows 2 px (332 x 217 desktop, 358 x 215 mobile). The eight green
     overrides on the placed Up cards were applied again. Loss audit clean.
103. **Ruling 178 has no Figma text to change.** A scan of twelve files for
     a scrap line with no label found none. Two near-misses wait on Jacob:
     the Orders lines "14K gold scrap" and "18K gold scrap" (keep, or read
     "14K Gold"), and the Inventory lot rows "Scrap · 139.22 g · 56.3%"
     (name the metal, or leave).
104. **The Pricing header swap still waits.** `Show action row` (item 96)
     is published in the Library, but the Pricing file has not accepted the
     update, so 306:3516 cannot use it. Jacob accepts the update in Pricing.
105. **The spot card has no Direction property.** The up and down colours
     are overrides on each placed card, and there is no Direction=Up
     variant. A Library or Pricing ask, waits on Jacob.

## Production audits read on 2026-12-14 (read-only, counts only)

106. **Plaintext bank numbers: 25 rows.** `audit:plaintext-secrets --prod`:
     `exchange.payouts` 15 values for 10 customers, `payments.details` 10
     values for 8 customers (24 in September). The fix exists
     (`encrypt:payouts --commit`, then the migration that clears the
     `exchange.payouts` plaintext) and both steps write production, so they
     are production-day steps and Jacob's.
107. **`audit:enum-domains --prod` is blind by default.** Its floor of 4
     couplings exits before any finding prints; production can resolve 2
     before the chain. Coupling 4 reads `metals.metals.name`, which
     migration 132 dropped, so dev resolves 3. With the floor off it shows
     the known pair: `exchange.products.product_type = "\n\tBar"`, 2 rows.
     Migration 029 copies that value as is, so the two rows reach
     `products.bullion.type` unless the fix runs first. Fix lane: repoint
     coupling 4 to `id`, print the skipped list before the floor, floor 2
     with `--prod`.
108. **`audit:coverage --prod`: three populated columns with no home.**
     `exchange.products.stock` and `.quantity` (95 of 95) are dropped by
     decision (migration 131; "Yes" on dev's numbers; production's values
     were never measured) and want a `DELIBERATE` entry.
     `exchange.scrap.bid_premium` (115 of 115) has no home and no decision;
     no migration reads it. The lot premium comes from the order item's
     premium. Open: a settled scrap line with a NULL item premium and a
     `bid_premium` that is not 1 prices at 1 in the new model. One
     read-only count on production settles how many.
109. **`verify:genesis` against production:** behind by 71 tables and 89
     columns, as expected before the chain. `audit:precision --prod`: 0
     columns. `audit:payments`: the known 7 settled Stripe payments not
     recorded as succeeded.

## The night of 2026-12-14: audits, decisions made for Jacob, and what waits

Jacob was asleep; his words were "just keep iterating ... You don't
nessecarily have to wait on me" and "If you see stuff that needs to be fixed,
go for it. Bugs too". Every decision here that is not his own is a statement
he can veto; none is a ruling until he reads it.

110. **`roles-2`: three decisions made for Jacob (veto by saying so).**
     D1: the two summary reads (`GET /api/leads/summary`,
     `GET /api/orders/summary`) are `requireEmployee` and are scoped by the
     viewer exactly as the lists are. D2: an employee may send
     `assigned_to_id` equal to their own id on an order create; any other id
     from a non-owner is refused as today; reassigning stays owner-only; an
     order an employee creates is never left unassigned. ASK 2: the fake
     Plaid completion endpoint stays owner-only.
111. **Migration 311's guard passes on staging.** Read-only census
     (`tools/roles-2-census.txt`): staging holds roles `admin` (2) and `user`
     (73), dev `admin` (3) and `user` (75). No row sits outside the five
     roles, so 311 does not raise on the pre-deploy migrate.
112. **`scrap.bid_premium`, `products.stock`, `products.quantity`: nothing is
     lost.** Production, read-only, counts only
     (`tools/dataverify-2026-12-14/bid_premium_prod_counts.txt`): 90 scrap
     lines sit on orders and all 90 carry an item premium, so no priced line
     depends on `bid_premium`; 51 of them differ from it, which is the line
     premium being the truth. 25 scrap rows are on no order. One product has
     stock other than zero; `quantity` is zero on all 95. Recommendation,
     taken unless vetoed: the three columns get `DELIBERATE` entries in
     `feature-map.ts` naming migration 131 and this measurement, and
     `audit:coverage` exits non-zero on an undeclared gap (it exits 0 always
     today, `audit-coverage.mjs:200`). Lane `audit-scripts`, queued.
113. **`disabled-cursor`: review round 1 is "approve with fixes".** One
     blocker (a click on a class-disabled surface reaches a clickable parent:
     Chip, Upload, SliderField, Slider, Table row, Input and Autocomplete
     wrappers, TabsNav) and eight smaller items; the list is in the lane's
     spec, the evidence in `tools/disabled-cursor-review-findings.md`. The
     fix round runs tests first.
114. **Gate 46 is green: `sources-delete` is on staging.** Kitco and LBMA are
     gone; migration 310 deletes the two Kitco event rows on staging (item
     87). Genesis is 002-310.
115. **Nine audits ran; their reports are NOT in the repository.** Four
     security (sign-in and sessions; guards and ownership; injection and
     parsers; secrets, CI and deploy), four bug hunts (orders and money;
     pricing and inventory; accounts, crm and shared; frontend) and one data
     verification, all read-only. Each finding is a claim until its verifier
     confirms it. The reports are on the work machine at
     `/home/jtj60/dorado-lanes/tools/audits-2026-12-14/` (README first) and
     in the morning brief; item 116 says why they are not here.
116. **The GitHub repository is public.** `DoradoMetals/DoradoMetals` reads
     `"visibility": "public"` on the GitHub API with no credential
     (`tools/dataverify-2026-12-14/github-public-checks.txt`). Every push
     publishes the source, the docs, FOLLOWUPS and every Actions log.
     Whether that is intended is Jacob's. **Rule until he says (veto by
     saying so):** no audit report, finding detail or reproduction goes into
     a commit; a security lane's spec and commit messages say what the code
     does after the change. Two facts from the same read: only `check` is a
     registered workflow, so `refresh-staging` and `deploy-staging` have
     never run (they are not on `master`); they start on the day `dev`
     merges, and lane `ci-hardening` is merged before that day. `check` has
     failed on every push since at least 2026-10-16, at the step
     "api - lints and audits", while the local gate is green.
117. **Security lanes, in this order:** `auth-surface` (the sign-in
     surface; spec `docs/waves/auth-surface.md`), `payout-method` (how a
     bank link finds its payout method), `ci-hardening` (the three
     workflows, the image, the production-only environment checks). A
     security lane takes a lane slot before a feature lane; `roles-2` waits.
118. **One decision made for Jacob on staging sign-in (veto by saying so).**
     It is in the morning brief and it lands as the `auth-surface` spec with
     that lane's merge. What it asks of him: after `auth-surface` deploys,
     sign-in on staging needs `READBACK_KEY` set on the staging API and one
     link opened once per browser. Local work and e2e are unchanged.
119. **Waits on Jacob:** the repository's visibility (item 116); where the
     off-site backup lives; one decision on the copies of `exchange` (in the
     brief; it needs a write to `exchange`, which no agent does).
120. **Data verification: no lost row and no lost money.** 81 checks on
     staging and dev: 53 pass, 21 explained, 7 fail (the report is with the
     audits, item 115). Counts, keys, money to
     the cent, weights, status cross-tabs and links reconcile. The fails:
     one is the decision of item 119; the refiner assay figures of 47 legacy
     purchase lines reach only `refiners.items`, which nothing reads (D-02,
     Jacob decides); migration 184 reads six legacy-Cancelled labels as
     Delivered (D-04); migration 183 gives 34 eCheck payouts the rail ACH and
     marks one $0 payout Sent (D-05); the nine refining buy orders carry the
     chain's date (D-06). Dev's `exchange` is a copy of staging's, so dev is
     not a second proof of the chain.

## Library pass 2026-12-14c, the People port plan: done, and left

121. **Library pass 14c: the two edits Jacob approved are drawn, not
     published.** Breadcrumb `126:16` has a `Show crumb 2` property (default
     on; off reads "Admin › {Current}"). A new `Table Grid` component
     (`1372:758`) holds head and body in one grid: Name fills at 2, Source
     and Assigned to fill at 1, the other columns hug, and a fill column
     never goes under the new `table/col-min` token (88). `Table Grid Row`
     (`1370:765`) is the row band for Default, Hover and Selected. Nothing
     that existed was removed, renamed or resized; every existing component
     renders byte-equal; the loss audit after the pass is clean. The old
     Table set is not changed.
122. **After Jacob publishes the Library** (one Figma pass): the six Orders
     list frames take `Show crumb 2` off and read "Admin › Orders"; the
     People Leads table instance `502:3885` swaps to `Table Grid`; one
     People header is checked, because the update of the old crumb overrides
     in a consuming file could not be tested before the publish; the People
     Active header shows its first button (item 100). The `leads-table`
     code lane starts after that pass.
123. **Seven choices the pass left; each has a default that stands unless
     Jacob says otherwise.** (1) In the Collapsed variant `Show crumb 2`
     also hides the "…": kept. (2) `table/col-min` is in the Scale
     collection, one value for every size: kept. (3) A row's state is set
     on its band, and Selected also needs the row's checkbox: accepted in
     Figma; in code one prop does both. (4) `Table Grid` has five sample
     rows and the Leads columns; another table copies it with its own
     tracks. (5) `Show header` and `Show footer` default to off, like
     Table. (6) Under about 640 px the grid is clipped in Figma; in code
     the table scrolls sideways. (7) `Table Grid` is the future Table: a
     new table screen uses it, and the old Table set stays until its last
     screen moves.
124. **Sample data to correct in the next Library pass** (inside the
     approved Table edit): the Source cells must use the five database
     labels (Sell form, Trade referral, Customer referral, Self created,
     Walk-in), and the footer count must match the five rows.
125. **The People port is planned: `docs/waves/people-port.md`.** Sixteen
     lanes in four batches, each built tests first: the shell and three API
     lanes, then the customer screen and the three lists, then activity,
     new order, addresses and the inbox, then the two lanes that carry a
     migration (customer credit, customer source). The plan holds 21
     decisions, each a statement with a default Jacob can veto, ten Figma
     asks for the People worker and twelve risks. No People code lane
     starts before `roles-2` is merged and gated, because `roles-2`
     changes the guards every People screen reads through.
126. **`roles-2`: one more default taken from the plan** (veto by saying
     so): a lead an employee creates is assigned to that employee, unless
     an enabled assignment rule assigns it. This is the same answer as
     item 110 gives for orders.

## Later the same night: gate 47, the second roles review, more audits

127. **`disabled-cursor` is on staging.** Merged as `aa847e99`, gate 47 green
     (all 45 members, frontend typecheck and tests), pushed at 01:43. Every
     disabled control shows the not-allowed cursor, does nothing on click or
     key and has no hover; a disabled link leaves the tab order.
128. **`roles-2`: the second review says fix first; a third round runs,
     tests first.** The rule the round enforces: an employee reaches a
     subject only when it is assigned to them, on every route that reads or
     writes it, and a disabled employee has a customer's reach and no more.
     The round covers the lead funnel (owner only), placing a checkout,
     moving lots onto a refiner order, the open sell order of a refiner, the
     quote and selection reads, stored images, fulfilments and the inbox
     read flag. Refiner-order creates write their assignment row; an owner
     can name only staff as an assignee. Item 126 already answers the
     employee-created lead. Nothing of this lane is merged.
129. **`roles-2`: three questions the review left for Jacob**, each with a
     default that the lane does NOT build until he answers: (a) business-wide
     reads (inventory summary, refining pool, fulfilment schedule, unmatched
     inbound wires): schedule and unmatched wires stay shared, summary and
     pool become owner only; (b) product premiums, spot freeze and refresh
     become owner only (ruling 155); (c) an employee may put a stock lot on
     their own order.
130. **Four read-only Figma audits are done** (structure and tokens, text and
     sample data, states against the catalogue, code against design), read
     from a local snapshot with no call to Figma and no change to any file.
     The reports are on the work machine under
     `dorado-lanes/tools/audits-2026-12-14/`. What they queue: a states pass
     (bank link `errored`, the Content axis on four order cards, Pricing
     activity `rate`, the third Customer Header state), a sample-data pass
     (the five lead source labels of item 124, employee roles owner and
     employee, sums that add up, one spelling per person), "toz" in Orders
     and Media (ruling 173), People text styles, and a clean-up list that is
     a deletion list and waits for Jacob.
131. **`shell-chrome` (code, small).** Two things the frames show and the
     code does not do: an admin screen has no site Footer, and `/settings`
     uses the bare shell of the sign-in pages. Frontend only, tests first.
132. **Two questions from the code-against-design audit**: the order screen's
     confirm dialogs against the drawn ones (default: build the frames), and
     the "Showing: Customers | Refiners" control drawn on every Orders list
     frame and never mounted (default: build it).
133. **The code on `master` was read for the first time**, by two readers and
     two second readers, from a copy, with no request to production and no
     database. The reports stay on the work machine (item 116). Nothing is
     pushed to `master`; a change there is Jacob's to read, push and deploy.

134. **Figma, People pass 2026-12-14d: the ten asks of the People plan are
     drawn** (nine in full, F9 partly). New, each with a bot pin "not yet
     approved": Credit Row [Reserve](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=717-23751) and
     [Released](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=717-23758); the [Not assigned state](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=726-23819); the
     [Auto-assign No rule state](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=453-7669); the
     [Assign customers drawer](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=731-23859); the
     [Conversation set](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=735-24139) with an Unknown number state, and its
     [mobile screen](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=737-24102). Changed: the customer header shows New
     order; 13 chips read Customers; the Customers empty state reads "No
     customers yet"; the [Employees table](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=75-4353) shows the roles Owner
     and Employee. The loss audit is clean. Log:
     `docs/design/people-comments-log.md`.
135. **Seven choices from that pass wait on Jacob** (each is drawn one way and
     stays until he says otherwise): Admin reads Owner in the Employees
     table; the control for Texts in [Edit details](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=401-4698) (Phone and
     Email are disabled, Texts is not decided); the warning tone on a
     Reserve amount, and customer screens 174 px taller; "Add employee"
     shown by default on Auto-assign; three unused local mobile headers
     changed by the chip rename; where the mobile unknown-number screen goes
     back to; the icon of the Not assigned state. Four Library gaps join the
     Library asks: Input ReadOnly looks like Default; Chat has no disabled
     composer, notice or action slot; Admin Header exposes no chip labels;
     Empty State has no icon choice for an access state.
136. **One change for `master` is committed on a local branch,
     `prod/magic-link-token-storage`** (one line: the sign-in link token is
     stored as a digest). It is not pushed. Jacob reads it, pushes it and
     deploys it, or does not. The brief has the steps and the checks.
137. **Production was read with the read-only credential, counts only** (no
     row read, nothing written), to put numbers beside the second readers'
     reports. The counts and every query are in the private folder (item
     116). Tool: `dorado-lanes/tools/ro-counts-prod.sh`, which refuses any
     line that is not a labelled count.
138. **No route patches on `master` unless Jacob asks.** The rebuild
     replaces that code (the server prices, the client sends ids), `master`
     has no tests and no staging, and its sales side is idle. If he asks,
     the changes that cannot stop a customer go on a second local branch,
     one commit each.
139. **`auth-surface`: two choices made in the lane** (veto by saying so):
     a request log line holds the path only, never the query string, for
     every route; and a route behind the read-back key answers the same 404
     as a route that is not mounted.
140. **`roles-2`, third round: the tests are written first and are red** (35
     API, 4 frontend). Two facts the tests fixed: a customer named as an
     assignee is refused with 422, not 400; and the New lead drawer must not
     send the assignee key for an employee, because the API refuses the key
     from an employee and item 126 assigns the lead to its creator.
141. **`auth-surface`, second round: one more rule for the guard, tests
     first.** The guard judges the path that better-auth will route, not
     only the path Express parsed: it builds the URL from the same parts the
     adapter reads and answers 404 unless that URL parses, carries no user
     info, and its path is the request's own path. A recorder on the real
     handler proves, for eight headers, that no header value moves the
     route; the same test guards a library upgrade. Three smaller rules: the
     303 after the read-back key goes to `FRONTEND_URL` and no query value
     changes it; the marker cookie is `secure` whenever `FRONTEND_URL` is
     https; a cookie that is not a valid escape is read as absent. A plain
     proxy header is not refused (veto by saying so): a strict list of
     allowed header values would stop every session read on staging the day
     the edge sends one more.
142. **`roles-2`, third round is green** (API 2,869 tests, frontend 1,095,
     typechecks and all lints 0) and is with a third reviewer. Seven choices
     the lane agent made are judged there; what the reviewer cannot settle
     goes to Jacob in the brief. Not built, because each waits on him: the
     stock-lot case of the refining guard and two points of the second
     review (S7, S9).
143. **Figma pass 2026-12-14e: four state sets the audits found undrawn**
     (Orders: Send link Failed, and `Content` on four cards; Pricing: the
     `rate` row of the activity feed; People: Deletion requested in the
     header set). Additive only; the worker posts no comments.
144. **`roles-2`, third review: FIX FIRST, and the rules of the fourth
     round.** Written in the lane's spec, tests first. A guard reads an id
     one way: the hyphenated form in either case is the same id, any other
     value in an id place answers 400, and no value is skipped. A bank link
     named on a payout or a charge request belongs to the order's customer,
     for every role. Every way to name an assignee is checked in the one
     write path: enabled staff only, and a customer is never assigned to
     their own id. There is always an owner: a role change that leaves none
     is refused. The open sell order is read `FOR UPDATE` inside the
     transaction that adds the lots. Migration 314 adds an index on
     `inventory.lots (image_id)`.
145. **Three questions from that review wait on Jacob** (none blocks the
     lane): who reads `/api/reviews`; whether an employee may attach a
     customer's own upload to a lot of an order assigned to them; the
     stock-lot case of the refining guard. Until he answers: reviews stay
     as they are, only the employee's own upload links, and the stock-lot
     case is not built.
146. **Figma pass 2026-12-14e is done**: Send link Failed, `Content` on
     four order cards and the Deletion requested header are drawn and
     pinned NEW; six choices wait on Jacob (the brief lists them). The rate
     row is not drawn: the mobile Activity instance in the Pricing file
     drew its right column wrong before the pass (one name four times, no
     time). Pass 2026-12-14f repairs it, changes the drawn "feed recovered"
     row to a title the product shows (2026-12-12 item 4: feed health is
     not activity), adds the rate row, and makes four text sets say what a
     ruling or the code says: "toz" in Orders and Media (ruling 173), the
     five lead sources, Owner and Employee, the order-state labels.
147. **`auth-surface` is merged and on staging** (`e45bd47d`, merge
     `886a10d3`, gate 48 green, GitHub `dev` 886a10d3). The second
     review read the guard, sent it 11,399 raw requests and 600 real proxy
     shapes, ran 18 mutations, and asked for changes in the tests only:
     neutral test names (the repository is public: a name says what the
     code does), six more cases, one test for the constant-time compare.
     A third round did that with the guard file byte-identical. The rule A
     sentence in the spec now names every condition the guard has: the
     request target is a path, the URL parses, has a host, carries no user
     info, and its path is the request's own path. Three things are left
     for later, none in this lane: `BETTER_AUTH_URL` joins the required
     environment list after Jacob confirms it is set on each Railway
     service (requiring it first could stop a service that lacks it);
     the surface test gains `HEAD`, `OPTIONS` and the CORS preflight of
     `sign-in/social`; after the deploy Jacob sets `READBACK_KEY` on
     staging.
148. **An audit of id spelling on `dev`: no change in who reads what.**
     Every customer path picks its row with a database uuid compare. The
     audit's fixes are one lane, `identity-canon`, after `roles-2` (it
     changes the same guards): a uuid leaves the edge in lower case; an
     email is stored in lower case and a phone in E.164 when a lead is
     converted; a guard refuses an id it cannot read; the wire reference
     rung matches a whole order number. A read-only count found no user
     row on dev (78) or staging (75) in another spelling, so no backfill.
149. **`roles-2`, fourth round: the tests are written first and are red**
     (76 tests, assertion failures only). Four choices made while they
     were written (veto by saying so): an employee with no
     `auth.employees` row counts as enabled, as the session read already
     says; `POST /api/leads/assign` and `PATCH /api/users/:id` are among
     the ways to name an assignee; the order header, like the refiner and
     lead headers, shows the assignee's name as text to a non-owner; the
     test that a disabled employee is refused runs on the real session
     read, not a mocked session.

150. **`roles-2`, fourth round: built, and one older test follows the
     rule.** The whole API suite passes (416 files, 2988 tests) and the
     frontend suite passes (108 files, 1107 tests). One older test of the
     shipment guard expected 403 for an id that is not a uuid; rule 1 of
     the round gives 400 for every role, so the test now expects 400, and
     two neighbours were added (the same id in upper case is the same id;
     the id with no hyphens answers 400). Migration 314 is new: an index
     on `inventory.lots (image_id)`. The fourth review is in work.
151. **Lane `ci-hardening` started** (spec `docs/waves/ci-hardening.md`,
     committed with the lane). A new lint, `lint:workflows`, reads every
     file under `.github/` against eight rules and is red on today's files
     (22 findings); `lint:script-guards` no longer needs a database for
     its default run, and the five scripts that do need one run as a new
     `dev-db` gate member. The workflow files change next; three script
     points (the refresh script's temp directory, its `--dump-out` path,
     `--list`) get tests first.
152. **Figma pass 2026-12-14f: done, text only except the Pricing Activity
     card.** Pricing: the mobile Activity card showed one name four times
     and no time, because eight texts shared one id; each row has its own
     texts now, the old eight are hidden (not deleted), the source row
     reads "nFusion made the default source", and the Rate row is drawn
     (496:1165). Orders and Media: ruling 173 ("toz") in settlement,
     charges, list and document figures; "Pending Assay" is one spelling;
     two Totals cards now add up. People: lead sources use the five
     database labels; "Admin" reads "Owner". Eleven choices wait on Jacob
     (the brief lists them with links); the code labels that still say
     "oz" go to a small lane, `toz-labels`, after the two lanes in work.
     Loss audit on all four files: nothing gone.

153. **`roles-2`, fifth round.** The fourth review (04:11) asked for one
     more round. Seven rules are added to the lane's spec, tests first:
     the checkout quote is scoped like the checkout; the staff list with
     contact details is the owner's, and the list of names stays open to
     all staff; on a refiner order a bank link is the owner's to name and
     to use, until a refiner has links of its own; the last-owner rule
     counts owners who can sign in, holds its lock by test, and compares
     ids without regard to case; probes for three id kinds and one delete;
     one early return is deleted. Two questions wait on Jacob: which bank
     link a refiner order may name, and whether the driver schedule is
     shared by all staff (it stays shared until he says).
154. **Lane `ci-hardening`: built, reviewed, second round.** The review
     asked for one more round. Eight rules are added to the lane's spec,
     tests first: the script's main path gets tests for the dump path and
     for its own temp directory; a signal removes that directory; in CI
     the script prints labels and exit codes only; `lint:workflows` reads
     how the terms of a job `if` join and refuses five more forms; every
     job has `timeout-minutes`; `--db-only` runs a self-test or nothing.
     Correction to an earlier note of mine: `master` holds `check.yml`
     only, so no deploy workflow runs from GitHub today; Railway deploys
     `dev` by itself, and the two other workflows start on the day `dev`
     reaches `master`.
155. **Figma pass 2026-12-14g started** (04:01), text only, eight files:
     one story for order PO-2481, roster names for staff, the Customers
     empty state, three spellings, one minus character in Pricing (U+2212,
     as the order totals and the documents write it), the chat sample, one
     alert, grams with one decimal in Orders. Inventory is not touched.
156. **Lane `roles-2`: the fifth round is built** (04:45). The round-5 tests
     were red first (17 of 244 in ten files, 04:29), then the seven rules
     were built: the checkout quote carries the customer guard of
     `/api/checkout/*`; `GET /api/users/admins` is the owner's (no screen
     calls it); on a refiner order a bank link is the owner's to name and
     use, and a caller that does not say it is the owner is refused; the
     last-owner rule counts the owners who can sign in (a ban with no expiry
     or a future expiry keeps an owner out, an expired ban does not); the
     rule compares ids without regard to letter case; every named assignee
     is looked up, the caller too. Five older tests named a test actor whose
     database row is a plain user; they now name a real owner row, every
     assertion kept. Whole API suite 429 files, 3097 tests; typecheck and
     lints exit 0; no new migration. The fifth review started 04:46.
157. **Lane `ci-hardening`: the second round is built** (04:46). Cases red
     first (04:36), then the eight rules: the refresh script removes its own
     temp directory on SIGINT and SIGTERM (exit 130, 143); in CI it prints a
     label and an exit code for each step and no database host, and child
     output goes to files under `$RUNNER_TEMP/refresh-output` that the
     workflow's always-step deletes; the workflow lint reads `&&` joins,
     judges every secret-reading job of a `workflow_run` workflow, and has
     three new rules (`no-pr-target`, `pr-read-only`, `job-timeout`); every
     job has `timeout-minutes` (30, 20, 90); `--db-only` starts a listed
     script only when its source holds `--self-test`; an empty reason is a
     finding. Refresh script 51 cases, workflow lint 75 fixtures and 0
     findings on the real files, script-guards 28. The second review
     started 04:48.
158. **Lane `ci-hardening`: second review, third round** (review 05:14,
     round written 05:16). The review confirmed the real workflow files as
     written and asked for more cases and stricter lint rules. Fourteen
     rules, tests first: in CI every child's output is kept in a file and
     not printed, the `psql` calls and the `test_ci` clone too; a signal
     ends the running child and stops the run; the source connection is
     read from an environment variable (`--from-env`), not from a command
     line; `workflow-run-own-push` is read term by term; an `if` is a bare
     expression or one expression block with `>-` or `|-`; a secret read
     counts wherever it is written; a dump has two steps, the one that makes
     it and the one that removes it; only known triggers and known actions;
     no event text in a `run` block; tools at an exact version; the lint
     refuses the YAML forms its reader does not follow; the `guard` job has
     a 5 minute limit. Rule for the third review (mine): the merge waits
     only for an unsafe real file, production data left or printed, or a
     rule with no failing case; a lint miss on a form no file uses goes to
     FOLLOWUPS. The reviewer's report file was refused by the harness; the
     captures are in the tools directory.
159. **Figma pass 2026-12-14g: sample text, eight files** (worker done
     05:17, checked 05:22). Text only; every page of every file keeps its
     node count; the loss audit shows no line gone. PO-2481 tells one story
     (Orders `168:2022` is the truth): tracker dates in order on three
     frames, the list card `620:5115` with the order's values, 5 lots in
     People. One set of names: Dana Whitfield (104 texts in four files),
     Renee Okonkwo, Marguerite Whitfield on the call banner, Marisol Lopez
     and Pedro Gonzalez in Pricing. Pricing negative figures use the minus
     sign (40 texts). American spelling in Media and Payments. Orders grams
     show one decimal (161 texts, the number fields too: the worker's
     reading, listed apart in the pass log so it can be put back). The
     Customers empty state needed no change. Eighteen choices are left for
     Jacob (the brief lists them); nine pins carry them in the files.
160. **Lane `roles-2`: fifth review, sixth round** (review 05:23, round
     written 05:26). The review confirmed round five and its tests (41
     changes to the code tried, 35 failed a test, the other six change no
     behaviour or make a rule stricter) and asked for seven more rules,
     tests first: a refiner lot is edited at its own route only; an image id
     in a body is judged like an image id in a link route; a fulfillment for
     a checkout is scoped like the checkout; the database is the one judge
     of a ban, after the write and under the owner lock; on a refiner order,
     payment details are the owner's to name; freeze all is the owner's
     (mine, Jacob may open it to staff); a code read-back for a named number
     or email is the owner's (mine). Before the round the lane was committed
     on its branch (`fdebe48f`) and dev was merged in (`97ba6f01`, one
     import conflict), so the round and the sixth review run on the tree
     that lands. Rule for the sixth review (mine): the merge waits for a
     rule of rounds one to six that does not hold, or for an answer that is
     wider than dev gives today; a route that dev also leaves open to every
     staff account goes to a `roles-gaps` lane. Three questions go to Jacob:
     product premiums, the stock-lot case, the company-wide staff lists.
161. **Figma pass 2026-12-14g is closed; pass 14h has started** (05:36). My
     own loss audit of the eight files ended 05:32 with no line gone, and
     nine pins carry the eighteen choices (Orders `168:2022` and `620:5115`,
     People `37:2248`, Pricing `1:556`, Media `257:2163`, Fulfillment
     `8:14827`, Admin `18:763`, Global `12:302`, Payments `3:1312`). The
     check line in each design log now says who checked what: my own renders
     cover Orders, People, Pricing and Global; the node counts are the
     worker's. Pass 14h is text only, in Orders, Fulfillment, People and
     Media: button labels in sentence case, the payout method labels the
     code uses (ACH, eCheck, Wire, Dorado balance) in Orders, "Lot 2481-A",
     "Walk-in", the points left by 14g that carry a default (the three other
     PO-2481 cards, "5 lots", Renee Okonkwo, American spelling), and the
     People state variant "Awaiting Finalize" (ruling 143) if no instance
     uses the old one. Not in 14h, because the code decides otherwise or the
     choice is Jacob's: the sign of a spot change (the code signs the header
     and not the card), "Unowned" (the code says it too), the zone suffix,
     the document row names, apostrophes.
162. **Lanes `roles-2` and `ci-hardening`: the next round of each** (06:08).
     `roles-2`: the sixth round is built on its seven rules, tests first (55
     new tests; the API suite of the lane is 443 files, 3580 tests, green;
     typecheck and the lints are green); the sixth review is in work. Three
     build decisions are mine, for Jacob's veto: a date or time the database
     cannot read answers 400 on every route, not only on the ban; the check
     after a user edit answers 409 whenever no owner could sign in, also
     when the edited user is a customer; a checkout is a parent kind of the
     assignment guard. `ci-hardening`: the round-3 cases are written for all
     fourteen rules and are red where the rule is not built; the real
     workflow files still give no finding; the lane agent builds the rules,
     then a third review. Three decisions are mine, for Jacob's veto: the
     default-branch rule judges manual-run workflows only, as the spec says;
     a signal also ends a run that was given `--dump-out`, and that file is
     then left to the workflow's own clean-up step; one-line flow mappings
     stay allowed in a workflow file.
163. **Figma pass 2026-12-14h is done; `roles-2` gets a seventh round** (06:20).
     Pass 14h, text only, in Orders, Fulfillment, People and Media: button
     labels in sentence case (Orders 104 texts, Fulfillment 52), the payout
     method labels the code writes (ACH, Wire, Dorado balance), "Lot 2481-A",
     "Walk-in", the PO-2481 card on the mobile list and the state-chips
     frame, "5 lots", Renee Okonkwo, American spelling, weights with a space
     ("180.1 g", as the PDF renderer writes them), and the People state
     variant renamed "Awaiting Finalize" (no instance used the old name). My
     loss audit of the four files shows no line gone; five pins carry the
     choices left (the library card 1392:8098, whose defaults seven other
     orders take; the ten drawer titles still in Title Case; "Check In",
     "Headed to Pickup", "Headed to Refinery"; the refiner lot reference;
     the order reference on documents). The pass also found that the code
     writes the order reference two ways: `PO-2481` from the database, which
     the PDFs print, and `PO - 002481` in emails (`formatOrderNumbers.ts`).
     One form is right; mine, for Jacob's veto: the database's, in a small
     lane. `roles-2`: the sixth review tried 54 changes to the code (51
     failed a test) and asked for a seventh round, which is written as four
     rules in the lane's spec: the read-back cookie carries the server's
     HMAC; the database reads a ban's expiry text before the write, and the
     shared mapping of two time SQLSTATEs to a 400 that round six added is
     taken out again (mine: a provider's time must not turn into a 400); the
     session read takes the ban from the database with the expression the
     owner count uses; two more cases. Tests first; a seventh review follows.
164. **`roles-2` round seven is built; `ci-hardening` gets a fourth round** (06:55).
     `roles-2`: the seventh round's tests were written first (44 red, each on
     a status, a body, a row or the cookie value) and the build makes them
     pass; the whole API suite is green (449 files, 3,673 tests), typecheck
     and 17 lints are 0, no migration. The read-back cookie is the
     destination plus the server's HMAC; one helper under `shared/db/` asks
     the database to read a ban's expiry text before the transaction opens;
     `freshness.sql` returns one flag, `ban_in_force`, and the session read
     has no clock. The lane adds one named error, `BadRequest` (400). One
     new test file was removed by the orchestrator, for Jacob's veto: it
     held the answer 500 for a pickup with an unreadable start time; a test
     must not hold a 500 for a bad input, and the contract's own refusal is
     work for a later lane. The database now judges a ban in its session
     zone; staging, dev and production are UTC (production read as one
     labelled count), and the local test cluster is not, which one older
     test showed. A seventh review, scoped to the round, is in work.
     `ci-hardening`: the third review tried 137 changes to the code (107
     failed a case); the real workflow files and every exit path of the
     refresh script passed. It asked for cases for eight sentences of the
     third round's rules, so a fourth round is written in the lane's spec:
     the clone `pg_dump`'s standard error is kept; `--from-env` and `--from`
     take a Postgres URL only; a job and a step are block mappings (this
     replaces the earlier decision that one-line flow mappings stay allowed;
     `with: { a: b }` and `branches: [dev]` stay allowed); the job that
     makes the dump saves no cache; each of the eight sentences gets a case.
     Tests first, then the build, then a fourth review.
165. **`roles-2` is merged; `ci-hardening` round four is built** (07:25).
     `roles-2`: the seventh review tried 34 changes to the round's code (30
     failed a test; one of the other four changes nothing) and approved:
     every rule of the round holds and no answer is wider than dev. The lane
     is committed and merged into `dev`. Migrations 311 to 314 ran on dev
     only (admin becomes owner and the role set gets a check; the assignment
     rule tables; an assignment names one of four subjects; an index on a
     lot's image); the genesis baseline is 002-314; the contracts generate
     with no change; the e2e users are seeded. Before the merge the two
     checks that judge rows were counted read-only on staging: every user
     role is in the set (2 admin, 73 user) and `crm.assignments` is empty,
     so the deploy's migrate has nothing to refuse. Gate 49 runs on the
     merge. `ci-hardening`: the round's cases were written first (38
     workflow fixtures, 7 refresh cases; no older line changed) and the
     build makes them pass: refresh self-test 78 of 78, workflow lint
     self-test 266 lines, the real files 0 findings, typecheck 0. In
     `refresh-staging.yml` the job that makes the dump sets no cache. Two
     decisions for Jacob's veto: the cache finding uses the rule that
     exists, `no-dump-artifact`; a checkout with a one-line `with:` mapping
     stays a finding, because the reader does not look inside one. A fourth
     review is in work; it also formats a copy of the files the way the
     commit hook does and runs every check on the copy.

166. **Gate 49 was red on `verify:replay`; a fix round; gate 50 is green
     and pushed** (07:49). Gate 49 ran on the merge of `roles-2` with the
     genesis baseline at 002-314 and stopped at one member: backfill 029
     copies the users from `exchange` with the role `admin`, and genesis
     now holds the role check before that backfill runs. Nothing was
     pushed. The lane's own runs could not show it: with the older
     baseline, migration 311 ran after the backfill. Round eight of
     `roles-2` (rules in `docs/waves/roles-and-assignment.md`): the three
     statements that copy a role from `exchange` into `auth.users` (029,
     057, 107) write `owner` where `exchange` holds `admin`; `exchange` is
     read only. The replay then showed a second difference: 253 carries
     rows, so it runs on a replay and adds `assignments_one_subject` again,
     and 313, which drops it, was only stamped. 313 now carries the
     runner's marker `-- runs-even-under-a-baseline:` (nine older files
     use it), and each of its statements is guarded. Gate 50: 45 members
     green, frontend typecheck 0, frontend tests 1107 of 1107. GitHub `dev`
     is 179bdd15; `master` is not touched. Production `exchange.users`
     (counts only): 79 rows, 2 `admin`, 77 `user`, so the mapping covers
     every row. For Jacob: `migrate` now prints "was modified after it was
     applied" for 029, 057, 107 and 313 on dev (a warning; `migrate
     --reconcile` is his step). Lesson: after `dump:schema` moves the
     baseline, run `verify:replay` before the merge, not only in the gate.
     `ci-hardening`: the fourth review asked for more cases and two more
     rules; a fifth round is written in the lane's spec and is in work.


167. **`toz-labels` is built, reviewed twice and merged** (ruling 173 in
     the places that still printed "oz" or the stored unit "t oz"). Spec:
     `docs/waves/toz-labels.md`, rules 1 to 9. Decisions made for Jacob,
     each one his to veto:
     - **In:** the Rate Sheet heads and band labels, the ounce figures and
       "per toz" on the documents, the refiner screens, and every order
       screen that printed the stored unit beside a figure (rule 9: one
       function, `unitSymbol`, in `frontend/app/admin/orders/_lib/format.ts`).
     - **Out, each for its own lane:** the Quote Table (Media frame
       292:2136), the order-received email text, the leads screens
       (`leads/_lib/format.ts` prints "troy oz"; it moves with the People
       port), and every Figma change.
     - **Digits stay as each formatter prints them:** "10.0 toz" on a
       document, "10 toz" on a screen.
     - **"ozt" is not scanned:** it stands only in product names.
     - **The value a field or a select sends does not change** ("t oz"),
       and neither does a band key (`5-inf-oz`).
     The first review asked for one more test (a band in `dwt` or `lb`
     prints as before) and a wider text scan; the fix pass changed tests
     only; the second review approved. Text only: no migration, no
     contract change.
168. **Seen by the `toz-labels` reviews, for a later lane (not changed):**
     `ReviewStep.tsx` builds "/ toz" by hand; `formatOz`
     (`createOrderView.ts`) and `formatFineOz` (`_lib/format.ts`) are two
     more troy-ounce formatters beside `formatToz`; `RefinerConfirm` and
     `RefinerHeader` say "Lock ounces"; `lockConfirm` in
     `refining/rules.ts` prints troy-ounce figures with no unit and has no
     caller outside tests; `labelOf` in `pricing/rates/rules.ts` depends on
     the string "oz" that `prettyUnit` returns; the document scan's
     patterns exist in two copies (API helper and a frontend test).
169. **`ci-hardening`, rounds 5 and 6.** The fifth review asked for more
     cases and more rules for the workflow lint's reader. Decision for round 6 (Jacob can veto): the reader stops
     listing the forms it refuses one at a time and says what it accepts.
     A key is a plain name; indentation is spaces; `---` stands only as
     the first line; an expression is read to its closing braces and
     stays on one line in a block body; an input name is compared without
     case; the source URL of the refresh takes printable ASCII only. All
     else is `plain-yaml`. Spec: `docs/waves/ci-hardening.md`, "Rules
     added in the sixth round" (1 to 11). I wrote rule 11 wrongly at
     first (as a new reading); the test agent showed the reader already
     refused that form, and the rule now says so. The lane is with its
     sixth review; it merges after an approval.

170. **`payout-method`.** A bank link holds the Moov credit method of its
     own bank account, for its rail (`methodFor` in
     `transactions/rails/rules.ts`; the type table is
     `MOOV_CREDIT_TYPE_BY_RAIL`). Decisions I made, each one Jacob can
     veto: a link with no single matching method keeps a null method and
     the bind raises nothing (the send then refuses it by name); a link of
     another customer is a `Conflict` at the send; a transfer with no
     counterparty (a refiner order) is judged as before; a link with no
     rail or no bank account id has no method; all four bank-link routes
     take a real account (`assertRealAccount`), not only the two that
     write; a link that staff record by hand (`linked_by` `vendor_form`,
     the vaulted route) pays a refiner order only, for a payout and for a
     charge; a transfer with no customer and no refiner order (an order
     with no customer) pays no bank link, and such an order is paid by
     hand. Staging and dev hold no bank link rows, and dev, staging and
     production hold no order without a customer (read-only counts; 67
     purchase orders and 10 sales orders in production), so no row
     changes. Three reviews. Left for `payout-doors`: a charge draws from a debit
     method, which this lane does not bind; three smaller rules. Question
     for Jacob: should the vaulted route be owner only.

171. **`ci-hardening`.** The three workflows keep one set of rules and
     `lint:workflows` reads them (`api/scripts/lint-workflows.ts`; spec
     `docs/waves/ci-hardening.md`). `check` names no secret and runs no
     test against a remote database; `deploy-staging` runs for this
     repository's own `dev` only; `refresh-staging` keeps no dump.
     Decisions I made, each one Jacob can veto: CI runs the lints, the
     typechecks, the design checks and the component tests, and no API
     test (the API suite comes back to CI in its own lane, on a database
     that holds no production row); the lint reads a plain subset of
     YAML and refuses every other form as `plain-yaml`, so an author
     writes a workflow in that subset; `persist-credentials: false`
     counts only when written plain, directly under the checkout's
     `with`; a checkout `ref` under `workflow_run` reads the `github`
     context only; the lint reads what this repository's own authors
     write and is not the control that decides who may change a workflow
     (branch protection and the GitHub environment rules are). The ninth
     round made the subset smaller, and an author keeps to it: a line of
     structure holds no `"` together with a `\`; a quoted value closes
     on its line; an input name under `with` and an event name under
     `on` are lower case; a checkout input is never a block scalar; a
     run text reads the `github`, `runner` and `secrets` contexts in an
     expression and takes every other value through an `env` name. Nine
     reviews; the ninth was the closing check, and the end rule was
     fixed before its result: the lane merges when no form a rule names
     is accepted. The gate has 47 members: `api:lint:workflows` in
     `api-lint` and `api:lint:script-guards:db` in `dev-db`. Recommended
     next: a small lane in which the rules read the tree of the `yaml`
     package in place of the hand reader.

172. **`payout-doors`.** A call to Moov ends as `sent`, `refused` or
     `unknown`, and an unknown outcome leaves the row `Processing` with
     a note; a resend carries the same idempotency key (spec
     `docs/waves/payout-doors.md`; helper `api/src/shared/outbound.ts`).
     Each door that moves money reads the order first: `openPayout`,
     `addFunds`, `patchDetails`, `actionsFor`. A charge draws from the
     one debit method of the link's own bank account. Decisions I made,
     each one Jacob can veto: a refused token call is a refused call; a
     refused resend moves the row to `Failed` and an unknown one keeps
     it `Processing`; a `Processing` charge with no provider reference
     may be requested again with an override reason and a step-up;
     `openPayout` reads the order view's `credited` flag (the same
     ledger fact, one read) and answers 404 for an order that does not
     exist; the debit type is `ach-debit-collect` (Moov's documents,
     read 2026-12-14; the first live charge confirms it); a link with
     no rail is not paid; a link that staff recorded by hand is not
     offered for a customer's order. Not under test by decision: a
     charge resend on a refiner order, and two resends at one moment.
     Second round (section E of the spec):
     the send reads the order as the open does; a failure by hand of
     an unanswered `Processing` row needs an override reason and a
     step-up (not a hard refusal: staff must be able to close a row
     the provider never saw); a late `sent` answer keeps the
     state and writes a note, writes the reference only when the row
     holds none, and keeps a reference or a text staff typed (rule 9);
     that override on a refiner order's row with a bank link is the
     owner's (rule 10); "a payout transfer stands" reads every payout
     row of the order; a charge resend names
     the row's own link; a `ProviderError` is a 502 with a fixed
     message; a method any link holds stays with that link. Left for
     a later lane, Jacob's call: whether the payout resend is as
     narrow as the charge resend.
     Staging and dev hold no bank link, so no row that exists is
     blocked. API only; no migration.

173. **`log-safety`.** A logged error holds a named list of fields and
     nothing else (spec `docs/waves/log-safety.md`; serializer
     `api/src/shared/logging/err.ts`). `buildLogger(stream?)` and
     `buildHttpLogger(log)` build the logger and the access-line
     middleware, so a test reads the lines the real options write.
     Decisions I made, each one Jacob can veto: a logged provider URL
     keeps scheme and host and drops the query string, the fragment
     and the user-info part; a `cause` is written to three levels
     under the logged error; the `err` object holds the named keys and
     no other; the access line is under test because the middleware
     now hands its serializers the request, the response and the
     error themselves; a URL that is not `http` or `https` is
     written as its scheme; the serializer does not throw; a label
     handed to `attempt()` names an action and ids (the email record
     label names no address); `pathOf` writes a `phone:` segment of a
     conversation path as `phone:*`, and reads each segment the way
     the router does (after one percent-decoding); a text that does
     not parse as a URL is written as its scheme, or as its path with
     no user-info part; an HTTP client error for a URL the client
     refuses is written with the message `Invalid URL` and a stack
     of frame lines. For Jacob, a later lane: should
     a conversation key leave the URL (an id, or the body)? API only;
     no migration.

174. **`untrusted-text`.** Three readers of text that a person outside
     the business wrote (spec `docs/waves/untrusted-text.md`). The PDF
     text reader decodes at most 32 MB for one stream and 64 MB for
     one document, counts every decoded byte against the 64 MB, and
     each scan is one pass. It reads at most 4,096 streams and scans
     at most 4 MB of text blocks of one document, returns the text it
     has when a bound ends the read, and gives the event loop a turn
     after each stream. A wire's counterparty
     name is compared with the customer's name as plain text, and a
     name shorter than three characters never ranks a wire
     `heuristic`. The leads export writes a text cell that starts
     with `=`, `+`, `-`, `@`, a tab or a carriage return with a `'`
     in front; a cell that is `+` and digits is unchanged. Decisions
     I made, each one Jacob can veto: the four bounds (32 MB, 64 MB,
     4,096 streams, 4 MB of text blocks; a Chrome PDF is read in full
     up to about 125 dense pages) and that the reader returns what it
     has at a bound with no message, until a later lane makes the
     upload answer 422;
     three characters as the shortest name that can rank a wire; the
     `'` in the export (a spreadsheet shows it in the cell's formula
     bar, not in the cell). API only; no migration.

175. **`stripe-truth`.** The state Stripe holds decides (spec
     `docs/waves/stripe-truth.md`). A webhook intent event is a
     signal: the API reads the intent from Stripe and stores that
     state; a failed read writes nothing and Stripe sends the event
     again; a settlement against a cancelled order is reported and
     sends no order placed email. A sale cancel reads the live
     intent before its transaction, whatever status the stored row
     holds: `processing` or `succeeded` refuses with "refund first"
     (ruling 133); any other status that is not `canceled` is
     cancelled at Stripe first, and when that call fails the order
     is not cancelled. `placeSale` makes no `authorize` call on a
     `processing` intent. Decisions I made, each one Jacob can veto:
     the cancel asks Stripe whatever the stored status; a failed
     Stripe cancel leaves the order open (the other choice cancels
     the order and lets the sweep cancel the payment later); the
     refusal for a `processing` payment says to wait until it
     settles or fails (Stripe refunds no processing payment, and
     ruling 133 does not name that state). When Stripe cancels the
     intent and the database cancel does not commit, the order is
     open with a cancelled intent and a second cancel completes it.
     The side-effect scan also refuses the Stripe intent read and
     cancel inside a transaction. API only; no migration.
176. **`reader-says-stop`.** The PDF reader says when a bound ended
     the read (spec `docs/waves/reader-says-stop.md`). `pdfText`
     resolves to `[text, whole]`; the read is not whole when a bound
     of item 174 kept any byte from being read. `parseSettlement`
     refuses a read that is not whole with 422 before the format test
     and before it reads the lots: the statement is too large to read
     and the admin enters the lines by hand. A settlement is a few
     pages and is far below every bound. Decision I made, Jacob can
     veto: a part of a statement is refused, not parsed (the other
     choice shows a suggestion that lists the lots after the bound as
     not on the invoice). API only; no migration.
177. **`stripe-reconcile`.** One door stores the state Stripe holds
     (spec `docs/waves/stripe-reconcile.md`). `reconcileIntentFor`
     reads the order's intent at Stripe and stores it the way a
     webhook event does; a sale cancel reads through it, so the row
     holds the live status before the cancel is allowed or refused. A
     live `succeeded` payment of a sale is settled when it covers what
     the order owes. The webhook looks up its row before it reads
     Stripe, sends the order placed email of a sale once (it looks for
     `sales_order_created`), and an object with no amount leaves the
     stored amounts as they are. Decision I made, Jacob can veto: the
     door sends no email; the order placed email stays with the
     webhook event. API only; no migration.

178. **`auth-stepup`.** Five rules in `accounts/auth` (spec
     `docs/waves/auth-stepup.md`). A step-up counts only for the
     session's own factor: `rules.isStepUp` takes the step-up branch
     of `verify_code` when no destination is given or the destination
     is the session user's own. A lock ends: `nextAttempt` counts
     from zero after `locked_until` has passed. A code that does not
     verify gets a view whose `purpose` comes from the request.
     `confirmChange` deletes the user's other sessions in its
     transaction, and a patch that sets `banned` to true deletes the
     user's sessions in the same transaction (ruling 90). Decisions I
     made, Jacob can veto: a confirmed phone or email change signs
     the user out on every other device; a ban signs the user out at
     once. API only; no migration.
179. **`identity-canon`.** Four rules (spec
     `docs/waves/identity-canon.md`). A uuid leaves the edge in lower
     case: `Uuid` in `@dorado/contracts` is what the entity generator
     writes for a uuid column and what a hand-written contract takes
     for an id, and `uuidLike` lower-cases as `uuidParam` does.
     The `user_id` that names the subject of a checkout read goes
     through `uuidValue`, and `lint:contracts-derived` reads a
     hand-written `Uuid` field.
     `createFromLead` stores the email trimmed and in lower case and
     the phone as E.164, and looks up by those values.
     `assertUnsettled` refuses a named lot that is not in its list;
     `getConversation` and `startCall` answer 400 to an id that is
     not a uuid. The reference rung of the wire match takes the order
     number as a whole word. Decision I made, Jacob can veto: a lead
     whose phone is not a full US number is not converted until the
     admin gives a correct phone (422). API and contracts; no
     migration.
180. **`order-reference`.** One form for the order reference (spec
     `docs/waves/order-reference.md`). Each mail row statement
     returns `order_reference` through the `order_reference.sql`
     fragment; every email subject and attachment file name prints
     it, and `shared/utils/formatOrderNumbers.ts` is deleted.
     Decision I made, Jacob can veto: the form is the one the
     database builds (`PO-1042`), which the order view, the lists,
     the PDFs and the wire match use. API and contracts; no
     migration.

181. **`band-boundary`.** A total on a band boundary is paid the
     upper band (ruling 179; spec `docs/waves/band-boundary.md`). One
     picker, `db/pricing/sql/rate_band.sql`, chooses the band for a
     metal and a total; the six pricing reads splice it (order
     pricing, purchase quote, order preview, lead estimate, lead
     estimate totals, profit breakdown). A band holds its `min_qty`
     and not its `max_qty`. A total in no band takes the band with
     the highest `min_qty`; a total below every band takes the
     lowest. API only; no migration.

182. **`choices-gate`.** A customer changes a draft; staff fields come
     from staff (spec `docs/waves/choices-gate.md`).
     `PATCH /api/fulfillments/:id` parses a customer's body against
     `FulfillmentCustomerPatchBody` and a staff body against
     `FulfillmentPatchBody`; the controller picks by `isStaff(req)`.
     The customer shapes carry the choices of checkout. Insurance,
     additional coverage, the return billing flag, a pickup's location
     and the drop-off shape are staff keys: a customer body that holds
     one answers 400 and stores nothing. A fulfillment that no checkout
     holds belongs to an order, and only staff change its choices
     (`rules.assertCustomerDraft`, 403).

183. **`auth-env`.** The API starts only with `BETTER_AUTH_URL` set to
     an origin (spec `docs/waves/auth-env.md`). The name stands in
     `REQUIRED_ENV_NAMES`. The value is lower-case `http://` or
     `https://`, a host name or an IPv6 address in square brackets, an
     optional port of one to five digits and at most one `/` after it,
     and it parses as a URL. In production the protocol is `https:`.
     `validateEnv` prints one line that names the variable, never its
     value, and exits 1 (`shared/env/validate.ts`:
     `authUrlNotAnOrigin`, `authUrlNotHttpsInProduction`).

184. **`address-lock`.** An address of a customer's book is locked while
     an order of that customer is neither Completed nor Cancelled and
     uses the address: as the source of the order's `orders.addresses`
     row, or as the shipper, recipient or pickup address of a parcel of
     that order (spec `docs/waves/address-lock.md`). The customer is
     read from the order, so a parcel with no `user_id` of its own locks
     for the order's customer. A draft locks nothing. The lock is the
     `locked` expression of `db/places/user-addresses/sql/view.sql`;
     `is_active.sql`, `active_among.sql` and the functions that ran them
     are deleted.

185. **`document-sharing`.** A staff upload is an import: a
     `media.pdfs` row with `imported = true` and a row of its own on
     the order's document list (ruling 185; spec
     `docs/waves/document-sharing.md`). A generated row reads generated
     documents only. The order's customer reads the imports staff
     shared, one document at a time:
     `PATCH /api/orders/:id/imports/:pdf_id` shares and stops sharing,
     `GET` reads the stored file, `POST .../send` mails it. One SQL
     statement decides which import rows a caller reads. Migration 315
     adds `imported`, `shared_at` and `shared_by_id`; genesis baseline
     002-315.

186. **`draft-lock`.** A `checkout.checkouts` row is the draft of one
     order, and each write to it takes the row lock first (spec
     `docs/waves/draft-lock.md`): placement in both directions, the
     staff create, each customer write to the draft, the staff PATCH,
     `set_method`, `set_status` and `cancel_schedule` on a draft's
     fulfillment, and the basket adoption at sign-in. Placement is one
     transaction in one lock order: the checkout, the earlier order a
     sale replaces, the balance, then the order and its reserve. A sale
     that replaces an earlier unpaid sale prices after the cancel, so
     the credit the earlier order gives back goes to the new one; when
     it covers the sale there is no card part. `clearLots` requires an
     executor. A staff write on a placed fulfillment takes no checkout
     lock. No migration.

187. **`cancelled-labels`.** A label taken off a shipment stays on
     record (ruling 186; spec `docs/waves/cancelled-labels.md`;
     migration 316: `shipping.cancelled_labels` and
     `shipping.tracking.cancelled_label_id`). One statement retires a
     label: it takes the number, locks the shipment row, moves the
     number, the file, the type and the service onto a
     `cancelled_labels` row with its reason (`cancelled`, `relabelled`,
     `edited`) and moves the scans with it. The cancel route, the sale
     cancel, the relabel and a staff number edit all retire through it.
     A cancel whose row holds another number answers 409; the relabel
     and the sale cancel run after their caller's commit and raise
     none. A refresh writes only when the row holds the number the
     carrier was asked about. Staff see the cancelled labels on the
     shipment and track one with
     `POST /api/shipments/:id/cancelled_labels/:label_id/tracking`; a
     customer's view lists none. A shipment that holds a cancelled
     label is not deleted. `POST /api/shipments/:id/tracking` writes
     the shipment its URL names. The tracking repo keeps one write,
     `replace`.

188. **`pickup-location`.** Who names the office of a direct visit
     (ruling 187; spec `docs/waves/pickup-location.md`; no migration).
     An office is an enabled `places.locations` row of type
     `DORADO_OFFICE`; one SQL fragment
     (`db/places/locations/sql/office.sql`) says so, and the list, the
     check and the default read it. `GET /api/locations` is guarded by
     `requireUser`: an employee gets every enabled location, narrowed
     by `organization_id` when given; anyone else gets the offices,
     whatever the query holds. `LocationView` gains `line_2` and `zip`.
     A customer `PATCH /api/fulfillments/:id` with
     `direct.location_id` stores an office on a sale draft and answers
     422 for any other location; on a purchase draft the key answers
     403 and nothing is written. The direction is read from the
     checkout that holds the draft, in the transaction of the write.
     The statement that creates a `fulfillments.directs` row sets the
     office when exactly one exists. A sale direct owes `location_id`
     and `start_time`; a purchase direct owes `start_time`. Staff
     writes take any location.

189. **`order-imports-wiring`.** The staff documents card and import
     rows (spec `docs/waves/order-imports-wiring.md`; frontend only, no
     change of appearance). The id of an import row is its `pdf_id`;
     the id of a kind row is its `kind`. An import row downloads
     through `downloadOrderImport` and mails through
     `useSendOrderImport` with its `pdf_id`; a kind row uses the kind
     calls. An import row offers no import action.
     `app/admin/orders/_api/mutations.ts` exports the two import calls.

190. **`document-names`.** The names of an order document (spec
     `docs/waves/document-names.md`; no migration, no change of
     appearance). `@dorado/contracts` declares `OrderDocumentName`, ten
     names, and `OrderDocument.name` is that enum. The map of pdf kind
     to name in `orders/rules.ts` is typed by it; no row is named by
     its kind, and the list holds an import only when its kind has a
     name. `RefiningOrderDocument.name` stays a string. `DOCUMENT_NAMES`
     gains `Sales Invoice` and `Quote Estimate` (sixteen names); the
     staff documents card renders both rows. A frontend test holds every
     `OrderDocumentName` in `DOCUMENT_NAMES`.

191. **`send-addressee`.** A document send and its addressee (spec
     `docs/waves/send-addressee.md`; no migration, no screen). The three
     document sends of an order (`POST /api/orders/:id/documents/:kind/send`,
     `POST /api/orders/:id/imports/:pdf_id/send`,
     `POST /api/emails/purchase_order_priced`) answer 422 for an order
     with no addressee: no user, an empty email, or the placeholder a
     phone sign-up holds. The check stands before the render and the
     store, and the guards refuse first. `hasAddressee` in
     `documents/emails/rules.ts` is the one condition; every order
     mailer reads it and sends nothing to such an order.

192. **`label-claim`.** A label purchase and its claim (spec
     `docs/waves/label-claim.md`; no migration, no screen). `buyLabel`
     and `buyReturnLabel` claim the shipment as the last statement
     before the purchase. A carrier refusal releases the claim and
     answers 422; an unknown result keeps it; a label with no file is
     voided. One statement records the label onto a claimed shipment
     with no tracking number, in the transaction of the charge; when it
     writes no row the label is voided and the buy answers 409. The
     pickup is booked after the record. Staff release a claim with
     `POST /api/shipments/:id/label/release`, and the order's staff
     actions offer `release_label_claim` while a claim stands. A claimed
     shipment refuses `set_method` away from SHIPMENT and a
     `carrier_service_id` change (409). Placement and cancel answer the
     order whatever the purchase did. The FedEx client sets a 30 second
     time-out on every call.

## Parked

- **Inbox banners.** Jacob: "We'll have to try again on the inbox banners.
  But lets not mess with it for now." The proposal section stays in the People
  file untouched. The incoming-call banner moves to the global banners.
- **Global banners.** A "Banners" page in the Global file
  (`Z6veQwny6uWfx2qochRU4D`), every banner with every state, the incoming
  call first. Drawn now; no code.

## Left from the spot screen review

Not fixed in `pricing-screens`; each needs a Library change or Jacob's word.
The fifth header layout replaces the right-hand column, so 1 and 3 are
measured again after it.

1. Header height: the animated number (`Amount`, NumberFlow) draws a 36 px
   line box where Figma has 28 px, so the header's right column was 100 px
   against 84 px. The fix is in the Library `Amount`, and it moves every
   screen that shows an animated price.
2. Right side alignment: `EntityHeader.tsx:110` top-aligns the two halves
   (`items-start`); the Library Entity Header in Figma bottom-aligns the
   right half. Changing it moves the actions on the order, lead and refiner
   headers too.
3. Reference line: the Pricing header draws it at 12 px; the code header
   always uses 13 px (the Library's size). One of the two is wrong.
4. History rows: `RecordTable` pads every row 12 px left and right
   (`px-sm`); the History list in the Adjustment card is drawn flush with
   the card's content edge.
5. Empty price: the dash for a missing price uses `stat-sm`; a real figure
   in the same place uses `stat-xs`.
6. Refiners crumb: Admin › Orders › Refiners › New links "Refiners" to
   `/admin/orders`, because no `/admin/orders/refiners` list route exists.
   Under ruling 176 the crumb needs the route, or it goes.

## Also seen

- The refiner order draft screen has no breadcrumb in code; the Orders file
  now shows Admin › Orders › Refiners › New on both draft screens. Code in
  the pricing-screens lane with item 3.

## Lanes

- `trend-fix`: item 1, then item 3 once the design is accepted.
- `charts-tanstack`: item 2.
- Figma worker (Pricing file): item 3.
