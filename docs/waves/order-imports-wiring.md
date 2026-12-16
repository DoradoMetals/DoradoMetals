# order-imports-wiring: an import row acts on its own document

The admin order screen lists the rows of `GET /api/orders/:id/documents`.
A row with `imported = true` is a staff import and carries its `pdf_id`;
every other row is a kind row and reads the generated document
(`docs/waves/document-sharing.md`).

## Rules

1. **A row has a key of its own.** The id of an import row is its
   `pdf_id`. The id of a kind row is its `kind`.
2. **Download.** An import row downloads through `downloadOrderImport`
   with the order id and the row's `pdf_id`. A kind row downloads
   through `downloadOrderDocument` with its `kind`. The saved file is
   named `<name>.pdf` for both.
3. **Mail.** An import row mails through `useSendOrderImport` with its
   `pdf_id`. A kind row mails through `useSendOrderDocument` with its
   `kind`.
4. **Import action.** An import row offers no import action. A kind row
   offers it when it is not available.
5. **Order and filter.** Rows keep the order of the answer. A row whose
   name `@dorado/components` does not know is left out.
6. **Appearance.** Nothing changes in `@dorado/components`. No share
   control is built (ruling 154: it is drawn first).
7. **The route's API folder names the calls.** `_api/mutations.ts`
   exports the import download and the import send beside the ones it
   has; the component reaches `@dorado/client` through `_api` only.

## Not in the lane

The share control and the shared state of a row. The customer's order
screen. The refiner order's documents.

## Test cases

1. An answer with one kind row and two import rows of the same kind
   renders three rows, and React logs no key warning.
2. Download on an import row calls the import download with the order
   id and that row's `pdf_id`, and does not call the kind download. The
   blob is saved as `<name>.pdf`.
3. Send on an import row calls the import send with that row's
   `pdf_id`, and does not call the kind send.
4. Download and send on a kind row call the kind download and the kind
   send with its `kind`.
5. An import row shows no import action. A kind row that is not
   available shows it; one that is available does not.
6. Two import rows of one kind: download on the second calls the import
   download with the second row's `pdf_id`.
7. A row with a name the component library does not know is not
   rendered, imported or not.
8. A kind row whose `pdf_id` changes between two reads keeps its
   element.
9. A kind row that is not available and an import row of the same kind:
   the kind row shows the import action, and the import row's download
   and send use its `pdf_id`.
10. Two import rows of two kinds: download and send on the second use the
    second row's `pdf_id`.

Cases 1 and 6 use a shape the contract allows and the API does not send
(it lists one import per kind); they hold the key rule.
