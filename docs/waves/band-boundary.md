# band-boundary

Ruling 179: a total that stands exactly on the boundary two rate bands
share is paid the upper band.

## What a band holds

A rate band of a metal holds every total from its `min_qty` up to, and
not including, its `max_qty`. A band with no `max_qty` has no upper end.
This is the range the table's own constraint `rates_no_overlap_qty`
states (`numrange(min_qty, max_qty, '[)')`), and `assertBands` makes each
band end where the next one starts, so every total of zero or more is in
exactly one band.

## Rules

1. **One picker.** The band a total earns is stated once, in one SQL
   file under `api/src/db/pricing/sql/`, and the six price reads take it
   from there the way they take `/*__lot_fine_oz__*/`: `order_pricing`,
   `purchase_quote`, `order_preview`, `lead_estimate`,
   `lead_estimate_totals`, `profit_breakdown`. Each read supplies its own
   total and its own metal. A comparison against `max_qty` stands in
   one file of `db/pricing/sql/` only (`rate_pay.sql` prints `max_qty`
   and compares nothing).
2. **The picker is half-open.** A total is in a band when
   `total >= min_qty` and (`max_qty` is null or `total < max_qty`).
3. **Two fallbacks.** A total below the lowest `min_qty` of the
   metal is paid the lowest band. A total in no band and not below the
   lowest is paid the band with the highest `min_qty`. A band's
   `max_qty` is outside the band, so where no band starts at that
   quantity a total equal to it is in no band and takes this fallback.
   The band a fallback picks depends on `min_qty` alone, never on the
   order of the rows' ids. A metal with no
   band gives no band (the read's own `NULL` path).
4. **The lane changes the comparison only.** The order of ties (`r.id ASC` last), the
   columns each read takes from the band (`scrap_pct`, `bullion_pct`),
   the total each read sums and the percent a lot with
   `premium_override` keeps are as they are. No migration: the table and
   its constraint do not change.
5. **A stored premium changes when its order is re-tiered.**
   `retierPremiums` writes the band's percent onto a purchase lot. The
   lane rewrites no stored row.
6. **`rate-bands.test.ts` follows rule 2.** Its `bandFor` helper picks
   the band the half-open rule gives.

## Test cases

For each of the six reads, with two bands of one metal that meet at a
boundary `B` (the test writes its own bands inside its transaction, or
reads dev's and takes `B` from `bands[1].min_qty`):

1. a total of exactly `B` is paid the upper band's percent, scrap and
   bullion each where the read prices both;
2. a total of `B - 0.001` is paid the lower band;
3. a total of `B + 0.001` is paid the upper band;
4. a total of exactly the lowest `min_qty` is paid the lowest band;
5. a total far above the last `min_qty` is paid the last band;
6. with a last band that has a `max_qty`, a total of exactly that
   `max_qty` and one above it are paid that last band;
7. with a lowest band that starts above zero, a total below it is paid
   the lowest band.

Across the reads:

8. one basket at exactly `B`, priced by the checkout quote, the order
   pricing after placement, the order preview and the lead estimate,
   earns the same band in all of them;
9. `retierPremiums` on an order whose total is exactly `B` stores the
   upper band's percent on every purchase lot with no override, and
   leaves a lot with `premium_override` as it is;
10. `profit_breakdown` counts scrap ounces only: scrap of exactly `B`
    with bullion beside it earns the upper band.
11. with two bands that leave a gap (`[0, 5)` and `[7, ∞)`), a total of
    exactly 5 is paid the band that starts at 7, in each of the six
    reads;
12. with three bands whose ids are written in an order that differs from
    their `min_qty` order, a total in a gap is paid the band with the
    highest `min_qty`, and a total below the lowest band is paid the
    lowest, whatever the id order;
13. in `profit_breakdown` a bullion line takes no band percent: with no
    stored premium its customer share is its whole content.

## Out of scope

The text of the rate sheet (`content_rate_sheet.sql` prints "0–10 oz",
"10–50 oz"). Rate rows that `assertBands` did not write. The frontend.
