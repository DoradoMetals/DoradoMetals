# document-sharing

Ruling 185: an imported document is internal until staff share it, one
document at a time. The customer's own invoice is the generated one.

API, contracts, client and one migration. No frontend surface: the Documents
list is drawn (`docs/design/state-catalogue.md`, "Imported document sharing")
and regrows with the order page.

## Words

- **Generated document**: a `media.pdfs` row the API wrote from a render
  (`persistPdf`).
- **Import**: a `media.pdfs` row a staff upload wrote (`storeUpload`).
- **Listed import**: the newest import of a kind on an order. An older import
  of the same kind stays stored and is listed nowhere. An import is listed
  whether or not the order lists its kind.
- **Shared**: an import whose `shared_at` is set. **Internal**: one whose
  `shared_at` is empty.

## Schema

Migration `315_an_import_is_internal_until_shared.sql`, additive, `exchange`
neither read nor written. `media.pdfs` gains:

| column | type | |
|---|---|---|
| `imported` | `boolean NOT NULL DEFAULT false` | `storeUpload` writes `true`; `persistPdf` writes nothing |
| `shared_at` | `timestamptz` | empty means internal |
| `shared_by_id` | `uuid`, FK `auth.users(id)` | who shared |

Two checks: `shared_at IS NULL OR (imported AND order_id IS NOT NULL)` (only
an order's import is shared) and `shared_by_id IS NULL OR shared_at IS NOT
NULL`. A row that exists before the migration keeps `imported = false`.

The share stamp is written by SQL in the manner of
`db/orders/purity-disputes/sql/resolve.sql`: `now()` and the actor of
`app.actor_id`. Code passes no time and no actor.

`packages/contracts/src/media/pdfs.ts` is generated. The lane writes the three
fields in the generator's form; at merge the generator runs against dev and
must produce the same file.

## Rules

1. **An import is a row of its own.** `GET /api/orders/:id/documents` returns
   one row for each kind the order lists and, after them, one row for each
   listed import, in kind order. Every row carries `imported`; a staff row
   also carries `shared_at` and `shared_by_id`. An import row's `name` is the
   name of its kind, from the one table of names the kind rows use.
2. **A generated row reads generated documents only.** Its `pdf_id`,
   `size_bytes`, `created_at`, `created_by_id` and `available` come from rows
   with `imported = false`. An import of `invoice` or `assay_results` does not
   change `available`, for the list, for `GET /api/orders/:id/documents/:kind`
   and for the `POST /api/pdf/generate_*` routes.
3. **The customer's list holds shared imports only.** The order's customer
   gets the generated rows and the listed imports that are shared. A customer
   row has no `created_by_id`, no `shared_at` and no `shared_by_id` key.
   Staff get every row with every key. The newest import of a kind is picked
   first and its share is read second: an older shared import under a newer
   internal one is not listed.
4. **Import checks, then stores.** `POST /api/orders/:id/documents/:kind`
   answers 404 for a kind the order does not list and stores nothing: no
   object and no row. For a listed kind it stores the file with
   `imported = true` and answers 201 with the import's row (`imported: true`,
   `shared_at: null`). A new import of a kind starts internal whatever the
   one before it was.
5. **Staff share and stop sharing.**
   `PATCH /api/orders/:id/imports/:pdf_id`, guard `requireEmployee` and the
   order's assignment guard, strict body `{ shared: boolean }` from
   `@dorado/contracts`. `true` stamps `shared_at` and `shared_by_id`; on a
   row that is shared it changes nothing. `false` clears both. The answer is
   the import's staff row.
6. **The stored file has one read.** `GET /api/orders/:id/imports/:pdf_id`,
   guards as `GET /api/orders/:id/documents/:kind`. Staff get the stored
   bytes of a listed import. The order's customer gets them when the import
   is shared and 404 when it is internal; that 404 is the answer an id the
   order does not hold gets, word for word.
7. **Staff can mail an import.** `POST /api/orders/:id/imports/:pdf_id/send`,
   staff guards as rule 5, mails the stored file to the order's customer
   through `emails.sendDocument`. It does not change `shared_at`. The mail
   goes out after the database work, outside any transaction.
8. **An id names a listed import of this order or nothing.** Rules 5, 6 and 7
   answer 404 for: an id no row holds, a row of another order, a generated
   row, a refiner order's import, an import a newer one of its kind replaced.
   A listed import answers whether or not the order lists its kind.
9. **A refiner import has no share.** A refiner import is stored with
   `imported = true`. A kind row of `GET /api/refining/orders/:id/documents`
   reads the newest stored file of its kind and has the keys of
   `RefiningOrderDocument` only; the refiner download reads the same file. A
   refiner import is in no order's list.
10. **The SQL decides which rows.** One statement reads the import rows of an
    order: the newest import of each kind (`DISTINCT ON (kind)`), and then,
    for a caller that is not staff, only the rows with `shared_at` set. The
    share filter stands outside the pick. The statement returns each row in
    the wire's names (`pdf_id`, `available`, `imported`). TypeScript adds the
    kind's name, removes the three staff keys from a customer row, and does
    nothing more: it does not sort, pick or filter stored rows, by kind or by
    share. Which generated row a kind row reads is decided in SQL
    (`NOT imported`), and `pdfs.latestOfKind` reads generated rows only.
11. **The client reaches each route.** `@dorado/client` gains the share
    mutation, the import download and the send mutation beside the order
    document calls; the two mutations invalidate the order's document list.
12. **An import stays listed when its kind leaves the order.** After the
    fulfillment method changes, an import of a kind the order lists no more
    is in the staff list, and in the customer's list when shared; the read,
    the PATCH and the send answer as for any listed import. Rule 4 holds: a
    new import of that kind is refused.
13. **The share statement names its row fully.** `share.sql` and
    `unshare.sql` bind the id, the order and the listed condition, and write
    nothing for any other row.

Check order on each new route: the guard, the strict parse of ids and body
(400), then the rule (404). Throws live in `documents/pdfs/rules.ts`.

## Test cases

1. Staff import a listed kind: 201; the answer is the import row
   (`imported: true`, `shared_at: null`); `media.pdfs` holds one more row with
   `imported = true`; the staff list holds the kind row and the import row.
2. Staff import a kind the order does not list: 404; the count of `media.pdfs`
   rows of the order is the same before and after.
3. An order that is not finalized takes an import of `invoice`: the generated
   `invoice` row has `available: false` and `pdf_id: null`; the customer's
   `GET /api/orders/:id/documents/invoice` and the matching
   `POST /api/pdf/generate_*` route answer as they do with no import. The
   same for `assay_results`.
4. The customer's list with one internal import: no import row; no row has a
   `created_by_id`, `shared_at` or `shared_by_id` key. The staff list of the
   same order has the import row and the three keys.
5. `PATCH { shared: true }`: `shared_at` is set and `shared_by_id` is the
   staff user; the customer's list holds the import row with `kind`, `name`,
   `pdf_id`, `size_bytes`, `created_at`, `imported: true`, `available: true`.
6. `PATCH { shared: true }` again: `shared_at` and `shared_by_id` are the
   values of the first call. `PATCH { shared: false }`: both are empty and
   the customer's list has no import row.
7. A second import of a kind whose first import is shared: the staff list
   holds the second, internal; the customer's list holds no import of the
   kind; the first id answers 404 on rules 5, 6 and 7.
8. Bytes: staff read a listed import and get the uploaded bytes exactly (the
   injected reader of the refiner download test); the customer reads a shared
   import and gets the same bytes; the customer reads an internal import and
   gets 404 with the body an unknown id gets; another customer and a visitor
   get what the guard answers.
9. `PATCH` refused: a customer; an employee the order is not assigned to; a
   body with another key, with no key, with `shared` not a boolean (400); a
   malformed id (400); each id of rule 8 (404). After each, the row's
   `shared_at` and `shared_by_id` are what they were.
10. Send: staff send an internal import; the mail stub receives the stored
    bytes and the customer's address; `shared_at` is empty after it. A
    customer gets what the guard answers and no mail is sent.
11. A refiner import: the row has `imported = true`; its kind row in the
    refiner list reads it (`pdf_id`, `available: true`) and has the
    `RefiningOrderDocument` keys only; an UPDATE that sets `shared_at` on it,
    and one on a generated row, is refused by the check.
12. The contract shapes for the staff row and the customer row are composed
    from `Pdf.shape` (`lint:contracts-derived` green); the PATCH body is one
    boolean; each is strict.
13. Each existing test that holds "an import makes the invoice available"
    states rule 2 in its place.
14. Repo, `pdfs.latestOfKind`: an order holds a generated row of a kind and a
    newer import of the same kind; the call returns the generated row. With
    the import alone it returns nothing.
15. Repo, the import read: an order holds two imports of one kind and one of
    another; the staff read returns exactly two rows, the newest of each
    kind, in kind order. With the newest of a kind internal and the older one
    shared, the read for a caller that is not staff returns no row of that
    kind.
16. `shared/db/tests/transaction-side-effects.test.ts`: the email pattern
    matches `emails.sendDocument(` and every `emails.send…(` call, and the
    file's own check reports a `withTransaction` body that holds one.
17. Staff import `shipping_instructions` on a SHIPMENT order and share it; the
    fulfillment moves to PICKUP (`POST /api/fulfillments/set_method`). The
    staff list holds the import row with the kind's name; the customer's list
    holds it; the read, the PATCH and the send answer 200; a new import of
    `shipping_instructions` answers 404 and stores nothing.
18. A refiner order's import of kind `invoice`: no list of an order holds it,
    and its id answers 404 on rules 5, 6 and 7 of every order.
19. The customer's list with two imports of two kinds, one shared and one
    internal, holds the shared one only.
20. A sale order: a shared `sales_order_invoice` import is in the customer's
    list and the customer reads its bytes; an internal one is in neither.
21. One customer with two orders, each with an import: the id of one order's
    import under the other order's URL answers 404 on the read, the PATCH and
    the send, and no `shared_at` changes.
22. Repo, `pdfs.share` and `pdfs.unshare`: called with the id of an import a
    newer one of its kind replaced, or with the id of a listed import and
    another order, the statement writes nothing; `shared_at` and
    `shared_by_id` are what they were.
23. An import row's `name` equals the `name` of the kind row of its kind, for
    every kind of each direction and category.

## Out of scope

- The Documents surface in the frontend.
- An activity event for a share.
- The file name the staff member uploaded: a row's `name` is the kind's name.
- Lead documents and the refiner order's document routes.
