# Spot screen, chart axis, lot photos

Jacob, 2026-12-13 (`docs/waves/staging-fixes-2026-12-13.md` items 25, 32, 45,
52). Two lanes, tests first (ruling 153), Figma is the source (ruling 154).
Neither lane touches the API.

## Lane `spot-header`

The spot metal screen (`frontend/app/admin/pricing/spots/[metal]/`) follows
the approved header: Pricing file `FdBKQiTCRJNS3uJeD1n5zd`, desktop
`306:3516`, mobile `328:4430`.

1. **Header layout.** The breadcrumb sits top right; under it one row holds
   Bid on the left and Ask on the right. The quote part is the Quote set
   `421:1452` (Layout=Desktop `440:5659`, Layout=Mobile `421:1439`). The
   code header (`MetalScreen.tsx`, `Quote.tsx`) is rebuilt to that with
   `@dorado/components` parts only. Every text, order, gap token and size
   is read from the node, not guessed.
2. **Review differences 1 to 5 follow Figma** (item 25). Each is measured
   again after the header is rebuilt, because the new layout replaces the
   old right-hand column:
   1. Animated price line box: `Amount` (NumberFlow) draws 36 px where
      Figma has 28 px. Fixed in the Library `Amount`, for every screen.
   2. `EntityHeader.tsx:110` top-aligns its two halves; the Library Entity
      Header bottom-aligns the right half. The code follows the Library,
      which moves the actions on the order, lead and refiner headers too.
   3. Reference line: 12 px in the Pricing header, 13 px in code. A part
      that is a Library instance follows the Library; a part the Pricing
      file owns follows the Pricing file. The test agent says which it is.
   4. History rows in the Adjustment card are flush with the card content
      edge; `RecordTable` pads each row 12 px (`px-sm`). The code follows
      the drawing, by the property the Library gives the table, never a
      per-page override.
   5. The dash for a missing price uses the same text style as a real
      figure in that place (`stat-xs`).
3. **Not in this lane.** The Timeline accordion (items 33 and 53) waits on
   its Figma node and a pricing read for the mid change. The banners wait
   on Jacob's review (item 46). No money is computed in the frontend.

A difference the lane cannot close without a Library change in Figma is
reported, not worked around.

## Lane `chart-axis`

1. **The y axis holds the whole line** (item 32).
   `packages/components/src/chart/Chart.tsx`: the y domain is rounded
   outward to the tick step, so a gridline with its label sits at or beyond
   the lowest and the highest value of every series. For every chart, never
   a per-page fix. Cases the tests hold: a value exactly on a tick; a flat
   series; one point; negative values; a very small range; the gold 1Y
   shape from staging (line above $4,100 and below $3,600 today).
2. **No lot photos on the order screen** (item 52). Delete
   `frontend/app/admin/orders/[id]/_components/LotPhotosCard.tsx`, its test,
   its mount in `OrderScreen.tsx`, its `index.ts` export and any helper only
   it used. The endpoints and `@dorado/client` stay: the Lot screen will use
   them when it regrows. Delete, do not neuter.
