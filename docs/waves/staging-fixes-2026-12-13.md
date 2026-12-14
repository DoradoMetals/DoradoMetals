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

4. **Cards in a row share its height (ruling 174).** The Spots page's
   Adjustments / Global Default / Sources row, and any other row of cards on
   the pricing screens: the two grids in `SpotsScreen.tsx` set `items-start`,
   which is what makes them content-sized; drop it. Figma: the cards in the
   row are "Fill container" tall.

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

## Also seen

- The refiner order draft screen has no breadcrumb in code; the Orders file
  now shows Admin › Orders › Refiners › New on both draft screens. Code in
  the pricing-screens lane with item 3.

## Lanes

- `trend-fix`: item 1, then item 3 once the design is accepted.
- `charts-tanstack`: item 2.
- Figma worker (Pricing file): item 3.
