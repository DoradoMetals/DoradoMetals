# Lane `round-6`: three small items from Jacob's sixth round

Decision record: `docs/waves/staging-fixes-2026-12-13.md`, items 88, 89, 92
and 93. Rulings 177 and 178. Tests first (ruling 153). No migration.

## A. A scrap line with no label in reach carries its purity (ruling 178)

Three statements name a line from its purity, and each ends in the same
fallback, `'Scrap ' || li.metal_id`:

- `api/src/db/orders/sql/view.sql`
- `api/src/db/orders/lots/sql/view_for.sql`
- `api/src/db/orders/lots/sql/adopt_assay_proposal.sql`

The fallback becomes "Scrap {Metal} {purity}%": the purity last, as a
percent with one decimal (`0.52` reads "Scrap Gold 52.0%", `0.615` reads
"Scrap Gold 61.5%", `0.059` silver reads "Scrap Silver 5.9%"). A line with
no purity recorded stays "Scrap Gold": there is no number to print. A line
with a label in reach keeps the label alone ("14K Gold"). Bullion keeps its
product name. The three statements stay word for word the same expression.

The oracle is `api/src/shared/testing/purity-names.ts` (`PURITY_NAMES`); its
rows run against all three statements. The test agent changes the rows that
read "Scrap Gold" and "Scrap Silver" and adds rows for two unlabelled golds
on one order, the rounding edges (`0.5249` is 52.49 and reads "52.5%";
`0.5244` is 52.44 and reads "52.4%") and the null purity.

The name is formatted in SQL only. Nothing in TypeScript, the frontend, a
document or an email builds or re-formats it; every consumer prints `name`
as it arrives. The test agent finds each consumer (order card, order screen,
documents, emails, the refiner paperwork) and each fixture or snapshot that
holds "Scrap Gold", and says which change.

## B. One lead-created row (items 92, 93)

Figma: People, [692:23632](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=692-23632).

- `api/src/db/crm/timeline/sql/for_lead.sql`: the `created` fact reads
  "Became a lead from {source}", the source being the lead's
  `leads.sources.label` ("Sell form", "Trade referral", "Customer referral",
  "Self created", "Walk-in"). With no source the row reads "Became a lead".
  The source is in the sentence, so `detail` is NULL. The row names no
  referrer: `leads.leads` has no such column.
- `api/src/db/crm/activity/sql/list.sql`: "Added as a lead" becomes the same
  sentence.
- The frontend prints what the API returns. If a People or Leads component
  builds the old sentence itself, or prints `detail` beside the summary, the
  test agent names it and the row follows the Figma node.

## C. The spot card quote takes the header quote's label style (item 88)

Figma: Pricing, the Spot Metal Card [31:7599](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=31-7599)
drawn like the header Quote set [421:1452](https://www.figma.com/design/FdBKQiTCRJNS3uJeD1n5zd/Pricing?node-id=421-1452):
the Bid and Ask labels in Micro / Regular (they are Medium today), the
change figure at the Tag's Small size (it is Micro today). Code: the spot
card under `frontend/app/admin/pricing/_components`. One quote component
serves both the card and the header if the two already share one; if they
do not, the card's classes change and nothing else.

## Not in this lane

- The banned customer header (item 94): no customer screen exists in code.
  It lands with the People pages.
- Any change to `metals.purity_labels` or its reach (migration 309 stands).
- Lead estimate lines (`leads.estimate_items`): they name a line from the
  label the employee chose or from the custom purity, a different read.
  The test agent reports what an unlabelled estimate line prints today; a
  change there is a second decision.
