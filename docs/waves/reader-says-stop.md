# Lane `reader-says-stop`: a PDF read that a bound ended is not whole

API only, no migration. Tests first (ruling 153). The bounds of the
reader are in `docs/waves/untrusted-text.md`, section A.

## Why

`shared/text/pdf-text.ts` reads a document within its bounds and
returns the text it has when a bound ends the read. A settlement is a
few pages and is far below every bound. A document past a bound gives
part of its text, and a parse of a part lists the lots after the bound
as not on the invoice. The caller must be able to refuse a part.

## What changes

1. `pdfText(bytes)` resolves to `[text, whole]`: the text, and whether
   the read is whole (a tuple, as the helpers of the file return). The
   read is not whole when a bound of the reader kept any byte from
   being read:
   - a stream that would decode to more than 32 MB;
   - a stream that the 64 MB document total cut or kept out (a flate
     stream, and a stream with no filter that does not fit), or any
     stream after that total is used up;
   - a stream after the 4,096th;
   - a text block that the 4 MB block total cut, a block that starts
     after that total is used up, or any stream after it.
   A stream the decoder refuses, a stream with a filter the reader
   does not decode, an image and a cross-reference stream are skipped
   as before and leave the read whole. A document with a `BT` and no
   `ET`, or a `stream` and no `endstream`, is read as before and is
   whole.
2. `parseSettlement` refuses a read that is not whole, before the
   format test and before it reads the lots: `rules.assertWholeRead`
   raises `Invalid` (422) with a message that names the refiner order
   and says the statement is too large to read and the lines are
   entered by hand. The order and its lots are not written (the door
   writes nothing as before).
3. Nothing else reads the reader. `pdf-child.ts` (a test helper) takes
   the text member.

## Tests

1. Each bound, one case: the read is not whole (a stream over 32 MB;
   the 64 MB total with flate streams; a stream with no filter that
   does not fit; 4,097 streams; a block cut at 4 MB; a block after
   4 MB of blocks). The text asserted by the existing cases of each
   bound is unchanged.
2. One case under each bound: the read is whole (4,096 streams; blocks
   that total exactly 4 MB with nothing after them; a stream of
   exactly 32 MB; streams that decode to exactly 64 MB with nothing
   after them). The 4,096-stream document, the 4 MB block document
   and the 64 MB document with one more stream of any kind after
   them: not whole. The 32 MB bound is for one stream: a stream after
   a stream of exactly 32 MB is read.
3. The ten documents the suites build in code (five in
   `pdf-text.test.ts`, three in `parse.test.ts`, two in `http.test.ts`):
   whole, and the text is unchanged.
4. A stream the decoder refuses beside a text stream: whole. An image
   stream beside a text stream: whole.
5. `parseSettlement` with a stored reader that hands a document past
   the block bound: `Invalid`, and `settlementLinesFor` is not called.
   With an Elemetal fixture: the suggestion is unchanged.
6. HTTP: the parse door answers 422 for that document and 200 for the
   fixture.

## Out of scope

The 25 MB limit of the import door. The test helper `pdf-child.ts`
beyond the tuple.

## Gate

`pnpm check` green. Frontend typecheck and test (no frontend file
changes; `SettlementParse` is unchanged).
