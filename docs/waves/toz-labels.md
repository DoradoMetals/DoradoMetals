# Lane `toz-labels`: every troy-ounce figure reads "toz"

Ruling 173: a troy ounce is written "toz" as a unit symbol and "Troy Oz" as
the unit's label; "code formatters match". Figma pass 2026-12-14f drew the
refiner screens and the documents that way. This lane makes the code match.
Tests first (ruling 153).

## Rules

1. **One formatter per side.** The frontend prints a troy-ounce figure
   through one function per route family (`formatToz` in
   `frontend/app/admin/orders/_lib/format.ts` exists); the refiner screens use
   it or their own `_lib/format.ts` prints the same string. No component
   builds the unit by hand.
2. **Refiner screens.** `refiners/_lib/format.ts` `formatOunces` prints
   "{n} toz". `RefinerSettlement.tsx`: the facts read "Estimated fine toz" and
   "Settled fine toz"; a per-metal line reads "{n} toz {metal}".
   `MatchLinesDrawer.tsx`: "{n} toz" and "{n} toz est.".
   `RefinerCharges.tsx`: the field label reads "Pool Troy Oz Remediated".
3. **Documents.** `api/src/domains/documents/pdfs/render/format.ts` prints
   "{n} toz"; `rows.ts` prints "per toz"; `quote-estimate.ts` prints
   "per toz.". The Rate Sheet band heads read "0–5 toz" and "5+ toz"
   (`db/media/pdfs/sql/content_rate_sheet.sql`; Media frame 129:752).
4. **Names stay.** A product name ("1 oz Gold Eagle") is data and is not
   changed. A column, a field or a variable named `fine_oz`, `pool_oz`,
   `troy_oz` is not renamed.
5. **Parsers stay.** `refining/settlement-parse/*` reads "oz", "ozt" and
   "t oz" from a refiner's file as today. `pricing/rates/rules.ts` keeps its
   unit key.
6. **A test holds the rule for new code:** one test reads the rendered
   refiner settlement, charges, totals and match-lines components and the
   document renderers (the Rate Sheet among them, read from the database)
   and finds no figure followed by " oz" or " t oz" and no "per oz".

7. **A rate band's label reads "toz".** `pricing/rates/rules.ts` prints
   "5+ toz" and "0–5 toz" as the label of a band whose unit is the troy
   ounce. The band's key does not change ("5-inf-oz"). A band in another
   unit prints as today.
8. **A weight in the troy-ounce unit prints "toz".** The stored unit value
   is `t oz` (`WeightUnit`) and stays. Where a weight is printed with its
   unit - `weightFact` in the documents' `format.ts`, `formatWeight` in
   `frontend/app/admin/orders/_lib/format.ts` - the troy ounce prints as
   "toz". The digits stay as each formatter prints them today ("10.0 toz"
   on a document, "10 toz" on a screen). `g`, `dwt` and `lb` print as today.

9. **No order screen prints the stored unit value.** One function in
   `frontend/app/admin/orders/_lib/format.ts` gives the symbol of a weight
   unit: "toz" for `t oz`, and `g`, `dwt`, `lb` as they are. `formatWeight`
   uses it. So does each place that prints a unit beside a figure it formats
   itself: the Create Order review step (`ReviewStep.tsx`, the pre-melt and
   post-melt cells), the assay comparison (`AdoptAssayBody.tsx`, "Ours: ..."
   and the field's unit), the lot row's weight fields (`LotsRow.tsx`) and the
   refiner lot cell (`RefinerLots.tsx`). The digits stay as each place prints
   them today. The value a field or a select sends does not change.

## Not in this lane

- The Quote Table with a "Fine toz" head and a "{money} /toz" unit price
  (Media frame 292:2136). The document library has no table with those
  heads; it is its own lane.

- Email text (email is manual). The order-received email prints the stored
  unit beside a weight; it goes with the email lane.
- The leads screens (`frontend/app/admin/leads/_lib/format.ts` prints
  "troy oz"); they go with the People port.
- Any Figma change.

## Done

- The tests of rule 6 pass; the frontend suite, the API suite and both
  typechecks pass. No cassette or snapshot holds a troy-ounce figure.
