# document-names

Every name the API gives an order document is a name the component
library knows, so the staff documents card shows every row the API sends.

Contracts, API types, `@dorado/components` name list, one frontend test.
No migration. No change of appearance: a row is drawn the way every row
is drawn; two names join the list.

## Words

- **Order document name**: the `name` of a row of
  `GET /api/orders/:id/documents`. The API takes it from the map of pdf
  kind to name in `api/src/domains/orders/rules.ts`.
- **Library names**: `DOCUMENT_NAMES` in
  `packages/components/src/documents/Documents.tsx`.

## Rules

1. **The names are declared once.** `@dorado/contracts` holds
   `OrderDocumentName`, the list of the ten names an order document can
   carry: `Invoice`, `Sales Invoice`, `Shipment Manifest`,
   `Return Shipment Manifest`, `Shipping Instructions`, `Pickup Manifest`,
   `Pickup Instructions`, `Intake Receipt`, `Appointment Instructions`,
   `Quote Estimate`.
2. **The API's map is typed by it.** The map of pdf kind to name in
   `orders/rules.ts` holds `OrderDocumentName` values, and the `name` of
   `OrderDocument` is an `OrderDocumentName`. A name outside the list does
   not typecheck and does not parse.
3. **The library knows each.** `DOCUMENT_NAMES` holds `Sales Invoice`
   after `Invoice` and `Quote Estimate` after `Assay Results`. Nothing
   else changes in `@dorado/components`.
4. **One test holds the two lists together.** A frontend test says every
   `OrderDocumentName` is in `DOCUMENT_NAMES`.
5. **The card shows them.** The staff documents card renders a
   `Sales Invoice` row and a `Quote Estimate` row.
6. **A refining order document keeps a free name.** The `name` of
   `RefiningOrderDocument` is a string: `Refiner Invoice`, `Packing List`,
   `Settlement` and `Lot Manifest` are not order document names.
7. **A row with no name is not listed.** The documents list of an order
   holds an import only when its kind has a name in the map. An import is
   written only under a kind the order offers, and each of those has a
   name. No row is named by its kind.

## Not in the lane

The lead document names. The customer's order screen. The name `Assay
Results` on a lead.

## Test cases

1. `OrderDocumentName` holds the ten names, and `OrderDocument` refuses a
   row with another name.
2. Each name the API's map can give parses as an `OrderDocumentName` (the
   map's values, read through the documents list of a purchase order and
   of a sale).
3. `DOCUMENT_NAMES` holds the sixteen names in order.
4. Every `OrderDocumentName` is in `DOCUMENT_NAMES`.
5. The staff card renders a row named `Sales Invoice` and a row named
   `Quote Estimate` from an answer that holds them.
6. `RefiningOrderDocument` parses a row named `Settlement`.
7. The documents list given an import of kind `lot_manifest` and an import
   of kind `invoice` holds the `invoice` import, named `Invoice`, and no
   row of kind `lot_manifest`.
