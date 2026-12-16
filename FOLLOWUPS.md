# Follow-ups

What is still open. Nothing finished belongs here.

- The standing rulings are `docs/rulings.md`.
- The full record up to 2026-09-07 — every decision, defect and wave, 16,356
  lines — is `docs/history/FOLLOWUPS-2026-09-07.md`.
- The production-day runbook is `docs/waves/production-chain.md`.

## 1. Review findings still open

The API review of 2026-09-07 raised 63 findings. Four fix lanes are merged and
`docs/reviews/README.md` is the ledger. These are what it left.

- **Finding 12, the label-buy gap.** If `record()`'s transaction fails after
  FedEx has sold the label, only the log knows the label number. It needs a
  catch-compensate-rethrow in the cancel and place use cases.
  (`docs/reviews/fixes-logistics-and-documents.md`)
- **Finding 17, no multi-instance lock.** The writing sweeps take no advisory
  lock across instances. Left on purpose: the guarded advance is safe to run
  twice, so a lock is out of proportion. Revisit if the API ever runs more than
  one instance.
- **Finding 23, the webhook race.** Two webhook deliveries arriving at once can
  both read "no confirmation sent yet" and both send.
- **`orders/place.ts`'s bare `await world.buyLabel(...)`.** After the commit it
  still throws out of `place()` on a carrier outage: the order is committed, the
  basket is not cleared and no confirmation goes out.

- **Spot poll lock order (2026-12-13).** The feed poll's row `UPDATE` on
  `spots.sources` and `spots.add_tick_partitions` (ShareRowExclusiveLock on
  `spots.sources`, from the tick partition's foreign key) run in two different
  orders, so two concurrent polls (the timer and an admin `POST /spots/refresh`)
  can deadlock with 40P01. Seen under the test suite; the tests now serialize
  behind advisory locks. Production fix: take the partitions step before the
  sources update, or run it only from the prune sweep.

## 2. Production day

Rehearsed end to end on a production-shaped copy with zero aborts. Nothing has
touched real production. Every step is Jacob's, in the order
`docs/waves/production-chain.md` gives.

**Reconcile four checksums on dev first (genesis-chain lane, 2026-10-09).**
`159a`, `170`, `179` and `191` gained a `-- runs-even-under-a-baseline:` marker,
and `migrate` therefore warns that each was modified after it was applied. The
change is a comment: the statements are untouched, and dev already holds their
result. Clear the warning once with

```
pnpm --filter @dorado/api migrate -- --reconcile 159a_the_columns_the_rebuild_still_writes.sql
pnpm --filter @dorado/api migrate -- --reconcile 170_a_driver_is_an_employee.sql
pnpm --filter @dorado/api migrate -- --reconcile 179_a_combine_leaves_a_trail.sql
pnpm --filter @dorado/api migrate -- --reconcile 191_orders_lots_is_a_link.sql
```

then apply `266_the_money_view_survives_the_rebuild.sql` with a normal
`migrate` and regenerate genesis with `dump:schema` - the baseline marker is
derived now, so the range follows dev on its own and 266 stays outside it.

**No migration says `CREATE EXTENSION`.** Genesis needs `btree_gist` for
`rates.rates_no_overlap_qty`, and `pgcrypto` is installed beside it. Production
and dev both carry them, so the chain has never met this; a database built from
literally nothing aborts on genesis itself with "data type text has no default
operator class for access method gist". `verify:replay` gives its scratch
whatever the reference has. Worth a migration one day, or a line in the runbook.

Two blockers before step 1:

- **The dump credential.** `PROD_READONLY_DATABASE_URL` cannot produce a full
  dump — no `USAGE` on `core` and `auctions`, no `SELECT` on four sequences.
  Dump as an owner role, or grant first.
- **Migration 086 is irreversible.** It drops five populated
  `exchange.purchase_orders` columns under its `allow-destructive:` marker.
  After it runs, the dump is the only copy of those columns.

Then, in order: `pg_dump -Fc` with the PostgreSQL 16 client (not the 14 on
PATH); restore to a scratch database and `compare:databases` against the
read-only source; `migrate:reset-january --commit`; one `migrate` run;
`verify:genesis`, `verify:backfill`, `audit:coverage`, `audit:precision`,
`audit:plaintext-secrets` and the full API suite against the restored copy;
`encrypt:payouts --commit` then `--verify`; `compare:databases` against the
pristine restore to prove the covenant; then the same sequence against
production itself, then merge.

Two loose ends the rehearsal named:

- **`migrate --reconcile` is owed on dev** for the migrations the rebuild lanes
  edited for a from-nothing build. `migrate` warns on each until it runs.
- **Dev's `exchange.purchase_orders` has two hand-added columns**,
  `pool_remediation` and `pool_oz_deducted`. No migration file creates them, so
  production does not have them.

**The plaintext exposure**, last measured on untouched production 2026-09-03: 24
rows across two tables — 14 payouts in `exchange.payouts` (7 ACH, 7 WIRE, 9
customers) and 10 January-residue rows in `payments.details` (8 customers).
Re-measure with `audit:plaintext-secrets --prod` before trusting that count on
the day.
- **Migrations 292 and 294 give finalized orders an opening spot-lock event per metal the order holds.** 292 first shipped without the orders.lots join and was corrected in place on 2026-10-16 before production ever ran it (dev had applied it with 0 rows; its checksum was reconciled; replay green). 294 is the same statement and stays as a second idempotent pass. Production is unchecked: count it read-only before the day; it runs inside `migrate` in order. Placed sales stored before `sale_quote.sql` rounded to cents may also hold sub-cent totals; check with a read-only count.
- **Twilio keys must be configured before dev merges to master.** Sign-in defaults to the phone form (`/auth/sign-in`, ruling D216 and the Auth frame); without the Twilio keys the api uses the fake SMS sender and the default sign-in form cannot deliver a code. Staging delivers through the fake on purpose.
- **Production day, before 311:** run a read-only count of `auth.users` rows with `role = 'admin'` on production (`PROD_READONLY_DATABASE_URL`) and record it, and `SELECT DISTINCT role FROM auth.users`: 311 (written as 296) refuses, changing nothing, while any role outside `user`, `verified_user`, `admin`, `employee`, `owner` exists; it then renames `admin` to `owner` and adds a CHECK on the four. (roles lane, 2026-10-16; renumbered on the roles-2 rebase)

## 3. Waiting on Jacob

- **`previous_address_id` sits on the address link row (migration 295)**, so a second address change overwrites the first. It belongs on the change fact (`orders.action_reasons`); a later migration moves it there.
- **A sale paid on two cards cannot be cancelled.** `refundable` counts only the newest payment (the one a Stripe refund goes through), while the cancel rule counts every payment received, so the older card's money can never be refunded through the screen and the cancel stays refused. Decision pending: refund across intents, or a manual path for the older charge.
- **Run the production sequence.** Everything in section 2.
- **Clean the two corrupt product rows.** Two production products carry
  `E'\n\tBar'` — a newline and a tab before "Bar" — as their type, and they are
  reachable on the bid storefront. The fix is an `UPDATE` against production.
- **Rename the Sentry token.** `NEXT_PUBLIC_SENTRY_AUTH_TOKEN` is a write
  credential wearing the "safe to expose" prefix. The order matters: rename in
  Railway first, then in code. Reversed, source-map upload breaks silently.
- **Stripe 22, by hand.** `docs/waves/stripe-22.md` section 8: dark
  PaymentElement, no radios, a 4242 checkout, decline-then-retry creating one
  order, the admin drawer billing the right customer, one live webhook.
- **A non-card admin sale method.** CREDIT is the only enabled non-card sale
  method in the seeds, so an admin-created sales order can be paid only from a
  customer's balance. Add a wire or ACH method, or leave it.
- **The `salesOrderCheckout` effect.** It creates the draft fulfillment on mount
  from a `useEffect`. Retiring it means the checkout GET creates the row — an
  API decision, not a frontend cleanup.
- **REST route questions**, five of them, in `docs/waves/rest-routes.md`:
  direction as a query parameter or in the body; admin list scoping by role on
  one path or a separate admin path; whether `checkout` and `cart` unify under
  one noun; the purchase/sale quote auth asymmetry; where `cancel_pickup` lives.
- **Test-suite questions**, three, in `docs/waves/test-suite-redesign.md`:
  commit the Stripe and FedEx cassettes to git or not; buy and void one real
  sandbox FedEx label in a test hook or not; put `audit:slow-tests` in
  `pnpm check` or leave it out.
- **`orders.transactions`: a table or a derivation?** Most of what it records
  may be derivable from payments plus the credit ledger. Deferred once; worth
  revisiting now that the credit reservation of ruling 88 has landed.
- **The orphan ledger row.** `exchange.schema_migrations` on dev holds a row
  named `134_a_balance_cannot_go_below_zero.sql` for a file that no longer
  exists. Inert. Delete only if he wants it gone.
- **`figma:inventory` has 12 standing findings** in `packages/components` and
  `scripts/figma`. It is the one gate member that has failed through every lane.
- **Docker images are unverified.** There is no Docker daemon in the dev
  environment, and both Dockerfiles were rewritten for the workspace and moved
  to Node 24 without ever running `docker build`.
- **The stale root `.env`**, if it is still on the machine, points at a database
  named `dorado_db` that no longer exists. Tooling must use `api/.env`.
  Deleting it is his call.

## 4. Environment keys

- **`PAYMENT_RECONCILE_SCHEDULE` is missing from `api/.env`.**
  `shared/cron/scheduler.ts` reads it, and without it the reconcile job — the
  settled-intents sweep and the abandoned-sale sweep — never runs at all. This
  is the one real gap.
- **`STALE_OFFERS_UPDATE_SCHEDULE`** is set and read by nothing. Safe to delete.
- **`COLLECTING_NEXUS_TAXES`** is set and read by nothing; ruling 87 removed the
  flag. Safe to delete.

`ANONYMOUS_SWEEP_SCHEDULE`, `GOOGLE_PLACES_API_KEY` and `TEST_DATABASE_URL` are
all present and correct.

- **The lane copy of `api/.env` cannot boot the API (2026-12-13).** Boot-time
  validation (`shared/env/validate.ts`) requires fourteen keys the lane env
  does not hold: `GOOGLE_PLACES_API_KEY`, the seven `TWILIO_*`, the four
  `MOOV_*`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_TRUIST_ACCESS_TOKEN`.
  Railway holds them, so staging boots; `pnpm dev` and Playwright on this
  machine do not until Jacob's checkout env carries them and the lanes copy
  it. Separately, `server.ts` ran the validator before `#env` loaded the file
  at all; fixed in the pricing-screens lane.

## 5. The lots model

`docs/model/lots.md` is a complete written proposal for lots, link tables,
refining sales orders and the pool. There is no code, no migration and no lane.
It waits on Jacob, and ruling 86 adds that it waits on the frontend designs so
they can inform the API side.

Twelve questions, each with a recommendation already written into the doc:

1. Does a bullion lot get assayed? — no.
2. Can a lot be split after minting? — no split in place.
3. Is the pool per refiner per metal, or per refiner order? — per refiner per
   metal.
4. Do sales orders use lots? — yes.
5. Is a refiner payable created on every lot, or only on lots that need
   refining? — every lot.
6. Where does the frozen line price live? — `orders.lots.price`.
7. Does `refining.orders` carry a direction? — yes.
8. Is `content` a generated column or an expression? — generated.
9. What prices Dorado's and the refiner's ounces once `refiners.spots` is
   gone? — the most recent lock price for that refiner and metal, falling back
   to `spots.spots.bid`. **This is the one recommendation that moves a reported
   number** (`profit_breakdown`'s `dorado.spot_net`) and wants a before-and-after
   on a real order before it lands.
10. Is the refiner fee cash or pool? — cash, one column.
11. Does the checkout lot keep a premium column? — no; nothing would read it.
12. Not a question but a defect the write-up found: the bullion snapshot writes
    `post_melt = products.bullion.content` beside `purity`, and anything that
    derives content from the two would apply purity twice. Today's code stores
    `content` directly, so nothing is wrong now — the lots columns must not
    re-derive it.

## 6. Other queued work

- **The activity kind to icon map lives in `frontend/app/admin/leads/_lib/activity.ts` until `@dorado/icons` has the action icon map (ruling 166).** It lists the twelve `crm.timeline_kinds` keys; the Leads activity feed and the lead Timeline card both read it. Move it into the shared map when that lands (people-orders-fixes lane, 2026-12-12).
- **A partial unique index on live lead phones** (`leads.leads (phone) WHERE archived_at IS NULL`), after a production count of duplicate live phones and with phone normalisation (one stored form, so `+15125550307` and `5125550307` match). Until then the create path serialises on `pg_advisory_xact_lock(hashtext(phone))` and refuses a phone a live lead holds, matching exact text (leads-port lane, 2026-10-19).
- **The lead Documents card's named kinds** (Rates Sheet, Quote Guide, Sell Form, Assay Results) wait on Jacob: `named_kinds.sql` lists the rate sheet only, the one kind that exists today (leads-port lane, 2026-10-19).
- **Drop the `created_by` / `updated_by` TEXT columns** once the `audit_stamp`
  trigger reliably fills the `*_id` columns. Some readers still display the
  text.
- **Ruling 127, next sweep: the genesis-era `created_by` / `updated_by` text
  columns** (migration 122's trigger still fills them where they exist, and
  `orders.spot_locks.created_by` among them) go once `audit:coverage` shows
  nothing reads them (audit-ids lane, 2026-10-14).
- **A covered data migration should replay its row statements only.** Under a
  baseline the runner replays the whole of a data-carrying migration, DDL
  included, so old trigger bodies come back mid-chain (242, 268, 269, 270, 272,
  277 write `actor_name` before 281 replaces them). `dataStatements` in
  `api/scripts/lib/baseline.ts` already splits them out. Needs a
  production-chain rehearsal before it ships (audit-ids lane, 2026-10-14).
- **Then drop the three dead `actor_name` columns** (`rates.rate_history`,
  `spots.adjustment_history`, `spots.source_events`) that migration 282 keeps
  for the rebuild; nothing reads or writes them (ruling 127).
- **Frontend chrome sits in `shared/`.** `Shell`, `Sidebar`, `Footer` and
  `ProfileMenu` are page chrome and belong in a `layout.tsx`.
- **Test-suite lanes 6 and 7 are unconfirmed.** Lane 6 converts the sandbox
  scripts to TypeScript and wires them to a nightly run; lane 7 parses every
  HTTP response through its contract with `.strict()` and adds the missing repo
  tests. No later note closes either.
- **Rulings 91 to 96 have no lane yet** — passwordless phone-first auth, the
  inbound SMS webhook, the softphone, Cloudflare, the Figma mailers, and the
  rule that no frontend component ships without an approved design.
  `docs/rulings.md` carries the text.
- **Rename the `assay_results` kind and the `/generate_assay_results` route to
  `quote_estimate`.** The Quote Estimate replaced the Assay Results document
  (media-port lane, 2026-10-14). The display name is already "Quote Estimate";
  the PdfKind value and the URL keep the old name until Jacob says to rename
  them.
- **Where does the Quote Estimate live?** Today it is listed for a purchase
  order after finalize, but its copy says prices move until the customer
  places an order, which is false once the order is finalized. Jacob to rule:
  an Estimator document before an order exists, or an order document after
  finalize with different copy.
- **Rates take fractions, the Rates screen types percents.** `GET /api/rates`
  and `PATCH /api/rates/:metal_id` carry `scrap_pct` and `bullion_pct` as
  fractions (0.9), while the Rates edit form shows and accepts "90.00 %", so the
  frontend converts in `rates/_lib/bands.ts`. Decide whether the api should take
  and return percents for that screen, or the conversion stays in the client.
- **Weight units have no endpoint.** `leads.weight_units` (key, label, grams,
  sort_order) is what `GET /api/rates?unit=` accepts, but nothing serves it, so
  the Rates screen lists units from `pricing/_lib/units.ts` and the hand-written
  `WeightUnit` in `@dorado/contracts` still spells the old labels ('t oz'). One
  endpoint over the table, owned by crm, and the frontend and the contract read
  it (pricing-frontend lane, 2026-10-14).
- **A spot lock stores no quantity.** The Pricing Activity frame reads "locked
  12.4 ozt at $X"; `orders.spot_locks` holds the price only, and the order's
  current fine content can change after the lock. Write the fine quantity held
  at lock time on the lock row when the orders spot-lock ruling is built
  (pricing-frontend lane, 2026-10-14).
- **The library `Calendar` is `w-fit`.** The metal page frame shows the date
  grid filling the Adjustment card; check the Library Calendar main's sizing
  and make the code component match it (pricing-frontend lane, 2026-10-14).

### State catalogue gaps (ruling 175, 2026-12-13)

`docs/design/state-catalogue.md` is the first census: 35 elements, 276 states,
27 gaps, each with `file:line`. **The tracker is `docs/design/state-gaps.md`**,
one row per gap with a status. Jacob, 2026-12-13: leave them alone for now, but
stay aware of them. No lane starts from the tracker without his word.

The Figma column of the catalogue is mostly "not recorded" or "unverified":
that is the backfill queue for the Figma worker.

### Night of 2026-12-14 (in progress; gate 46 replaces this note)

Jacob's sixth round is recorded as items 87-96 of
`docs/waves/staging-fixes-2026-12-13.md` and ruling 178.

- Merged, waits on gate 46: `sources-delete` (b1e3f33e; migration 310 applied
  on dev; genesis 002-310, 64b652ed). The staging deploy deletes the two
  Kitco event rows (item 87).
- Running: lane `disabled-cursor` (lane agent, then reviewer); lane `roles-2`
  (the `roles` commit 46fc6e83 applied on today's dev, migrations renumbered
  311-313, then re-review, merge, migrate dev, genesis, its own gate).
- Figma queue, one worker at a time: People (seven lead rows deleted from the
  list, banned header, employee header); scrap purity samples in every file
  (ruling 178); Pricing (quote label, item 88; `Show action row` off on
  306:3516 if the Library publish reached the file); Library (Breadcrumb
  `Show crumb 2`, Table grid; items 90 and 91; Jacob publishes after).
- Next code lanes: `scrap-purity` (ruling 178), the spot card quote label
  (item 88), banned header without New order (item 94), the lead-created
  activity row.

### Left by gate 73 (`send-addressee` and `label-claim`, 2026-12-15)

- **`label-claim` is merged.** No migration.
- **The release has no screen.** `release_label_claim` is in the staff
  actions of an order and `@dorado/client` holds the call; the button
  is drawn with the shipments pass.
- **The text the customer sees for `Label Pending`** is not chosen.
- **A pickup that is not booked** with a recorded label is booked by
  hand; a route for it is a later lane.
- **`send-addressee` is merged.** No migration.
- **`POST /api/emails/pickup_complete` answers 200 whatever its mailer
  did.** Lane after this one: the route says what happened.

### Left by gate 72 (`document-names`, 2026-12-15)

- **`document-names` is merged.** No migration.
- **A send on an order with no email to mail to answers 200.** Lane
  `send-addressee` (spec written): the three document sends answer 422,
  the answer the lead document send gives, and write nothing. This
  replaces the 409 named under gate 71.
- **`POST /api/emails/pickup_complete` answers 200 whatever its mailer
  did.** Lane after `send-addressee`: the route says what happened.
- **The customer's order screen and the lead documents** keep their own
  name lists. Bring them under one declaration when those screens are
  next touched.

### Left by gate 71 (`order-imports-wiring`, 2026-12-15)

- **`order-imports-wiring` is merged.** Frontend only; no migration.
- **The staff documents card lists a row only when the component
  library knows its name.** The API names `Sales Invoice` and
  `Quote Estimate`; `DOCUMENT_NAMES` holds neither. Lane
  `document-names`: the names are declared once in `@dorado/contracts`
  and a test holds the library list against them.
- **A kind row shows the size and date of the stored file, and
  Download and Send render the document again.** Decide which the row
  shows.
- **A send on an order with no email to mail to answers 200.** Answer
  409 with a named error, for the kind send and the import send.
- **The list holds one import per kind** (`listed_imports.sql`). Confirm
  that a second import of a kind replaces the first in the list.
- **`_api/mutations.ts` names:** `fetchImport` and `useSendImport` read
  "import" as a noun beside `useImportDocument`. Rename when the card is
  next touched.

### Left by gate 70 (`pickup-location`, 2026-12-15)

- **`pickup-location` is merged.** No migration; genesis baseline stays
  002-316.
- **`set_method` takes a method of the other direction than the
  checkout.** What a draft owes reads the method's direction; the
  customer write reads the checkout's. Refuse the method (422) in
  `fulfillments/rules.ts` so the two reads agree.
- **`fulfillments.methods.direction` is nullable**, and a method with no
  direction owes no location. Read production with `audit:nullability`
  before a `NOT NULL`.
- **`db/media/pdfs/sql/content_document_parties.sql` spells the office
  condition itself.** Use the `office.sql` fragment.
- **An office is checked when the customer names it and not again at
  placement.** Check it at placement, or lock the location row in the
  write.
- **`schedule_direct` with a `null` location:** the create branch sets
  the single office, the update branch clears. Make the statement say
  which is meant.
- **`useOffices` on the admin order page reads every enabled
  location.** Pass the offices read when the page regrows.
- **A customer reads the whole `LocationView` of an office.** A
  narrower customer view is a later contract if one is wanted.
- **`orders/tests/edit-lot.test.ts` timed out once in gate 69** (20 s
  in the suite, 0.4 s alone; the second full run was green). The file
  holds `LOCKS.ORDERS` for the whole file; take it per test. The
  document test files with a session lock have the same shape.
  `log_lock_waits` is on for the local test cluster.

### Left by gate 69 (`cancelled-labels`, 2026-12-15)

- **`cancelled-labels` is merged.** Migration 316 is on dev; genesis
  baseline is 002-316.
- **A number another shipment holds answers 500** on
  `POST /api/shipments/:id/tracking` (23505 on
  `shipments_tracking_number_unique`). Nothing is written. Map it to a
  409 in `rules.ts`.
- **Deleting a carrier service that a cancelled label names answers
  500** (23503). Refuse it by name, or keep the service disabled.
- **The delivery dates of the retired label stay on the shipment** after
  a relabel until the first refresh of the new number.
- **A staff number edit over a bought label retires it as `edited` and
  sends no void to the carrier.** Decide whether the edit offers the
  void.
- **`labels.record` writes the bought number with no retire** when staff
  entered a number while the shipment was `Label Pending`. Route it
  through the retire.
- **`orders.trackShipment(order_id, shipment_id, n)` trusts its caller
  to pair the two ids.** One caller. Read the link inside it.
- **`useTrackCancelledLabel` invalidates `keys.orders.all()`.** Narrow
  it to the order's shipments once the hook holds the order id.
- **`cancelled_by_id` is null for a retire with no actor** (a job).
  Decide whether a system actor is wanted.
- **`audit:silent-mutations` does not read a statement that starts with
  `WITH`**, and its `CEILING` has no reason line.
- **Migration 316 adds its foreign key validated and its indexes in
  line.** Fine at dev's row counts; note for production day.
- **The tracking body drops an unknown key in place of refusing it**;
  the other bodies of the route file are strict.
- **Gate 68 failed once on `lint:script-guards`**
  (`lint-workflows.ts --self-test` "exited 0 without saying it ran
  one") while a lane ran vitest beside it; alone and on the second full
  run it passed. Start no lane run while a gate runs. The cause is not
  found: the self-test prints 72 KB and the guard reads that output for
  its marker.

### Left by gate 68 (`draft-lock`, 2026-12-15)

- **`draft-lock` is merged.** No migration.
- **A sale that replaces an earlier order reads its price twice**
  (`orders/place.ts`), once before the cancel and once after. One read
  after the cancel is enough when the intent lookup moves ahead of it.
- **`setMethod`, `moveStatus` and `cancelSchedule` take `executor?`.**
  Every caller passes a transaction. Make it required, as on
  `clearLots`; `setMethod` also takes the lock a second time inside
  `createForCheckout`.
- **A visitor's fulfillment write that lands after the basket adoption
  answers 403** with the text of a placed order. A 409 lets the client
  read the draft again under the account.
- **`placePurchase` spells out its result shape**; `placeSale` reuses
  it. The shape belongs in `@dorado/contracts`.
- **The scan of `transaction-side-effects.test.ts` follows calls inside
  one file.** The placement transaction also runs functions of
  `checkout/service.ts`, `sweeps` and `credit`.
- **`checkouts.listFor` has no caller outside its repo test.** Delete,
  do not neuter.
- **A scratch database `test_dlrev_probe`** stands on the local cluster
  from the lane's two-connection probes. Dropping it waits for Jacob's
  word.

### Left by gate 67 (`document-sharing`, 2026-12-15)

- **`document-sharing` is merged** with migration 315 (dev only).
  Production gets it on production day, inside `migrate`.
- **The admin order screen reads an import row as its kind's row.**
  `OrderDocuments.tsx` keys a row by `kind`. An import row needs its
  `pdf_id` as the key, the import read for its download and the import
  send for its mail: lane `order-imports-wiring`. The share switch
  waits for its Figma drawing (ruling 154).
- **`pdfs.listedImports` returns its SQL row unparsed.** A repo parses
  a view through its contract; `ImportedDocument` is the contract.
- **`rules.documentsFor` joins generated rows to kind rows by kind in
  TypeScript.** The join belongs in the statement.
- **A staff flag with no effect** stands in `kindRow` and `serve.ts`,
  and `assignedOrder` is read again on the import read after the route
  guard read it. Delete, do not neuter.
- **`media.pdfs.shared_by_id` has no index.** `audit:indexes` does not
  ask for one on dev's row counts; decide at production size.
- **The scanner of `transaction-side-effects.test.ts`** does not read
  the line that closes an expression-form transaction. Prettier puts
  that `)` on a line of its own, so no such line exists.

### Left by gate 66 (`address-lock`, 2026-12-14)

- **`address-lock` is merged.** The book's `locked` flag reads the
  order's address row and each parcel of an order in work.
- **Production day, read-only count**: `places.user_addresses` rows
  whose `address_id` stands under more than one `user_id`. Expected 0;
  the key is `(user_id, address_id)` and the schema does not say so.
- **`DELETE /api/addresses/:id` and parcels.** `is_referenced.sql`
  reads no parcel. A parcel of a finished order that has no `user_id`
  of its own and names a second book address stops the delete at the
  foreign key, and the answer is 500. A named domain error belongs
  there. No row is lost.
- **A finished parcel and its book address.** With an owner on the
  parcel, a delete after Completed empties the parcel's address column
  through the `SET NULL` keys of migration 140; `orders.addresses`
  stays the record. Whether a finished parcel keeps its book id is a
  question for the shipments pass.
- **`EXPLAIN` at production size** for `user-addresses/sql/view.sql`:
  on dev's row counts the planner reads the state of every order of
  the customer.

### Left by gate 65 (`auth-env`, 2026-12-14)

- **`auth-env` is merged.** Each deployment sets `BETTER_AUTH_URL` to a
  plain origin in lower case: `https://host`, an optional port, no path.
  `api/.env.example` shows the form.
- **Production day:** read the value of `BETTER_AUTH_URL` on the
  production `api` service before the merge to `master`. The API does
  not start on a value with a path, an upper-case scheme or white space.
- **The staging API host is `uat-api.doradometals.com`**
  (`docs/waves/uat-env.md` said `api-uat`). `GET /api/auth/ok` answers
  404 from the app when the API is up.

### Left by gate 64 (`choices-gate`, 2026-12-14)

- **`choices-gate` is merged.** A new customer choice is a key of a
  `FulfillmentCustomer*Choices` shape in
  `packages/contracts/src/fulfillments/fulfillments.ts`; a key that
  only staff set stays out of those shapes.
- **Lane `address-lock`** (spec written): an order in work locks every
  address its rows or its parcels name; a Completed or Cancelled order
  and a draft do not lock.
- **Lane `placement-race`**: `drafts.patchChoices` and placement read
  the checkout row with no row lock; both take `FOR UPDATE` on it.
- **Production day, read-only count**: checkouts whose
  `fulfillment_id` names a fulfillment with `order_id` or
  `refining_order_id`. Expected 0; the schema does not say so.
- **`PATCH /api/fulfillments/:id` sets a placed parcel's address
  columns and a label prints the order's address rows.** One of the
  two is the record; a question for the shipments pass.

### Left by gate 63 (`band-boundary`, 2026-12-14)

- **`band-boundary` is merged.** A new pricing read takes its band
  from `rate_band.sql` through the `/*__rate_band__*/` marker;
  `shared/tests/mirror.test.ts` and
  `db/pricing/tests/band-picker-source.test.ts` hold that one file
  compares against `max_qty`.
- **Dev's bands are contiguous** (Gold, Palladium, Platinum 0, 5, 10,
  20; Silver 0, 100, 250, 500), so the fallback for a total in no band
  is not reached on dev's rows.
- **The local `test` database's `rates.rates` rows differ from dev**
  (Gold `10-20` then `23-`). One lane `test-db-drift` finds which test
  commits them and makes the template match dev; `audit:test-leaks`
  is the tool.
- **A total in a gap is paid the band with the highest `min_qty`.**
  No ruling asks for the nearest lower band; it is a question for
  Jacob if a rate sheet with a gap is ever wanted.

### Left by gate 62 (`order-reference`, 2026-12-14)

- **`order-reference` is merged.** A new mail that names an order
  takes `order_reference` from its row statement, through the
  `order_reference.sql` fragment.
- **The Figma texts print `PO - 001042`.** A Figma pass makes them
  `PO-1042` when Jacob accepts the form.
- **`transactions/rails/rules.ts` `referenceFor`** builds the same
  form in TypeScript for a transfer reference; it can take the
  reference of the order row.
- **Twelve statements outside the mails spell the reference
  expression themselves**, and `db/spots` loads the fragment a second
  way. One lane `reference-fragment` makes every statement take the
  fragment, with a source test.

### Left by gate 61 (`identity-canon`, 2026-12-14)

- **`identity-canon` is merged.** A new id field in a hand-written
  contract takes `Uuid` from `packages/contracts/src/uuid.ts`, not
  `z.string().uuid()`. A new door that stores a sign-in email or
  phone stores the spelling `users/rules.ts` `emailOf` and `phoneOf`
  give.
- **Rows stored before the lane keep their spelling.** A read-only
  count comes first; a backfill is its own lane.

### Jacob's answers of 2026-12-14 (evening)

Rulings 179 to 194 hold the decisions. What they start:

- **Lanes, in this order as slots free:** `band-boundary` (179: every
  price read pays the upper band at a boundary); `auth-env`
  (`BETTER_AUTH_URL` is required at boot, and the code read-back on a
  deployment that is not production follows Jacob's answer);
  `factor-proof` (191: a new email or phone only after its own code);
  `visitor-and-limits` (191 and 188: visitor sessions, paid lookups, wrong
  codes); `dead-routes` (the bank-link routes ruling 160 left with no
  caller, and the duplicate priced mail; the bank reveal leaves an audit
  row and answers `no-store`).
- **Design first (175):** the insurance request and its admin approval
  (187); the switch that shares an imported document with a customer
  (185); the cancelled label on the shipment (186).
- **Later, with the model:** a refiner's own bank links (194); the
  permission configuration (`docs/model/permissions-questions.md`).
- **Production day:** the old password rows in `auth.account` are deleted
  after the dump; the refresh blanks the bank columns and deletes
  sessions, codes and Google tokens in the staging copy.
- **Still Jacob's:** where the off-site backup goes; whether Cloudflare
  fronts the production API; a short wire; a reopened sale; a key of its
  own for staging's sealed columns.

### Left by gate 60 (`auth-stepup`, 2026-12-14)

- **`auth-stepup` is merged.** A new door that sets `banned`, or that
  changes a sign-in factor, calls `sessions.removeOfUser` inside its
  transaction.

### Left by gate 59 (`stripe-reconcile`, 2026-12-14)

- **`stripe-reconcile` is merged.** A new reader of an order's payment
  state calls `reconcileIntentFor` outside a transaction and takes the
  object it returns.

### Left by gate 58 (`reader-says-stop`, 2026-12-14)

- **`reader-says-stop` is merged.** A new caller of `pdfText` takes
  the tuple and decides what a read that is not whole means for it.

### Left by gate 57 (`stripe-truth`, 2026-12-14)

- **`stripe-truth` is merged.** A new reader of a Stripe event reads
  the object from Stripe before it writes. A sale cancel waits on
  Stripe: when Stripe does not answer, the cancel fails and the admin
  tries again. The remaining list is with the lane's reviews.

### Left by gate 56 (`untrusted-text`, 2026-12-14)

- **`untrusted-text` is merged.** A new reader of text from outside the
  business states its bound in its spec and has a test that holds it.
  The supplier email templates are a later lane. The remaining list
  is with the lane's reviews.

- **`reader-says-stop` is the next lane on this reader.** The reader
  says when a bound ended the read, and the settlement parse answers
  422 for a read that is not whole.

### Left by gate 55 (`log-safety`, 2026-12-14)

- **`log-safety` is merged.** A new field on a logged error is added to
  the named list in `api/src/shared/logging/err.ts` and to the spec
  `docs/waves/log-safety.md`, with a test that reads the line. A label
  handed to `attempt()` names an action and ids. Open after it:
  `errorHandler.ts` and `shared/observability/report.ts` print with
  `console.error` and not through the logger; `observe.ts` reads
  `err.message` with no guard; whether a conversation key leaves the
  URL is Jacob's call. A new version of the HTTP client needs its
  error messages read again. The remaining list is with the lane's
  reviews.

### Left by gate 54 (`payout-doors`, 2026-12-14)

- **`payout-doors` is merged.** Open after it: the capability a charge's
  destination needs is not settled by Moov's documents, and the first
  live charge says; two resends of one row at one moment have no test;
  a charge resend on a refiner order has no test. The screens do not
  yet show the `Processing` note or the resend action (Figma first,
  ruling 154). The payout resend takes any row past `Not sent` with a reason;
  whether it is as narrow as the charge resend is Jacob's call. Moov
  keeps an idempotency key for a limited time, which belongs in the
  payout runbook. The remaining list is with the lane's reviews.

### Left by gate 53 (`ci-hardening`, 2026-12-14)

- **`ci-hardening` is merged.** A change to a file under `.github/` passes
  `pnpm --filter @dorado/api lint:workflows` first; a new form of YAML is
  refused as `plain-yaml` until the lint's reader names it. Spec:
  `docs/waves/ci-hardening.md`.
- **A run text reads `github`, `runner` and `secrets` only.** A value of
  `env`, `inputs`, `matrix`, `steps` or `needs` reaches the shell through
  an `env` name of the step, and the run text reads `"$NAME"`.
- **CI runs no API test.** `check.yml` runs the lints, the typechecks, the
  design checks and the component tests. The API suite in CI is its own
  lane and waits on Jacob: which database it reads.
- **Three points are Jacob's** before the nightly refresh runs on GitHub
  (`docs/waves/uat-env.md`, "Delta after lane ci-hardening"): the
  production read-only URL goes in a GitHub environment that only `master`
  may use; where the off-site backup goes (the workflow uploads none); the
  Railway CLI version is moved by hand.
- **Later lane, recommended:** the lint's rules read the tree of the
  `yaml` package. The list of forms left for it is kept outside the
  repository.
- **`lint:script-guards:db`** runs the five self-tests that need a
  database; it is a `dev-db` member.

### Left by gate 52 (`payout-method`, 2026-12-14)

`payout-method` is merged for gate 52 (merge 317ace3a): a bank link holds
the Moov payment method of its own bank account, and a payout or a charge
names a link of the transfer's own customer. No migration, no contract
change, no screen change. A green gate 52 puts it on GitHub `dev`; the
morning brief says whether it did.

- **Read first:** item 170 in `docs/waves/staging-fixes-2026-12-13.md` and
  the morning brief.
- **`payout-method` is merged.** A bank link's payment method comes from
  `methodFor` (`transactions/rails/rules.ts`) and from nowhere else, except
  the vaulted route, whose links pay a refiner order only. A new place
  that binds a method calls `methodFor`. An order with no customer is
  paid by hand: `assertPayable` pays a bank link for a customer or a
  refiner order only. Spec:
  `docs/waves/payout-method.md`.
- **A bank charge does not work until `payout-doors` rule C is built:** the
  link holds a credit method and a charge needs a debit method.
- **Next lane:** `payout-doors` (an unknown provider outcome stays one
  transfer; each door that moves money checks the order first; the debit
  method of a charge). Its spec lands in `docs/waves/payout-doors.md` with
  the lane.
- **`ci-hardening`** is not merged: its seventh review is in work.

### Left by gate 51 (`toz-labels`, 2026-12-14)

`toz-labels` is merged for gate 51 (merge 0190a65d): a troy ounce reads
"toz" on the Rate Sheet, the quote documents, the refiner screens and
every order screen that printed the stored unit. Text only: no migration,
no contract change. A green gate 51 puts it on GitHub `dev`; the morning
brief says whether it did.

- **Read first:** items 167-169 in `docs/waves/staging-fixes-2026-12-13.md`
  and the morning brief.
- **One function gives the symbol of a weight unit on an order screen:**
  `unitSymbol` in `frontend/app/admin/orders/_lib/format.ts`. A new order
  screen calls it, or `formatWeight`, and never prints the stored unit.
- **The stored unit and the band key do not change** ("t oz", `5-inf-oz`).
  Only printed text changed.
- **Not in the lane, each for its own lane:** the Quote Table (Media frame
  292:2136), the order-received email text, the leads screens ("troy oz"
  in `leads/_lib/format.ts`, which moves with the People port), and the
  places listed in item 168.
- Active lane: `ci-hardening` (sixth round, with its review; it merges
  before `dev` goes to `master`). Next lanes, each with a written spec on
  the work machine: `payout-method`, `payout-doors`, `stripe-truth`,
  `auth-stepup`, `shell-chrome`, `identity-canon`, `order-reference`; then
  the People port, batch 1.

### Left by gate 50 (`roles-2`, 2026-12-14)

Gate 50 is green and on GitHub `dev` (179bdd15): owner and employee roles,
assignment rules, and an employee reaches only the subjects assigned to
them. Migrations 311-314 are on dev; genesis is baseline 002-314. Gate 49
was red on `verify:replay` and was not pushed (item 166).

- **Read first:** items 150-166 in `docs/waves/staging-fixes-2026-12-13.md`
  and the morning brief.
- **The role `admin` is gone.** `auth.users.role` is one of `user`,
  `verified_user`, `employee`, `owner`. A backfill that copies a role from
  `exchange` writes `owner` for `admin` (029, 057, 107).
- **After `dump:schema` moves the baseline, run `verify:replay` before the
  merge.** A check that genesis now holds stands before every old backfill,
  and a stamped migration does not undo what a row-carrying one adds again;
  the marker `-- runs-even-under-a-baseline:` is the fix for the second.
- **`migrate` warns "was modified after it was applied"** for 029, 057, 107
  and 313 on dev. `migrate --reconcile` is Jacob's step.
- **Jacob decides the open points of `roles-2`** listed in the morning
  brief (assignment rules, the read-back key on staging, `BadRequest`).
  What the lane left for a later lane (`roles-gaps`) is listed on the work
  machine.
- Active lane: `ci-hardening` (fifth round; it merges before `dev` goes to
  `master`). Next lanes, each with a written spec on the work machine:
  `toz-labels`, `payout-method`, `payout-doors`, `stripe-truth`,
  `auth-stepup`, `shell-chrome`, `identity-canon`, `order-reference`; then
  the People port, batch 1.

### Left by gate 48 (`auth-surface`, 2026-12-14)

Gate 48 is green and on UAT (GitHub `dev` 886a10d3): the auth router answers
a fixed list of five (method, path) pairs, and a fake provider's code is read
back off loopback only by a browser that has shown `READBACK_KEY`. Gate 47
(`disabled-cursor`) left nothing.

- **Read first:** items 121-149 in `docs/waves/staging-fixes-2026-12-13.md`
  and the morning brief.
- **Staging sign-in needs `READBACK_KEY` now** (item 118): Jacob sets it on
  the staging API service, then opens
  `<API origin>/api/account/readback_key?key=<the key>` once per browser.
  Until then no code is read back on staging.
- **`BETTER_AUTH_URL` joins the required environment list** (`validateEnv`)
  after Jacob confirms it is set on each Railway API service (item 147).
- **The surface test gains `HEAD`, `OPTIONS` and the CORS preflight of
  `sign-in/social`** (item 147).
- Active lanes: `roles-2` (fourth round: tests red, lane agent in work;
  migrations 311-314 run on dev with its merge) and `ci-hardening` (starts
  after this gate; it merges before `dev` goes to `master`).
- Queued, each with a written spec on the work machine: `payout-method`,
  `payout-doors`, `stripe-truth`, `auth-stepup`, `shell-chrome`,
  `identity-canon` (item 148, after `roles-2`).

### Left by gate 46 (`sources-delete`, 2026-12-14)

Gate 46 is green and on UAT (dev 850448e9 plus this note): Kitco and LBMA are
deleted, migration 310 removes the two Kitco event rows on staging (item 87),
genesis is 002-310.

- **Read first:** items 110-120 in `docs/waves/staging-fixes-2026-12-13.md`
  and the morning brief. Nine audits ran in the night. Their reports are on
  the work machine, `/home/jtj60/dorado-lanes/tools/audits-2026-12-14/`, and
  NOT in this repository, because the GitHub repository is public (item
  116). Jacob decides its visibility.
- **After `auth-surface` deploys, staging sign-in needs `READBACK_KEY`** on
  the staging API (item 118). Jacob sets it.
- Active lanes: `disabled-cursor` (review round 1 fixes, item 113) and
  `auth-surface`. `roles-2` is rebased on 310 and waits for a lane slot with
  three decisions made for Jacob (item 110); its merge runs migrations
  311-313 on dev, `dump:schema`, genesis 002-313, `pnpm seed`, then a gate.
- Queued lanes: `payout-method`, `ci-hardening` (item 117), `round-6`
  (`docs/waves/round-6.md`), `audit-scripts` (item 112), then the confirmed
  bug findings by money risk.
- GitHub `check` is red on every push since 2026-10-16 (item 116); the
  local gate is what gates. `ci-hardening` finds the cause.
- Figma: Pricing pass 14b is done (items 102-105); the Library pass 14c
  (Breadcrumb `Show crumb 2`, Table grid) runs; the publish is Jacob's.

### Left by gate 45 (`chart-axis`, 2026-12-13)

Gate 45 is green and on UAT (dev b67c8468 plus docs): a line chart's y axis
runs on round ticks that hold the whole line, an area fills to the bottom
gridline, the spot History chart never repeats a y label (item 73), a value
that is not finite does not break a chart, and the order screen has no Lot
photos card (the Lot screen holds the photos). No migration.

- Done in Figma since gate 44: the Inventory restore-all pass (items 78-82);
  the Library Entity Header `Show action row` property (item 37, NOT
  published; the publish is Jacob's); Pricing pass 7 (item 68: the header
  meta is Small 13 px again, header 155 px as in code).
- Drawn after the gate: the global Call Banner (Global file 12:302, items
  83-86; waits on Jacob's review, S24). Next Figma pass: after Jacob's
  Library publish, a Pricing pass that sets `Show action row` off on
  306:3516 and removes the direct override `I306:3516;1134:583`.
- Parked, built and reviewed: `sources-delete` (c65061ef, migration 310), on
  Jacob's "ok" (item 43). `roles` rebases after it.
- Waits on Jacob to look once on staging: the digit roll (item 70); a range
  that moves less than 5 cents shows a third decimal on the y axis (item 73).
- Recorded, no change: the History chart with no closes draws a 0 to 1
  dollar axis (item 77, state gap 29); Inventory follow-ups (items 78-82)
  wait ("We'll work on inventory later").
- Jacob's checkout holds one untracked 10-byte file,
  `chart-axis-lane-components.txt`, written by an old `lane-run.sh` bug (the
  tool is fixed). It is his to delete.

### Left by gate 44 (`spot-header`, 2026-12-13)

Gate 44 is green and on UAT (dev b8546257 plus this note): the spot entity
header is the Figma Quote (Bid left, Ask right, `stat-sm` figures, the change
under each), `Amount` draws the ramp's line box for every tag, and the Entity
Header action column aligns to the bottom of the row. No migration.

- Running: lane `chart-axis` (review round 2: non-finite values, no repeated
  y label on the spot History chart, items 73 and 74); the Inventory
  restore-all Figma pass (item 36).
- Parked, built and reviewed: `sources-delete` (c65061ef, migration 310), on
  Jacob's "ok" (item 43). `roles` rebases after it.
- Next Figma passes, one worker at a time: the Library Entity Header show/hide
  property for the action row (the one allowed Library edit); the Global
  "Banners" page; a Pricing pass that resets the meta Tag override (item 68).
- Waits on Jacob, Library: Table `Flush` property (item 69), plus the asks
  under gate 43. Waits on Jacob to look once on staging: the digit roll clips
  hard at the line box (item 70).
- Recorded, no change: an untagged `Amount` clips a comma by about 0.5 px (no
  caller has no tag); `Amount tag="micro"` is muted grey (item 76).

### Left by gate 43 (`orders-header`, 2026-12-13)

Gate 43 is green and on UAT (dev 7b3c0c4c): breadcrumbs on mobile, no
Refiners crumb, the Button without a border, a disabled Button that keeps its
look and passes no pointer-down. No migration.

- Parked, built and reviewed: `sources-delete` (c65061ef, migration 310).
  Merges on Jacob's "ok" for the two Kitco event rows on staging (item 43).
- Running: lanes `spot-header` and `chart-axis` (`docs/waves/spot-screen.md`);
  the Pricing Figma pass 6 (Timeline accordion, chart curve, six unused
  components).
- Waits on Jacob, Library: Breadcrumb `Show crumb 2`; Table as one grid with
  a min-width token (items 56 and 57). Waits on Jacob, People file: items 59
  and 60. Waits on Jacob: quote label style (48), two "Scrap Gold" lines (49).
- Recorded, no change: a click on a disabled Button no longer reaches a
  clickable parent; a Tooltip opens on a disabled Button; every Button is
  2 px narrower than before.

### Left by gate 42 (ruling 177, 2026-12-13)

- Decided 2026-12-13 (fifth round, items 45-55 of `docs/waves/staging-fixes-2026-12-13.md`): spot header approved, build it; banner states wait and every state set that waits on Jacob is listed in `docs/design/states-to-review.md`; the six unused Pricing components are deleted in the next Pricing pass; Order Locks opens on All; no same-height pass outside Spots and Rates (ruling 174 unchanged); the Lot photos card is deleted from the order screen and no tiles go in the lot row; the closed Timeline card shows the change in the mid price; the rest point keeps the series colour. Open with Jacob: the quote label style (card 31:7599 against header set 421:1452), two "Scrap Gold" lines on one order (ruling 177), his "ok" for migration 310 to delete the two Kitco event rows on staging.
- Follow-up lane, not started (same lane as the next line): a disabled Checkbox changes on hover (checked: opacity 0.5 to 0.85; unchecked: background and border), because the hover classes at `packages/components/src/checkbox/Checkbox.tsx:15-16` carry no `enabled:`; found by the `orders-header` review, older than that lane.
- Follow-up lane, not started: a disabled Chip, Tabs, Quantity Stepper, Textarea, Link, Menu, Upload and Table control shows `cursor-not-allowed` (they carry `pointer-events-none`, so no cursor applies; Button is fixed in `orders-header`). Tests in `Chip.behaviour`, `Textarea.behaviour`, `Input.behaviour`, `Multiselect.behaviour` and `Link.test` pin the old class.
- Decided 2026-12-13 (fourth round, items 31-37 of the same doc): chart line stays smooth and the y axis encloses the line; the spot chart card becomes an accordion named Timeline; customer header gains New order and the customer Orders card loses its three buttons (Figma only); roles lane is GO (rebase, re-review, 296-298 on dev); Inventory Oct 9 restores: all; Library Entity Header gets a show/hide property for the action row. Items 28-30: the Lot photos card has no frame (lot-row proposal being drawn), Lots row shift on select, disabled cursor.
- Decided 2026-12-13 (third round, `docs/waves/staging-fixes-2026-12-13.md` items 18-27): the follow-up lane below also adds the 12K gold label (0.500); search title and email follow ruling 177 as written; no Refiners crumb; mobile breadcrumbs; Primary button without the transparent border; Rates metal cards keep one height (ruling 174); publishes done.

Gate 42 is green and on UAT: migration 309 on dev, genesis baseline 002-309.
One follow-up lane, tests first, not started:

- `api/src/db/orders/sql/search.sql:53` titles a scrap lot "Gold Scrap"; it
  becomes the ruling 177 name.
- `api/src/db/media/emails/sql/content_order_received.sql:23` shows the bare
  metal for a scrap line in the order-received email.
- The three name lookups end `ORDER BY abs(...) LIMIT 1` with no tie-break. A
  purity exactly half way between two standards (platinum 0.925, silver
  0.9125) can read either label; the higher standard wins
  (`, p.purity DESC`), with a test at each midpoint and one just outside the
  reach (gold 0.5532).
- `api/scripts/verify-backfill.mjs:572` says `metals.purity_labels` is seeded
  by 175 and 176; 309 sets the reach now.
- The refiner screens read `product_name ?? form ?? metal_id`, so a scrap
  line there shows "Scrap" with no metal (`RefinerLots.tsx:87`,
  `MatchLinesDrawer.tsx:51`). Not the bare metal, so not a ruling 177
  break; noted.
- The frontend `lint` script (`eslint .`) does not load: `typescript-eslint`
  8.69 does not support TypeScript 7.0. No gate member runs it.

## D218 - the mailers are the Figma design, and the PDFs wear its system (ruling 95)

Jacob, 2026-09-07: *"add a lane for updating our pdfs/mailers too."* Thirteen
mailers rebuilt from the Media page: one 600px table-based base layout, the five
symbols as partials, one template per mailer holding the design's copy, and every
dynamic value from ONE SQL read parsed by its own contract - a card row is a row
of the read, never a dictionary. Ten new triggers (payout, both shipment scans,
both pickups, both appointments, document sent), each firing AFTER its commit and
made once-per-order by the email trail rather than by a flag column. The
appointment reminder is a daily cron whose SQL excludes what the trail says was
sent, so a second run the same day sends nothing. Masking is the auth design's:
`j•••@domain`, `(•••) •••-0134`, applied where the rows are built so a caller
cannot forget. `sendSignInCode` / `sendAccountCreated` / `sendDetailsChanged` are
exported for the passwordless-auth lane and take contracts, not argument bags.
Migration **141** adds twelve `media.email_kind` labels (dev only); five dead raw
templates and `sendCreatedEmail` are gone. The PDFs took the same ramp, spacing,
row and card - **the gold `#debb59` is retired** - with not one class, cell or
number changed, so their content tests stand untouched. **THE PDFs STILL HAVE NO
FIGMA PAGE**: the paper palette is derived from the mailer tokens and the page
furniture is the renderer's judgement, and Poppins stays until a Geist woff2 pair
lands in `shared/assets/fonts`. **NONE OF THESE HAS BEEN SEEN IN A REAL CLIENT** -
the design's own note says a dark mailer can come back partly inverted from
Gmail's and Outlook's transforms, and no send has left the stub. Detail in
`docs/waves/mailers.md`.

## The last skipped test is closed (cassette lane)

- `fulfillment-rates.test.ts`'s purchase-checkout rates test had no cassette because its request shape genuinely differs from `fedex/rate-quote.json`: the recipient is the Farmers Branch hold location (ruling 89), not a plain address, and `declaredValue` is populated. Recorded as `fedex/fulfillment-purchase-rates.json` against the real FedEx sandbox (`test:record`'s mechanism, run directly since `test:record`'s script names only the two provider files); the sandbox itself was intermittently returning 401/500/503 on unrelated known-good requests too, so recording took 8 attempts - not a request-shape defect.
- Closing it exposed a real, pre-existing latent deadlock: `rates.rates` carries a GIST exclusion constraint on `(metal_id, unit, range)`, which `lint-test-locks`'s table map doesn't know about, and `pricing/rates/tests/repo.test.ts` + `service.test.ts` + `db/rates/tests/repo.test.ts` all insert overlapping `Gold`/`oz` ranges with no lock. Two overlapping inserts wait on each other instead of one raising 23505, and the extra runtime of the new test shifted vitest's scheduling enough to run two of them concurrently and deadlock (reproduced once in five full-suite runs). Added `LOCKS.RATES` and applied it to all three files' `inPinnedTransaction`/`inRollback` calls that call `rates.create`.
- `pnpm --filter @dorado/api test`: 1485 passed, 0 skipped, across 5 consecutive full runs after the lock fix. `pnpm check:fast` green except the pre-existing `figma:inventory`.

## Payment rails: Moov and Plaid behind interfaces (rails lane, ruling 97)

- **The Payment card's states are now ROWS.** `payments.transfers` (migration 150) carries one row per money movement with `kind` payout/charge and a `payments.transfer_state` whose labels are the card's own: `Not sent -> Processing -> Sent` for a payout, `Due -> Processing -> Received` for a charge, `Failed` with a `failure_reason` from anywhere. Ruling 74 is intact: this is the MOVEMENT, not a payouts table - the account is still `payments.details` or a Moov vault reference.
- **Idempotency is a unique index, not a convention.** `payments.transfer_events` is unique on `(provider, event_id)` and the insert is `ON CONFLICT DO NOTHING RETURNING *`, so no row back IS "already applied"; states are ranked and only move forward, so a late `pending` after a `completed` is recorded and applied to nothing. Both pinned by tests.
- **`payments.inbound_transactions` (151) holds every inbound movement** - Moov transfers in, Plaid rows from the Truist feed, manual wires - unmatched until matched, with the four-rung ladder (`account` / `reference` / `heuristic` / `manual`) computed in ONE SQL read. The heuristic rung pre-selects and **never auto-confirms**; a test asserts it.
- **The `account` rung is a slot, not a feature.** Nobody issues us per-order virtual account numbers yet. The column (`account_ref`) and the query parameter exist; when orders grows a per-order account reference, pass it as `$2` to `candidates.sql` and the exact match starts firing. That is the only orders change this lane asks the lots lane for.
- **`payments.bank_links` (152) is a vault REFERENCE and never a number.** Moov account id, bank account id, payment-method id, last four, status, and how it was linked (Plaid / micro deposits / vendor form). Bank numbers cross this API exactly once, outward, in the micro-deposit fallback; nothing stores them and two tests assert what does not reach the wire.
- **Both vendors sit behind one interface with a recording fake, and the app boots without keys.** No live call was made and no `.env` was touched. `MOOV_ACCOUNT_ID`, `MOOV_PUBLIC_KEY`, `MOOV_SECRET_KEY`, `MOOV_WEBHOOK_SECRET`, `MOOV_WALLET_PAYMENT_METHOD_ID`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` and `PLAID_TRUIST_ACCESS_TOKEN` are Jacob's to add; the presence of `MOOV_SECRET_KEY` / `PLAID_SECRET` is what switches each live adapter on.
- **TWO VENDOR DETAILS ARE UNVERIFIED AND MUST BE CONFIRMED BEFORE THE FIRST LIVE CALL**: Moov's webhook signing string (implemented as HMAC-SHA512 over `timestamp|nonce|webhookID|body`, constant-time, five-minute window) and the account-scoped transfer paths. They were written from the documented API with no request ever made. Plaid's ES256 `plaid-verification` JWT is the documented scheme and is tested against a locally generated P-256 key pair.
- **An unsigned webhook answers 401**, not 400: an unsigned caller is an unauthenticated one, and `shared/http/tests/endpoints.test.ts` treats `/api/webhooks/moov` and `/api/webhooks/plaid` as guarded routes rather than adding them to PUBLIC.
- **`shared/db/tests/transaction-side-effects.test.ts` gained a `rails` rule**, so a Moov or Plaid call inside a transaction fails the build the way a carrier call does. It passes: every rail call happens after the commit, and `sendPayout` writes `Processing` and commits BEFORE asking Moov, so a crash leaves a visible Processing row rather than a payment nothing recorded.
- **Coverage's domain ratchet moved 86/73/89/88 -> 88/77/92/91** (measured, floored): every route is driven by an HTTP test as a real admin or customer, and four dead helpers written on the way (`isTerminal`, `dollarsOf`, `assertNotTerminal`, `assertProviderAccepted`, plus `rails.openTransfer`) were deleted rather than left as coverage debt.
- **`pnpm check` is green except `figma:inventory` (pre-existing) and three dev-database members blocked by the OTHER lanes**: `dump:schema`/`verify:genesis`/`verify:backfill` refuse with `NATIVE_SCHEMAS does not list: crm, lots, refining`, `contracts:verify:fresh` refuses with `no entity name for auth.otp_throttles` then `orders.lots`, and `contracts:validate`/`api:validate:wire` diverge on one table because the lots lane added `DROPOFF` to `fulfillments.category` on dev. Run individually, `audit:coverage`, `audit:indexes`, `audit:query-paths`, `audit:constraints` and `audit:nullability` are all GREEN - which is what says the five new tables are indexed on the columns their queries filter on. `000_genesis_schema.sql` was regenerated from `test_rails_lane` instead (440 added lines, none removed) so it carries the five new tables; **it needs one more `dump:schema` against dev once the three lanes converge.** Detail in `docs/waves/payment-rails.md`.
## D216 - Passwordless, phone-first auth, plus SMS and calls (2026-09-06, rulings 91-94, 96)

Passwords are gone from the API. `emailAndPassword`, `emailVerification`,
`user.changeEmail` and the `magicLink` plugin are out of the better-auth config
(pinned 1.6.9, not bumped), replaced by its `phoneNumber` and `emailOTP` plugins
mapped onto the existing snake_case columns; `set_password`, the reset and
change-password surfaces, three raw mail templates and `sendAuthVerificationEmail`
are deleted. **No password row in `auth.account` was deleted and no `exchange`
table was touched** - they simply stop being read. Eight endpoints under
`/api/account` feed all twelve Figma "Auth Form" states from one
`VerificationView` plus a `ChangeConfirmedView`, and every rule the design carries
is a test: a factor change is verified through the OTHER factor with no choice,
sign-in is free choice, step-up only for a session older than five minutes,
the OLD value notified after commit, one factor per session, enumeration-safe
responses padded to a constant-time floor so shape AND timing match for a known
and an unknown identity, a five-attempt lockout with a fifteen-minute cooldown,
and masking everywhere except the caller's own new value on the confirmed screen.
SMS is a provider (`send` + signature verification) with a **recording fake as
the default**, so the app boots with no Twilio keys and nothing in a test run can
reach the network; the real adapter is written against Twilio's documented REST
API and refuses to construct without its keys. **The Twilio signature constant
quoted in this lane's brief (`RSOYDt4T1cUTdK1PDd93/VVr8B8=`) does not reproduce
from the inputs given with it**; the algorithm was implemented from the
documentation instead and the HMAC primitive is pinned against an external
HMAC-SHA1 vector, so the test proves the hash rather than its own output.
`crm.sms_messages` and `crm.calls` are one table each for both directions, the
four Twilio webhooks mount before the JSON parser and are idempotent on
`provider_sid` and order-tolerant on status, and `GET /api/customers/:id/timeline`
merges sms, calls and emails in ONE SQL read. Calls are a softphone with a
voicemail path; **there is NO frontend for them (ruling 96)** and no Figma design
for the `voicemail_received` notice either, which is why it wears the plain base
layout - **it wants a design**. Migrations **142, 143 and 144** are additive and
dev-only; 144's index on `auth.verification (identifier)` is a column every OTP
check filters on that better-auth's own schema never indexed. **Genesis carries
144 by hand**, because dev has moved under this branch (the lots and refining
lanes are at 167) and a regeneration would import their schemas.
**Five dev-db gate members fail for that reason - `verify:fresh`, `verify:genesis`,
`verify:backfill`, `audit:non-finite` and both wire validators, on `orders.lots`,
`lots`/`refining` and 167's new `fulfillments.methods.category` label - and not one
of them names anything this wave wrote.** **THE FRONTEND IS BROKEN ON PURPOSE (ruling 44)**: seven
files still call `useSetPassword` or better-auth's password and magic-link
methods, and `auth.setup.ts` still signs in with a password - all listed in
`docs/waves/auth-passwordless.md`, none fixed, and the gate runs no frontend
member. **What Jacob owes**: eleven env keys, four Twilio webhook URLs on the one
business number, a TwiML App whose SID is an env key rather than a database row
(dev, UAT and prod each need a different one), the A2P 10DLC campaign that gates
OUTBOUND messaging only, and Cloudflare bot rules allowing the webhook paths.
Detail in `docs/waves/auth-passwordless.md`.
## The lots model is built (ruling 98, lots lane)

- `lots.items` is the physical lot and the only line table; `checkout.lots`, `orders.lots` and `refining.lots` link it and carry only the money of their own stage, each with `lot_id UNIQUE` — which is what "the id survives from the basket to the refiner" means. `refining.orders` is the business's own order to a counterparty, with its own number and direction: a customer PURCHASE feeds a refiner `sell` order, a customer SALE is filled by a refiner `buy` order. `one_open_sell_order_per_refiner` is the pooling mechanic as a partial unique index, and `refining.pool` is an append-only signed ledger per refiner per metal. Migrations 160-167, all additive, `exchange` untouched. `docs/waves/lots-build.md` has the route table and the full list.
- **`docs/model/lots.md` question 12 is answered the other way, and it matters.** The write-up derives a catalogue lot's content and gates the backfill on `products.bullion.content = gross * purity`. Measured on dev 2026-09-08: that holds for **one of 62** rows — the catalogue's `content` is the ADVERTISED FINE content, so deriving it would apply purity twice, an 0.1-8.3% understatement on every bullion line ever placed. A catalogue lot snapshots its fine content into `content_snapshot` and `content` generates from it; a scrap lot generates from its own weights. 81 of 81 bullion lots reproduce exactly; 15 of 22 scrap lots move by rounding only, the worst by 4.75e-4 t oz, and 161 refuses to commit above 1e-3.
- **`orders.items`, `checkout.items` and `refiners.*` still hold every row and are no longer read or written.** Dropping them is one migration, deliberately not written in this lane — it belongs a release after these reads have actually run. Until then `verify:backfill` still rebuilds and compares them.
- **`refiners.spots` has stopped pricing the profit report.** Dorado's and the refiner's ounces are valued at the pool's most recent `lock` price for that refiner and metal at or before the settlement, falling back to the live bid (lots.md question 9). That is the one number in `profit_breakdown.sql` that moves, and it has not been compared against a real order's old answer.
- **The Finalize gate is written down and enforced** (`rules.finalizeBlockedBy`): purchase direction, lots present, every lot confirmed, every lot priceable. It deliberately does NOT read `orders.orders.status` — a status is a pure label (ruling 2), and confirming a lot is the admin recording that the metal arrived. `actions.finalize_blocked_by` returns the same list the endpoint refuses on.
- **Drop-off exists as a table and a method, and nothing books one.** `fulfillments.dropoffs` (driver, refinery, window, `departed_at`, `dropped_off_at`) and `fulfillments.fulfillments.refining_order_id` are in 166/167; `fulfillments/dropoffs/**` beside `pickups` and `directs` is the logistics lane's own pass. Linked Fulfillment is a read of the linked order's shipment state and is likewise unbuilt.
- **The six new document kinds are named, not rendered.** `media.pdf_kind` gained seven labels and `GET /api/orders/:id/documents` answers what a handover method prints and whether it is available (an Invoice waits for finalization). Rendering Pickup Manifest, Intake Receipt, the two Instructions sheets, Settlement and Lot Manifest is a documents lane.
- **`scripts/dump-schema.mjs` gained two general fixes** that had nothing to do with lots and would have bitten the next generated column or sequence: it emits a STORED generated column as one rather than as a DEFAULT (which Postgres refuses), and it emits standalone sequences before the tables, beside the functions, because both are resolved at CREATE TABLE time.
- **The frontend is not touched and will not typecheck.** `@dorado/client` moved with the API (`useCheckoutLots`, `useOrderLots`, `useFinalizeOrder`, `useReopenOrder`, `useSupplyOrder`, the whole `refining` module); the app calls the old hooks. `docs/waves/lots-build.md` lists every wire shape that moved for that pass. The gate runs no frontend member.
- **Cross-lane, and worth a second look at merge:** this lane added `crm` to `NATIVE_SCHEMAS` and six ENTITY names for the auth and rails lanes' tables (`payments.bank_links`, `feed_cursors`, `inbound_transactions`, `transfers`, `transfer_events`, `auth.otp_throttles`, `pending_changes`, `pending_signups`) because `dump:schema` and the contract generator refuse to run while a schema or table they can see is unnamed, and the dev database is shared. Genesis and `packages/contracts/src` therefore carry those lanes' tables. Whoever merges should regenerate both rather than resolve the conflict by hand.

## The passwordless auth screens are built (ruling 91, frontend lane)

- **Eleven routes under `app/auth/**` and `app/settings/**`**, every frame of the Figma "Auth" file Desktop and Mobile, on one `AuthShell` (Panel + Pitch, Back row, logo) that `LayoutProvider` renders full-bleed — no site nav, no footer. One `AuthForm` client component carries the twelve states, and the API's `VerificationView` drives every one of them: `codeStateFor(view)` is the whole state machine, `attempts_remaining`, `locked_until`, the masked destination and the code length are read, never computed. Route table, state table and the deleted password surface are in `docs/waves/frontend-auth.md`.
- **The old auth is gone**: `/authentication`, `/change-password`, `/reset-password`, `/change-email`, `/verify-email`, `/verify-login`, `PasswordRequirements`, `ChangePasswordForm`, the `magicLink` plugin and every password method on the better-auth client. The account page's Details and Security panels were rewritten to the new flow — masked factors as disabled Inputs with "Change" beside them. **`shared/hooks/auth/queries.ts`'s `useSetPassword` import was the frontend's one auth typecheck error and it is gone: 55 errors before, 54 after, none of them auth's.** The 54 belong to the lots and payment-rails lanes and are listed by file in the wave doc.
- **Two API gaps are listed, not bent (ruling 44).** `confirm_change` answers an ERROR for a wrong code rather than a `VerificationView`, so the change-confirm OTP screen cannot show attempts remaining the way every other code screen does. And nothing intercepts a 401 to route to `/auth/session-expired` — the screen exists and renders, but the interception belongs in `@dorado/client`'s `apiRequest`.
- **Three design gaps worth Jacob's eye.** The Confirmed frame is drawn for email only; the phone flow gets the same state with the noun swapped at `/settings/phone/confirmed`. `/auth/locked` reached directly has no `locked_until`, so its alert says "Try again later" rather than a number nothing verified. And "Wrong number?" is the only back-link copy drawn, which is wrong over an email destination — "Wrong email?" is ours. Apple and Facebook stay omitted: no marks yet, as the design's own note says.
- **The e2e harness signs in through OTP.** `shared/tests/auth.setup.ts` sends the code with `POST /api/account/send_code` on the email channel, reads it from `GET /api/account/last_code` and mints the session with `POST /api/account/verify_code`; it reuses a saved session while `GET /api/auth/get-session` returns the same email. The seeded accounts are `e2e-admin@example.invalid` and `e2e-customer@example.invalid` (phones `+15555550100` and `+15555550101`) and no password exists anywhere in it. The sign-in FORM is still not submitted by any spec — `send_code` runs the captcha and a headless browser is exactly what it refuses — so `app/auth/_src_/tests/auth-screens.e2e.ts` proves the screens, the channel switch and the empty-flow bounce instead. A captcha-tolerant form spec is still owed.
- **The e2e BROWSER specs could not run, and not for an auth reason.** Under `next dev` every route in the app answers 500, the new ones included, on exactly three errors: `useCheckoutItems`, `useClearCheckoutItems` and `useReplaceCheckoutItems` are imported by `shared/hooks/checkout/items/queries.ts` and `@dorado/client` renamed them to the `*CheckoutLots` trio. `shared/ui/Shell.tsx` imports that file and `LayoutProvider` renders Shell, so the broken module is in every page's graph. It is NOT a rename — the payload went `{ items }` -> `{ lots }` and the row type `CheckoutItem` -> `Lot` — so repairing it is the lots lane's frontend pass and is deliberately not done here. What DID run and pass: the real `auth.setup.ts` through Playwright's setup project, both roles, 7.5s — send-otp, `last_code`, `verify_code` answering `verified`, real cookies. `app/auth/_src_/tests/auth-screens.e2e.ts` is written and waiting on that pass.

## The frontend is back on the API (ruling 44, frontend sync lane)

- **Every route renders again, and the fix was three files.** `next dev` answered 500 on all 26 routes because `shared/hooks/checkout/items/queries.ts` imported three exports `@dorado/client` had renamed, and `shared/ui/Shell.tsx` puts that module in every page's graph. The basket is `checkout.lots` -> `lots.items` now: `checkoutItems.ts` -> `checkoutLots.ts`, `utils/basket.ts` over `Lot[]`, and `hooks/checkout/items/` -> `hooks/checkout/lots/` with the PUT body key `lots`. **Frontend typecheck 54 -> 0** (66 at the peak), `test` 212 passed, `build` green, `lint:client-boundary` green, e2e **76 passed / 0 failed** on two consecutive runs. Every route status code, every error by file and every spec change with its ruling are in `docs/waves/frontend-sync-2026-09-08.md`.
- **`@dorado/client` gained the payment rails and lost the refiner engagement.** `payments/rails.ts` is 23 hooks, one per route in `docs/waves/payment-rails.md` - `usePaymentView` down to `useRecordVaultedLink` - with no `usePatchTransfer`, because a payout's and a charge's state only an endpoint moves. **Nothing renders them yet**: the Payment card is a Figma frame and ruling 96 says an unbuilt frame is not invented in code. Removed with no successor: `useRefinerOrder`, `useRefinerMetals`, `useRefinerItems`, `usePatchRefinerItem`, `usePatchRefinerOrder` - they addressed the engagement BY CUSTOMER ORDER ID and no key joins a refining order to a customer order any more (ruling 42).
- **Three admin surfaces were kept alive, not rebuilt** (`docs/design/orders-notes-2026-09-05.md` is redrawing the admin order page from Figma). `editRefinerValues.tsx` is DELETED with its mount - it edited `refiners.orders`/`refiners.items`/`refiners.spots` and all three are gone. `editActualValues.tsx` kept Scrap Actuals (writing `PATCH /orders/lots/:id`, one field per blur instead of a read-modify-write that could lose a concurrent edit) and Shipping Actual, and lost its Pool panel. `AdminPreparing.tsx` lost its pre-selected supplier: nothing reads an order's refiner back. Split, assign and Add-Lot are Figma work and are not built.
- **Two API gaps listed rather than bent, and one guard that earned its keep.** `ShipmentPatch` is strict and no longer carries `carrier_id`, so the admin sales drawer PATCHes a tracking number alone and cannot re-point a carrier. A refining order still cannot be reached from a customer order - by design, but it is why the purchase drawer can show no assay. And `orders/rules.ts` `assertEveryLineCopied` fired once under parallel e2e workers ("1 basket line(s) to copy, 3 written"), rolled the transaction back and wrote nothing - correct behaviour, and a sign that three specs sharing ONE e2e customer's sale basket is a harness fragility worth fixing.
- **A pre-existing red test this lane found and fixed:** `shared/tests/convertWeights.test.ts` asserted the rounded 31.1035 g/t oz and 453.592 g/lb to ten and six decimal places against a util that uses the exact constants - arithmetically impossible, and red on the branch before this pass began. The test now carries the util's own numbers.

## The frontend is nuked to auth (ruling 99, nuke lane)

- **323 files deleted, 16 modified, and the API did not change.** Every customer and admin surface is gone — `app/(checkout)`, `account`, `admin`, `buy`, `images`, `order-placed`, `payout-options`, `privacy-policy`, `rates`, `sales-tax`, `sell`, `terms-and-conditions`, `sitemap.ts` — along with `shared/store` (the whole zustand layer), `shared/types` bar `routes.ts`, and everything in `shared/{ui,hooks,utils,tests}` unreachable from the kept entry points. `frontend/app` + `frontend/shared` went from ~290 files to **70**. Kept: the app skeleton, `app/auth/**` and `app/settings/**` with `AuthShell`/`AuthForm`, all six providers, the e2e harness, and a placeholder `app/page.tsx` of three `@dorado/components` Figma components. `docs/waves/frontend-nuke.md` is the record. **Typecheck 54 → 0, test 58 passing (auth only), build green at 14 routes, e2e 8/8, `pnpm check:fast` green except the pre-existing `figma:inventory`.**
- **`@dorado/client` keeps TanStack Query and loses every resource module.** Sixteen went — addresses, checkout, fulfillments, leads, media, orders, payments (queries and rails), pdfs, products, quotes, rates, refiners, reviews, shipping, spots, users — plus `src/tests`. What remains is `fetch.ts`, `keys.ts` (fifteen namespaces down to `auth`), `session.ts`, `cache.ts` and `auth/queries.ts`. The package's eight subpath exports are gone; `test` carries `--passWithNoTests`. **They regrow one per surface**, which is the point: a hook with no caller is a hook nobody has checked against the route it names.
- **Six floors moved and none was removed**, because a guard whose subject is deleted becomes a scan over nothing: `lint:client-boundary` 100 → 55 frontend files, `frontend-routes.test.ts` 45 → 9 calls, `browser-triggered-effects.test.ts` 95 → 9 with its control repointed from `queryFn GET /spots` to `queryFn GET /account/session`, and `mirror.test.ts`'s PAIRS emptied — with a NEW test that fails if `convertWeights.ts` or `resolveRate.ts` returns to the frontend without a PAIRS entry, since an empty list otherwise passes every assertion trivially. Each floor rises again as surfaces are built.
- **Four guards were deleted with their subjects, and one of them is worth arguing with.** `lint-carrier-vocabulary.mjs`, `lint-list-fanout.mjs` and `audit-state-collapse.mts` guarded files that no longer exist. **`api/scripts/audit-frontend-nullability.ts` is the contested one**: CLAUDE.md describes it at length, but there is not one `z.object` left in `frontend/` and both its self-test CONTROLS named schemas in deleted forms. Its own error message says never to just remove a control — honoured by deleting the whole script rather than keeping a detector that cannot fire. **It is owed back with the first frontend zod schema**, and CLAUDE.md's Verification list still describes it as if it exists.
- **Two things left knowingly broken, neither this lane's to fix.** `Hero`'s own CTAs point at `/sell` and `/buy` and both 404 — the copy is the design system's and `packages/components` is Jacob's. And `pnpm --filter @dorado/frontend lint` fails before it starts (`typescript-eslint` 8.69 refuses TS 7.0), which predates this lane and is not in `pnpm check`. One incidental fix WAS made: `app/layout.tsx` exported its two font objects, which Next 16 rejects from a layout, and `next build` was failing on it beforehand.
## The component library is refreshed from Figma (ruling 101, library lane)

- **`pnpm figma:check` is green for real.** Snapshot re-captured 2026-09-06 through `use_figma` with `capture.js` PART_1 and PART_2 verbatim (no fallback needed): four new pages (Chat, Thumbnail, Amount, Carousel), fourteen new variables, none removed and no value changed. `figma:tokens` had 14 findings, `figma:inventory` 12; both are clean, and the fix was to bring `packages/theme` and the map to what the file says rather than to widen an escape hatch. Full account in `docs/waves/library-refresh.md`.
- **THE OPACITY VARIABLES ARE ON TWO SCALES AND ONE HALF RENDERS AT 1%. A FIGMA EDIT, JACOB'S.** Figma reads an opacity binding as a percentage, so `opacity/disabled` = 50 renders at 0.5 (right) while `opacity/hover` = 0.85 renders at **0.0085** — every `State=Hover` variant of Button (45) and Icon Button (6) measures `op=0.0085` on the canvas today. Button's own description records this exact bug being found and fixed on the DISABLED variants ("someone entered 0.5 meaning 50%"); nobody went back for hover, and `opacity/scrim` (0.7) and `opacity/soft` (0.16) have the same shape. Nothing counts it — it is not a hygiene category and `figma:tokens` compares values, not renders. The CSS carries the intended ratios and `SCALE_PERCENT` in `map.mjs` declares which two are percent-scaled.
- **Every field value in the package was rendering SEMIBOLD, and no check could have seen it.** The 2026-09-04 pass moved field text to 16px and the code followed with `text-h5` — but Tailwind v4's `text-h5` also applies `--text-h5--font-weight: 600`, and Figma draws the value Regular. `font-normal` is now pinned beside `text-h5` in `fieldTrigger`, `fieldOption`, `Input` and `Textarea`, with tests on both halves. The mirror of this defect is still IN FIGMA: the ramp has no 16px Regular text style, only Heading/H5 at 16 SemiBold, which is why Input/Select/Textarea account for all 93 remaining `textStyle` hygiene findings. One new text style clears all 93 — Jacob's.
- **Hygiene fell in every category and the budget was lowered to match**: color 4→0, spacing 695→24, radius 766→0, textStyle 172→93, iconWeight 31→8. Two long-standing notes are now wrong in the good direction — radius DID reach zero (`radius/full` gave the pills a token) and Button no longer accounts for 135 of spacing and 135 of textStyle. What is left is 24 spacing and 8 iconWeight on the three newest pages (Chat, Thumbnail) plus four one-off Footer gaps: the tokenisation pass has simply not reached them.
- **Three breaking prop changes, all inside the library.** `Paperwork` → `Documents` (component, directory and all three types; `name` is now the ten canonical `DocumentName`s as a union) — nothing outside the package imported it. `Hero` requires `primaryAction` and takes an optional `secondaryAction`, each `{ href, label }`, because the hardcoded `/sell` and `/buy` died with the frontend nuke. `DatePicker` gained a named `layout` with `Slim`, defaulting to the old behaviour. New: `Chat`, `Message`, `CallEvent`, `Thumbnail`, Input's `readOnly`. The auth screens' thirteen components keep every public prop.

## The admin order screens are built (ruling 100, orders-ui lane)

- **Two routes, fifteen cards, every state in the notes and the six frames.** `app/admin/orders/[id]` draws the customer purchase and sales orders; `app/admin/refining/[id]` draws the refiner sales and purchase orders and both their drafts; `app/admin/_src_/orders/` holds the cards both compose, on a page-local `OrderCard` chassis - card chrome, a title row whose left half is the collapse trigger and whose right half carries the badge and the actions, a body that unmounts when closed. That split is Figma's own note ("the Accordion header has no slot for an instance"), and it is why the library `Accordion` is not used for the order cards: the buttons must sit outside the trigger. **No library component was added** - the refreshed `Documents`, `Chat` and `Tracker` already draw what the frames draw. Gate: frontend typecheck 0, **136 vitest tests** across 7 files, build green at 16 routes, `@dorado/client` typecheck 0, `lint:client-boundary` and its self-test green, `frontend-routes.test.ts` green, `lint-call-site-styling` 0 overrides, **18/18 Playwright** against a local API from the worktree.
- **The Step 0 gap inventory is the lane's real output: 29 gaps, nine of them blocking, in `docs/waves/admin-orders-screen.md`.** Nine stop a card or a state dead - refiner payment (transfers key on `orders.orders`, a refining order has no row), `POST /fulfillments` taking a `checkout_id` so an order can never be given a fulfillment later, drop-off end to end, linked fulfillment, document send and import, sending a message, refiner charges and totals, cancelling a refiner order. The other twenty degrade without blocking: no `orders_to_date`, no `OrderView.reference` (the `PO-`/`SO-` prefix is composed in the browser today), no `unlock_spots` boolean, no lot search, no locations or employee names, `Fulfillment.status` being a free `z.string()` so the six operator transitions are named in the browser, and four of ten PDF kinds having a generator. **Twelve vitest tests are GAP markers**, each named for its number, so the pass that closes one can find the state that was waiting on it.
- **`@dorado/client` regrew eight resource modules and `frontend-routes.test.ts` proves every URL.** orders, refining, payments, fulfillments, shipping, spots, users, crm - 63 hooks, typed only from `@dorado/contracts`, each module with one private write wrapper that settles by invalidating the order's namespace plus whichever sibling read the write moves. **Optimistic nothing**: no mutation touches the cache, so nothing on screen can claim a state the API has not confirmed. The route walk reports zero calls the API cannot answer, which is the check that makes 63 new hooks safe. Three floors rose with the surface - `lint:client-boundary` 55→100 frontend and 4→20 client files, `frontend-routes.test.ts` 9→30 calls - and Playwright's `admin` project came back, deleted by the nuke because it matched nothing.
- **Nothing on these screens computes a number, a state or a label.** A badge is a `TransferState` or a `RefiningOrderView.state`; a disabled button is an `actions.*` boolean; which documents exist is `documentsFor`'s answer; whether Schedule may be pressed is `FulfillmentView.missing` being empty. The browser formats - money, ounces, purity as a percentage, a timestamp - and that is one file, `format.ts`. One read turned out better than the gap table first assumed: `GET /orders/:orderId/shipments` returns `ShipmentView[]` carrying its own `timeline` (already the Tracker's steps) and `actions`, so the Shipment card needs no second read and no stage list written here.
- **The e2e run caught three defects jsdom could not, and one of them was in the screen.** The refiner draft's meta line printed the order number twice (`SO-1063 · SO-1063`) because a refiner has no city and the reference was passed where the place goes - fixed. The other two were tests that could never have failed: a spot assertion hard-coding "Gold" against an order whose metals the seed chooses, and a signed-out assertion whose "anonymous" context had inherited the admin session. The admin gate is fine and is now genuinely proven on both routes. Also learned the hard way: **Playwright refuses to let one test file import another**, so `ROLES` and `statePath` moved out of `auth.setup.ts` into `shared/tests/roles.ts` the moment a second spec needed them.
## The admin order screens' API gaps are closed (ruling 100, gaps lane)

- **Twenty-eight of the twenty-nine gaps in `docs/waves/admin-orders-screen-gaps.md` are closed, and one is left because its design does not exist.** Fourteen new admin routes (`GET /api/lots`, `/locations`, `/employees`; `POST /api/orders/:id/refining-sale`, the two document routes and their refiner pair; `POST /api/refining/orders/:id/cancel` and the spots, payment and documents reads; `POST /api/fulfillments/schedule_dropoff`; `GET /api/orders/:orderId/dropoffs`; `POST /api/sms`), three migrations, and a test per gap. The per-gap table, every wire shape that moved and the routes the screen lane must wire are in `docs/waves/admin-orders-api.md`.
- **GAP 23 is LEFT, and the reason is a fact about the Figma file.** The "Media" file `WkbKhVaAYmxKTsbmAQEwmk` has ONE page, `0:1` "Mailers" — `get_metadata` was asked for its top-level pages on 2026-09-06 — so the Documents page the design notes' section 5 describes is not in the file, and ruling 95 is not satisfied for any of Shipping Instructions, Pickup Manifest, Pickup Instructions, Intake Receipt, Appointment Instructions, Settlement or Lot Manifest. What changed instead is that the Documents card stopped lying: a kind with no renderer is `available: false` until a file is IMPORTED against the order, which is exactly the card's own Send/Import split, and an imported row carries its `pdf_id` and sends from then on.
- **A refiner order's money now has ONE definition.** `refining.order_money` (migration 169) is a view over the lots, the pool and the transfer: expected settlement (the ounces the refiner owes, content × premium, valued at their own last lock price falling back to the live bid), the fee, the cash the pool locks took back out, and the flat fee of the rail. The order view, the order list and the Payment card all read it, so three copies of a money expression cannot disagree. **`payment_charge` is deliberately read off `payments.methods` by rail** — a wire is $20 — rather than being a new column; if a refiner order ever needs a fee those rows do not describe, that is a column on `refining.orders`, not a branch in the view.
- **166 gave the drop-off a driver pointing at `auth.users` while its two siblings point at `auth.employees`; migration 170 re-points it.** The screens' Driver select is one select, and an id that means an employee on a pickup and a user on a drop-off is a defect waiting for the third screen. The table held no rows, so it re-points a key rather than moving data. **`fulfillments.fulfillments.status` is a Postgres enum now (168)** for the same reason: the six operator transitions were button labels the browser decided, and `FulfillmentActions.transitions` names the open ones per kind. Enforcement only bites where there IS an order — a SHIPMENT's progress still comes off the parcel's own scans, which is why `set_status` still accepts `COMPLETED` on one.
- **Two things this lane deliberately did not build.** There is no Send on a refiner order's Documents card: a refiner is not a customer and email is manual (ruling 15), so the card imports and does not send. And **sending an imported document cannot be exercised in a test run** — object storage refuses to be read during one — so the send path is tested through its refusal and through the availability flip, with the render half still covered by `documents/pdfs/tests/replay.test.ts`.

## The admin order screens are wired to the closed gaps (ruling 100, wire lane)

- **Twenty-eight of the twenty-nine gaps are WIRED and the twelve GAP markers are gone**, each replaced by a real assertion named for its number under `describe('the states the API lane unblocked')`. Only GAP 23 is left, and it never had a marker: six document kinds have no renderer because the Figma "Media" file has no Documents page, and the card already tells the truth about it. `@dorado/client` grew three modules (`lots`, `places`, `employees`) and fifteen hooks — `useLotSearch`, `useLocations`, `useEmployees`, `useOrderDropoffs`, `useSendOrderDocument`, `useImportOrderDocument`, `useCreateRefiningSale`, `useRefiningSpots`, `useRefiningPayment`, `useRefiningDocuments`, `useCancelRefiningOrder`, `useImportRefiningDocument`, `useCreateFulfillment`, `useScheduleDropoff`, `useSendSms` — plus `apiRequestForm` for the multipart imports. Gate: frontend typecheck 0, **147 vitest**, build green at 16 routes, client typecheck and test 0, `lint:client-boundary` 111/29 files 0 findings, `frontend-routes.test.ts` **38 literal calls against 196 routes**, **15 Playwright passing** with 3 self-documenting skips.
- **THREE THINGS THE API DOES NOT SERVE, recorded rather than worked around** (`docs/waves/admin-orders-screen.md`). (1) A refiner order's fulfillment has NO READ — `GET /orders/:orderId/fulfillments` keys on `orders.orders` — so the refining screen holds the newest view its own writes answered and a reload loses it. (2) **`PATCH /api/fulfillments/:id { dropoff: … }` answers 200 having written nothing**: `db/fulfillments/dropoffs` `update` is a `buildUpdate` keyed `WHERE fulfillment_id` and create makes no row, so it is a zero-row UPDATE — the shape `audit:silent-mutations` exists for. (3) `linked_order` resolves for a refiner SELL order too, because the join runs through the lot to whatever customer order it came off; the screen draws Linked Fulfillment on the refiner PURCHASE order only.
- **The browser caught three client defects jsdom could not see.** Batch handed over `orders.lots.id` where `POST /refining/orders` wants `lots.items.id` — Delete keys on the link row and was right, so one selection was serving two different ids and the route answered `404 no lot <id>`. The refining screen drew Linked Fulfillment over the drop-off on a sell order. And the drop-off's per-field PATCH looked fine under jsdom because the card's own state moved either way; against the API the badge never left "2 to choose". The drop-off's choices are held in the card now and sent whole to `schedule_dropoff` — which is also what the Figma card says: *"nothing is saved until Create"*.
- **`browser-triggered-effects.test.ts` was reporting all twenty-six write routes as `onSettled`, and the guard was wrong, not the client.** It attributed each `apiRequest` to the nearest PRECEDING `onSuccess|onSettled|…` key, so a wrapper whose `onSettled` invalidates and whose caller passes the real request beside it put every one of those requests inside a callback that had already closed. The scanner now computes each key's value EXTENT by bracket matching and attributes a call to the innermost enclosing one, and refuses only the four after-success keys. Invalidation is allowed because it is not an API call; a real call in `onSuccess`/`onSettled` is still refused, and a second test in the file proves both halves. 82 calls scanned, 0 after a success; floor raised 9 → 30. This is the one API-side file the lane touched.
- **One deviation from Figma, Jacob's to accept or replace.** The Lots title row gains a refiner `Select`: `Selection=Some` draws three icon buttons and `Finalized/True` draws Create Sale alone, but `POST /refining/orders` and `POST /orders/:id/refining-sale` both require a `refiner_id` and no other control on the screen holds one. It is the same library component the Order Header already uses for a refiner, in the slot the buttons sit in. The Create Fulfillment drop-off panel is built from `get_design_context` on `319:6160` — Driver, Refinery, and the slim calendar labelled "Drop-off date".

## The wire lane's three API findings are closed (fixe lane)

- **(1) A refiner order's fulfillment now reads back.** `GET /api/refining/orders/:id/fulfillment` (`logistics/fulfillments` owns the handler, ruling 13) answers the same `FulfillmentView` `POST /api/fulfillments` does, so a reload shows what the writes already confirmed instead of losing it.
- **(2) The drop-off PATCH can no longer answer 200 having written nothing.** `patchChoices`'s `dropoff` arm now creates the row when `cancel_schedule` deleted it and otherwise asserts the update actually changed a row (`rules.assertApplied`, the same pattern as `crm/sms` and `accounts/auth`) — `audit:silent-mutations` cannot see this class at all, because `dropoffs.update` is a `buildUpdate` call with no static `.sql` file for the scanner to resolve.
- **(3) `linked_order` no longer names a refiner SELL order's source purchase as a drop ship.** `db/fulfillments/sql/view.sql` now requires `refining.orders.direction = 'buy'` before resolving it: a sell order's lot still joins to the customer purchase that fed it, but that is the source, not something the parcel supplies, so it reads `null` there now, matching the design notes' section 4 (Linked Fulfillment is drawn on the refiner purchase order only).

## `providers/emails` gets a recording fake, symmetric to SMS (mailfake lane)

- **The bug Jacob hit is fixed at the root.** `sharedTransport()` used to throw "refusing to build the real mail transport during a test run" whenever `isTestRun()` was true and no transport was passed - which is exactly what `POST /api/account/send_code` did for an email code. `providers/emails/` now mirrors `providers/sms/` (`index.ts` + `fake.ts` + the real `nodemailer.ts` adapter): no `EMAIL_HOST` or any test run selects the fake, and it refuses to boot only in `NODE_ENV=production`. `GET /api/account/last_code` takes `?number=` or `?email=` under the same widened `readsBackCodes` gate.
- **One real bug found while building it, not imported from elsewhere:** the mailer's own dark-mode card background is the all-digit hex `#101114`, which a naive `\d{6}` scan over the rendered html would report as the sign-in code (it sits right before the real one in every `card()`/`code()` block). `fake.ts`'s `lastCodeTo` excludes a run preceded by `#`; `fake.test.ts` pins the exact collision.
## The app shell and the responsive type ramp (ruling 102, shell lane)

- **The black-on-black home page was a brand ASSET, not the palette.** `frontend/public/icons/branding/symbol/white/symbol.svg` declared `viewBox="0 0 117313.1 34472.979"` around artwork whose real bounding box is 292.5 x 135.24, so the mark rendered 0.26px wide at the 104px the page asked for - the header read as an empty bar and the footer as one stray link column. The Illustrator export had SQUARED each dimension, which is provable rather than guessed: `sqrt(117313.1) = 342.51` is exactly the uncoloured sibling's viewBox, and the same held for `full` and `name`. Six files repaired by square root; no path data touched. **One export is still broken and is out of this lane's scope: `packages/icons/src/GoogleLogo.tsx` has `d="Frame"`**, and every auth screen logs an SVG path error because of it.
- **Header, Footer and Hero disagreed with their drawings in five places, and one of them was a theme utility.** `.nav-link` carried `text-transform: uppercase` and `letter-spacing: 0.1em` - the Eyebrow treatment - while Figma `51:10` draws the header nav as plain Small/Medium 13px, sentence case, muted. The others: the mobile header rendered `trailing` beside the hamburger (`51:57` is brand + toggle only), the footer's mobile columns were a `flex-wrap` of `w-[150px]` rather than the two-up grid of `76:176`, and the Hero's CTA row and frame padding were raw Tailwind numerics where `163:35` binds Scale variables.
- **The app layout is `AppShell`, and admin gets NO FOOTER because the drawings say so.** Every frame in the Orders file `ymmNlCDLVIfanpRQ7QHMIs` is a Header instance at `y=0, 1440x64` then Content at `y=64`, and not one carries a Footer. `/auth/**` stays bare (its own panel, pinned by an e2e spec). Header links are only routes that exist - five of Figma's six nav links point at surfaces the nuke deleted - so the nav slot is empty, signed-out shows a Sign in link, signed-in shows the drawn Avatar menu with Admin for admins, and mobile puts the same entries in the Drawer.
- **`Text` covers all sixteen Foundations text styles and the raw-utility sweep found almost nothing left to do**: `packages/components` already had ZERO `text-sm`-style utilities and `frontend/` had one, `OrderHeaderCard`'s hand-spelled `.eyebrow`. **Responsive type is CSS**: `theme.css` carries a `@media (width < 64rem)` ramp block whose every value is today the Default value repeated, because Figma's Typography collection still has one mode. **Five text styles need a Mobile value decided in Figma** - Display, Heading/H1 (the Hero's own description asks for 32/38, a size the ramp does not have), Heading/H2, Stat/Default and Stat/Small - and nothing was invented in their place.
- **`breakpoint/xs` is the ONLY breakpoint in Figma; the other five are the code's own and need drawing.** `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536 are in `theme.css` and mirrored by `useBreakpoint`, guarded from drift by `frontend/shared/tests/theme-breakpoints.test.ts` because `figma:tokens` cannot check a variable Figma does not have. The admin screens were desktop-only (a `w-[400px] shrink-0` aside overflowed 390px to 456px) and now stack at `lg`; **the Lots row is still a squeezed desktop table at 390**, and the Orders file's seven `… / Mobile` card variants are the per-card rebuild that closes it.

## Two small fixes (small lane)

- **`GoogleLogo`'s `d="Frame"` bug (flagged in the shell lane above) is fixed.** It now draws the real four-colour Google mark, sourced from the Figma "Themes and Components"/Icons libraries' `logo/google`; `packages/icons/src/icons.test.ts` regexes every icon's `d` attribute against real path-data grammar so a frame/layer name can't ship as one again.
- **`adminRefiningActions.e2e.ts`'s Settlement-import test now opens its own `direction: 'buy'` refiner order** instead of reusing the shared open sell order, since a document import has no Delete wired to a real call and no API route to undo it; verified green twice in a row against a local API + frontend from this worktree.

## `pnpm dev` no longer breaks on a stale contracts dist (dx lane)

- **`packages/contracts` ships `dist`, not source — `api` and `frontend` import it, nothing rebuilt it, so any pull touching contracts broke `dev`/`start`/`seed:e2e(:order)`/`build` with a missing-export `SyntaxError`.** Fixed with `predev`/`prestart`/`prebuild` hooks in both workspaces plus an incremental `tsc -b` contracts build (composite, <0.3s warm) and one root `pnpm dev` (`concurrently`, prefixed logs) that builds once then runs both.
- Verified from a clean `dist`: `seed:e2e` and `pnpm dev` both succeed, each server answers on a non-3000 port, and `pnpm check:fast` stays green with contracts built exactly once (0.26s).

## Resend is the email provider (ruling 104, resend lane)

- **The adapter is written and has never sent anything.** `providers/emails/resend.ts` POSTs one message to Resend's Email API, tags it with the mailer KIND, returns the `id` as `provider_message_id`, and turns every refusal into a `failed` paper-trail row rather than a throw that escapes un-recorded. Selection is `test run -> fake`, then `RESEND_API_KEY -> resend`, then `EMAIL_HOST -> smtp`, then fake — so **with no key set nothing about today's behaviour changes**. In production `assertSendable()` refuses unless `RESEND_FROM_DOMAIN` is set and `EMAIL_FROM` is an address on it, because Resend rejects an unverified From per send and that would arrive as a pile of failed rows and no mail. `docs/waves/resend.md` lists what Jacob configures: the API key, the domain's DKIM/MX/return-path DNS, the webhook URL and its `whsec_` secret.
- **`POST /api/webhooks/resend` is credential-guarded, not session-guarded**, the same shape as Stripe's and Moov's: raw body before `express.json()`, Resend's documented Svix signature (`svix-id`/`svix-timestamp`/`svix-signature`, HMAC-SHA256 over `id.timestamp.body` with the base64-decoded `whsec_` key, five-minute tolerance, constant-time compare against every `v1,` candidate), 401 on anything that does not verify, 200 on everything that does — including an event naming a message the trail does not hold, because refusing it only makes Resend retry forever. The signature is pinned by a **hand-computed fixture**, not by the code that produces it. Migration 171 adds `delivered_at`, `bounced_at`, `bounce_reason`, `complained_at` to `media.emails`; idempotency and ordering are structural (`FOR UPDATE` on the row, every write `coalesce`-guarded), so a replay changes nothing, a bounce after a delivery is still a bounce, and a delivery after a bounce is ignored. **`status` is deliberately not touched** — `has_sent.sql` keys the once-per-order mailers on it, and a bounce flipping it to `failed` would make an order confirmation send twice.
- **Suppression is marketing-only and the asymmetry is the point.** `rules.suppressible(kind)` is true for `promo` and nothing else; `post()` asks `isSuppressed(address)` first for that kind and files no row when it withholds. Codes and order mail keep going to a bounced address on purpose — a bounced sign-in code is a failure the customer sees and reports, and an order the business cannot confirm is worse than a complaint. `sendPromo` exists so the rule has a path; nothing schedules it. **Still owed**: no screen reads the delivery columns, no report lists suppressed addresses, and nothing releases one.
## Responsive typography is real, Figma first (ruling 103, type lane)

- **The Figma library carries the decision, and the code follows it (ruling 96).** `use_figma` wrote the Typography collection a second MODE, `Mobile`, and gave the Scale collection the five breakpoints it lacked (`sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536 beside the lone `breakpoint/xs`). A mode was the right shape because the READ pass proved the file already works by variables: all sixteen text styles bind fontSize, lineHeight, letterSpacing and fontWeight to Typography variables, so one mode re-sizes every style and not one style had to be edited. Fifteen of 39 variables move - `Display` and `Heading/H1` to **32/38** (the Hero's own description asks for it), `Heading/H2` 28->22, `Stat/Default` 36->30, `Stat/Small` 30->28 - under one rule: take the next smaller SIZE in the ramp and keep the style's own line-height and letter-spacing RATIOS. Default is untouched; the other 24 variables carry their Default value explicitly. `capturedAt` is 2026-09-11 and `PART_1` reads `defaultModeId` with a `modeValues` map per variable, because capturing `modes[0]` would have read the whole new mode as absent.
- **`theme.css`'s ramp block switches at `--breakpoint-md` (48rem), not the 64rem the shell lane guessed, and carries only the five steps that change.** The six `--breakpoint-*` moved from `@theme inline` to the plain `@theme` block - **a variable declared inline is never emitted** - so `useBreakpoint`'s new `breakpointPx()` can read them off the root element, falling back to the compiled scale per step and refusing to cache a read that resolved nothing. `Text` needed no change and that was measured rather than assumed: `next dev` on :3007 at 390 and 1440 puts the Hero's real `h1` at **32px/38px** and **36px/41.4px** with no horizontal scroll, and `--breakpoint-md` resolves to `48rem` in the browser where it read empty before. `/auth/sign-in` has no `h1` - its only heading is an `h4` at 18/25.2 at both widths, one of the seven steps the Mobile mode deliberately does not move. Screenshots and the full account are in `docs/waves/responsive-type.md`.
- **A latent `lib.mjs` bug would have turned this lane's values into a red gate, and it is fixed.** `readCssVars` was a flat scan, so the ramp block sitting between `@theme` and `:root` OVERWROTE the base ramp - harmless only while every value in it repeated the Default. With `--text-h1: 2rem` below md, every Default-mode check would have compared Figma's 36px against the MOBILE 32px and called the ramp broken. `loadTheme()` cuts `@media` blocks out of the base now and hands the narrow-width one back separately, and `check-tokens` gained a Mobile section comparing size, line-height AND letter-spacing per step plus the media query's literal against `--breakpoint-md`; it reports either half of an asymmetry, including a CSS block with no Figma mode ("the code invented a ramp the library does not draw"). Self-tested to four findings and exit 1 by breaking it on purpose. **Still open: the library has not been re-published** (that is Jacob's), no component was re-drawn against the mobile ramp - the Orders file's seven `… / Mobile` card variants are still the per-card rebuild ruling 102 named - and `Heading/H2` and `Heading/H3` both render at 22px below md, kept apart by line-height rather than by a 24px step the library does not draw.

## Cloudflare Turnstile replaces reCAPTCHA (ruling 94, turnstile lane)

- **The Google captcha is gone, not swapped behind a switch.** `providers/captcha` is one interface with the Turnstile adapter (siteverify with the secret, the token and the Cloudflare-aware client IP), a recording fake selected whenever `TURNSTILE_SECRET_KEY` is absent — always under a test run, never under `NODE_ENV=production`, which throws. `recaptcha.ts`, `scoreThreshold()`, `RECAPTCHA_THRESHOLD`, `CAPTCHA_PROVIDER`, the `accounts/recaptcha` domain, `POST /api/recaptcha/verify-recaptcha`, `useVerifyRecaptcha`, `GoogleRecaptchaProvider`, `react-google-recaptcha-v3` and the `.grecaptcha-badge` rule are all deleted; `grep -ri recaptcha` over api, frontend, packages and docs (outside `docs/history`) returns nothing. **Ruling 13 did not hold the route**: its product was a standalone verify, and the token now travels in the form body to `send_code` and `sign_up`, where the server can refuse the send instead of telling the browser a boolean.
- **The widget sits inside the auth form, above the submit button** (sign-in by phone and by email, sign-up, and the code screen where a resend calls `send_code` again) — a third-party element, allowed exactly as the Google one was, and the only visual this lane added. `useCaptcha()` hands the held token to the submit and re-keys the widget afterwards so no token is used twice; an errored or expired widget settles as the empty token rather than freezing the form. **Local development needs no keys**: no site key means no script and no widget, and the API's fake accepts the empty token.
- **Jacob deletes three keys from his own `.env` files**, which this lane did not touch: `RECAPTCHA_SECRET_KEY` and `RECAPTCHA_THRESHOLD` from `api/.env`, `NEXT_PUBLIC_CAPTCHA_SITE_KEY` from `frontend/.env`. `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` are already set there and are now the only captcha configuration; both `.env.example` files describe them and the no-key behaviour. Full account in `docs/waves/turnstile.md`.

## Provider folders renamed by the business behind them (ruling 106, providers lane)

- **`api/src/providers/*` is grouped by category and named for the vendor now** — `carriers/fedex/`, `payments/{stripe,moov,plaid}/`, `communications/{twilio,email}/` (sms and voice merged under one Twilio client; `email` not `resend` because the folder is a three-adapter dispatcher, not Resend's alone), `security/turnstile/`, `places/google/`, `storage/s3/`, `market/nfusion/` (the spot feed's vendor, read off `SPOT_API_URL`) — and `providers/pdfs/puppeteer.ts` left `providers/` entirely for `domains/documents/pdfs/render/puppeteer.ts`, since it is not a third party. 65 files `git mv`'d, 178 `#providers/...` specifiers rewritten across 111 files by script, zero left by hand.
- **Moving the renderer into a domain made it fail four domain-only lints, and one coverage floor, it had never been subject to as infrastructure** (`lint-type-homes`, `lint-no-throw-in-services`, `lint-no-dictionaries`, `lint-one-catch`, plus `vitest.config.ts`'s domain `functions` threshold) — none of the lint findings are business logic (a browser-lifecycle throw, two `.catch(`, a `PDFOptions` spread, one hand-written interface), so each got an `ACCEPTED` entry with its reason; `lint-one-catch` had no `ACCEPTED` table at all until this pass and gained one, shaped like its three siblings. The coverage drop is structural (a launch-failure catch and a `page.evaluate()` callback that runs inside the browser, invisible to Node's coverage), so the threshold moved `92 -> 91`, following the file's own "measured, floored, never rounded up" precedent.
- Full map, both judgment calls, and the guards checked (most needed nothing — cassette names, `audit-silent-mutations`, `lint-pricing-owner` are all path-independent; `package.json`'s `test:record` and `vitest.config.ts`'s coverage floor were the two that needed a real edit) are in `docs/waves/providers-by-business.md`. `pnpm check:fast` PASS; no export renamed, no behaviour change, nothing committed.

## Categories reversed to flat, and the SMTP adapter retired (resendfolder lane, 2026-09-11)

- **Jacob reversed ruling 106's category grouping the same day**: no category folder until several businesses share one, so `payments/`, `communications/`, `carriers/`, `places/`, `storage/`, `market/` and `security/` are gone and all ten businesses sit directly under `providers/` — `fedex/`, `stripe/`, `moov/`, `plaid/`, `twilio/`, `resend/`, `cloudflare/` (Turnstile's business, product name kept on the files inside), `google/`, `s3/`, `nfusion/`. Same method as the category move: `git mv`, every `#providers/<old>/...` specifier rewritten by script (106 files, 169 replacements), grep proves zero survive, `lint-type-homes.ts`'s ACCEPTED/self-test path and `package.json`'s `test:record` paths followed; the side-effects guard's regex is call-site-name-based and needed nothing.
- **The SMTP adapter is deleted, not just renamed away from**: `nodemailer.ts`, its dedicated test, the `nodemailer`/`@types/nodemailer` dependencies (removed from `api/package.json`, `pnpm install` re-ran), and the `EMAIL_HOST`/`EMAIL_PORT`/`EMAIL_USER`/`EMAIL_PASSWORD` branch are gone from the selector, `.env.example` and `docker-compose.yml`. Selection is now two-way: test run or no `RESEND_API_KEY` → fake, `RESEND_API_KEY` → resend; production still refuses to boot the fake. Six tests updated to select on `RESEND_API_KEY` instead of `EMAIL_HOST`; `pnpm check:fast` and all four touched lint self-tests (`lint:type-homes`, `lint:one-catch`, `lint:no-throw-in-services`, `lint:no-dictionaries`) are green. Jacob can delete `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD` from `api/.env`.
## Input's leading/trailing icon slot, fixed at the source (ruling 96, input lane)

- **Figma 26:391 draws the leading/clear icon at a fixed 16px, `text-muted-foreground` — the same token as the label — with an 8px gap; the call site was sizing it by hand and could get it wrong.** `Input.tsx` and `Autocomplete.tsx` (100:29 composes the same chassis) now box the slot itself (`size-4 [&>svg]:size-4 text-muted-foreground`) so the drawn size and token hold regardless of what className an icon carries; Autocomplete's trailing span had no colour token at all and now matches. `AuthForm.tsx`'s two `<Phone>` icons dropped their now-redundant `size-4`, per `@dorado/icons`' own rule that sizing is the control's job, not the caller's. `packages/icons` defaults were left alone — its README already states the sizing-lives-in-the-control convention; Select's chevron already matched Figma and needed nothing.
- Tests added to `Input.test.tsx` and `Autocomplete.test.tsx` assert the 16px/token classes survive an oversized icon className. `pnpm --filter @dorado/components typecheck`/`test` (403 passed), `pnpm figma:check`, and `pnpm --filter @dorado/frontend typecheck` are all green (contracts needed a `build` first — its dist was stale/missing).
## The chrome has routes now (nav lane)

- **The Header's `nav` slot was never passed anything and now carries the routes that exist** — Home, plus **Admin** for a signed-in admin — with the trailing slot holding a `Sign in` link when signed out and the library `Menu` + `Avatar` account menu (Account, the session's own name, Settings → `/settings/email` and `/settings/phone`, Sign out) when signed in; the mobile Drawer carries the same list, and the Footer keeps its single Account column because **the library draws any column it is handed and no Company route exists** (About/Contact/Careers were deleted by the nuke — a link that 404s is worse than a short footer). `shared/types/routes.ts` gained `/admin` so `robots.ts` disallows it. Full account in `docs/waves/navigation.md`.
- **`app/admin/page.tsx` is the way into the order screens that ruling 100 built and nobody could reach** — two `DataTable`s off two new `@dorado/client` hooks (`useOrders` → `GET /api/orders`, `useRefiningOrders` → `GET /api/refining/orders`, filters through `apiRequest`'s `params` so the call sites stay literal), rows linking to `/admin/orders/[id]` and `/admin/refining/[id]`, `Skeleton` while in flight and `EmptyState` for both an empty list and a refused read. Nothing is computed in the browser: a cell is a field, `when()` and `DASH` are the only transformations.
- **Two columns the drawing wants are MISSING FROM THE LIST ROUTE, not from the page, and the API did not change in this lane.** `GET /api/orders` answers `OrderRead[]` — no `reference` (`'PO-' || number` is built in `db/orders/sql/view.sql` for the single-order view only, and ruling 83 says no browser decides that prefix) and no customer name, only `user_id`. So the Orders table shows the order NUMBER and has no Customer column until the list route serves them; the refiner list has neither gap. Verified green here: typecheck 0, 176 frontend tests, `next build`, `lint:client-boundary`, `frontend-routes.test.ts`, and three new admin e2e specs against a local API + frontend on 5099/3099.

## The list route's two missing columns are closed (list lane)

- **`GET /api/orders` now answers `OrderListItem[]`** (`OrderRead` plus `reference` and `customer: UserSummary`): `reference` is `db/orders/sql/order_reference.sql`, the exact expression `view.sql` already computed, substituted into both `list.sql` and `view.sql` so they cannot drift; `customer` is one `auth.users` join. `?direction` and admin `?user_id` are unchanged, and a customer's own list carries the same shape. Tested: the list's `reference` equals the single view's for the same order.
- **`AdminIndex.tsx`'s Orders table gained Reference and Customer columns reading those fields directly** — no browser-composed label, closing the gap this file recorded two lanes ago. `pnpm check:fast`, `validate:wire`, and the admin-index frontend tests are green.

## Every existing customer gets a sign-in number (ruling 108, phones lane)

- **`172_backfill_sign_in_phones_from_the_address_book.sql` fills `auth.users.phone_number` from the address book** — `places.user_addresses` → `places.addresses`, falling back to the frozen `exchange.addresses` by the same address id — normalised to US E.164 and set `phone_number_verified = false`, preferring the address an order actually went to (`orders.addresses.source_address_id`, most recent order first) and otherwise the earliest address. Jacob dropped the default-shipping preference mid-lane. An existing number is never overwritten, anonymous visitors are excluded (a number spent on a basket identity is one the real person can never sign up with), and where two customers would receive the same number **neither is filled** and the ids are raised in a `NOTICE` — a shared landline is a human decision. Additive, no DDL, idempotent, `exchange` read-only; declared as a `FLOWS` entry in `feature-map.ts` and in `verify-backfill.mjs`'s `auth.users` reason. Dev: 8 filled, 3 with no valid number, 0 collisions. Production-shaped rehearsal on a `chain6` copy: **66 filled, 11 with no valid number, 2 customers sharing 1 number**, 47 chosen from an ordered address and 19 from the earliest, second run filled 0. `docs/waves/phones-backfill.md`.
- **`scripts/migrate.mjs` was dropping every `RAISE NOTICE` on the floor** — `pg.Client` emits them only if something listens and nothing did, so 165's unresolved engagements and 172's counts were computed and thrown away, on production day in front of the one person who needed to read them. The runner now buffers notices per migration and prints them indented under the `applying … ok` line. **Still open**: the two collided customers need somebody to decide which account owns the shared line; until then they sign in by email, and re-running 172 will not resolve it by design.
- **`161_backfill_lots_from_order_items.sql` FAILS on a production-shaped database** and is a production-day blocker that is not the phones lane's: applying the chain to a `chain6` copy stops at 161 with `a lot content moved by 0.002010 t oz, which is a price change and not a rounding residue`. The phones rehearsal reached 172 by applying 134-160 and then 172 directly. It belongs to the lots lane.
## The sign-in code screen (otp lane, 2026-09-11)

- **"otp redirected me back to sign in" had TWO causes and neither was the API.** Captured in Chrome against a local API: `verify_code` answered `verified`, the `better-auth.session_token` cookie WAS written and `get-session` read back the admin — then the browser navigated to `/auth/sign-in`. (1) `/auth/verify`'s handover empties the verification context, which re-ran the screen's own "nothing in flight, bounce" effect, and its `replace('/auth/sign-in')` overtook the handover's destination; a `leaving` ref now silences the bounce on the way out, and `/auth/verify/step-up` got the same guard. (2) With that fixed the flow reached `/admin/orders/<id>` and bounced BACK, because `/api/account/verify_code` mints the session server-side and better-auth's reactive store still held the signed-out answer with `isPending` false — every `ProtectedPage` reads that as signed out. `useAdoptSession` now calls `auth.$store.notify('$sessionSignal')`, the same thing the impersonation hooks have always done. Both are pinned by unit tests that go red on the old code and by a new e2e that signs in **through the screens** (`app/auth/_src_/tests/sign-in-journey.e2e.ts`) — the existing `auth.setup.ts` signs in through the API and could never have seen either.
- **The Turnstile widget is off the code screen for a reason the API enforces, and the OTP cells follow the Figma drawing again.** `send_code` asks for a captcha token only when there is no live pending send (`rules.captchaRequired`, read off the THROTTLE row so a known and an unknown identity answer identically — the verification row would have leaked which numbers exist), so a resend inside the ten-minute window carries none and the widget never mounts on `/auth/verify`; `SendCodeBody.captcha_token` is optional. In Figma (ruling 96) the six `OTP Input` cell instances went back to the master's **48 x 56** and `State=Focus` gained a **2 x 28 caret bound to `text/default`** with its digit hidden; `OTPInput` now draws that caret (blinking, `--animate-caret-blink` in `packages/theme`), focuses itself on mount, pins the hidden input's selection to the end of the value, and sizes its cells `h-14 max-w-[48px]` at `gap-sm` — taller than wide at every width. Hygiene re-captured: `scanned` 3520 -> 3521, every category unchanged.
- **Sign-in returns to where it started, and `pnpm seed` exists.** `?next=` is set by `ProtectedPage` and the header's Sign in link, survives the code screen in the verification context, and is applied through `frontend/shared/utils/returnTo.ts` — same-origin relative paths only, never `/auth/**`, defaulting to `/admin` for an admin and **`/` for a customer** off the freshly-read session role. That second default is a correction Jacob made as the lane closed: `/admin` is real now (the navigation lane), `/account` is not and the customer portal is a later design, so a customer with no `?next=` would have landed on "Page not found". Both constants live in `returnTo.ts`. `SEED_ADMIN_PHONE` (E.164, validated) now overrides the seeded admin's `+15555550100` in `seed-e2e-users.mjs` and in `shared/tests/roles.ts`, so Jacob tests on his own handset with no real number in the repo, and the root `pnpm seed` runs both e2e seeds in order. **Owed to Jacob: one line in CLAUDE.md's Tests section naming `pnpm seed`** — an agent does not edit that file. Seeding that order into the LOCAL test database also turned one unrelated test red, correctly: `logistics/fulfillments`' "refuses to move off SHIPMENT" picked any fulfillment joined to a shipment ROW, `LIMIT 1`, while the rule it asserts locks on a tracking number that was actually bought - so it had been passing on an accident of row order, and `seed:e2e:order` (which stubs `buyLabel`) exposed it. The query now asks for the tracking number; no service code changed. Full account in `docs/waves/otp-screen.md`.

## 161 runs on production data: a settled lot keeps what was paid (lot161 lane)

- **The blocker the phones lane found is closed, and the offending row is ONE.** On the `chain6` copy, 81 of production's 82 scrap lines satisfy `stored = round(derived, 3)` exactly (`exchange.scrap.content` is `numeric(20,3)`, worst residue 5.00e-4 t oz); the 82nd is `2f531d4a-b9f0-40d1-b536-21322d2e5544` on purchase order **270**, silver, 4.390 t oz at purity 0.059, content **0.257** against a derived **0.259010** — 2.010e-3. The cause is not the purity-twice defect but `exchange.scrap.purity numeric(4,3)`: the assay was 0.0585, `round(4.390 * 0.0585, 3)` is 0.257 to the digit, and the column then rounded the purity UP to 0.059. `price / content` on that line is exactly 38.130000, so the customer was **paid** on 0.257 and the row is recorded, never rewritten.
- **The rule 161 now encodes**: a lot on a SETTLED order carries the content it was priced and paid on as `content_snapshot`; a lot on an OPEN order generates its content from its own weights through `metals.fine_content`. "Settled" is read off facts, never off a status (ruling 2) — `spots_locked` AND the order's transaction carries a total, which is `rules.isFinalized` written in SQL. The EXCEPTION now guards only the lots that can still be re-priced; the settled side is a `RAISE NOTICE` naming every id beyond 1e-3. `a_snapshot_belongs_to_a_product` goes with it (a CHECK cannot see whether a lot's order is finalized): 160 no longer adds it, **173 drops it**, and the half still true — no live path snapshots a scrap lot — is pinned by `db/lots/items/tests/repo.test.ts`. Rehearsal: `createdb -T chain6`, one `migrate` run, **134 → 173, 28 migrations, zero aborts**; dev's 173 snapshotted 9 settled scrap lots, 0 beyond 1e-3. `docs/waves/lots-backfill-production.md`.
- **Three `pnpm check` members fail on dev for a reason that is NOT this lane's, and they are all one table**: `metals.purity_labels` (13 rows) and two new `media.pdf_kind` labels (`rate_sheet`, `assay_results`) exist on the shared dev database with **no migration and no commit on any branch** — `git log --all -S purity_labels` is empty and dev's ledger holds nothing the repo lacks, so they were created by hand from a lane still in flight. `contracts:verify:fresh` refuses a table it has no `ENTITY` name for, `verify:genesis` reports it as dev's one difference, and `verify:backfill` reports it as its one undeclared difference. **Do not regenerate genesis against dev until that lane lands**: `dump:schema` pulls the table and both enum labels straight into `000_genesis_schema.sql` (tried, reverted — this lane's genesis diff is the ten lines of `a_snapshot_belongs_to_a_product` and nothing else). Everything else is green: `validate:wire` 36/36, `audit:coverage`/`indexes`/`query-paths`/`constraints`/`non-finite`/`nullability`, both API lint groups, 1849/1849 API tests, components, client. `verify:backfill` reports `lots.items 71 rows (+67 native, 0 absent, 0 minted)` and `orders.lots 71 rows` — the rebuilt lots match dev exactly.
## Orders & Lots drawn as POSITIONS, and the screens split in two (lotsdesign lane, 2026-09-11, awaiting Jacob)

- **A lot has one derived POSITION — incoming · on hand · at refiner · pooled · sold · consumed — and every proposal frame is that one idea applied to a component Jacob already drew.** Figma `ymmNlCDLVIfanpRQ7QHMIs`, page `618:4459`, section "Proposal · positions" at x = 11600: `Lot Row (proposal)` `639:13959` (State=Unassigned/Selected/Assigned → Position=…, badges on the Warning → Info → Success language, At refiner keeping the Info OUTLINE he already used for a lot out at a counterparty), `Order Card (proposal)` `640:13045` (foot gains the lots-by-position line and the payout gate reason), `Selection Bar (proposal)` `641:14984` (actions become the transitions Batch / Assign to sale / Combine, with all four disabled cases explained in words), `Inventory (proposal)` `642:12662` (per metal: on-hand lots AND pool ounces, because a pooled ounce is metal we own), plus two new ones drawn once — `Source Control (proposal)` `643:12678` (Inventory / Refiner / Pool, per sales-order LINE) and `Payout Timing (proposal)` `643:12699` (after_settlement / on_assay, in Settings, not on an order). Nothing of his was modified, renamed or moved; every proposal is a COPY built from his tokens and library instances, and the full mapping with reasons is `docs/design/orders-lots-proposal.md`.
- **His own question — "should we split out the screens for orders/lots/inventory? Rn its kinda weird mix" — is answered as TWO screens, not three, and drawn**: `Admin / Orders — proposal` `644:12690` is contracts and money (his Purchases/Sales chips and Customers/Refiners radio unchanged, every card carrying its positions and gate reason), and `Admin / Inventory — proposal` `645:13069` is metal — on-hand lots per metal plus the pool. His "Lots — Gold, unassigned" IS the second screen renamed: "unassigned" was always the ON HAND position. The lots ledger is not a third page, it is that screen's Position filter set to "All positions" plus search; a third page would differ by one filter value and then grow its own copy of the columns, the selection and the transitions. **BATCHING HAS TWO GRAINS AND THEY ARE ONE TRANSITION** (Jacob, mid-lane: *"I think I do like batching at the orders level. It just looks really nice."*): his card checkbox and Selection Bar STAY on Orders as `Selection=Orders` `649:13427` — select orders, press Batch, every ON HAND lot on them mints one refiner order, which is the one-to-one and few-to-one case in one press — while single lots, splits, Combine and Assign to sale are lot work on Inventory. A partly-received order says so in its position line and the bar says how many lots the batch will actually take, so the count cannot surprise anyone.
- **What the design asks the API for, none of it scheduled and all of it additive** (§5 of the proposal doc): a DERIVED `position` in one SQL expression that no read can disagree about, `GET /api/lots` (the Inventory table and the ledger are one route) and `GET /api/inventory/summary`, a `payout_timing` setting with `rules.payoutBlockedBy` mirroring the existing `finalizeBlockedBy` and the send-payment endpoint refusing on the same list, `orders.lots.source` with an inventory assign and a pool draw beside today's drop-ship `supply`, and Batch-across-orders / Combine as single calls — with `POST /api/refining/orders/batch` taking EITHER `lot_ids` or `order_ids` (expanding server-side to those orders' on-hand lots), because one endpoint serving both grains is what keeps the two screens honest about the same number. **One model question is Jacob's before any migration**: a split records `split_from_id` on the CHILD and a combine is the reverse with no column — get that wrong and `content`, a generated column, double-counts fine ounces.
## The documents wear the design system (ruling 110, documents lane)

- **`api/src/domains/documents/theme.ts` is deleted and `packages/theme/tokens.ts` replaces it** — a reader over `theme.css` itself (`@theme` blocks and `:root`, with `var()`/`calc()`/`hsl()` resolved to hex and px), not a generated copy, so there is no second place a colour is written. It found a real defect while proving itself: the retired file's PAPER palette (`#ffffff/#fbfbfc/#dfe1e6/#111318/#5c6270`) was invented, while the Figma Documents page binds `--primary/--primary-foreground/--subtle/--placeholder` = `#fafafa/#0d0e11/#babec5/#787c87`. `themeCss()` hands Chromium the same file with `@theme` renamed `:root`, because Chromium drops an at-rule it does not know **and every declaration inside it**.
- **Jacob's header rule was drawn before it was written.** The footer's own `Divider` instance was CLONED onto `Email Header` (4:810) through `use_figma` — same component, same variant, same `border/default` binding, so the two cannot diverge in Figma either — taking the header from 111 to 128 tall (32 / logo / 16 / rule / 32), the footer's rhythm mirrored. One `Rule` component serves both in code.
- **Two new Figma frames are Jacob's to review**: `Mailer · Voicemail received` **224:956** (Mailers page 0:1) and `Document · Assay Results` **225:2270** (Documents page 31:212), both composed from existing symbols at the drawn spacing, nothing invented beyond the Assay table's columns.
- **`@dorado/components` itself could not be used in either renderer, for two reasons worth not reopening**: the library ships `.tsx` and Node runs no JSX (the API is `.ts` type-stripped, `packages/components` has no build by design), and its components are Tailwind-utility-classed, so rendering one server-side would drag Tailwind, Radix, lucide and a browser Web Component (`@number-flow/react`) onto the PDF path to reach pixels the tokens give directly. The sharing therefore happens at the tokens, and the two print/email subsets live in the components package as plain `createElement` `.ts` — recorded in `map.mjs` `DIR_NOT_DRAWN` because they are drawn in the **Media** file, which `figma:check` does not read.
- **"Closest standard purity label" needed a BOUND and the first cut had none** — an unbounded nearest-neighbour labelled 0.059 silver `.800` and 0.011 platinum `.900`. Migration **176** adds a `tolerance` column to `metals.purity_labels` (half the distance to that metal's next standard, capped at 0.02 — so 0.02 everywhere except Silver's `.925`/`.900`, which sit 0.025 apart and reach 0.0125 each), and the read filters on it: 14K covers 0.5633-0.6033, and outside every band there is NO label and the percentage stands alone. The tolerance is a seeded COLUMN, not a ladder of ifs in code.
- **Settlement and Lot Manifest are gone from the business's list but NOT from `media.pdf_kind`** — dev holds 2 `media.pdfs` rows using those labels, and dropping an enum label means rewriting every row that carries one. Three things stay outstanding and none is a blocker: the PDF face is still Poppins because no Geist woff2 is in this repo; `GET /api/rates/sheet.pdf` is UNGUARDED, exposing only what `GET /api/rates` already serves unguarded; and **no mailer has been looked at in a real client**, which the design's own note says must happen before any of them ships.

- **Leads first contact (2026-09-12, deferred until the leads feature).** The
  "median hours to first contact" figure cannot be derived from legacy data:
  `leads.leads.created_at` is unreliable (many created by hand after the
  fact) and no contact history exists before `crm.sms_messages`/`crm.calls`.
  Plan when the feature is built: Jacob exports Google Voice via Takeout to a
  folder outside the repo; a read-only match by phone number reports counts
  first; first outbound call or text after the lead exists is first contact;
  where the lead was created later, the earliest evidence becomes creation.
  Never commit the export. The figure is honest going forward from the crm
  tables.

## Facts, positions and the three refusal classes (facts lane, rulings 112-114)

- **Four confirm-class rules are classified and NOT converted**, because converting them changes what a settlement writes rather than what a screen shows: `refining.assertSettling`'s missing-assay half, `refining.assertSettlementPremiums`, `refining.assertLockable`'s balance check and `logistics.assertOffered`. The table in `docs/waves/facts-and-positions.md` §4 names all three classes for every rule that gates an action on state.
- **`183_backfill_the_facts_the_status_stood_for.sql` mints legacy payout rows** (`provider = 'legacy'`, `state = 'Sent'`, no `provider_ref`) for every purchase order `exchange` calls Completed, because `payments.transfers` is EMPTY on a production-shaped database and without those rows every completed legacy order OFFERS `Send payment`. On the `chain6` clone that is 50 rows. **Jacob should look at the 50 before production day** — they are the business's own record that those customers were paid, derived from the only evidence there is.
- **`SignUpBody.phone_number` was narrowed with `.unwrap()`** so the sign-up flow still requires a phone after the dev drift above made the column nullable. If the lane that made that change wants an email-only sign-up, that narrowing is the line to remove.
- **`030` and `031` were edited** to write `cancelled_at` instead of the dropped `status`, so `migrate --reconcile` is owed on dev for both, on top of the ones the earlier rebuild lanes already owe.
- **Assign-to-sale, batch-across-orders and pool draws are still unbuilt** (`orders-lots-proposal.md` §5.4/§5.5). So is `Draft` as an order state: it is drawn in Figma and no fact backs it, because every row in `orders.orders` is a placed order.
- **No payout-timing setting exists and none should be built.** `inventory-model.md` §3 proposed `after_settlement` | `on_assay` in Settings; ruling 112 turns the gate it would have switched into the confirm reason on `send_payment`, so there is nothing left to switch.

## The lot model (round2 lane, rulings 120-121)

- **Genesis absorbed three tables another lane put on the shared dev database**: `rates.rate_history`, `spots.overrides` and `spots.settings`. No migration in this repository creates them. `verify:genesis` byte-compares the committed genesis against a dump of dev, so they had to come across; the contract generator names them `RateChange`, `SpotOverride` and `SpotSettings` and that lane may want other names. If its migrations merge later, the genesis diff will be a no-op.
- **Ten migrations were edited and reconciled on dev** so a build from nothing does not name a renamed table: `160`, `161`, `162`, `163`, `164`, `165`, `169`, `173`, `178`, `179`. Every other checkout of this branch owes `migrate --reconcile` for all ten, on top of what the earlier lanes already owe.
- **Two scaffolding migrations keep the rebuild path honest** and are the first thing to delete when the exchange chain is finally retired: `027a_the_two_item_tables_are_staging.sql` re-creates `orders.items` and `checkout.items` so 028 to 173 can still stage through them, and `159a_the_columns_the_rebuild_still_writes.sql` re-adds the eleven columns 188/190/191 drop.
- **The derived price does not reproduce 24 of 96 legacy lines** (20 purchase, 4 sale) on the production-shaped copy. Those rows had a price typed over by hand or priced against a spot the order never froze. The stored numbers are in `exchange` and in the pre-migration dump. Jacob should decide whether any of the 24 is worth correcting before production day; nothing re-prices an old order automatically.
- **`refining.orders.settlement_type` defaults to `pooled`** because that is what the build did. Nothing anywhere has ever settled, so no existing row is mislabelled - but the first `paid` refiner order is Jacob's to mark.
- **`refiners.items.order_item_id` lost its foreign key** when `orders.items` was dropped, and kept its value. `refiners.items` and `refiners.spots` are exchange-era tables nothing in the API reads; they were not in this lane's scope.
- **A batch edge conserves weights, not a frozen content snapshot.** Where a customer lot's content is a paid snapshot, the minted refiner lot's generated content differs - worst 0.010 t oz across 13 lots on the production-shaped copy. That is deliberate: a snapshot on the refiner lot would freeze it against the refiner's own report.
- **Cancelling a refiner order leaves its batch edges behind.** `refining.orders` cancel deletes the `refining.lots` link but not the `inventory.lots` row the batch minted, nor its `batch` edge in `inventory.lot_sources`. `refining.alreadyBatched` joins back to a live `refining.lots` row so a cancelled order's lots can be batched again, and `position.sql` reads the refiner order through the same join, so nothing derives the wrong answer today. But a future read that asks `inventory.lot_sources` alone whether a lot is spoken for will see a stale edge. Either cancel should delete the minted lot and its edge, or every such read must join back to `refining.lots`; the second is what the build does now.
- **`refining.lockConfirm` is written and not wired.** `assertLockable` keeps the `troy_oz <= 0` refusal BLOCKED and its balance check became a confirm - a pool balance is allowed to go negative, which the code's own comment already said. There is nowhere to put the reason: a pool lock is not an action on an order, so no `actions` array carries it. Wire it when the Lock ounces dialog gets its read.
- **A locked order whose frozen spot is NULL now falls through to the live feed.** One purchase order on dev has `spots_locked` true and an `orders.spots` row with no bid for its metal; with the price column gone it became unpriceable, which is a 4xx on a read that used to work. `order_pricing.sql`, `orders/sql/view.sql` and `orders/lots/sql/view_for.sql` all `COALESCE` the frozen spot with the live one. That order should be looked at: either its lock is repaired or the row is evidence that `freeze.sql` can write a NULL side.
- **`OrderPricingLine.source` is gone.** It said `stored` or `quoted`, and nothing is stored any more. If a sourcing signal is wanted on a priced line, the lot's own `source` column (`inventory` | `refiner` | `pool`) is the honest one.

- **Scrap lot names are not identifiers (Jacob, 2026-09-22).** "14 Karat
  Gold" is a display label derived from the purity label; many lots share it
  and the karat can change after assay. Identity is the lot number (plus the
  customer's description where there is one). Nothing may key on the derived
  name or the purity label: not settlement matching, not lineage, not search.
  Screens that show the derived name must show the lot number beside it.


- **Spot sources with adjustments (Jacob, 2026-10-07/08, Pricing file).**
  Jacob's model: "adjustments are per metal per source, active source spot per
  metal". Spots need more than one source; each (metal, source) pair carries
  its own bid and ask adjustment from the source figure; each metal has one
  active source whose adjusted spot drives bid/ask/change. There is no global
  adjustment in this model. Today `spots` carries one `source` column and one
  override. Needs: a sources table (name, enabled, last tick), a
  (metal, source) adjustments table, an active-source-per-metal fact, and the
  pricing resolver reading the active source's adjusted spot. Adjustment unit
  (dollars or percent) still open with Jacob. Design drawn at Pricing 97:4943.

- **Lead sources (Figma People thread, 2026-10-07).** The Lead screen's Source
  is a select, not free text. Proposed values: Sell form · Trade referral
  (a fellow business hands over a customer it cannot serve) · Customer
  referral · Self-created · Walk-in. `leads.leads.source` exists; the values
  should be rows in a lookup table, not a TypeScript constant (ruling 116),
  and each one implies a different first contact. Waiting on Jacob's list.

- **Leads API gaps from the People designs (2026-10-07).** Detail in
  `docs/design/people-comments-2026-10-07.md`, drawn-versus-exists. Headlines:
  Source becomes a lookup and splits from contact preference (one free-text
  `contact` column does both today); the lead estimate needs a per-item table
  and a total the list reads; leads need a human-readable number (header
  shows LEAD-4471, only a uuid exists; one shared sequence per ruling 125);
  timeline rows name the acting employee and add estimate/note kinds;
  documents and uploads against a lead (media keys on orders today); four
  funnel metrics are new aggregates.

- **`db/reviews/repo.ts` omits created_by_id / updated_by_id** from its reads
  while the contract declares them. Decide whether the actor ids belong on the
  wire and close it. (Leads closed this in the leads-port lane: `LeadView` now
  omits them, matching the read.)
- **`exchange.leads.contact` holds an employee name on all 251 production
  rows**, not a contact preference. The later drop wave routes it to
  `assigned_to_id`, never to `contact_preference_id`. `source` is 100% NULL
  on production (migration 208 added it and nothing wrote it).
- **Lookup read endpoints** for `leads.estimate_kinds`, `weight_units`,
  `sources`, `contact_preferences` and `metals.purity_labels` do not exist;
  they ship with the screens that need them (ruling 99), as `@dorado/client`
  modules.
- **Two weight-unit vocabularies**: `inventory.lots.unit` (`'t oz'` spelling,
  three domains) and `leads.weight_units` (`troy_oz`). Unify in one wave.

- **Design-to-API audits (2026-10-09).** `docs/design/api-gaps-orders.md`,
  `api-gaps-people.md`, `api-gaps-pricing.md`. Lanes: `leads-api` (merged),
  `pricing-resolver` (running), `crm-facts` and `orders-reads` (queued,
  specs in `docs/waves/`). Rulings waiting on Jacob are the §3 tables; each
  file worker has posted them as one Figma comment on its main screen.

- **crm-facts lane leftovers (2026-10-09).** `media.emails` has no actor
  column and no `lead_id`, so an email's actor is NULL in timelines and the
  activity feed. `leads.leads.priority` keeps no history (no "raised to high
  priority" activity). No read endpoints yet for `crm.assignments` or
  `crm.sms_consent_events`. `GET /api/activity` pages by LIMIT only. The
  three lead stage booleans and the two free-text `notes` columns stay until
  their backfills are verified on a production-shaped copy, then drop. Two
  pre-existing frontend typecheck errors remain in
  `frontend/app/admin/_src_/orders/tests/fixtures.ts` (refining-profit
  shapes).
- **pricing-resolver leftovers.** `spots.sources.last_error` is never written
  (`lint:one-catch` forbids the catch); `spots.spots` is still read raw by
  three inventory statements, three refining statements and the
  order-received email; `spots.overrides` stays until verified.

- **orders-reads leftovers (2026-10-09).** Search is prefix-only: the app
  role cannot create `pg_trgm`, so infix matching waits on Jacob granting
  the extension. Frontend typecheck carries three pre-existing fixture
  errors (`review_count`/`review_rating_avg`, `RefiningOrderView.number`,
  `ProfitBreakdown` basis fields) under `frontend/app/admin/_src_/orders/`.
  The sale's bottom line is `total`, direction-aware, not a second
  `total_due` field.

- **Convert carries the estimate to the cart (Jacob, 2026-10-09).**
  `POST /api/leads/:id/convert` takes `carry_estimate` (default true) and
  writes checkout items for the new customer from `leads.estimate_items`:
  scrap items map to scrap lines (weight converted from the item's unit,
  purity by label or custom percent); bullion items become bullion lines
  with metal and weight and no product, matched in checkout. The lead keeps
  its estimate rows. Design: one checkbox on the existing Convert dialog.

## UAT rehearsal and environment findings (2026-10-09)

- `audit:constraints` on the 2026-08-25 production copy (`uat_0913`): `exchange.payment_intents` carries unique index `unique_intent_quad (session_id, user_id, type, payment_status)` in production but dev's frozen copy has `unique_payment_intent_id (payment_intent_id)` instead. Not touched by any migration; `payments.intents` is identical in both. Jacob decides: accept in `ACCEPTED_UNIQUE` or investigate the divergence.
- MinIO is gone from every public registry (Docker Hub deleted 2026-09-11, quay.io anonymous pulls refused since 2026-09-24) and the last free release carries CVE-2026-40344 (auth bypass, CVSS 8.8). Production's Bucket service still runs the last pulled image and cannot be redeployed. Plan: Railway native Bucket (S3-compatible) replaces MinIO; the `env-hardening` lane makes the provider generic (`S3_*` names); production day copies objects across and retires the MinIO container. Until then do not redeploy production's Bucket service.
- Env audit (`scratchpad/uat/env-checklist.md`, 2026-10-08): no boot-time validator; `STRIPE_SECRET_KEY` defaults to `''` silently; `BETTER_AUTH_SECRET` read only by the library, public default outside `NODE_ENV=production`; Sentry DSN hardcoded in three frontend files; two dead build ARGs in `frontend/Dockerfile`; both `.env.example` files stale. All in the `env-hardening` lane.
- Promote pipeline (one-click staging to production with migrate) is parked until the rebuilt app is on production.

## Figma snapshot hand-off (2026-10-10)

- The library bound the mobile Admin Header title to Stat/XSmall after the design-sync capture. The next `figma:pull` capture reads textStyle 93, so `HYGIENE_BUDGET.textStyle` in `scripts/figma/map.mjs` drops 94 -> 93 with it (ratchet), and the Chat "Secondary Button" note in HYGIENE_NOTES retires (the frame is Primary and the description now says so).
- The remaining 93 unstyled text nodes are one decision for Jacob: a 16px Regular style for Input/Select/Textarea fields (Body/Large or Field/Regular; no new variables).

## Pricing design review follow-ups for the API (2026-10-14)

- Global default spot source: the design has a Global Default plus a per-metal override; the API has only `spots.active_sources` per metal. Decide: add a default-source fact (a row-level `is_default` on `spots.sources` or a `default_source_id` on `spots.settings`) and resolve per metal as override-else-default, or drop the global card.
- Source events: the metal page Activity shows feed events ("recovered after 3 failed polls"); `spots.sources` carries only `last_tick_at`, `last_attempt_at`, `last_error`. Add a `spots.source_events` trail or drop feed events from the design.
- Lock expiry: RULED 2026-10-14, order locks have no expiry; a lock is Active until its unlock event (Released). No TTL fact.
- Adjustment unit: the form must carry `unit` (percent | dollar) and signed amounts, matching `spots.adjustments`.
- Freeze (new, 2026-10-14): Jacob added a Freeze mode on the metal adjustment (Mode=Adjust | Freeze), a Frozen state on the spot card and a "Freeze all" action on the pricing-paused banner. A freeze holds a metal's resolved bid/ask at a fixed pair and stops following the feed; a dollar adjustment (migration 245) still tracks the feed. Jacob's final ruling (2026-10-14): Mode is Adjust or Freeze only; cancelling an adjustment = deleting it, so `spots.adjustments.enabled` goes (ruling: no paused state). Needs a fact: `spots.adjustments.mode` text in ('adjust','freeze'), absolute `bid`/`ask` columns used only by freeze, `enabled` dropped (verify nothing reads it first); the resolver returns the frozen pair while a freeze is enabled. History trail via the same trigger pattern as 242.

## Pricing API lane leftovers (2026-10-14, migrations 267-272)

- RESOLVED by the spots-history lane (migrations 273-275): stale no longer refuses (the price flows from the last good tick and every read carries `state` and `last_tick_at`); the four seeded `spots.active_sources` rows are deleted (274); quotes are stored per source in `spots.current`, so fallback now changes the price.
- `spots.spots` is no longer read or written by application code but is NOT dropped: the replayed migration chain still writes it (the exchange backfill), and genesis would then lack the table those migrations write. Dropping it needs those backfills restated onto `spots.current` first.
- Locking while stale: since 275 a stale metal resolves to its last good price, so a lock copies that price, not NULL. A NULL still reaches the lock only for a metal no source has ever quoted; the orders domain should refuse that case (ruling 112 blocked class).
- Rate bands: first band starts at 0, percentages cannot be negative (rules added beyond the ask). Display unit is URL/UI state, not a column.

## Orders: spot locks only for the order's metals (ruling 2026-10-14)

- Lock spots only for metals the order holds at lock time (today every order locks all four). A metal introduced later (lot edit, refiner assay finding Pt/Pd) gets its own lock event at that moment from the step that introduced it, with the reason on the row. Settlement and profit read the latest lock per metal; a money read with no lock is a blocked error. No "four rows" check anywhere. Consequence Jacob is confirming on the Orders thread: a metal discovered after placement prices at discovery time.

## Spots history lane leftovers (2026-10-14, migrations 273-276)

- `spots.spots` is not dropped: the exchange backfill still writes it; restate those backfills onto `spots.current` first, then drop under verify-before-drop.
- Sources card: Kitco and LBMA rows exist on the design but `spots.sources` holds only nfusion; seed both rows disabled (they read "Never" until a client exists) so the card is honest. `last_error` is never written (the feed's failure path cannot catch under lint:one-catch); record the error text through the error handler path. Board needs a `market_open` fact for the "market closed" line (calendar rows exist). Candles are bid-only by ruling.
- **Payout accounts link through a bank provider (Plaid or similar); no bank data is stored** (Jacob, People comment 1970239138 and Payments comments 1970257376, 2026-10-16). The Add Payout Account drawer is a provider link flow with no manual entry; the component lives in the Payments Figma file GPSOCeWTjc7pDsQBs4gFt4. API: a provider token exchange that keeps only the provider account token, bank name, account type and last four; routing and account numbers never reach the API, so the sealed `payments.details` columns and their reveal endpoint retire with that lane.

## Orders list search leftovers (2026-10-19)

- Order search matches phone numbers as typed; normalise phone formatting (digits only) on both sides.
- The list `q` uses substring `LIKE` on name, email and product name; add pg_trgm indexes if the Orders list gets slow.

## Dollar amounts held to the cent (2026-10-19, migration 299)

- Production: the backfill, then 299, lands cent-rounded totals (the legacy `exchange` totals carry float residue and stay as they are; `order_state.sql` also compares at cent precision). After that run `audit:precision --prod` should be re-run; it audits type changes, not residue, so confirm whether it goes green rather than assuming.

## Create Order drawer code lane (2026-10-19, after the Orders publish)

- Ruling 158: optional `premium` on the admin lot shape (`AdminPurchaseCreate` / `AdminSaleCreate` lots), passed through to the lot at placement and to the pricing preview; absent means the rate. Customer checkout keeps no premium input.
- Ruling 159: `RefiningOrderCreate` with direction `buy` takes no `lot_ids`; the refiner invoice import fills bullion later.
- Ruling 160: Plaid Hosted Link for payouts. API: `POST /api/accounts/:id/bank-links` sends a Hosted Link (Plaid delivery by SMS or email, beta, needs the account manager; or our own Twilio/Resend send of the hosted_link_url), a webhook receiver that stores the provider token, bank, account name and mask, and a list of linked accounts per user. Sandbox cannot deliver by SMS or email. Retires the sealed bank columns and the reveal endpoint (see the Plaid line above).
- [ ] Next payments step: Plaid processor token to Moov payment method. A Hosted-Link account carries a Plaid token but no Moov payment method, so `sendPayout` refuses an ACH or Wire payout to it today. Exchange the access token for a Moov processor token after the webhook verifies the link, register it as the user's Moov payment method, and store its id on the bank link.

## Leads port (2026-10-19, after the People Figma asks land)

- [x] Ruling 161: MMS both ways on `/api/sms`: inbound bytes fetched with account auth after commit and stored in our bucket, linked once per position; outbound mediaUrl. Image bubbles in the thread are the frontend's.
- [x] Ruling 162: `leads.leads.archived_at` (migration), DELETE becomes archive, `POST /api/leads/:id/restore`, `archived` filter on the list; nothing deletes a lead row.
- [x] Images on estimate items (ruling 137): routes under `/api/leads/:id/estimate/items/:itemId/images`, the viewer.
- [x] Lookup reads: sources, estimate kinds, purities, weight units, contact preferences.
- [x] `carry_estimate` on `LeadConvertBody`.
- [ ] Bullion estimate items carry as weight-based scrap lots on convert until estimate items carry a product (`carry_lines.sql`).
- [x] Funnel endpoint extended to the four stat tiles (response rate by channel, conversion rate with history, median time to first contact against `crm.targets`, needs attention): `GET /api/leads/summary` (migrations 300-302, leads-port lane).
- [ ] `@dorado/client` leads module rebuilt; `frontend/app/admin/leads` and `leads/[id]` per docs/waves/frontend-conventions.md.
- [ ] Assignment reads depend on the roles lane (migrations 311-313, written as 296-298).

## State 2026-12-12 (resumed after a seven-week pause)

- dev on GitHub = gate 39: the six staging punch-list items of docs/waves/staging-fixes-2026-12-12.md are on UAT (pricing trend lines, source health with providerless sources hidden, data-aware ranges and the formatted tooltip, admin-only activity, nFusion IPv4 with a retry; People activity kinds and System actor with a 7-day window; the order card with the name headline, whole-card link and the lot id | toz | value row; ruling 173 "toz").
- Waits on Jacob: "delete" or "hide" for Kitco and LBMA (hidden now); Library publish (unit suffix "toz", the 48 Selection bar copies, the focus-ring fields, earlier items); Orders, Inventory and Fulfillment publishes; the roles "go"; the four lot screens and the Inventory restores from the Oct 9 loss (docs/design/audit-2026-12-12 note in audit-2026-10-20.md); the ruling 172 pass on Pricing, Inventory, Media, Fulfillment; the ask series on the spot chart.
- Figma: handoff `docs/design/handoff-figma-2026-10-19.md` section 14 plus today's log entries under "2026-12-12" in orders-, pricing-, people-, library-comments-log.md.
- Interim kind-to-icon map in `frontend/app/admin/leads/_lib/activity.ts` until `@dorado/icons` carries the registry map (ruling 166).

## Paused 2026-10-20 night

- dev on GitHub = `24bdc4e3` (gate 36). No code lane running. Scratch test databases as listed below.
- Figma: handoff section 14 of `docs/design/handoff-figma-2026-10-19.md`. Rulings 169-172 reshaped every feature file (pages are the navigation; components bare on their page; feature pages with part-named sets). Twin merges done for People, Orders, Pricing; the ruling 172 pass done for People and Orders; remaining: Pricing, Inventory, Media, Fulfillment, and the check on Admin, Auth, Payments, Locations. Row Desktop+Mobile restores done for Leads and Customers.
- **Loss audit** (`docs/design/audit-2026-10-20.md`): the Inventory file lost its drilldown and state screens and several sets on 2026-10-09 (03:40Z to 05:01Z); 20 of 24 lot screens rebuilt today from version 2408194016944016515 (2026-10-09 03:40Z); 4 lot screens plus the Pool and On hand drilldowns, the Lots state screens and the lost sets wait on Jacob's say on resume. No other file shows an unexplained loss. The worker protocol now has the deletion rule and the audit step. Audit scripts: `/home/jtj60/dorado-lanes/tools/{audit,children,history}.mjs`.
- Waits on Jacob: publishes (Library, Orders, Inventory, Fulfillment); Users Table and the five orphan mobile sets; Lot Images vs Lot Photos; status chips placement; Ban; the customer KPI cards and map; the roles "go".
- Poll stopped; restart with `/home/jtj60/dorado-lanes/tools/all/loop.sh`.

## State 2026-10-20 evening (the pause is over)

- dev on GitHub = `b6a114f7` (gate 35): library, accessibility and testing passes; Leads port with the optional location; Create Order drawer with Plaid links, premium override, Skip (163), Drawer behaviours (167); migrations 304-308 on dev, genesis 002-308.
- Lane `roles` still waits on Jacob's go for 296-298 (now 311-313); it must rebase over dev (list.sql params, 'admin' fixtures, the leads assign and bank-link role checks now use `isStaff`).
- Figma: handoff `docs/design/handoff-figma-2026-10-19.md` section 12. Waits on Jacob: Inventory and Fulfillment first publish (then instance re-point and deleting the Orders originals), Library publish (focus-ring fix), Lot Images vs Lot Photos, status chips placement, Ban.
- Next library sync (code follows Figma): toolbar divider removed; export and download icon buttons Outline success; the action icon map (166); contrast tokens via `figma:tokens` after the Library publish; lot and fulfillment components under `frontend/shared/` (168); Table Header changes.
- Scratch test databases on the local cluster: `test_library_sync_2`, `test_leads_port`, `test_leads_port_e2e`, `test_leads_location`, `test_create_order_drawer`, `test_create_order_drawer_e2e` (disposable; drop only with Jacob's ok).
- Ruling 171 code mirror: a frontend lane moves `app/admin/<route>/_components` into `__features__/<Group>/<Part>.tsx` (one component per file, short names), updates docs/waves/frontend-conventions.md and the lints that read the layout (`lint:client-boundary`, `lint:call-site-styling`, test-layers), after the People and Orders Figma sweeps settle the group names.
- Later (Jacob, 2026-10-20): split People (Customers, Employees, Inbox, Leads) and other multi-group files into one design file per screen group; ruling 171 page structure is the interim. Needs new file keys in the poll and the protocol when it happens.
- Pricing chart ask series (2026-12-12): candles store bid only, so the Metal detail chart draws one bid line; storing ask candles and drawing both lines is a later lane.
